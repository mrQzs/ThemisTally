// worktree-fs: handle-level live-worktree file backend (design §3.1–3.2, E-14, E-15, B-04, Q3-30).
//
// Every model-supplied path is resolved one component at a time with NtCreateFile relative to an
// already-verified parent handle (RootDirectory + FILE_OPEN_REPARSE_POINT): the object that is
// checked is the object that is used, and no step re-resolves a string path. Reparse points, hard
// links, 8.3 short-name aliases and the E-14 string forms are rejected. Publishing is an exclusive
// temp file in the same directory, digest-verified after write and flush, then renamed over the
// target through the parent directory handle; any failed step marks the temp for deletion, so a
// failed operation publishes nothing (B-04). Durability under power loss is registered as untested.
//
// Protocol: one JSON line on stdout. Blob arguments (write content, edit old/new text) travel as
// base64 lines on stdin (write: exactly one line; edit: exactly two) because Windows command lines
// are length-limited. Exit codes: 0 ok, 2 USAGE, 4 TOOL_ERROR/PROVIDER_FORMAT, 6 POLICY.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winternl.h>
#include <bcrypt.h>
#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <functional>
#include <regex>
#include <string>
#include <vector>
#include "worktree-isolation.hpp"

namespace {

constexpr ULONG ST_OK = 0;
constexpr ULONG ST_NAME_NOT_FOUND = 0xC0000034UL;
constexpr ULONG ST_PATH_NOT_FOUND = 0xC000003AUL;
constexpr ULONG ST_NAME_COLLISION = 0xC0000035UL;
constexpr ULONG ST_NOT_A_DIRECTORY = 0xC0000103UL;
constexpr ULONG ST_FILE_IS_A_DIRECTORY = 0xC00000BAUL;
constexpr ULONG ST_NO_MORE_FILES = 0x80000006UL;
constexpr auto FileBothDirectoryInfoClass = static_cast<FILE_INFORMATION_CLASS>(3);
constexpr auto FileAttributeTagInfoClass = static_cast<FILE_INFORMATION_CLASS>(9);
constexpr auto FileRenameInfoClass = static_cast<FILE_INFORMATION_CLASS>(10);
constexpr auto FileDispositionInfoClass = static_cast<FILE_INFORMATION_CLASS>(13);
constexpr ULONG OPT_DIRECTORY_FILE = 0x00000001UL;
constexpr ULONG OPT_SYNCHRONOUS_IO_ALERT = 0x00000010UL;
constexpr ULONG OPT_NON_DIRECTORY_FILE = 0x00000040UL;
constexpr ULONG OPT_OPEN_REPARSE_POINT = 0x00200000UL;
constexpr ULONG DISP_OPEN = 1;
constexpr ULONG DISP_CREATE = 2;
constexpr ULONG DISP_OPEN_IF = 3;
constexpr ULONG ATTR_CASE_INSENSITIVE = 0x00000040UL;
constexpr ACCESS_MASK DIRECTORY_ACCESS = FILE_LIST_DIRECTORY | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY | FILE_READ_ATTRIBUTES | FILE_READ_EA;
constexpr ACCESS_MASK FILE_READ_ACCESS = FILE_READ_DATA | FILE_READ_ATTRIBUTES | FILE_READ_EA;
constexpr ACCESS_MASK TEMP_WRITE_ACCESS = FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_READ_DATA | FILE_WRITE_ATTRIBUTES | FILE_READ_ATTRIBUTES | DELETE;
constexpr unsigned long long MAX_FILE_BYTES = 8ull * 1024ull * 1024ull;
constexpr size_t MAX_TREE_ENTRIES = 1000000;
constexpr int MAX_TREE_DEPTH = 64;
constexpr size_t MATCH_TEXT_BYTES = 8192;
constexpr size_t CONTEXT_TEXT_BYTES = 2048;
// Documented stdout bounds consumed by the TS wrapper backstop: grep stops serializing matches
// at 1 MiB; find skips relative paths longer than the 1024-byte tool-argument maximum.
constexpr size_t GREP_MAX_OUTPUT_BYTES = 1024 * 1024;
constexpr size_t MAX_LISTED_PATH_BYTES = 1024;

extern "C" NTSTATUS NTAPI NtQueryDirectoryFile(HANDLE fileHandle, HANDLE event, PIO_APC_ROUTINE apcRoutine,
    PVOID apcContext, PIO_STATUS_BLOCK ioStatusBlock, PVOID fileInformation, ULONG length,
    FILE_INFORMATION_CLASS fileInformationClass, BOOLEAN returnSingleEntry, PUNICODE_STRING fileName, BOOLEAN restartScan);
extern "C" NTSTATUS NTAPI NtSetInformationFile(HANDLE fileHandle, PIO_STATUS_BLOCK ioStatusBlock,
    PVOID fileInformation, ULONG length, FILE_INFORMATION_CLASS fileInformationClass);

struct FILE_BOTH_DIR_ENTRY {
    ULONG NextEntryOffset;
    ULONG FileIndex;
    LARGE_INTEGER CreationTime;
    LARGE_INTEGER LastAccessTime;
    LARGE_INTEGER LastWriteTime;
    LARGE_INTEGER ChangeTime;
    LARGE_INTEGER EndOfFile;
    LARGE_INTEGER AllocationSize;
    ULONG FileAttributes;
    ULONG FileNameLength;
    ULONG EaSize;
    CCHAR ShortNameLength;
    WCHAR ShortName[12];
    WCHAR FileName[1];
};

struct Handle {
    HANDLE value{};
    explicit Handle(HANDLE handle = nullptr) : value(handle) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    Handle(Handle&& other) noexcept : value(other.value) { other.value = nullptr; }
    Handle& operator=(Handle&& other) noexcept {
        if (this != &other) { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); value = other.value; other.value = nullptr; }
        return *this;
    }
};

void output(const std::string& text) {
    DWORD written{};
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), text.data(), static_cast<DWORD>(text.size()), &written, nullptr);
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "\n", 1, &written, nullptr);
}
std::string escape(const std::string& text) {
    std::string out; out.reserve(text.size() + 8);
    for (const unsigned char c : text) {
        if (c == '"' || c == '\\') { out.push_back('\\'); out.push_back(static_cast<char>(c)); }
        else if (c == '\n') out += "\\n";
        else if (c == '\r') out += "\\r";
        else if (c == '\t') out += "\\t";
        else if (c < 0x20) { char buffer[8]{}; sprintf_s(buffer, "\\u%04x", c); out += buffer; }
        else out.push_back(static_cast<char>(c));
    }
    return out;
}
std::string jsonString(const std::string& text) { return "\"" + escape(text) + "\""; }
std::string utf8(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    if (size <= 0) return {};
    std::string out(static_cast<size_t>(size), '\0');
    if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), out.data(), size, nullptr, nullptr)) return {};
    return out;
}
std::string hex(ULONG value) { char buffer[16]{}; sprintf_s(buffer, "%08lx", value); return buffer; }
std::string b64(const std::vector<unsigned char>& input) {
    static constexpr char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out; out.reserve((input.size() + 2) / 3 * 4);
    for (size_t i = 0; i < input.size(); i += 3) {
        const unsigned int a = input[i], b = i + 1 < input.size() ? input[i + 1] : 0, c = i + 2 < input.size() ? input[i + 2] : 0;
        out.push_back(table[a >> 2]); out.push_back(table[((a & 3) << 4) | (b >> 4)]);
        out.push_back(i + 1 < input.size() ? table[((b & 15) << 2) | (c >> 6)] : '=');
        out.push_back(i + 2 < input.size() ? table[c & 63] : '=');
    }
    return out;
}
bool unb64(const std::string& text, std::vector<unsigned char>& out) {
    static constexpr char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::array<int, 256> map{}; map.fill(-1);
    for (int i = 0; i < 64; i++) map[static_cast<unsigned char>(table[i])] = i;
    out.clear(); int value = 0, bits = -8;
    for (const char c : text) {
        if (c == '=') break;
        const int digit = map[static_cast<unsigned char>(c)];
        if (digit < 0) return false;
        value = (value << 6) | digit; bits += 6;
        if (bits >= 0) { out.push_back(static_cast<unsigned char>((value >> bits) & 255)); bits -= 8; }
    }
    return true;
}
std::string sha256(const std::vector<unsigned char>& bytes) {
    BCRYPT_ALG_HANDLE algorithm{};
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) return {};
    DWORD length = 0, size = 0;
    if (BCryptGetProperty(algorithm, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&length), sizeof(length), &size, 0) != 0) { BCryptCloseAlgorithmProvider(algorithm, 0); return {}; }
    std::vector<unsigned char> object(length);
    BCRYPT_HASH_HANDLE hash{};
    if (BCryptCreateHash(algorithm, &hash, object.data(), length, nullptr, 0, 0) != 0) { BCryptCloseAlgorithmProvider(algorithm, 0); return {}; }
    const bool hashed = bytes.empty() || BCryptHashData(hash, const_cast<PUCHAR>(bytes.data()), static_cast<ULONG>(bytes.size()), 0) == 0;
    std::array<unsigned char, 32> digest{};
    const bool finished = hashed && BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) == 0;
    BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
    if (!finished) return {};
    static constexpr char digits[] = "0123456789abcdef";
    std::string out;
    for (const auto c : digest) { out.push_back(digits[c >> 4]); out.push_back(digits[c & 15]); }
    return out;
}
std::wstring arg(int argc, wchar_t** argv, const wchar_t* name) {
    for (int i = 1; i + 1 < argc; i++) if (argv[i] == std::wstring(name)) return argv[i + 1];
    return {};
}
bool hasFlag(int argc, wchar_t** argv, const wchar_t* name) {
    for (int i = 1; i < argc; i++) if (argv[i] == std::wstring(name)) return true;
    return false;
}
bool intArg(int argc, wchar_t** argv, const wchar_t* name, ULONG fallback, ULONG& out) {
    const auto text = arg(argc, argv, name);
    if (text.empty()) { out = fallback; return true; }
    ULONG value = 0;
    for (const auto ch : text) {
        if (ch < L'0' || ch > L'9' || value > (0xFFFFFFFFUL - static_cast<ULONG>(ch - L'0')) / 10) return false;
        value = value * 10 + static_cast<ULONG>(ch - L'0');
    }
    out = value;
    return true;
}

// E-14 string forms: no traversal or empty segments, no separators, no stream colon (ADS), no
// wildcards, no device names (even with an extension), no trailing dots or spaces (Win32 would
// strip them and silently name a different object).
bool safeSegment(const std::wstring& value) {
    if (value.empty() || value == L"." || value == L"..") return false;
    if (value.back() == L'.' || value.back() == L' ') return false;
    for (const auto ch : value) {
        if (ch == L'\\' || ch == L'/' || ch == L':' || ch == L'"' || ch == L'<' || ch == L'>' ||
            ch == L'|' || ch == L'*' || ch == L'?' || ch < L' ' || ch == L'\x7f') return false;
    }
    static const std::array<std::wstring, 24> reserved = {
        L"CON", L"PRN", L"AUX", L"NUL", L"COM1", L"COM2", L"COM3", L"COM4", L"COM5", L"COM6", L"COM7", L"COM8", L"COM9",
        L"LPT1", L"LPT2", L"LPT3", L"LPT4", L"LPT5", L"LPT6", L"LPT7", L"LPT8", L"LPT9", L"CONIN$", L"CONOUT$"};
    std::wstring stem = value.substr(0, value.find(L'.'));
    for (auto& c : stem) c = static_cast<wchar_t>(towupper(c));
    return std::find(reserved.begin(), reserved.end(), stem) == reserved.end();
}
bool parts(const std::wstring& path, std::vector<std::wstring>& out) {
    if (path.empty() || path.front() == L'\\' || path.front() == L'/') return false;
    size_t start = 0;
    while (start <= path.size()) {
        const auto end = path.find(L'/', start);
        auto part = path.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
        if (!safeSegment(part)) return false;
        out.push_back(part);
        if (end == std::wstring::npos) break;
        start = end + 1;
    }
    return !out.empty();
}

std::string mapStatus(NTSTATUS status) {
    switch (static_cast<ULONG>(status)) {
    case ST_NAME_NOT_FOUND: case ST_PATH_NOT_FOUND: return "NOT_FOUND";
    case ST_NAME_COLLISION: return "EXISTS";
    case ST_NOT_A_DIRECTORY: return "PARENT_NOT_DIRECTORY";
    case ST_FILE_IS_A_DIRECTORY: return "IS_DIRECTORY";
    default: return "OPEN_FAILED_" + hex(static_cast<ULONG>(status));
    }
}

// Opens one component relative to an already-verified directory handle. Reparse points are
// opened, never followed, and then rejected: check and use are the same handle.
bool openChild(HANDLE parent, const std::wstring& name, ACCESS_MASK access, ULONG disposition,
        ULONG createOptions, Handle& out, std::string& reason) {
    std::wstring mutableName = name;
    UNICODE_STRING objectName{};
    objectName.Buffer = mutableName.data();
    objectName.Length = static_cast<USHORT>(mutableName.size() * sizeof(wchar_t));
    objectName.MaximumLength = static_cast<USHORT>(objectName.Length + sizeof(wchar_t));
    OBJECT_ATTRIBUTES attributes{};
    attributes.Length = sizeof(attributes);
    attributes.RootDirectory = parent;
    attributes.ObjectName = &objectName;
    attributes.Attributes = ATTR_CASE_INSENSITIVE;
    IO_STATUS_BLOCK io{};
    HANDLE handle = nullptr;
    const NTSTATUS status = NtCreateFile(&handle, access | SYNCHRONIZE, &attributes, &io, nullptr,
        FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        disposition, createOptions | OPT_SYNCHRONOUS_IO_ALERT | OPT_OPEN_REPARSE_POINT, nullptr, 0);
    if (static_cast<ULONG>(status) != ST_OK) { reason = mapStatus(status); return false; }
    FILE_ATTRIBUTE_TAG_INFO tag{};
    if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, sizeof(tag))) { CloseHandle(handle); reason = "ATTRIBUTES"; return false; }
    if (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) { CloseHandle(handle); reason = "REPARSE_POINT"; return false; }
    out = Handle(handle);
    return true;
}

// The root itself is trusted product configuration (never model input); it is opened once and
// pinned, and it must be a real directory, not a reparse point.
bool openRoot(const std::wstring& rootText, Handle& root, std::string& reason) {
    const HANDLE handle = CreateFileW(rootText.c_str(), static_cast<DWORD>(DIRECTORY_ACCESS | READ_CONTROL),
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (!handle || handle == INVALID_HANDLE_VALUE) { reason = "ROOT_OPEN"; return false; }
    FILE_ATTRIBUTE_TAG_INFO tag{};
    if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, sizeof(tag))) { CloseHandle(handle); reason = "ROOT_OPEN"; return false; }
    if (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) { CloseHandle(handle); reason = "REPARSE_POINT"; return false; }
    if (!(tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY)) { CloseHandle(handle); reason = "ROOT_NOT_DIRECTORY"; return false; }
    root = Handle(handle);
    return true;
}

// Owns the intermediate directory handles of a walk; handle() is the deepest verified directory
// (the root itself when the chain is empty). Handles must stay open while the result is used.
struct DirChain {
    std::vector<Handle> chain;
    HANDLE base = nullptr;
    HANDLE handle() const { return chain.empty() ? base : chain.back().value; }
};
bool walkDirs(HANDLE root, const std::vector<std::wstring>& components, size_t count, bool createDirs, DirChain& out, std::string& reason) {
    out.base = root;
    HANDLE current = root;
    for (size_t i = 0; i < count; ++i) {
        Handle next;
        if (!openChild(current, components[i], DIRECTORY_ACCESS, createDirs ? DISP_OPEN_IF : DISP_OPEN,
                OPT_DIRECTORY_FILE, next, reason)) return false;
        current = next.value;
        out.chain.push_back(std::move(next));
    }
    return true;
}

// The handle that was checked must be the handle that is used: after the walk, the normalized
// final path must equal root + the exact requested components, compared case-insensitively (the
// NTFS default identity). An 8.3 short alias expands to the long name and fails this comparison.
bool finalIdentity(HANDLE root, HANDLE target, const std::vector<std::wstring>& components, std::string& reason) {
    std::array<wchar_t, 32768> rootBuffer{};
    const auto rootLength = GetFinalPathNameByHandleW(root, rootBuffer.data(), static_cast<DWORD>(rootBuffer.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_NT);
    if (!rootLength || rootLength >= rootBuffer.size()) { reason = "FINAL_PATH"; return false; }
    std::wstring expected(rootBuffer.data(), rootLength);
    for (const auto& component : components) { expected += L'\\'; expected += component; }
    std::array<wchar_t, 32768> targetBuffer{};
    const auto targetLength = GetFinalPathNameByHandleW(target, targetBuffer.data(), static_cast<DWORD>(targetBuffer.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_NT);
    if (!targetLength || targetLength >= targetBuffer.size()) { reason = "FINAL_PATH"; return false; }
    const std::wstring actual(targetBuffer.data(), targetLength);
    if (_wcsicmp(actual.c_str(), expected.c_str()) != 0) { reason = "ALIAS"; return false; }
    return true;
}

bool fileInfo(HANDLE handle, BY_HANDLE_FILE_INFORMATION& info) {
    return GetFileInformationByHandle(handle, &info) != FALSE;
}
// Q3-30 read version: identifies the exact object state this operation observed. It proves the
// version of a single observation only; concurrent readers are not claimed to see one state.
std::string version(HANDLE handle) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (!fileInfo(handle, info)) return {};
    ULARGE_INTEGER time{};
    time.LowPart = info.ftLastWriteTime.dwLowDateTime;
    time.HighPart = info.ftLastWriteTime.dwHighDateTime;
    return std::to_string(info.dwVolumeSerialNumber) + ":" + std::to_string(info.nFileIndexHigh) + ":" +
        std::to_string(info.nFileIndexLow) + ":" + std::to_string(info.nFileSizeHigh) + ":" +
        std::to_string(info.nFileSizeLow) + ":" + std::to_string(time.QuadPart);
}
bool readAllBytes(HANDLE handle, std::vector<unsigned char>& bytes, std::string& reason) {
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(handle, &size) || size.QuadPart < 0) { reason = "SIZE"; return false; }
    if (static_cast<unsigned long long>(size.QuadPart) > MAX_FILE_BYTES) { reason = "SIZE"; return false; }
    bytes.resize(static_cast<size_t>(size.QuadPart));
    LARGE_INTEGER zero{};
    if (!SetFilePointerEx(handle, zero, nullptr, FILE_BEGIN)) { reason = "SEEK"; return false; }
    size_t offset = 0;
    while (offset < bytes.size()) {
        DWORD count = 0;
        const DWORD chunk = static_cast<DWORD>(std::min<size_t>(1ull << 20, bytes.size() - offset));
        if (!ReadFile(handle, bytes.data() + offset, chunk, &count, nullptr) || count == 0) { reason = "READ"; return false; }
        offset += count;
    }
    return true;
}

void markDelete(HANDLE handle) {
    BOOLEAN dispose = TRUE; IO_STATUS_BLOCK io{};
    NtSetInformationFile(handle, &io, &dispose, sizeof(dispose), FileDispositionInfoClass);
}

#ifdef QUIZS_TEST_FS_FAULTS
// Test-only build: simulates faults at exact publication points so the wrapper's effect mapping
// is measurable. slow_publish stalls between digest verification and rename, giving cancellation
// a mid-flight window; fail_after_rename exits without a verdict after the rename committed.
// Production targets never compile this define.
void testFault(const char* stage) {
    wchar_t value[64]{};
    const auto length = GetEnvironmentVariableW(L"QUIZS_TEST_FS_FAULT", value, 64);
    if (!length || length >= 64) return;
    const std::wstring fault(value, length);
    if (fault == L"slow_publish" && std::string(stage) == "pre_rename") Sleep(3000);
    if (fault == L"fail_after_rename" && std::string(stage) == "post_rename") ExitProcess(1);
}
#else
void testFault(const char*) {}
#endif

// E-15/B-04 publish: exclusive temp in the same verified directory, write and flush with every
// return value checked, digest verified by reading the temp back, then rename over the target
// through the parent handle. Any failed step marks the temp for deletion: zero publication.
// Rename is the commit point; CAS against uncontrolled concurrent writers is not claimed (E-15
// requires broker-exclusive writes for that, so it stays LIMITED by design).
bool publish(HANDLE parent, const std::wstring& targetName, const std::vector<unsigned char>& bytes,
        std::string& outVersion, std::string& reason, bool replaceIfExists = true) {
    Handle temp;
    for (int attempt = 0; attempt < 8 && !temp.value; ++attempt) {
        const auto tempName = L"quizs-tmp-" + std::to_wstring(GetCurrentProcessId()) + L"-" +
            std::to_wstring(GetTickCount64()) + L"-" + std::to_wstring(attempt);
        if (openChild(parent, tempName, TEMP_WRITE_ACCESS, DISP_CREATE, OPT_NON_DIRECTORY_FILE, temp, reason)) break;
        if (reason != "EXISTS") { reason = "TEMP_CREATE"; return false; }
    }
    if (!temp.value) { reason = "TEMP_CREATE"; return false; }
    size_t offset = 0;
    while (offset < bytes.size()) {
        DWORD count = 0;
        const DWORD chunk = static_cast<DWORD>(std::min<size_t>(1ull << 20, bytes.size() - offset));
        if (!WriteFile(temp.value, bytes.data() + offset, chunk, &count, nullptr) || count == 0) { markDelete(temp.value); reason = "WRITE"; return false; }
        offset += count;
    }
    if (!FlushFileBuffers(temp.value)) { markDelete(temp.value); reason = "FLUSH"; return false; }
    std::vector<unsigned char> back;
    if (!readAllBytes(temp.value, back, reason) || sha256(back) != sha256(bytes)) { markDelete(temp.value); reason = "VERIFY"; return false; }
    outVersion = version(temp.value);
    if (outVersion.empty()) { markDelete(temp.value); reason = "VERSION"; return false; }
    testFault("pre_rename");
    std::vector<unsigned char> buffer(offsetof(FILE_RENAME_INFO, FileName) + targetName.size() * sizeof(wchar_t));
    auto* info = reinterpret_cast<FILE_RENAME_INFO*>(buffer.data());
    info->ReplaceIfExists = replaceIfExists ? TRUE : FALSE;
    info->RootDirectory = parent;
    info->FileNameLength = static_cast<DWORD>(targetName.size() * sizeof(wchar_t));
    memcpy_s(info->FileName, targetName.size() * sizeof(wchar_t), targetName.data(), info->FileNameLength);
    IO_STATUS_BLOCK io{};
    const NTSTATUS status = NtSetInformationFile(temp.value, &io, info, static_cast<ULONG>(buffer.size()), FileRenameInfoClass);
    if (static_cast<ULONG>(status) != ST_OK) { markDelete(temp.value); reason = "RENAME_" + hex(static_cast<ULONG>(status)); return false; }
    testFault("post_rename");
    return true;
}

bool globSegment(const std::wstring& text, const std::wstring& pattern) {
    size_t t = 0, p = 0, star = std::wstring::npos, mark = 0;
    while (t < text.size()) {
        if (p < pattern.size() && (pattern[p] == L'?' || pattern[p] == text[t])) { ++p; ++t; continue; }
        if (p < pattern.size() && pattern[p] == L'*') { star = p++; mark = t; continue; }
        if (star != std::wstring::npos) { p = star + 1; t = ++mark; continue; }
        return false;
    }
    while (p < pattern.size() && pattern[p] == L'*') ++p;
    return p == pattern.size();
}
std::vector<std::wstring> segments(const std::wstring& path) {
    std::vector<std::wstring> out;
    size_t start = 0;
    while (start <= path.size()) {
        const auto end = path.find(L'/', start);
        out.push_back(path.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start));
        if (end == std::wstring::npos) break;
        start = end + 1;
    }
    return out;
}
// '*' and '?' stay inside one path segment; '**' spans whole segments; case-sensitive, pinned by
// tests to stay aligned with the frozen read-only glob face.
bool globMatch(const std::vector<std::wstring>& pattern, size_t patternIndex, const std::vector<std::wstring>& path, size_t pathIndex) {
    if (patternIndex == pattern.size()) return pathIndex == path.size();
    if (pattern[patternIndex] == L"**") {
        for (size_t skip = pathIndex; skip <= path.size(); ++skip) if (globMatch(pattern, patternIndex + 1, path, skip)) return true;
        return false;
    }
    if (pathIndex == path.size()) return false;
    return globSegment(path[pathIndex], pattern[patternIndex]) && globMatch(pattern, patternIndex + 1, path, pathIndex + 1);
}

enum class EntryKind { File, Directory, Reparse };
using TreeVisitor = std::function<bool(const std::wstring& relative, EntryKind kind, HANDLE dirHandle, const std::wstring& name)>;

// Handle-relative enumeration: names come from the verified directory handle itself and children
// are opened relative to it, so a swapped-in junction is never traversed. Reparse entries are
// surfaced to the visitor but never descended into.
bool enumerate(HANDLE dirHandle, const std::wstring& prefix, bool recursive, int depth, size_t& visited,
        const TreeVisitor& visitor, std::string& reason) {
    std::vector<unsigned char> buffer(64 * 1024);
    for (BOOLEAN restart = TRUE;; restart = FALSE) {
        IO_STATUS_BLOCK io{};
        const NTSTATUS status = NtQueryDirectoryFile(dirHandle, nullptr, nullptr, nullptr, &io,
            buffer.data(), static_cast<ULONG>(buffer.size()), FileBothDirectoryInfoClass, FALSE, nullptr, restart);
        if (static_cast<ULONG>(status) == ST_NO_MORE_FILES) return true;
        if (static_cast<ULONG>(status) != ST_OK) { reason = "ENUMERATE_" + hex(static_cast<ULONG>(status)); return false; }
        for (ULONG offset = 0;;) {
            const auto* entry = reinterpret_cast<const FILE_BOTH_DIR_ENTRY*>(buffer.data() + offset);
            const std::wstring name(entry->FileName, entry->FileNameLength / sizeof(wchar_t));
            const ULONG next = entry->NextEntryOffset;
            if (name != L"." && name != L"..") {
                if (++visited > MAX_TREE_ENTRIES) return true;
                const std::wstring relative = prefix.empty() ? name : prefix + L"/" + name;
                const EntryKind kind = (entry->FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ? EntryKind::Reparse :
                    (entry->FileAttributes & FILE_ATTRIBUTE_DIRECTORY) ? EntryKind::Directory : EntryKind::File;
                if (!visitor(relative, kind, dirHandle, name)) return true;
                if (recursive && kind == EntryKind::Directory && depth < MAX_TREE_DEPTH) {
                    Handle child;
                    std::string childReason;
                    if (openChild(dirHandle, name, DIRECTORY_ACCESS, DISP_OPEN, OPT_DIRECTORY_FILE, child, childReason)) {
                        if (!enumerate(child.value, relative, recursive, depth + 1, visited, visitor, reason)) return false;
                    }
                }
            }
            if (next == 0) break;
            offset += next;
        }
    }
}

std::string readStdin() {
    std::string data;
    std::array<char, 65536> buffer{};
    const HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (!input || input == INVALID_HANDLE_VALUE) return data;
    for (;;) {
        DWORD count = 0;
        if (!ReadFile(input, buffer.data(), static_cast<DWORD>(buffer.size()), &count, nullptr) || count == 0) break;
        data.append(buffer.data(), count);
    }
    return data;
}
std::vector<std::string> stdinLines(const std::string& data) {
    std::vector<std::string> lines;
    size_t start = 0;
    while (start <= data.size()) {
        const auto end = data.find('\n', start);
        auto line = data.substr(start, end == std::string::npos ? std::string::npos : end - start);
        if (!line.empty() && line.back() == '\r') line.pop_back();
        lines.push_back(line);
        if (end == std::string::npos) break;
        start = end + 1;
    }
    if (!lines.empty() && lines.back().empty()) lines.pop_back();
    return lines;
}
// Clips on a UTF-8 sequence boundary so JSON text fields never carry torn multi-byte sequences.
std::string clipUtf8(const std::string& text, size_t maxBytes) {
    if (text.size() <= maxBytes) return text;
    size_t cut = maxBytes;
    while (cut > 0 && (static_cast<unsigned char>(text[cut]) & 0xC0) == 0x80) --cut;
    return text.substr(0, cut);
}
std::vector<std::string> splitLines(const std::vector<unsigned char>& bytes) {
    std::vector<std::string> lines;
    std::string current;
    for (const auto byte : bytes) {
        if (byte == '\n') {
            if (!current.empty() && current.back() == '\r') current.pop_back();
            lines.push_back(std::move(current));
            current.clear();
        } else current.push_back(static_cast<char>(byte));
    }
    if (!current.empty()) {
        if (current.back() == '\r') current.pop_back();
        lines.push_back(std::move(current));
    }
    return lines;
}
bool containsFold(const std::string& text, const std::string& needle) {
    if (needle.empty()) return true;
    if (needle.size() > text.size()) return false;
    for (size_t i = 0; i + needle.size() <= text.size(); ++i) {
        bool equal = true;
        for (size_t j = 0; j < needle.size(); ++j) {
            const auto a = static_cast<unsigned char>(text[i + j]), b = static_cast<unsigned char>(needle[j]);
            if (tolower(a) != tolower(b)) { equal = false; break; }
        }
        if (equal) return true;
    }
    return false;
}

int errorExit(const std::string& reason) {
    static const std::array<std::string, 4> policy = {"PATH", "REPARSE_POINT", "HARD_LINK", "ALIAS"};
    static const std::array<std::string, 8> provider = {"INVALID_REGEX", "STDIN", "DECODE", "OLD_NOT_FOUND", "OLD_NOT_UNIQUE", "PATCH_NO_MATCH", "PATCH_AMBIGUOUS", "PATCH_OVERLAP"};
    const bool isPolicy = std::find(policy.begin(), policy.end(), reason) != policy.end();
    const bool isProvider = std::find(provider.begin(), provider.end(), reason) != provider.end();
    const bool unrestored = reason == "ISOLATION_UNRESTORED" || reason == "ISOLATION_STATE";
    const std::string errorClass = unrestored ? "ISOLATION_UNRESTORED" : isPolicy ? "POLICY" : isProvider ? "PROVIDER_FORMAT" : reason == "ARGUMENTS" ? "USAGE" : "TOOL_ERROR";
    const int code = unrestored ? 7 : errorClass == "POLICY" ? 6 : errorClass == "USAGE" ? 2 : 4;
    output("{\"ok\":false,\"error_class\":" + jsonString(errorClass) + ",\"reason\":" + jsonString(reason) + "}");
    return code;
}

// Opens the parent chain plus the final file component with every E-14 object check. On
// NOT_FOUND the file handle stays empty, existed=false and the parent chain is still valid,
// which is exactly what write needs before publishing a new file.
bool openTargetFile(HANDLE root, const std::vector<std::wstring>& components, ACCESS_MASK access,
        bool createDirs, DirChain& chain, Handle& file, bool& existed, std::string& reason) {
    existed = false;
    if (!walkDirs(root, components, components.size() - 1, createDirs, chain, reason)) return false;
    if (!openChild(chain.handle(), components.back(), access, DISP_OPEN, OPT_NON_DIRECTORY_FILE, file, reason)) {
        if (reason == "NOT_FOUND") return true;
        return false;
    }
    existed = true;
    BY_HANDLE_FILE_INFORMATION info{};
    if (!fileInfo(file.value, info)) { reason = "ATTRIBUTES"; return false; }
    if (info.nNumberOfLinks > 1) { reason = "HARD_LINK"; return false; }
    return finalIdentity(root, file.value, components, reason);
}

int opRead(HANDLE root, const std::wstring& pathText) {
    std::vector<std::wstring> components;
    if (!parts(pathText, components)) return errorExit("PATH");
    DirChain chain;
    Handle file;
    bool existed = false;
    std::string reason;
    if (!openTargetFile(root, components, FILE_READ_ACCESS, false, chain, file, existed, reason)) return errorExit(reason);
    if (!existed) return errorExit("NOT_FOUND");
    std::vector<unsigned char> bytes;
    if (!readAllBytes(file.value, bytes, reason)) return errorExit(reason);
    if (std::find(bytes.begin(), bytes.end(), static_cast<unsigned char>(0)) != bytes.end()) return errorExit("BINARY_FILE");
    const auto digest = sha256(bytes);
    const auto fileVersion = version(file.value);
    if (digest.empty() || fileVersion.empty()) return errorExit("VERSION");
    output("{\"ok\":true,\"operation\":\"read\",\"path\":" + jsonString(utf8(pathText)) +
        ",\"content_base64\":" + jsonString(b64(bytes)) + ",\"bytes\":" + std::to_string(bytes.size()) +
        ",\"sha256\":" + jsonString(digest) + ",\"version\":" + jsonString(fileVersion) + "}");
    return 0;
}

bool isHex64(const std::string& value) {
    return value.size() == 64 && value.find_first_not_of("0123456789abcdef") == std::string::npos;
}

int opWrite(HANDLE root, const std::wstring& pathText, const std::vector<unsigned char>& content,
        const std::wstring& mode, const std::string& expected) {
    const bool createOnly = mode == L"create-only";
    const bool replaceMode = mode.empty() || mode == L"replace";
    if (!createOnly && !replaceMode) return errorExit("ARGUMENTS");
    if (createOnly && !expected.empty()) return errorExit("ARGUMENTS");
    if (!expected.empty() && !isHex64(expected)) return errorExit("ARGUMENTS");
    std::vector<std::wstring> components;
    if (!parts(pathText, components)) return errorExit("PATH");
    if (content.size() > MAX_FILE_BYTES) return errorExit("SIZE");
    DirChain chain;
    Handle existing;
    bool existed = false;
    std::string reason;
    const ACCESS_MASK access = expected.empty() ? FILE_READ_ATTRIBUTES : FILE_READ_ACCESS;
    if (!openTargetFile(root, components, access, true, chain, existing, existed, reason)) return errorExit(reason);
    if (createOnly && existed) return errorExit("EXISTS");
    if (!expected.empty()) {
        if (!existed) return errorExit("NOT_FOUND");
        std::vector<unsigned char> current;
        if (!readAllBytes(existing.value, current, reason)) return errorExit(reason);
        const auto actual = sha256(current);
        if (actual.empty()) return errorExit("VERSION");
        if (actual != expected) return errorExit("STALE");
    }
    existing = Handle();
    // The digest is computed before the rename commit so that, after publish succeeds, no step
    // remains that could still report ok:false: rename is the last fallible step (zero publication).
    const auto digest = sha256(content);
    if (digest.empty()) return errorExit("VERSION");
    std::string publishedVersion;
    if (!publish(chain.handle(), components.back(), content, publishedVersion, reason, !createOnly)) return errorExit(reason);
    output("{\"ok\":true,\"operation\":\"write\",\"path\":" + jsonString(utf8(pathText)) +
        ",\"written_bytes\":" + std::to_string(content.size()) + ",\"sha256\":" + jsonString(digest) +
        ",\"version\":" + jsonString(publishedVersion) + ",\"created\":" + (existed ? "false" : "true") + "}");
    return 0;
}

int opDelete(HANDLE root, const std::wstring& pathText, const std::string& expected) {
    if (!isHex64(expected)) return errorExit("ARGUMENTS");
    std::vector<std::wstring> components;
    if (!parts(pathText, components)) return errorExit("PATH");
    DirChain chain;
    Handle file;
    bool existed = false;
    std::string reason;
    if (!openTargetFile(root, components, DELETE | FILE_READ_ACCESS, false, chain, file, existed, reason)) return errorExit(reason);
    if (!existed) return errorExit("NOT_FOUND");
    std::vector<unsigned char> current;
    if (!readAllBytes(file.value, current, reason)) return errorExit(reason);
    const auto actual = sha256(current);
    const auto fileVersion = version(file.value);
    if (actual.empty() || fileVersion.empty()) return errorExit("VERSION");
    if (actual != expected) return errorExit("STALE");
    BOOLEAN dispose = TRUE;
    IO_STATUS_BLOCK io{};
    const NTSTATUS status = NtSetInformationFile(file.value, &io, &dispose, sizeof(dispose), FileDispositionInfoClass);
    if (static_cast<ULONG>(status) != ST_OK) return errorExit("DELETE_" + hex(static_cast<ULONG>(status)));
    file = Handle();
    output("{\"ok\":true,\"operation\":\"delete\",\"path\":" + jsonString(utf8(pathText)) +
        ",\"deleted_sha256\":" + jsonString(actual) + ",\"version\":" + jsonString(fileVersion) + "}");
    return 0;
}

struct PatchOp {
    size_t start;
    size_t end;
    std::vector<unsigned char> replaceBytes;
};

int opPatch(HANDLE root, const std::wstring& pathText,
        const std::vector<std::pair<std::vector<unsigned char>, std::vector<unsigned char>>>& patches,
        const std::string& expected) {
    if (!isHex64(expected)) return errorExit("ARGUMENTS");
    if (patches.empty() || patches.size() > 32) return errorExit("ARGUMENTS");
    std::vector<std::wstring> components;
    if (!parts(pathText, components)) return errorExit("PATH");
    DirChain chain;
    Handle file;
    bool existed = false;
    std::string reason;
    if (!openTargetFile(root, components, FILE_READ_ACCESS, false, chain, file, existed, reason)) return errorExit(reason);
    if (!existed) return errorExit("NOT_FOUND");
    std::vector<unsigned char> current;
    if (!readAllBytes(file.value, current, reason)) return errorExit(reason);
    const auto actual = sha256(current);
    if (actual.empty()) return errorExit("VERSION");
    if (actual != expected) return errorExit("STALE");
    file = Handle();

    std::vector<PatchOp> resolved;
    resolved.reserve(patches.size());
    for (const auto& [searchBytes, replaceBytes] : patches) {
        if (searchBytes.empty()) return errorExit("PATCH_NO_MATCH");
        size_t found = 0, matches = 0;
        for (size_t position = 0; position + searchBytes.size() <= current.size();) {
            const auto begin = current.data() + static_cast<std::ptrdiff_t>(position);
            const auto end = current.data() + static_cast<std::ptrdiff_t>(current.size());
            const auto it = std::search(begin, end, searchBytes.begin(), searchBytes.end());
            if (it == end) break;
            found = static_cast<size_t>(it - current.data());
            ++matches;
            if (matches > 1) return errorExit("PATCH_AMBIGUOUS");
            position = found + 1;
        }
        if (matches == 0) return errorExit("PATCH_NO_MATCH");
        resolved.push_back(PatchOp{found, found + searchBytes.size(), replaceBytes});
    }
    std::sort(resolved.begin(), resolved.end(), [](const PatchOp& a, const PatchOp& b) {
        return a.start < b.start;
    });
    for (size_t i = 1; i < resolved.size(); ++i) {
        if (resolved[i - 1].end > resolved[i].start) return errorExit("PATCH_OVERLAP");
    }
    size_t nextSize = current.size();
    for (const auto& op : resolved) {
        const size_t removed = op.end - op.start;
        if (op.replaceBytes.size() >= removed) {
            const size_t add = op.replaceBytes.size() - removed;
            if (nextSize > MAX_FILE_BYTES || add > MAX_FILE_BYTES - nextSize) return errorExit("SIZE");
            nextSize += add;
        } else {
            nextSize -= (removed - op.replaceBytes.size());
        }
    }
    std::vector<unsigned char> next;
    next.reserve(nextSize);
    size_t cursor = 0;
    for (const auto& op : resolved) {
        next.insert(next.end(), current.begin() + static_cast<std::ptrdiff_t>(cursor),
            current.begin() + static_cast<std::ptrdiff_t>(op.start));
        next.insert(next.end(), op.replaceBytes.begin(), op.replaceBytes.end());
        cursor = op.end;
    }
    next.insert(next.end(), current.begin() + static_cast<std::ptrdiff_t>(cursor), current.end());
    const auto digest = sha256(next);
    if (digest.empty()) return errorExit("VERSION");
    std::string publishedVersion;
    if (!publish(chain.handle(), components.back(), next, publishedVersion, reason, true)) return errorExit(reason);
    output("{\"ok\":true,\"operation\":\"patch\",\"path\":" + jsonString(utf8(pathText)) +
        ",\"written_bytes\":" + std::to_string(next.size()) + ",\"sha256\":" + jsonString(digest) +
        ",\"version\":" + jsonString(publishedVersion) + ",\"applied_patch_count\":" + std::to_string(resolved.size()) + "}");
    return 0;
}

int opEdit(HANDLE root, const std::wstring& pathText, const std::vector<unsigned char>& oldBytes,
        const std::vector<unsigned char>& newBytes, const std::string& expected) {
    std::vector<std::wstring> components;
    if (!parts(pathText, components)) return errorExit("PATH");
    if (newBytes.size() > MAX_FILE_BYTES) return errorExit("SIZE");
    if (oldBytes.empty()) return errorExit("OLD_NOT_FOUND");
    if (expected.size() != 64 || expected.find_first_not_of("0123456789abcdef") != std::string::npos) return errorExit("ARGUMENTS");
    DirChain chain;
    Handle file;
    bool existed = false;
    std::string reason;
    if (!openTargetFile(root, components, FILE_READ_ACCESS, false, chain, file, existed, reason)) return errorExit(reason);
    if (!existed) return errorExit("NOT_FOUND");
    std::vector<unsigned char> current;
    if (!readAllBytes(file.value, current, reason)) return errorExit(reason);
    const auto actual = sha256(current);
    if (actual.empty()) return errorExit("VERSION");
    // B-04: the edit is bound to the digest the caller read; a mismatch is a stale-file rejection
    // with zero publication, never a blind overwrite.
    if (actual != expected) return errorExit("STALE");
    file = Handle();
    size_t found = 0, matches = 0;
    for (size_t position = 0; position + oldBytes.size() <= current.size();) {
        const auto begin = current.data() + static_cast<std::ptrdiff_t>(position);
        const auto end = current.data() + static_cast<std::ptrdiff_t>(current.size());
        const auto it = std::search(begin, end, oldBytes.begin(), oldBytes.end());
        if (it == end) break;
        found = static_cast<size_t>(it - current.data());
        ++matches;
        position = found + oldBytes.size();
    }
    if (matches == 0) return errorExit("OLD_NOT_FOUND");
    if (matches > 1) return errorExit("OLD_NOT_UNIQUE");
    std::vector<unsigned char> next;
    next.reserve(current.size() - oldBytes.size() + newBytes.size());
    next.insert(next.end(), current.begin(), current.begin() + static_cast<std::ptrdiff_t>(found));
    next.insert(next.end(), newBytes.begin(), newBytes.end());
    next.insert(next.end(), current.begin() + static_cast<std::ptrdiff_t>(found + oldBytes.size()), current.end());
    // As in opWrite: everything fallible happens before the rename commit.
    const auto digest = sha256(next);
    if (digest.empty()) return errorExit("VERSION");
    std::string publishedVersion;
    if (!publish(chain.handle(), components.back(), next, publishedVersion, reason)) return errorExit(reason);
    output("{\"ok\":true,\"operation\":\"edit\",\"path\":" + jsonString(utf8(pathText)) +
        ",\"written_bytes\":" + std::to_string(next.size()) + ",\"sha256\":" + jsonString(digest) +
        ",\"version\":" + jsonString(publishedVersion) + "}");
    return 0;
}

// Resolves '.' or a directory path to a verified directory handle. Returns false with
// IS_DIRECTORY_FAILED set in reason when the path exists but is not a directory.
bool openDirectory(HANDLE root, const std::wstring& path, DirChain& chain, std::string& reason) {
    if (path == L".") { chain.base = root; return true; }
    std::vector<std::wstring> components;
    if (!parts(path, components)) { reason = "PATH"; return false; }
    if (!walkDirs(root, components, components.size(), false, chain, reason)) return false;
    BY_HANDLE_FILE_INFORMATION info{};
    if (!fileInfo(chain.handle(), info) || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) { reason = "NOT_DIRECTORY"; return false; }
    return finalIdentity(root, chain.handle(), components, reason);
}

std::string lsJson(const std::vector<std::pair<std::string, std::string>>& entries, ULONG limit) {
    const auto total = entries.size();
    std::string json = "{\"ok\":true,\"operation\":\"ls\",\"entries\":[";
    for (size_t i = 0; i < std::min<size_t>(total, limit); ++i) {
        if (i) json += ",";
        json += "{\"name\":" + jsonString(entries[i].first) + ",\"type\":" + jsonString(entries[i].second) + "}";
    }
    json += "],\"total\":" + std::to_string(total) + ",\"truncated\":" + (total > limit ? "true" : "false") + "}";
    return json;
}
int opLs(HANDLE root, const std::wstring& path, ULONG limit) {
    DirChain chain;
    std::string reason;
    if (!openDirectory(root, path, chain, reason)) return errorExit(reason);
    std::vector<std::pair<std::string, std::string>> entries;
    size_t visited = 0;
    const TreeVisitor visitor = [&](const std::wstring& relative, EntryKind kind, HANDLE, const std::wstring&) {
        const std::string type = kind == EntryKind::Directory ? "directory" : kind == EntryKind::Reparse ? "reparse_point" : "file";
        entries.emplace_back(utf8(relative), type);
        return true;
    };
    if (!enumerate(chain.handle(), L"", false, 0, visited, visitor, reason)) return errorExit(reason);
    std::sort(entries.begin(), entries.end());
    output(lsJson(entries, limit));
    return 0;
}

int opFind(HANDLE root, const std::wstring& path, const std::wstring& pattern, ULONG limit) {
    DirChain chain;
    std::string reason;
    if (!openDirectory(root, path, chain, reason)) return errorExit(reason);
    const auto glob = segments(pattern);
    std::vector<std::string> paths;
    size_t visited = 0;
    size_t longSkipped = 0;
    bool capped = false;
    const TreeVisitor visitor = [&](const std::wstring& relative, EntryKind kind, HANDLE, const std::wstring&) {
        if (kind != EntryKind::File) return true;
        if (!glob.empty() && !globMatch(glob, 0, segments(relative), 0)) return true;
        if (paths.size() >= MAX_TREE_ENTRIES) { capped = true; return false; }
        auto relativeUtf8 = utf8(relative);
        // Entries longer than the tool-argument maximum could never be addressed by a follow-up
        // call; they are counted instead of inflating the bounded output.
        if (relativeUtf8.size() > MAX_LISTED_PATH_BYTES) { longSkipped++; return true; }
        paths.push_back(std::move(relativeUtf8));
        return true;
    };
    if (!enumerate(chain.handle(), L"", true, 0, visited, visitor, reason)) return errorExit(reason);
    std::sort(paths.begin(), paths.end());
    const auto total = paths.size();
    std::string json = "{\"ok\":true,\"operation\":\"find\",\"paths\":[";
    for (size_t i = 0; i < std::min<size_t>(total, limit); ++i) {
        if (i) json += ",";
        json += jsonString(paths[i]);
    }
    json += "],\"total\":" + std::to_string(total) + ",\"long_skipped\":" + std::to_string(longSkipped) +
        ",\"truncated\":" + ((total > limit || capped) ? "true" : "false") + "}";
    output(json);
    return 0;
}

struct GrepCounters { size_t binary = 0, oversize = 0, link = 0, open = 0; };

bool scanFile(HANDLE root, const std::wstring& relative, const std::regex* regex, const std::string& literal,
        bool literalMode, bool ignoreCase, ULONG context, size_t& matchCount, size_t& matchBytes, size_t limit, bool& truncated,
        GrepCounters& counters, std::vector<std::string>& matchJson, std::string& reason) {
    const auto components = segments(relative);
    DirChain chain;
    Handle file;
    bool existed = false;
    if (!openTargetFile(root, components, FILE_READ_ACCESS, false, chain, file, existed, reason)) {
        if (reason == "HARD_LINK") { counters.link++; return true; }
        counters.open++;
        return true;
    }
    if (!existed) { counters.open++; return true; }
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file.value, &size) || size.QuadPart < 0) { counters.open++; return true; }
    if (static_cast<unsigned long long>(size.QuadPart) > MAX_FILE_BYTES) { counters.oversize++; return true; }
    std::vector<unsigned char> bytes;
    if (!readAllBytes(file.value, bytes, reason)) { counters.open++; return true; }
    if (std::find(bytes.begin(), bytes.end(), static_cast<unsigned char>(0)) != bytes.end()) { counters.binary++; return true; }
    const auto fileVersion = version(file.value);
    if (fileVersion.empty()) { counters.open++; return true; }
    const auto lines = splitLines(bytes);
    const auto relativeUtf8 = utf8(relative);
    for (size_t index = 0; index < lines.size(); ++index) {
        const auto& text = lines[index];
        bool matched = false;
        if (literalMode) matched = ignoreCase ? containsFold(text, literal) : text.find(literal) != std::string::npos;
        else matched = std::regex_search(text, *regex);
        if (!matched) continue;
        if (matchCount >= limit) { truncated = true; return false; }
        std::string json = "{\"path\":" + jsonString(relativeUtf8) + ",\"line\":" + std::to_string(index + 1) +
            ",\"text\":" + jsonString(clipUtf8(text, MATCH_TEXT_BYTES)) + ",\"before\":[";
        const auto beforeStart = index > context ? index - context : 0;
        for (size_t b = beforeStart; b < index; ++b) {
            if (b > beforeStart) json += ",";
            json += "{\"line\":" + std::to_string(b + 1) + ",\"text\":" + jsonString(clipUtf8(lines[b], CONTEXT_TEXT_BYTES)) + "}";
        }
        json += "],\"after\":[";
        const auto afterEnd = std::min(lines.size(), index + 1 + context);
        for (size_t a = index + 1; a < afterEnd; ++a) {
            if (a > index + 1) json += ",";
            json += "{\"line\":" + std::to_string(a + 1) + ",\"text\":" + jsonString(clipUtf8(lines[a], CONTEXT_TEXT_BYTES)) + "}";
        }
        json += "],\"version\":" + jsonString(fileVersion) + "}";
        // Documented native stdout bound: stop serializing matches at the cap.
        if (matchBytes + json.size() > GREP_MAX_OUTPUT_BYTES) { truncated = true; return false; }
        matchBytes += json.size();
        matchJson.push_back(json);
        ++matchCount;
        if (matchCount >= limit) { truncated = true; return false; }
    }
    return true;
}

int opGrep(HANDLE root, const std::wstring& path, const std::string& pattern, bool literalMode, bool ignoreCase,
        const std::wstring& globText, ULONG context, ULONG limit) {
    if (pattern.empty() || pattern.size() > 65536) return errorExit("ARGUMENTS");
    std::regex regex;
    if (!literalMode) {
        auto flags = std::regex::ECMAScript;
        if (ignoreCase) flags |= std::regex::icase;
        try { regex = std::regex(pattern, flags); }
        catch (const std::regex_error&) { return errorExit("INVALID_REGEX"); }
    }
    std::string reason;
    GrepCounters counters;
    std::vector<std::string> matchJson;
    size_t matchCount = 0, scanned = 0, matchBytes = 0;
    bool truncated = false;
    const auto glob = globText.empty() ? std::vector<std::wstring>{} : segments(globText);

    // A path that names an existing regular file scans exactly that file, with the strict checks
    // (an explicitly requested hard link or alias is a policy refusal, not a silent skip).
    if (path != L".") {
        std::vector<std::wstring> components;
        if (!parts(path, components)) return errorExit("PATH");
        DirChain probeChain;
        Handle probe;
        bool probeExists = false;
        std::string probeReason;
        const bool probeOpened = openTargetFile(root, components, FILE_READ_ACCESS, false, probeChain, probe, probeExists, probeReason);
        if (probeOpened && probeExists) {
            std::vector<unsigned char> bytes;
            if (!readAllBytes(probe.value, bytes, probeReason)) return errorExit(probeReason);
            if (std::find(bytes.begin(), bytes.end(), static_cast<unsigned char>(0)) != bytes.end()) return errorExit("BINARY_FILE");
            const auto fileVersion = version(probe.value);
            probe = Handle();
            const auto lines = splitLines(bytes);
            for (size_t index = 0; index < lines.size(); ++index) {
                const auto& text = lines[index];
                const bool matched = literalMode ? (ignoreCase ? containsFold(text, pattern) : text.find(pattern) != std::string::npos)
                    : std::regex_search(text, regex);
                if (!matched) continue;
                if (matchCount >= limit) { truncated = true; break; }
                std::string json = "{\"path\":" + jsonString(utf8(path)) + ",\"line\":" + std::to_string(index + 1) +
                    ",\"text\":" + jsonString(clipUtf8(text, MATCH_TEXT_BYTES)) + ",\"before\":[";
                const auto beforeStart = index > context ? index - context : 0;
                for (size_t b = beforeStart; b < index; ++b) {
                    if (b > beforeStart) json += ",";
                    json += "{\"line\":" + std::to_string(b + 1) + ",\"text\":" + jsonString(clipUtf8(lines[b], CONTEXT_TEXT_BYTES)) + "}";
                }
                json += "],\"after\":[";
                const auto afterEnd = std::min(lines.size(), index + 1 + context);
                for (size_t a = index + 1; a < afterEnd; ++a) {
                    if (a > index + 1) json += ",";
                    json += "{\"line\":" + std::to_string(a + 1) + ",\"text\":" + jsonString(clipUtf8(lines[a], CONTEXT_TEXT_BYTES)) + "}";
                }
                json += "],\"version\":" + jsonString(fileVersion) + "}";
                if (matchBytes + json.size() > GREP_MAX_OUTPUT_BYTES) { truncated = true; break; }
                matchBytes += json.size();
                matchJson.push_back(json);
                ++matchCount;
            }
            scanned = 1;
            if (matchCount >= limit) truncated = true;
        } else if (probeReason != "NOT_FOUND" && probeReason != "IS_DIRECTORY" && probeReason != "NOT_DIRECTORY" && probeReason != "PARENT_NOT_DIRECTORY") {
            return errorExit(probeReason);
        }
    }

    if (scanned == 0) {
        DirChain chain;
        if (!openDirectory(root, path, chain, reason)) return errorExit(reason);
        // Deterministic order: collect candidate files first, sort, then scan.
        std::vector<std::wstring> candidates;
        size_t visited = 0;
        const TreeVisitor visitor = [&](const std::wstring& relative, EntryKind kind, HANDLE, const std::wstring&) {
            if (kind != EntryKind::File) return true;
            if (!glob.empty() && !globMatch(glob, 0, segments(relative), 0)) return true;
            candidates.push_back(relative);
            return true;
        };
        if (!enumerate(chain.handle(), L"", true, 0, visited, visitor, reason)) return errorExit(reason);
        std::sort(candidates.begin(), candidates.end());
        for (const auto& candidate : candidates) {
            if (!scanFile(root, candidate, literalMode ? nullptr : &regex, pattern, literalMode, ignoreCase,
                    context, matchCount, matchBytes, limit, truncated, counters, matchJson, reason)) break;
            ++scanned;
        }
    }

    std::string json = "{\"ok\":true,\"operation\":\"grep\",\"matches\":[";
    for (size_t i = 0; i < matchJson.size(); ++i) {
        if (i) json += ",";
        json += matchJson[i];
    }
    json += "],\"scanned\":" + std::to_string(scanned) +
        ",\"skipped\":{\"binary\":" + std::to_string(counters.binary) + ",\"oversize\":" + std::to_string(counters.oversize) +
        ",\"link\":" + std::to_string(counters.link) + ",\"open\":" + std::to_string(counters.open) +
        "},\"truncated\":" + (truncated ? "true" : "false") + "}";
    output(json);
    return 0;
}

} // namespace

int wmain(int argc, wchar_t** argv) {
    const auto operation = arg(argc, argv, L"--operation");
    const auto rootText = arg(argc, argv, L"--root");
    if (operation.empty() || rootText.empty()) return errorExit("ARGUMENTS");
    Handle root;
    std::string reason;
    if (!openRoot(rootText, root, reason)) return errorExit(reason);
    if (!quizsIsolation::available(root.value, reason)) return errorExit(reason);
    auto pathText = arg(argc, argv, L"--path");
    if (pathText.empty()) pathText = L".";

    if (operation == L"read") {
        if (pathText == L".") return errorExit("IS_DIRECTORY");
        return opRead(root.value, pathText);
    }
    if (operation == L"delete") {
        if (pathText == L".") return errorExit("IS_DIRECTORY");
        return opDelete(root.value, pathText, utf8(arg(argc, argv, L"--expected-sha256")));
    }
    if (operation == L"write" || operation == L"edit" || operation == L"patch") {
        if (pathText == L".") return errorExit("IS_DIRECTORY");
        const auto lines = stdinLines(readStdin());
        if (operation == L"write") {
            if (lines.size() != 1) return errorExit("STDIN");
            std::vector<unsigned char> content;
            if (!unb64(lines[0], content)) return errorExit("DECODE");
            return opWrite(root.value, pathText, content, arg(argc, argv, L"--mode"), utf8(arg(argc, argv, L"--expected-sha256")));
        }
        if (operation == L"patch") {
            if (lines.empty() || lines.size() % 2 != 0 || lines.size() > 64) return errorExit("STDIN");
            std::vector<std::pair<std::vector<unsigned char>, std::vector<unsigned char>>> patches;
            patches.reserve(lines.size() / 2);
            for (size_t i = 0; i < lines.size(); i += 2) {
                std::vector<unsigned char> searchBytes, replaceBytes;
                if (!unb64(lines[i], searchBytes) || !unb64(lines[i + 1], replaceBytes)) return errorExit("DECODE");
                patches.emplace_back(std::move(searchBytes), std::move(replaceBytes));
            }
            return opPatch(root.value, pathText, patches, utf8(arg(argc, argv, L"--expected-sha256")));
        }
        if (lines.size() != 2) return errorExit("STDIN");
        std::vector<unsigned char> oldBytes, newBytes;
        if (!unb64(lines[0], oldBytes) || !unb64(lines[1], newBytes)) return errorExit("DECODE");
        return opEdit(root.value, pathText, oldBytes, newBytes, utf8(arg(argc, argv, L"--expected-sha256")));
    }

    ULONG limit = 200;
    if (!intArg(argc, argv, L"--limit", 200, limit) || limit == 0 || limit > 2000) return errorExit("ARGUMENTS");
    if (operation == L"ls") return opLs(root.value, pathText, limit);
    if (operation == L"find") {
        const auto pattern = arg(argc, argv, L"--pattern");
        if (pattern.empty() || pattern.size() > 1024) return errorExit("ARGUMENTS");
        return opFind(root.value, pathText, pattern, limit);
    }
    if (operation == L"grep") {
        const auto pattern = utf8(arg(argc, argv, L"--pattern"));
        ULONG context = 0;
        if (!intArg(argc, argv, L"--context", 0, context) || context > 20) return errorExit("ARGUMENTS");
        const auto glob = arg(argc, argv, L"--glob");
        if (glob.size() > 1024) return errorExit("ARGUMENTS");
        return opGrep(root.value, pathText, pattern, hasFlag(argc, argv, L"--literal"),
            hasFlag(argc, argv, L"--ignore-case"), glob, context, limit);
    }
    return errorExit("ARGUMENTS");
}
