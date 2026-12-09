#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <filesystem>
#include <limits>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include "worktree-isolation.hpp"

namespace {
struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE handle = nullptr) : value(handle) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
struct Job {
    HANDLE value = nullptr;
    Job() = default;
    ~Job() { if (value) { TerminateJobObject(value, 7); CloseHandle(value); } }
    Job(const Job&) = delete;
    Job& operator=(const Job&) = delete;
};
std::mutex outputMutex;
void line(const std::string& value) {
    std::lock_guard lock(outputMutex); DWORD written = 0;
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), value.data(), static_cast<DWORD>(value.size()), &written, nullptr);
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "\n", 1, &written, nullptr);
}
std::string base64(const std::vector<unsigned char>& input) {
    static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string output; output.reserve((input.size() + 2) / 3 * 4);
    for (size_t i = 0; i < input.size(); i += 3) {
        const unsigned char a = input[i];
        const unsigned char b = i + 1 < input.size() ? input[i + 1] : 0;
        const unsigned char c = i + 2 < input.size() ? input[i + 2] : 0;
        output.push_back(alphabet[a >> 2]); output.push_back(alphabet[((a & 3) << 4) | (b >> 4)]);
        output.push_back(i + 1 < input.size() ? alphabet[((b & 15) << 2) | (c >> 6)] : '=');
        output.push_back(i + 2 < input.size() ? alphabet[c & 63] : '=');
    }
    return output;
}
void readPipe(HANDLE pipe, const char* stream) {
    std::array<unsigned char, 16384> buffer{};
    for (;;) {
        DWORD count = 0; if (!ReadFile(pipe, buffer.data(), static_cast<DWORD>(buffer.size()), &count, nullptr) || count == 0) break;
        std::vector<unsigned char> chunk(buffer.begin(), buffer.begin() + count);
        line(std::string("{\"type\":\"output\",\"stream\":\"") + stream + "\",\"data\":\"" + base64(chunk) + "\"}");
    }
}
std::wstring argumentValue(int argc, wchar_t** argv, const std::wstring& name) {
    for (int i = 1; i + 1 < argc; ++i) if (argv[i] == name) return argv[i + 1];
    return {};
}
std::filesystem::path controlledTemp() {
    wchar_t base[MAX_PATH]{}; const auto length = GetTempPathW(MAX_PATH, base); if (!length || length >= MAX_PATH) return {};
    const auto path = std::filesystem::path(base) / L"Quizs" / L"controlled-runtime" / L"worktree" /
        (std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()));
    std::error_code error; std::filesystem::create_directories(path, error); if (error) return {};
    // The Low IL child must be able to write its scratch root: without a Low label, NO_WRITE_UP
    // denies every TEMP write (pytest tmp_path and caches) into this Medium-created directory.
    // The label inherits, so everything the child creates inside stays Low and the Medium owner
    // can still remove the tree afterwards.
    PSECURITY_DESCRIPTOR low = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"S:(ML;OICI;NW;;;LW)", SDDL_REVISION_1, &low, nullptr)) return {};
    BOOL present = FALSE, defaulted = FALSE; PACL sacl = nullptr;
    if (!GetSecurityDescriptorSacl(low, &present, &sacl, &defaulted) || !present || !sacl) { LocalFree(low); return {}; }
    auto labelPath = path.wstring();
    const auto status = SetNamedSecurityInfoW(labelPath.data(), SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, nullptr, nullptr, nullptr, sacl);
    LocalFree(low);
    if (status != ERROR_SUCCESS) return {};
    // Distinct tmp and home subtrees (label already set, so both inherit Low): a child whose
    // HOME equals its TEMP loses the path identity that tools and redaction rules rely on.
    std::filesystem::create_directories(path / L"tmp", error); if (error) return {};
    std::filesystem::create_directories(path / L"home" / L"AppData" / L"Local", error); if (error) return {};
    std::filesystem::create_directories(path / L"home" / L"AppData" / L"Roaming", error); if (error) return {};
    return path;
}
std::vector<wchar_t> environment(const std::vector<std::wstring>& requested, const std::wstring& application, const std::filesystem::path& temp) {
    wchar_t windows[MAX_PATH]{}; const auto length = GetWindowsDirectoryW(windows, MAX_PATH); if (!length || length >= MAX_PATH) return {};
    const auto parent = std::filesystem::path(application).parent_path();
    const auto tmp = (temp / L"tmp").wstring(), home = (temp / L"home").wstring();
    const std::wstring systemDrive(windows, 2);
    // Controlled keys always carry the runner's value: a caller cannot redirect TEMP/HOME/AppData
    // or the Windows directories. A requested PATH sits after the application's own directory but
    // BEFORE the System32 fallback: policy-provided tools must not be shadowed by System32 stubs
    // (bash.exe/WSL, curl, ssh, sort, find...), and the block never contains duplicate keys.
    static const std::array<const wchar_t*, 9> controlled = {L"TEMP", L"TMP", L"HOME", L"USERPROFILE",
        L"SYSTEMROOT", L"WINDIR", L"SYSTEMDRIVE", L"LOCALAPPDATA", L"APPDATA"};
    auto entries = std::vector<std::wstring>{};
    std::wstring requestedPath, path = parent.wstring();
    for (const auto& entry : requested) {
        const auto equals = entry.find(L'=');
        if (equals == std::wstring::npos || equals == 0) return {};
        const auto key = entry.substr(0, equals);
        if (std::any_of(controlled.begin(), controlled.end(), [&](const wchar_t* name) { return _wcsicmp(key.c_str(), name) == 0; })) continue;
        if (_wcsicmp(key.c_str(), L"PATH") == 0) {
            if (!entry.substr(equals + 1).empty()) requestedPath += (requestedPath.empty() ? L"" : L";") + entry.substr(equals + 1);
            continue;
        }
        entries.push_back(entry);
    }
    if (!requestedPath.empty()) path += L";" + requestedPath;
    path += L";" + std::wstring(windows, length) + L"\\System32";
    entries.push_back(L"SYSTEMROOT=" + std::wstring(windows, length)); entries.push_back(L"WINDIR=" + std::wstring(windows, length));
    entries.push_back(L"SystemDrive=" + systemDrive);
    entries.push_back(L"PATH=" + path);
    entries.push_back(L"TEMP=" + tmp); entries.push_back(L"TMP=" + tmp);
    entries.push_back(L"HOME=" + home); entries.push_back(L"USERPROFILE=" + home);
    entries.push_back(L"LOCALAPPDATA=" + home + L"\\AppData\\Local"); entries.push_back(L"APPDATA=" + home + L"\\AppData\\Roaming");
    std::sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; });
    std::vector<wchar_t> block; for (const auto& entry : entries) { block.insert(block.end(), entry.begin(), entry.end()); block.push_back(0); } block.push_back(0); return block;
}
struct ControlChannel {
    bool enabled = false;
    std::string buffer;
    std::string poll() {
        if (!enabled) return {};
        const auto input = GetStdHandle(STD_INPUT_HANDLE);
        DWORD available = 0;
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) return "cancelled";
        if (available) {
            char bytes[64]; DWORD count = 0;
            if (!ReadFile(input, bytes, std::min<DWORD>(available, sizeof(bytes)), &count, nullptr)) return "cancelled";
            buffer.append(bytes, count);
        }
        const auto newline = buffer.find('\n');
        if (newline == std::string::npos) return buffer.size() > 32 ? "cancelled" : "";
        const auto request = buffer.substr(0, newline); buffer.erase(0, newline + 1);
        return request == "deadline" || request == "output_limit" ? request : "cancelled";
    }
};
struct LowIntegrityScope {
    std::filesystem::path root;
    quizsIsolation::Location location;
    Handle rootHandle, journal, recoveryJob;
    HANDLE job = nullptr;
    PSECURITY_DESCRIPTOR snapshot = nullptr;
    bool active = false, finished = false, blocked = false, changed = false;
    ~LowIntegrityScope() {
        if (active && !finished) finish();
        if (snapshot) LocalFree(snapshot);
    }
    bool openRoot(const std::wstring& value, bool create, std::string& reason) {
        active = true; root = value;
        rootHandle.value = CreateFileW(root.c_str(), READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
        FILE_ATTRIBUTE_TAG_INFO info{};
        if (rootHandle.value == INVALID_HANDLE_VALUE || !GetFileInformationByHandleEx(rootHandle.value, FileAttributeTagInfo, &info, sizeof(info)) ||
            !(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) || (info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) { reason = "LABEL_OPEN"; return false; }
        if (!quizsIsolation::locate(rootHandle.value, location, create)) { reason = "ISOLATION_STATE"; blocked = true; return false; }
        return true;
    }
    bool begin(const std::wstring& value, std::string& reason) {
        if (!openRoot(value, true, reason)) return false;
        if (!quizsIsolation::available(rootHandle.value, reason, &location)) { blocked = true; return false; }
        journal.value = CreateFileW(location.journal.c_str(), GENERIC_READ | GENERIC_WRITE | DELETE, FILE_SHARE_READ,
            nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH, nullptr);
        if (journal.value == INVALID_HANDLE_VALUE) { reason = "ISOLATION_UNRESTORED"; blocked = true; return false; }
        PACL dacl = nullptr;
        // LABEL_SECURITY_INFORMATION reads only the mandatory label, without the privilege needed for a full SACL.
        if (GetSecurityInfo(rootHandle.value, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
                nullptr, nullptr, &dacl, nullptr, &snapshot) != ERROR_SUCCESS || !snapshot) { reason = "LABEL_SNAPSHOT"; return false; }
        const DWORD size = GetSecurityDescriptorLength(snapshot);
        const std::array<DWORD, 3> header{0x51494c31, 1, size};
        DWORD count = 0;
        if (!WriteFile(journal.value, header.data(), sizeof(header), &count, nullptr) || count != sizeof(header) ||
            !WriteFile(journal.value, snapshot, size, &count, nullptr) || count != size || !FlushFileBuffers(journal.value)) {
            reason = "ISOLATION_SNAPSHOT"; return false;
        }
        Handle token;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token.value)) { reason = "LABEL_TOKEN"; return false; }
        DWORD bytes = 0; GetTokenInformation(token.value, TokenUser, nullptr, 0, &bytes);
        std::vector<unsigned char> user(bytes);
        if (!bytes || !GetTokenInformation(token.value, TokenUser, user.data(), bytes, &bytes)) { reason = "LABEL_TOKEN_USER"; return false; }
        EXPLICIT_ACCESSW access{};
        access.grfAccessPermissions = WRITE_OWNER; access.grfAccessMode = GRANT_ACCESS;
        access.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
        access.Trustee.TrusteeForm = TRUSTEE_IS_SID;
        access.Trustee.ptstrName = reinterpret_cast<LPWSTR>(reinterpret_cast<TOKEN_USER*>(user.data())->User.Sid);
        PACL expanded = nullptr;
        if (SetEntriesInAclW(1, &access, dacl, &expanded) != ERROR_SUCCESS || !expanded) { reason = "LABEL_DACL_BUILD"; return false; }
        auto path = root.wstring();
        changed = true;
        const auto status = SetNamedSecurityInfoW(path.data(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, nullptr, nullptr, expanded, nullptr);
        LocalFree(expanded);
        if (status != ERROR_SUCCESS) { reason = "LABEL_DACL"; return false; }
        PSECURITY_DESCRIPTOR low = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"S:(ML;OICI;NW;;;LW)", SDDL_REVISION_1, &low, nullptr)) { reason = "LABEL_LOW"; return false; }
        BOOL present = FALSE, defaulted = FALSE; PACL label = nullptr;
        const bool got = GetSecurityDescriptorSacl(low, &present, &label, &defaulted) && present && label;
        const auto applied = got ? SetNamedSecurityInfoW(path.data(), SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, nullptr, nullptr, nullptr, label) : ERROR_INVALID_SECURITY_DESCR;
        LocalFree(low);
        if (applied != ERROR_SUCCESS) { reason = "LABEL_APPLY"; return false; }
        return true;
    }
    bool recover(const std::wstring& value, std::string& reason) {
        if (!openRoot(value, false, reason)) return false;
        journal.value = CreateFileW(location.journal.c_str(), GENERIC_READ | GENERIC_WRITE | DELETE, 0,
            nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (journal.value == INVALID_HANDLE_VALUE) {
            if ((GetLastError() == ERROR_FILE_NOT_FOUND || GetLastError() == ERROR_PATH_NOT_FOUND) && quizsIsolation::mediumOrHigher(rootHandle.value)) { journal.value = nullptr; return true; }
            reason = "ISOLATION_UNRESTORED"; blocked = true; return false;
        }
        blocked = true;
        std::array<DWORD, 3> header{}; DWORD count = 0; LARGE_INTEGER size{};
        if (!ReadFile(journal.value, header.data(), sizeof(header), &count, nullptr) || count != sizeof(header) ||
            header[0] != 0x51494c31 || header[1] != 1 || header[2] < SECURITY_DESCRIPTOR_MIN_LENGTH || header[2] > 1024 * 1024 ||
            !GetFileSizeEx(journal.value, &size) || size.QuadPart != static_cast<LONGLONG>(sizeof(header) + header[2])) { reason = "ISOLATION_SNAPSHOT"; return false; }
        snapshot = LocalAlloc(LPTR, header[2]);
        if (!snapshot || !ReadFile(journal.value, snapshot, header[2], &count, nullptr) || count != header[2] || !IsValidSecurityDescriptor(snapshot)) {
            reason = "ISOLATION_SNAPSHOT"; return false;
        }
        SECURITY_DESCRIPTOR_CONTROL flags{}; DWORD revision = 0;
        if (!GetSecurityDescriptorControl(snapshot, &flags, &revision) || !(flags & SE_SELF_RELATIVE)) { reason = "ISOLATION_SNAPSHOT"; return false; }
        recoveryJob.value = OpenJobObjectW(JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE | SYNCHRONIZE, FALSE, location.jobName.c_str());
        if (!recoveryJob.value && GetLastError() != ERROR_FILE_NOT_FOUND) { reason = "JOB_RECOVERY"; return false; }
        job = recoveryJob.value; changed = true; blocked = false;
        return true;
    }
    bool matchesSnapshot() {
        PACL dacl = nullptr, label = nullptr; BOOL present = FALSE, defaulted = FALSE;
        SECURITY_DESCRIPTOR_CONTROL flags{}; DWORD revision = 0;
        if (!snapshot || !GetSecurityDescriptorDacl(snapshot, &present, &dacl, &defaulted) ||
            !GetSecurityDescriptorSacl(snapshot, &present, &label, &defaulted) || !GetSecurityDescriptorControl(snapshot, &flags, &revision)) return false;
        PSECURITY_DESCRIPTOR observed = nullptr; PACL observedDacl = nullptr, observedLabel = nullptr;
        if (GetSecurityInfo(rootHandle.value, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
                nullptr, nullptr, &observedDacl, &observedLabel, &observed) != ERROR_SUCCESS) return false;
        SECURITY_DESCRIPTOR_CONTROL observedFlags{};
        const bool matches = GetSecurityDescriptorControl(observed, &observedFlags, &revision) &&
            (flags & SE_DACL_PROTECTED) == (observedFlags & SE_DACL_PROTECTED) &&
            quizsIsolation::equalAcl(dacl, observedDacl) && quizsIsolation::equalAcl(label, observedLabel);
        LocalFree(observed);
        return matches;
    }
    bool restore() {
        if (!changed || matchesSnapshot()) return true;
        PACL dacl = nullptr, label = nullptr; BOOL present = FALSE, defaulted = FALSE;
        SECURITY_DESCRIPTOR_CONTROL flags{}; DWORD revision = 0;
        if (!snapshot || !GetSecurityDescriptorDacl(snapshot, &present, &dacl, &defaulted) ||
            !GetSecurityDescriptorSacl(snapshot, &present, &label, &defaulted) || !GetSecurityDescriptorControl(snapshot, &flags, &revision)) return false;
        auto path = root.wstring();
        // WRITE_OWNER comes from the temporary DACL, so the label must be restored first.
        if (SetNamedSecurityInfoW(path.data(), SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, nullptr, nullptr, nullptr, label) != ERROR_SUCCESS) return false;
        const auto protection = flags & SE_DACL_PROTECTED ? PROTECTED_DACL_SECURITY_INFORMATION : UNPROTECTED_DACL_SECURITY_INFORMATION;
        if (SetNamedSecurityInfoW(path.data(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | protection, nullptr, nullptr, dacl, nullptr) != ERROR_SUCCESS) return false;
#ifdef QUIZS_TEST_RESTORE_MISMATCH
        PSECURITY_DESCRIPTOR wrong = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"S:(ML;OICI;NW;;;LW)", SDDL_REVISION_1, &wrong, nullptr)) return false;
        PACL wrongLabel = nullptr;
        GetSecurityDescriptorSacl(wrong, &present, &wrongLabel, &defaulted);
        SetNamedSecurityInfoW(path.data(), SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, nullptr, nullptr, nullptr, wrongLabel);
        LocalFree(wrong);
#endif
        return matchesSnapshot();
    }
    bool finish() {
        finished = true;
        const bool ok = !blocked && quizsIsolation::drained(job) && restore();
        const bool haveJournal = journal.value && journal.value != INVALID_HANDLE_VALUE;
        std::string marker;
        if (ok && haveJournal) {
            const auto path = location.journal.u8string();
            const std::vector<unsigned char> bytes(path.begin(), path.end());
            marker = ",\"snapshot_path_base64\":\"" + base64(bytes) + "\"";
            // Release the handle, not the marker. Only the caller that observes restoration may
            // remove the durable refusal; caller death before deletion leaves the root blocked.
            CloseHandle(journal.value); journal.value = nullptr;
        }
        line(std::string("{\"type\":\"isolation\",\"state\":\"") + (ok ? "restored" : "isolation_unrestored") + "\"" + marker + "}");
        return ok;
    }
};
struct LowIntegrityToken {
    HANDLE value = nullptr;
    ~LowIntegrityToken() { if (value) CloseHandle(value); }
    bool create(std::string& reason) {
        HANDLE source = nullptr;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_DUPLICATE | TOKEN_QUERY |
                TOKEN_ADJUST_DEFAULT | TOKEN_ASSIGN_PRIMARY, &source)) { reason = "TOKEN_OPEN"; return false; }
        const bool duplicated = CreateRestrictedToken(source, DISABLE_MAX_PRIVILEGE | LUA_TOKEN,
            0, nullptr, 0, nullptr, 0, nullptr, &value) != FALSE;
        CloseHandle(source);
        if (!duplicated) { reason = "TOKEN_DUPLICATE"; return false; }
        SID_IDENTIFIER_AUTHORITY authority = SECURITY_MANDATORY_LABEL_AUTHORITY;
        PSID sid = nullptr;
        if (!AllocateAndInitializeSid(&authority, 1, SECURITY_MANDATORY_LOW_RID,
                0, 0, 0, 0, 0, 0, 0, &sid)) { reason = "TOKEN_SID"; return false; }
        TOKEN_MANDATORY_LABEL label{};
        label.Label.Sid = sid;
        label.Label.Attributes = SE_GROUP_INTEGRITY | SE_GROUP_INTEGRITY_ENABLED;
        const bool adjusted = SetTokenInformation(value, TokenIntegrityLevel, &label,
            sizeof(label) + GetLengthSid(sid)) != FALSE;
        FreeSid(sid);
        if (!adjusted) { reason = "TOKEN_LOW_IL"; return false; }
        return true;
    }
};
int fail(const char* reason, bool started) {
    line(std::string("{\"type\":\"error\",\"reason\":\"") + reason + "\",\"started\":" + (started ? "true" : "false") + "}"); return 7;
}
#ifdef QUIZS_TEST_PAUSE_BEFORE_ADMISSION
// Test-only builds stop at an exact admission point so a host can kill the runner there; the production
// target never compiles this define, and the wait ends only when the process is terminated.
void testBarrier(const std::string& payload) {
    line(payload);
    WaitForSingleObject(GetCurrentProcess(), INFINITE);
}
#endif
bool decimal(const std::wstring& text, unsigned long long maximum, unsigned long long& value) {
    if (text.empty()) return false;
    value = 0;
    for (const auto ch : text) {
        if (ch < L'0' || ch > L'9' || value > (maximum - (ch - L'0')) / 10) return false;
        value = value * 10 + static_cast<unsigned long long>(ch - L'0');
    }
    return value != 0;
}
bool basisText(const std::wstring& text) {
    if (text.empty() || text.size() > 128) return false;
    for (const auto ch : text) {
        if (!((ch >= L'a' && ch <= L'z') || (ch >= L'A' && ch <= L'Z') ||
              (ch >= L'0' && ch <= L'9') || ch == L'.' || ch == L'_' ||
              ch == L':' || ch == L'/' || ch == L'=' || ch == L',' || ch == L'+' || ch == L'-')) return false;
    }
    return true;
}
bool hasArgument(int argc, wchar_t** argv, const std::wstring& name) {
    for (int i = 1; i < argc; ++i) if (argv[i] == name) return true;
    return false;
}
std::wstring stripTrailingSlash(std::wstring path) {
    while (path.size() > 1 && path.back() == L'\\') {
        if (path.size() == 3 && path[1] == L':') break;
        if (path.size() == 7 && path.rfind(L"\\\\?\\", 0) == 0 && path[5] == L':') break;
        path.pop_back();
    }
    return path;
}
bool hasGitComponent(const std::filesystem::path& path) {
    for (const auto& part : path) {
        if (_wcsicmp(part.c_str(), L".git") == 0) return true;
    }
    return false;
}
bool validateWritableRoot(const std::wstring& writableRoot, std::string& reason) {
    if (writableRoot.empty()) { reason = "ARGUMENTS"; return false; }
    Handle rootHandle(CreateFileW(writableRoot.c_str(), FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    FILE_ATTRIBUTE_TAG_INFO info{};
    if (rootHandle.value == INVALID_HANDLE_VALUE ||
        !GetFileInformationByHandleEx(rootHandle.value, FileAttributeTagInfo, &info, sizeof(info)) ||
        !(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
        reason = "LABEL_OPEN";
        return false;
    }
    const auto resolvedRoot = stripTrailingSlash(quizsIsolation::finalPath(rootHandle.value));
    if (resolvedRoot.empty()) { reason = "LABEL_OPEN"; return false; }
    const std::filesystem::path rootPath(resolvedRoot);
    if (hasGitComponent(rootPath)) { reason = "GIT_ROOT_FORBIDDEN"; return false; }
    const auto gitEntry = rootPath / L".git";
    if (GetFileAttributesW(gitEntry.c_str()) != INVALID_FILE_ATTRIBUTES) {
        reason = "GIT_ROOT_FORBIDDEN";
        return false;
    }
    const DWORD gitErr = GetLastError();
    if (gitErr != ERROR_FILE_NOT_FOUND && gitErr != ERROR_PATH_NOT_FOUND) {
        reason = "GIT_ROOT_FORBIDDEN";
        return false;
    }
    return true;
}
bool validateCwdDirectory(const std::wstring& cwd, std::string& reason) {
    if (cwd.empty()) { reason = "ARGUMENTS"; return false; }
    Handle cwdHandle(CreateFileW(cwd.c_str(), FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    FILE_ATTRIBUTE_TAG_INFO info{};
    if (cwdHandle.value == INVALID_HANDLE_VALUE ||
        !GetFileInformationByHandleEx(cwdHandle.value, FileAttributeTagInfo, &info, sizeof(info)) ||
        !(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
        reason = "CWD_INVALID";
        return false;
    }
    const auto resolvedCwd = stripTrailingSlash(quizsIsolation::finalPath(cwdHandle.value));
    if (resolvedCwd.empty()) { reason = "CWD_INVALID"; return false; }
    return true;
}
// Job-only mode (D9 / Line B): the caller builds the whole whitelisted environment from nothing
// (the claude carrier does); the runner passes it through verbatim after a shape check and adds
// nothing. No Low IL, no label or DACL changes to the work root, and stdin is forwarded so the
// delegated program can read its prompt.
std::vector<wchar_t> callerEnvironment(const std::vector<std::wstring>& requested) {
    if (requested.empty()) return {};
    auto entries = requested;
    for (const auto& entry : entries) {
        const auto equals = entry.find(L'=');
        if (equals == std::wstring::npos || equals == 0) return {};
    }
    std::sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; });
    std::vector<wchar_t> block;
    for (const auto& entry : entries) { block.insert(block.end(), entry.begin(), entry.end()); block.push_back(0); }
    block.push_back(0);
    return block;
}
}

int wmain(int argc, wchar_t** argv) {
    const auto application = argumentValue(argc, argv, L"--application"), cwd = argumentValue(argc, argv, L"--cwd"),
        writableRootArg = argumentValue(argc, argv, L"--writable-root"), commandLine = argumentValue(argc, argv, L"--command-line");
    const bool hasWritableRootFlag = hasArgument(argc, argv, L"--writable-root");
    if (hasWritableRootFlag && writableRootArg.empty()) return fail("ARGUMENTS", false);
    const auto writableRoot = hasWritableRootFlag ? writableRootArg : cwd;
    if (hasArgument(argc, argv, L"--isolation-status")) {
        if (writableRoot.empty()) return fail("ARGUMENTS", false);
        Handle root(CreateFileW(writableRoot.c_str(), READ_CONTROL | FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
            nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
        quizsIsolation::Location location; std::string reason;
        if (root.value == INVALID_HANDLE_VALUE || !quizsIsolation::locate(root.value, location, false)) return fail("ISOLATION_STATE", false);
        const bool safe = quizsIsolation::available(root.value, reason, &location);
        const auto path = location.journal.u8string();
        const std::vector<unsigned char> bytes(path.begin(), path.end());
        line(std::string("{\"type\":\"isolation\",\"state\":\"") + (safe ? "restored" : "isolation_unrestored") +
            "\",\"snapshot_path_base64\":\"" + base64(bytes) + "\"}");
        return safe ? 0 : 7;
    }
    if (hasArgument(argc, argv, L"--repair-isolation")) {
        if (writableRoot.empty()) return fail("ARGUMENTS", false);
        LowIntegrityScope recovery; std::string reason;
        if (!recovery.recover(writableRoot, reason)) return fail(reason.c_str(), false);
        return recovery.finish() ? 0 : 7;
    }
    const auto deadlineText = argumentValue(argc, argv, L"--deadline-ms");
    const auto timeout = deadlineText.empty() ? 0ULL : _wcstoui64(deadlineText.c_str(), nullptr, 10);
    const auto until = GetTickCount64() + timeout;
    const auto processLimitText = argumentValue(argc, argv, L"--job-active-process-limit");
    const auto memoryLimitText = argumentValue(argc, argv, L"--job-memory-limit-bytes");
    const auto limitsBasis = argumentValue(argc, argv, L"--job-limits-basis");
    const auto diskSoftLimitText = argumentValue(argc, argv, L"--job-disk-soft-limit-bytes");
    const auto diskReserveText = argumentValue(argc, argv, L"--job-disk-reserve-bytes");
    unsigned long long processLimit = 0, memoryLimit = 0;
    unsigned long long diskSoftLimit = 0, diskReserve = 0;
    if (application.empty() || cwd.empty() || writableRoot.empty() || commandLine.empty() ||
        !decimal(processLimitText, std::numeric_limits<DWORD>::max(), processLimit) ||
        !decimal(memoryLimitText, std::numeric_limits<SIZE_T>::max(), memoryLimit) ||
        (!diskSoftLimitText.empty() && !decimal(diskSoftLimitText, std::numeric_limits<unsigned long long>::max(), diskSoftLimit)) ||
        (!diskReserveText.empty() && !decimal(diskReserveText, std::numeric_limits<unsigned long long>::max(), diskReserve)) ||
        (diskSoftLimitText.empty() != diskReserveText.empty()) ||
        !basisText(limitsBasis)) return fail("ARGUMENTS", false);
    std::string rootReason;
    if (!validateWritableRoot(writableRoot, rootReason)) return fail(rootReason.c_str(), false);
    if (hasWritableRootFlag && !validateCwdDirectory(cwd, rootReason)) return fail(rootReason.c_str(), false);
    std::vector<std::wstring> requested; for (int i = 1; i + 1 < argc; ++i) if (argv[i] == std::wstring(L"--env")) requested.push_back(argv[++i]);
    const bool jobOnly = hasArgument(argc, argv, L"--job-only");
    Job job;
    ControlChannel control; control.enabled = !jobOnly && hasArgument(argc, argv, L"--control-stdin");
    LowIntegrityScope lowScope; std::string lowReason;
    LowIntegrityToken lowToken;
    if (!jobOnly) {
        if (!lowScope.begin(writableRoot, lowReason)) return fail(lowReason.c_str(), false);
        if (!lowToken.create(lowReason)) return fail(lowReason.c_str(), false);
    } else {
        Handle root(CreateFileW(writableRoot.c_str(), READ_CONTROL | FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
            nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
        if (root.value == INVALID_HANDLE_VALUE || !quizsIsolation::available(root.value, lowReason)) {
            line("{\"type\":\"isolation\",\"state\":\"isolation_unrestored\"}");
            return fail("ISOLATION_UNRESTORED", false);
        }
    }
    std::filesystem::path temp;
    std::vector<wchar_t> env;
    if (jobOnly) {
        env = callerEnvironment(requested);
        if (env.empty()) return fail("ENVIRONMENT", false);
    } else {
        temp = controlledTemp(); if (temp.empty()) return fail("TEMP_ROOT", false);
        env = environment(requested, application, temp); if (env.empty()) return fail("ENVIRONMENT", false);
    }
    std::string basis; basis.reserve(limitsBasis.size()); for (const auto ch : limitsBasis) basis.push_back(static_cast<char>(ch));
    line(std::string("{\"type\":\"domain\",\"state\":\"prepare\",\"isolation\":\"") + (jobOnly ? "job_only" : "low_il") +
        "\",\"active_process_limit\":" + std::to_string(processLimit) + ",\"job_memory_limit_bytes\":" + std::to_string(memoryLimit) +
        ",\"limits_basis\":\"" + basis + "\"" +
        (jobOnly ? std::string{} : ",\"label_snapshot\":\"exact_durable\"") + "}");
    job.value = CreateJobObjectW(nullptr, jobOnly ? nullptr : lowScope.location.jobName.c_str());
    if (!job.value) return fail("JOB_CREATE", false);
    lowScope.job = job.value;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION | JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_JOB_MEMORY;
    limits.BasicLimitInformation.ActiveProcessLimit = static_cast<DWORD>(processLimit); limits.JobMemoryLimit = static_cast<SIZE_T>(memoryLimit);
    if (!SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) return fail("JOB_CONFIGURE", false);
    const bool diskConfigured = !diskSoftLimitText.empty();
    ULARGE_INTEGER initialFreeBytes{};
    if (diskConfigured && !GetDiskFreeSpaceExW(writableRoot.c_str(), &initialFreeBytes, nullptr, nullptr)) return fail("DISK_SAMPLE", false);
    SECURITY_ATTRIBUTES inheritedAttributes{sizeof(inheritedAttributes), nullptr, TRUE};
    HANDLE inputSource = nullptr;
    if (jobOnly) {
        // The delegated program reads its prompt from stdin: forward the runner's own stdin.
        const HANDLE source = GetStdHandle(STD_INPUT_HANDLE);
        if (!source || source == INVALID_HANDLE_VALUE ||
            !DuplicateHandle(GetCurrentProcess(), source, GetCurrentProcess(), &inputSource, 0, TRUE, DUPLICATE_SAME_ACCESS)) return fail("STDIN_DUPLICATE", false);
    } else {
        inputSource = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inheritedAttributes, OPEN_EXISTING, 0, nullptr);
        if (inputSource == INVALID_HANDLE_VALUE) return fail("PIPE_CREATE", false);
    }
    Handle childInput(inputSource);
    Handle childOutputRead, childOutputWrite, childErrorRead, childErrorWrite;
    if (!CreatePipe(&childOutputRead.value, &childOutputWrite.value, &inheritedAttributes, 0) || !CreatePipe(&childErrorRead.value, &childErrorWrite.value, &inheritedAttributes, 0)) return fail("PIPE_CREATE", false);
    if (!SetHandleInformation(childOutputRead.value, HANDLE_FLAG_INHERIT, 0) ||
        !SetHandleInformation(childErrorRead.value, HANDLE_FLAG_INHERIT, 0)) return fail("PIPE_INHERIT", false);
    std::array<HANDLE, 3> inherited{childInput.value, childOutputWrite.value, childErrorWrite.value};
    SIZE_T attributeBytes = 0; InitializeProcThreadAttributeList(nullptr, 2, 0, &attributeBytes); if (!attributeBytes) return fail("ATTRIBUTE_SIZE", false);
    std::vector<unsigned char> attributeStorage(attributeBytes); auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributeStorage.data());
    if (!InitializeProcThreadAttributeList(attributes, 2, 0, &attributeBytes)) return fail("ATTRIBUTE_INIT", false);
    struct Cleanup { LPPROC_THREAD_ATTRIBUTE_LIST list; ~Cleanup() { DeleteProcThreadAttributeList(list); } } cleanup{attributes};
    if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited.data(), sizeof(inherited), nullptr, nullptr)) return fail("HANDLE_LIST", false);
    if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job.value, sizeof(job.value), nullptr, nullptr)) return fail("JOB_LIST", false);
    STARTUPINFOEXW startup{}; startup.StartupInfo.cb = sizeof(startup); startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = childInput.value; startup.StartupInfo.hStdOutput = childOutputWrite.value; startup.StartupInfo.hStdError = childErrorWrite.value; startup.lpAttributeList = attributes;
    std::vector<wchar_t> mutableCommand(commandLine.begin(), commandLine.end()); mutableCommand.push_back(0); PROCESS_INFORMATION processInfo{};
#ifdef QUIZS_TEST_PAUSE_BEFORE_ADMISSION
    const auto barrier = argumentValue(argc, argv, L"--test-barrier");
    if (barrier == L"pre_create")
        testBarrier(std::string("{\"type\":\"test_barrier\",\"stage\":\"pre_create\",\"pid\":") + std::to_string(GetCurrentProcessId()) + "}");
#endif
    auto ended = control.poll();
    if (ended.empty() && timeout && GetTickCount64() >= until) ended = "deadline";
    if (!ended.empty()) {
        if (!jobOnly && !lowScope.finish()) return fail("ISOLATION_UNRESTORED", false);
        line(std::string("{\"type\":\"exit\",\"code\":null,\"ended\":\"") + ended + "\"}");
        return 0;
    }
    ended = "exited";
    const BOOL created = jobOnly
        ? CreateProcessW(application.c_str(), mutableCommand.data(), nullptr, nullptr, TRUE,
            CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW,
            env.data(), cwd.c_str(), &startup.StartupInfo, &processInfo)
        : CreateProcessAsUserW(lowToken.value, application.c_str(), mutableCommand.data(), nullptr, nullptr, TRUE,
            CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW,
            env.data(), cwd.c_str(), &startup.StartupInfo, &processInfo);
    if (!created) return fail("PROCESS_CREATE", false);
    Handle process(processInfo.hProcess), thread(processInfo.hThread); line("{\"type\":\"started\"}");
    BOOL member = FALSE; if (!IsProcessInJob(process.value, job.value, &member) || !member) { TerminateProcess(process.value, 7); return fail("JOB_ASSIGN", true); }
#ifdef QUIZS_TEST_PAUSE_BEFORE_ADMISSION
    // The child exists suspended and Job membership is verified, but it has not been resumed yet.
    if (barrier == L"post_create")
        testBarrier(std::string("{\"type\":\"test_barrier\",\"stage\":\"post_create\",\"pid\":") + std::to_string(GetCurrentProcessId()) +
            ",\"child_pid\":" + std::to_string(GetProcessId(process.value)) + "}");
#endif
    if (ResumeThread(thread.value) == static_cast<DWORD>(-1)) { TerminateProcess(process.value, 7); return fail("PROCESS_RESUME", true); }
    line("{\"type\":\"domain\",\"state\":\"running\"}");
    std::thread stdoutReader(readPipe, childOutputRead.value, "stdout"), stderrReader(readPipe, childErrorRead.value, "stderr");
    bool cleanupOk = true;
    DWORD terminateCode = 0;
    for (;;) {
        const auto request = control.poll();
        if (!request.empty()) { ended = request; terminateCode = 5; break; }
        const auto wait = WaitForSingleObject(process.value, 50);
        if (wait == WAIT_OBJECT_0) {
            // The root can exit while a descendant still owns an inherited pipe
            // handle. End the Job before joining readers so normal completion
            // cannot wait for that descendant or the deadline.
            break;
        }
        if (wait != WAIT_TIMEOUT) { terminateCode = 7; cleanupOk = false; break; }
        if (timeout && GetTickCount64() >= until) { ended = "deadline"; terminateCode = 5; break; }
        if (diskConfigured) {
            ULARGE_INTEGER freeBytes{};
            if (!GetDiskFreeSpaceExW(writableRoot.c_str(), &freeBytes, nullptr, nullptr)) { terminateCode = 7; cleanupOk = false; break; }
            const auto initialFree = initialFreeBytes.QuadPart;
            const auto free = freeBytes.QuadPart;
            const auto consumed = initialFree > free ? initialFree - free : 0;
            if (free <= diskReserve || consumed >= diskSoftLimit) {
                line("{\"type\":\"domain\",\"state\":\"disk_limit\"}");
                terminateCode = 6;
                break;
            }
        }
    }
    line("{\"type\":\"domain\",\"state\":\"draining\"}");
    // B-03 job-accounting-independent: the runner publishes its private Job's own accounting at
    // drain time (before teardown) so an outside observer can cross-check the PID set without any
    // shared handle. Query failures are reported, never silently skipped.
    {
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
        if (!QueryInformationJobObject(job.value, JobObjectBasicAccountingInformation, &accounting, sizeof(accounting), nullptr)) {
            line(std::string("{\"type\":\"job_accounting\",\"state\":\"query_failed\",\"error\":") + std::to_string(GetLastError()) + "}");
        } else {
            std::vector<unsigned char> list(sizeof(JOBOBJECT_BASIC_PROCESS_ID_LIST) + 63 * sizeof(ULONG_PTR));
            for (;;) {
                const auto ids = reinterpret_cast<PJOBOBJECT_BASIC_PROCESS_ID_LIST>(list.data());
                if (QueryInformationJobObject(job.value, JobObjectBasicProcessIdList, ids, static_cast<DWORD>(list.size()), nullptr)) {
                    std::string pids;
                    for (DWORD i = 0; i < ids->NumberOfProcessIdsInList; ++i)
                        pids += (i ? "," : "") + std::to_string(ids->ProcessIdList[i]);
                    line(std::string("{\"type\":\"job_accounting\",\"state\":\"ok\",\"active_processes\":")
                        + std::to_string(accounting.ActiveProcesses) + ",\"total_processes\":"
                        + std::to_string(accounting.TotalProcesses) + ",\"terminated_processes\":"
                        + std::to_string(accounting.TotalTerminatedProcesses) + ",\"pids\":[" + pids + "]}");
                    break;
                }
                if (GetLastError() != ERROR_MORE_DATA || list.size() >= (1u << 20)) {
                    line(std::string("{\"type\":\"job_accounting\",\"state\":\"pid_list_failed\",\"error\":")
                        + std::to_string(GetLastError()) + ",\"active_processes\":" + std::to_string(accounting.ActiveProcesses)
                        + ",\"total_processes\":" + std::to_string(accounting.TotalProcesses) + "}");
                    break;
                }
                list.resize(list.size() * 2);
            }
        }
    }
    if (!TerminateJobObject(job.value, terminateCode)) cleanupOk = false;
    if (WaitForSingleObject(job.value, 2000) != WAIT_OBJECT_0) cleanupOk = false;
    if (WaitForSingleObject(process.value, 2000) != WAIT_OBJECT_0) cleanupOk = false;
    DWORD exitCode = 7; if (!GetExitCodeProcess(process.value, &exitCode)) cleanupOk = false;
    const bool outputClosed = CloseHandle(childOutputWrite.value) != FALSE; childOutputWrite.value = nullptr;
    const bool errorClosed = CloseHandle(childErrorWrite.value) != FALSE; childErrorWrite.value = nullptr;
    cleanupOk = cleanupOk && outputClosed && errorClosed;
    stdoutReader.join(); stderrReader.join();
    if (!cleanupOk) { line("{\"type\":\"domain\",\"state\":\"isolated_failure\"}"); return fail("JOB_CLEANUP", true); }
    if (!jobOnly) {
        line("{\"type\":\"domain\",\"state\":\"restoring\"}");
#ifdef QUIZS_TEST_STALL_RESTORE
        WaitForSingleObject(GetCurrentProcess(), INFINITE);
#endif
        if (!lowScope.finish()) return fail("ISOLATION_UNRESTORED", true);
        // The per-run scratch root dies with the run; residue is only possible when the runner itself
        // is killed, so a failed removal is reported but does not fail the completed execution.
        std::error_code tempError;
        std::filesystem::remove_all(temp, tempError);
        const bool tempRemoved = !tempError && !std::filesystem::exists(temp);
        line(std::string("{\"type\":\"domain\",\"state\":\"temp_cleanup\",\"removed\":") + (tempRemoved ? "true" : "false") + "}");
    }
    line("{\"type\":\"domain\",\"state\":\"complete\"}");
    line(std::string("{\"type\":\"exit\",\"code\":") + std::to_string(exitCode) + ",\"ended\":\"" + ended + "\"}"); return 0;
}
