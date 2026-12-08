#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <sddl.h>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr uint32_t MAX_FRAME_BYTES = 1048576u; // 1 MiB

struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE h = nullptr) : value(h) {}
    ~Handle() {
        if (value && value != INVALID_HANDLE_VALUE) {
            CloseHandle(value);
        }
    }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    Handle(Handle&& other) noexcept : value(other.value) { other.value = nullptr; }
    Handle& operator=(Handle&& other) noexcept {
        if (this != &other) {
            if (value && value != INVALID_HANDLE_VALUE) {
                CloseHandle(value);
            }
            value = other.value;
            other.value = nullptr;
        }
        return *this;
    }
};

std::string jsonEscape(const std::string& text) {
    std::string out;
    out.reserve(text.size() + 8);
    for (const unsigned char c : text) {
        if (c == '"' || c == '\\') {
            out.push_back('\\');
            out.push_back(static_cast<char>(c));
        } else if (c == '\n') {
            out += "\\n";
        } else if (c == '\r') {
            out += "\\r";
        } else if (c == '\t') {
            out += "\\t";
        } else if (c < 0x20) {
            char buf[8]{};
            std::snprintf(buf, sizeof(buf), "\\u%04x", c);
            out += buf;
        } else {
            out.push_back(static_cast<char>(c));
        }
    }
    return out;
}

std::string utf8FromWide(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    if (size <= 0) return {};
    std::string out(static_cast<size_t>(size), '\0');
    if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), out.data(), size, nullptr, nullptr)) {
        return {};
    }
    return out;
}

std::wstring argValue(int argc, wchar_t** argv, const wchar_t* name) {
    for (int i = 1; i + 1 < argc; ++i) {
        if (std::wstring(argv[i]) == name) return argv[i + 1];
    }
    return {};
}

bool parseUint32(const std::wstring& text, DWORD& out) {
    if (text.empty()) return false;
    uint64_t val = 0;
    for (const wchar_t ch : text) {
        if (ch < L'0' || ch > L'9') return false;
        val = val * 10 + static_cast<uint64_t>(ch - L'0');
        if (val > 0xFFFFFFFFULL) return false;
    }
    out = static_cast<DWORD>(val);
    return val > 0;
}

bool validPipeName(const std::wstring& name) {
    const std::wstring prefix = L"\\\\.\\pipe\\themis-broker-";
    if (name.size() <= prefix.size() || name.size() > 240) return false;
    if (name.compare(0, prefix.size(), prefix) != 0) return false;
    for (size_t i = prefix.size(); i < name.size(); ++i) {
        const wchar_t ch = name[i];
        const bool ok = (ch >= L'a' && ch <= L'z') || (ch >= L'A' && ch <= L'Z') ||
            (ch >= L'0' && ch <= L'9') || ch == L'-' || ch == L'_' || ch == L'.';
        if (!ok) return false;
    }
    return true;
}

bool getTokenUserSid(HANDLE token, std::vector<unsigned char>& buffer, PSID& sidOut) {
    DWORD needed = 0;
    GetTokenInformation(token, TokenUser, nullptr, 0, &needed);
    if (needed == 0 || GetLastError() != ERROR_INSUFFICIENT_BUFFER) return false;
    buffer.resize(needed);
    if (!GetTokenInformation(token, TokenUser, buffer.data(), needed, &needed)) return false;
    const auto* user = reinterpret_cast<const TOKEN_USER*>(buffer.data());
    sidOut = user->User.Sid;
    return IsValidSid(sidOut) != FALSE;
}

bool writeExactSync(HANDLE handle, const void* data, size_t len) {
    const auto* ptr = static_cast<const unsigned char*>(data);
    size_t offset = 0;
    while (offset < len) {
        const DWORD chunk = static_cast<DWORD>(len - offset > 0x40000000ULL ? 0x40000000ULL : (len - offset));
        DWORD written = 0;
        if (!WriteFile(handle, ptr + offset, chunk, &written, nullptr) || written == 0) return false;
        offset += written;
    }
    return true;
}

bool readExactSync(HANDLE handle, void* data, size_t len) {
    auto* ptr = static_cast<unsigned char*>(data);
    size_t offset = 0;
    while (offset < len) {
        const DWORD chunk = static_cast<DWORD>(len - offset > 0x40000000ULL ? 0x40000000ULL : (len - offset));
        DWORD got = 0;
        if (!ReadFile(handle, ptr + offset, chunk, &got, nullptr) || got == 0) return false;
        offset += got;
    }
    return true;
}

bool writeExactOverlapped(HANDLE pipe, HANDLE event, const void* data, size_t len) {
    const auto* ptr = static_cast<const unsigned char*>(data);
    size_t offset = 0;
    while (offset < len) {
        const DWORD chunk = static_cast<DWORD>(len - offset > 65536ULL ? 65536ULL : (len - offset));
        ResetEvent(event);
        OVERLAPPED ov{};
        ov.hEvent = event;
        DWORD written = 0;
        if (!WriteFile(pipe, ptr + offset, chunk, &written, &ov)) {
            if (GetLastError() != ERROR_IO_PENDING) return false;
            if (!GetOverlappedResult(pipe, &ov, &written, TRUE)) return false;
        }
        if (written == 0) return false;
        offset += written;
    }
    return true;
}

bool readExactOverlapped(HANDLE pipe, HANDLE event, void* data, size_t len) {
    auto* ptr = static_cast<unsigned char*>(data);
    size_t offset = 0;
    while (offset < len) {
        const DWORD chunk = static_cast<DWORD>(len - offset > 65536ULL ? 65536ULL : (len - offset));
        ResetEvent(event);
        OVERLAPPED ov{};
        ov.hEvent = event;
        DWORD got = 0;
        if (!ReadFile(pipe, ptr + offset, chunk, &got, &ov)) {
            if (GetLastError() != ERROR_IO_PENDING) return false;
            if (!GetOverlappedResult(pipe, &ov, &got, TRUE)) return false;
        }
        if (got == 0) return false;
        offset += got;
    }
    return true;
}

std::mutex stdoutMutex;

bool sendFramedStdout(const void* payload, uint32_t len) {
    if (len == 0 || len > MAX_FRAME_BYTES) return false;
    std::array<unsigned char, 4> hdr{
        static_cast<unsigned char>((len >> 24) & 0xFFu),
        static_cast<unsigned char>((len >> 16) & 0xFFu),
        static_cast<unsigned char>((len >> 8) & 0xFFu),
        static_cast<unsigned char>(len & 0xFFu),
    };
    std::lock_guard<std::mutex> lock(stdoutMutex);
    const HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    return writeExactSync(out, hdr.data(), 4) && writeExactSync(out, payload, len);
}

bool emitControlFrame(const std::string& json) {
    if (json.size() > MAX_FRAME_BYTES) return false;
    return sendFramedStdout(json.data(), static_cast<uint32_t>(json.size()));
}

} // namespace

int wmain(int argc, wchar_t** argv) {
    const std::wstring pipeName = argValue(argc, argv, L"--pipe-name");
    if (!validPipeName(pipeName)) {
        std::fprintf(stderr, "broker-pipe: invalid --pipe-name\n");
        return 2;
    }

    Handle parentProcess;
    const std::wstring parentPidStr = argValue(argc, argv, L"--parent-pid");
    if (!parentPidStr.empty()) {
        DWORD parentPid = 0;
        if (!parseUint32(parentPidStr, parentPid)) {
            std::fprintf(stderr, "broker-pipe: invalid --parent-pid\n");
            return 2;
        }
        parentProcess = Handle(OpenProcess(SYNCHRONIZE, FALSE, parentPid));
        if (!parentProcess.value) {
            std::fprintf(stderr, "broker-pipe: cannot open parent process\n");
            return 1;
        }
    }

    Handle selfToken;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &selfToken.value)) {
        std::fprintf(stderr, "broker-pipe: OpenProcessToken failed\n");
        return 1;
    }
    std::vector<unsigned char> selfSidBuf;
    PSID selfSid = nullptr;
    if (!getTokenUserSid(selfToken.value, selfSidBuf, selfSid)) {
        std::fprintf(stderr, "broker-pipe: getTokenUserSid failed\n");
        return 1;
    }

    LPWSTR sidStr = nullptr;
    if (!ConvertSidToStringSidW(selfSid, &sidStr)) {
        std::fprintf(stderr, "broker-pipe: ConvertSidToStringSidW failed\n");
        return 1;
    }
    const std::wstring sddl = L"D:P(A;;GA;;;" + std::wstring(sidStr) + L")";
    LocalFree(sidStr);

    PSECURITY_DESCRIPTOR sd = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.c_str(), SDDL_REVISION_1, &sd, nullptr)) {
        std::fprintf(stderr, "broker-pipe: ConvertStringSecurityDescriptorToSecurityDescriptorW failed\n");
        return 1;
    }
    SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES), sd, FALSE};

    Handle pipe(CreateNamedPipeW(
        pipeName.c_str(),
        PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
        PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
        1,
        65536,
        65536,
        0,
        &sa));
    LocalFree(sd);
    if (!pipe.value || pipe.value == INVALID_HANDLE_VALUE) {
        std::fprintf(stderr, "broker-pipe: CreateNamedPipeW failed (%lu)\n", GetLastError());
        return 1;
    }

    if (!emitControlFrame("{\"event\":\"listening\",\"pipe_name\":\"" + jsonEscape(utf8FromWide(pipeName)) + "\"}")) {
        return 1;
    }

    Handle connectEvent(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!connectEvent.value) return 1;
    OVERLAPPED connectOv{};
    connectOv.hEvent = connectEvent.value;

    BOOL connected = ConnectNamedPipe(pipe.value, &connectOv);
    if (!connected) {
        const DWORD err = GetLastError();
        if (err == ERROR_IO_PENDING) {
            std::vector<HANDLE> waitHandles{connectEvent.value};
            if (parentProcess.value) waitHandles.push_back(parentProcess.value);
            const DWORD waitRes = WaitForMultipleObjects(static_cast<DWORD>(waitHandles.size()), waitHandles.data(), FALSE, INFINITE);
            if (waitRes != WAIT_OBJECT_0) {
                CancelIoEx(pipe.value, &connectOv);
                return 0;
            }
            DWORD dummy = 0;
            if (!GetOverlappedResult(pipe.value, &connectOv, &dummy, FALSE)) {
                return 1;
            }
        } else if (err != ERROR_PIPE_CONNECTED) {
            std::fprintf(stderr, "broker-pipe: ConnectNamedPipe failed (%lu)\n", err);
            return 1;
        }
    }

    ULONG clientPid = 0;
    if (!GetNamedPipeClientProcessId(pipe.value, &clientPid) || clientPid == 0) {
        std::fprintf(stderr, "broker-pipe: GetNamedPipeClientProcessId failed\n");
        DisconnectNamedPipe(pipe.value);
        return 1;
    }

    Handle clientProc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, clientPid));
    if (!clientProc.value) {
        std::fprintf(stderr, "broker-pipe: OpenProcess client failed\n");
        DisconnectNamedPipe(pipe.value);
        return 1;
    }

    Handle clientToken;
    if (!OpenProcessToken(clientProc.value, TOKEN_QUERY, &clientToken.value)) {
        std::fprintf(stderr, "broker-pipe: OpenProcessToken client failed\n");
        DisconnectNamedPipe(pipe.value);
        return 1;
    }
    std::vector<unsigned char> clientSidBuf;
    PSID clientSid = nullptr;
    if (!getTokenUserSid(clientToken.value, clientSidBuf, clientSid) || !EqualSid(clientSid, selfSid)) {
        std::fprintf(stderr, "broker-pipe: peer SID mismatch\n");
        DisconnectNamedPipe(pipe.value);
        return 1;
    }

    FILETIME creationTime{}, exitTime{}, kernelTime{}, userTime{};
    if (!GetProcessTimes(clientProc.value, &creationTime, &exitTime, &kernelTime, &userTime)) {
        std::fprintf(stderr, "broker-pipe: GetProcessTimes failed\n");
        DisconnectNamedPipe(pipe.value);
        return 1;
    }
    const uint64_t startTime64 = (static_cast<uint64_t>(creationTime.dwHighDateTime) << 32) |
        static_cast<uint64_t>(creationTime.dwLowDateTime);

    const std::string peerFrame = "{\"event\":\"peer_connected\",\"client_pid\":" + std::to_string(clientPid) +
        ",\"process_start_id\":\"" + std::to_string(startTime64) + "\"}";
    if (!emitControlFrame(peerFrame)) {
        DisconnectNamedPipe(pipe.value);
        return 1;
    }

    Handle readEvent(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    Handle writeEvent(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (!readEvent.value || !writeEvent.value) {
        DisconnectNamedPipe(pipe.value);
        return 1;
    }

    std::atomic<bool> shuttingDown{false};

    std::thread pipeReader([&]() {
        std::array<unsigned char, 4> hdr{};
        while (!shuttingDown.load()) {
            if (!readExactOverlapped(pipe.value, readEvent.value, hdr.data(), 4)) break;
            const uint32_t len = (static_cast<uint32_t>(hdr[0]) << 24) |
                (static_cast<uint32_t>(hdr[1]) << 16) |
                (static_cast<uint32_t>(hdr[2]) << 8) |
                static_cast<uint32_t>(hdr[3]);
            if (len == 0 || len > MAX_FRAME_BYTES) {
                std::fprintf(stderr, "broker-pipe: invalid pipe frame length %u\n", len);
                break;
            }
            std::vector<unsigned char> payload(len);
            if (!readExactOverlapped(pipe.value, readEvent.value, payload.data(), len)) break;
            if (!sendFramedStdout(payload.data(), len)) break;
        }
        shuttingDown.store(true);
        CancelIoEx(pipe.value, nullptr);
    });

    std::thread stdinReader([&]() {
        const HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
        std::array<unsigned char, 4> hdr{};
        while (!shuttingDown.load()) {
            if (!readExactSync(in, hdr.data(), 4)) break;
            const uint32_t len = (static_cast<uint32_t>(hdr[0]) << 24) |
                (static_cast<uint32_t>(hdr[1]) << 16) |
                (static_cast<uint32_t>(hdr[2]) << 8) |
                static_cast<uint32_t>(hdr[3]);
            if (len == 0 || len > MAX_FRAME_BYTES) {
                std::fprintf(stderr, "broker-pipe: invalid stdin frame length %u\n", len);
                break;
            }
            std::vector<unsigned char> payload(len);
            if (!readExactSync(in, payload.data(), len)) break;
            if (!writeExactOverlapped(pipe.value, writeEvent.value, hdr.data(), 4) ||
                !writeExactOverlapped(pipe.value, writeEvent.value, payload.data(), len)) {
                break;
            }
        }
        shuttingDown.store(true);
        CancelIoEx(pipe.value, nullptr);
    });

    std::thread parentWatcher;
    if (parentProcess.value) {
        parentWatcher = std::thread([&]() {
            WaitForSingleObject(parentProcess.value, INFINITE);
            shuttingDown.store(true);
            CancelIoEx(pipe.value, nullptr);
        });
    }

    pipeReader.join();
    shuttingDown.store(true);
    CancelIoEx(GetStdHandle(STD_INPUT_HANDLE), nullptr);
    if (stdinReader.joinable()) {
        // Detach if stdin is blocked on a synchronous pipe read when the client disconnects;
        // process exits immediately after DisconnectNamedPipe.
        stdinReader.detach();
    }
    if (parentWatcher.joinable()) {
        parentWatcher.detach();
    }
    DisconnectNamedPipe(pipe.value);
    return 0;
}
