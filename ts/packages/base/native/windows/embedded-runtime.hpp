#pragma once
#include "process-domain.hpp"
#include <bcrypt.h>
#include <objbase.h>

namespace themis::windows {
struct Sha256 {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    Sha256() {
        if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0) abortLaunch("PAYLOAD_HASH_INIT");
        if (BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) < 0) {
            BCryptCloseAlgorithmProvider(algorithm, 0); algorithm = nullptr; abortLaunch("PAYLOAD_HASH_INIT");
        }
    }
    ~Sha256() { if (hash) BCryptDestroyHash(hash); if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0); }
    Sha256(const Sha256&) = delete;
    Sha256& operator=(const Sha256&) = delete;
};

// An embedded PE is published once per content digest. Every launch reads and hashes
// the whole cache file under a non-inherited handle denying write/delete sharing.
// This is integrity/accidental-corruption protection, not isolation from the same user.
struct EmbeddedRuntime {
    std::filesystem::path path;
    Handle locked;
    EmbeddedRuntime(const std::filesystem::path& base, WORD resourceId, const std::string& expected) {
        const auto module = GetModuleHandleW(nullptr);
        const auto resource = FindResourceW(module, MAKEINTRESOURCEW(resourceId), RT_RCDATA);
        if (!resource) abortLaunch("PAYLOAD_RESOURCE");
        const DWORD size = SizeofResource(module, resource);
        const auto loaded = LoadResource(module, resource);
        const auto data = static_cast<const unsigned char*>(loaded ? LockResource(loaded) : nullptr);
        if (!data || !size || expected.size() != 64) abortLaunch("PAYLOAD_RESOURCE");
        const auto directory = base / L"payloads" / std::wstring(expected.begin(), expected.end());
        std::filesystem::create_directories(directory); path = directory / L"runtime.exe";
        if (!std::filesystem::exists(path)) {
            GUID id{}; if (FAILED(CoCreateGuid(&id))) abortLaunch("PAYLOAD_TEMP");
            std::array<wchar_t, 40> name{}; if (!StringFromGUID2(id, name.data(), static_cast<int>(name.size()))) abortLaunch("PAYLOAD_TEMP");
            const auto temporary = directory / (std::wstring(name.data()) + L".tmp");
            struct Cleanup { std::filesystem::path path; ~Cleanup() { DeleteFileW(path.c_str()); } } cleanup{temporary};
            Handle output(CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_TEMPORARY, nullptr));
            if (output.value == INVALID_HANDLE_VALUE) abortLaunch("PAYLOAD_WRITE");
            for (DWORD offset = 0; offset < size;) {
                const DWORD count = std::min<DWORD>(size - offset, 1024 * 1024); DWORD written = 0;
                if (!WriteFile(output.value, data + offset, count, &written, nullptr) || written != count) abortLaunch("PAYLOAD_WRITE");
                offset += written;
            }
            if (!FlushFileBuffers(output.value)) abortLaunch("PAYLOAD_SYNC");
            CloseHandle(output.value); output.value = nullptr;
            if (!MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH)) {
                const auto error = GetLastError();
                if (error != ERROR_ALREADY_EXISTS && error != ERROR_FILE_EXISTS) abortLaunch("PAYLOAD_PUBLISH");
            }
        }
        // A racing publisher's MoveFileEx briefly holds write access. Wait only for
        // sharing/lock conflicts; never relax the handle's sharing or skip verification.
        const auto until = GetTickCount64() + 1000;
        for (;;) {
            locked.value = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
            if (locked.value != INVALID_HANDLE_VALUE) break;
            const auto error = GetLastError();
            if ((error != ERROR_SHARING_VIOLATION && error != ERROR_LOCK_VIOLATION) || GetTickCount64() >= until) abortLaunch("PAYLOAD_OPEN");
            Sleep(5);
        }
        BY_HANDLE_FILE_INFORMATION info{}; LARGE_INTEGER length{};
        if (!GetFileInformationByHandle(locked.value, &info) || (info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) ||
            !GetFileSizeEx(locked.value, &length) || length.QuadPart != size) abortLaunch("PAYLOAD_INTEGRITY");
        Sha256 sha; std::array<unsigned char, 64 * 1024> buffer{};
        for (DWORD remaining = size; remaining;) {
            DWORD count = 0;
            if (!ReadFile(locked.value, buffer.data(), std::min<DWORD>(remaining, static_cast<DWORD>(buffer.size())), &count, nullptr) || !count) abortLaunch("PAYLOAD_READ");
            if (BCryptHashData(sha.hash, buffer.data(), count, 0) < 0) abortLaunch("PAYLOAD_HASH");
            remaining -= count;
        }
        std::array<unsigned char, 32> digest{};
        if (BCryptFinishHash(sha.hash, digest.data(), static_cast<ULONG>(digest.size()), 0) < 0) abortLaunch("PAYLOAD_HASH");
        const char* digits = "0123456789abcdef"; std::string actual; actual.reserve(64);
        for (const auto byte : digest) { actual.push_back(digits[byte >> 4]); actual.push_back(digits[byte & 15]); }
        if (actual != expected) abortLaunch("PAYLOAD_INTEGRITY");
    }
};
}
