#pragma once
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <cstring>
#include <filesystem>
#include <string>
#include <vector>

namespace quizsIsolation {
struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE handle = nullptr) : value(handle) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
struct Location { std::filesystem::path journal; std::wstring jobName; };
inline std::wstring finalPath(HANDLE handle) {
    const DWORD size = GetFinalPathNameByHandleW(handle, nullptr, 0, FILE_NAME_NORMALIZED);
    if (!size) return {};
    std::vector<wchar_t> buffer(size + 1);
    const DWORD count = GetFinalPathNameByHandleW(handle, buffer.data(), static_cast<DWORD>(buffer.size()), FILE_NAME_NORMALIZED);
    return count && count < buffer.size() ? std::wstring(buffer.data(), count) : std::wstring{};
}
inline bool mediumOrHigher(HANDLE handle) {
    PSECURITY_DESCRIPTOR descriptor = nullptr;
    PACL label = nullptr;
    if (GetSecurityInfo(handle, SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, nullptr, nullptr, nullptr, &label, &descriptor) != ERROR_SUCCESS) return false;
    bool safe = true;
    if (label) for (DWORD i = 0; i < label->AceCount; ++i) {
        void* ace = nullptr;
        if (!GetAce(label, i, &ace)) { safe = false; break; }
        if (static_cast<ACE_HEADER*>(ace)->AceType != SYSTEM_MANDATORY_LABEL_ACE_TYPE) continue;
        auto sid = reinterpret_cast<PSID>(&static_cast<SYSTEM_MANDATORY_LABEL_ACE*>(ace)->SidStart);
        if (!IsValidSid(sid) || *GetSidSubAuthority(sid, *GetSidSubAuthorityCount(sid) - 1) < SECURITY_MANDATORY_MEDIUM_RID) safe = false;
    }
    if (descriptor) LocalFree(descriptor);
    return safe;
}
// Identity is the opened directory's volume/file ID, not its spelling: aliases and a rename
// cannot bypass a pending recovery. No workspace contents or credentials enter this journal.
inline bool locate(HANDLE root, Location& result, bool create) {
    FILE_ID_INFO id{};
    if (!GetFileInformationByHandleEx(root, FileIdInfo, &id, sizeof(id))) return false;
    std::wstring key;
    const auto hex = [&](const unsigned char* bytes, size_t count) {
        constexpr wchar_t digits[] = L"0123456789abcdef";
        for (size_t i = 0; i < count; ++i) { key += digits[bytes[i] >> 4]; key += digits[bytes[i] & 15]; }
    };
    hex(reinterpret_cast<const unsigned char*>(&id.VolumeSerialNumber), sizeof(id.VolumeSerialNumber));
    hex(id.FileId.Identifier, sizeof(id.FileId.Identifier));
    Handle token;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_IMPERSONATE | TOKEN_DUPLICATE, &token.value)) return false;
    PWSTR local = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, token.value, &local))) return false;
    const auto base = std::filesystem::path(local) / L"Quizs" / L"controlled-runtime";
    CoTaskMemFree(local);
    const auto directory = base / L"worktree-isolation";
    result = {directory / (key + L".snapshot"), L"Local\\Quizs-worktree-" + key};
    if (create) {
        std::error_code error;
        std::filesystem::create_directories(base, error);
        if (error) return false;
        DWORD size = 0;
        GetTokenInformation(token.value, TokenUser, nullptr, 0, &size);
        std::vector<unsigned char> user(size);
        if (!size || !GetTokenInformation(token.value, TokenUser, user.data(), size, &size)) return false;
        LPWSTR sid = nullptr;
        if (!ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(user.data())->User.Sid, &sid)) return false;
        const std::wstring sddl = L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;" + std::wstring(sid) + L")S:(ML;OICI;NW;;;ME)";
        LocalFree(sid);
        PSECURITY_DESCRIPTOR security = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.c_str(), SDDL_REVISION_1, &security, nullptr)) return false;
        SECURITY_ATTRIBUTES attributes{sizeof(attributes), security, FALSE};
        const bool made = CreateDirectoryW(directory.c_str(), &attributes) != FALSE || GetLastError() == ERROR_ALREADY_EXISTS;
        LocalFree(security);
        if (!made) return false;
    }
    const DWORD attributes = GetFileAttributesW(directory.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) return !create && (GetLastError() == ERROR_FILE_NOT_FOUND || GetLastError() == ERROR_PATH_NOT_FOUND);
    if (!(attributes & FILE_ATTRIBUTE_DIRECTORY) || (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) return false;
    Handle state(CreateFileW(directory.c_str(), READ_CONTROL | FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
        nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    if (state.value == INVALID_HANDLE_VALUE || !mediumOrHigher(state.value)) return false;
    auto rootPath = finalPath(root), statePath = finalPath(state.value);
    if (rootPath.empty() || statePath.empty()) return false;
    if (rootPath.back() != L'\\') rootPath += L'\\';
    statePath += L'\\';
    // A caller cannot choose a root containing the Medium recovery authority itself.
    return _wcsnicmp(rootPath.c_str(), statePath.c_str(), rootPath.size()) != 0;
}
inline bool available(HANDLE root, std::string& reason, const Location* known = nullptr) {
    Location location;
    if (known) location = *known;
    if (!known && !locate(root, location, false)) { reason = "ISOLATION_STATE"; return false; }
    if (GetFileAttributesW(location.journal.c_str()) != INVALID_FILE_ATTRIBUTES) { reason = "ISOLATION_UNRESTORED"; return false; }
    const auto error = GetLastError();
    if (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND) { reason = "ISOLATION_STATE"; return false; }
    if (!mediumOrHigher(root)) { reason = "ISOLATION_UNRESTORED"; return false; }
    return true;
}
inline bool drained(HANDLE job) {
    if (!job) return true;
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION before{};
    if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &before, sizeof(before), nullptr)) return false;
    if (before.ActiveProcesses == 0) return true;
    if (!TerminateJobObject(job, 7) || WaitForSingleObject(job, 2000) != WAIT_OBJECT_0) return false;
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
    return QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &accounting, sizeof(accounting), nullptr) && accounting.ActiveProcesses == 0;
}
inline bool equalAcl(PACL left, PACL right) {
    if (!left || !right) return left == right;
    if (left->AclRevision != right->AclRevision || left->AceCount != right->AceCount) return false;
    for (DWORD i = 0; i < left->AceCount; ++i) {
        void* a = nullptr; void* b = nullptr;
        if (!GetAce(left, i, &a) || !GetAce(right, i, &b)) return false;
        const auto size = static_cast<ACE_HEADER*>(a)->AceSize;
        if (size != static_cast<ACE_HEADER*>(b)->AceSize || memcmp(a, b, size) != 0) return false;
    }
    return true;
}
}
