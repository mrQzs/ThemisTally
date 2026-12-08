#pragma once
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <algorithm>
#include <array>
#include <filesystem>
#include <string>
#include <vector>

namespace themis::windows {
struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE h = nullptr) : value(h) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
struct LaunchFailure { const char* reason; int code; };
[[noreturn]] inline void abortLaunch(const char* reason, int code = 7) { throw LaunchFailure{reason, code}; }
struct Job {
    HANDLE value = CreateJobObjectW(nullptr, nullptr);
    ~Job() {
        if (!value) return;
        TerminateJobObject(value, 7);
        const auto until = GetTickCount64() + 250;
        for (;;) {
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
            if (!QueryInformationJobObject(value, JobObjectBasicAccountingInformation, &accounting, sizeof(accounting), nullptr) ||
                accounting.ActiveProcesses == 0 || GetTickCount64() >= until) break;
            Sleep(5);
        }
        CloseHandle(value);
    }
    Job() = default;
    Job(const Job&) = delete;
    Job& operator=(const Job&) = delete;
};

inline std::vector<wchar_t> environment(const std::filesystem::path& base, const std::filesystem::path& runtime) {
    std::array<wchar_t, 32768> buffer{};
    const auto count = GetWindowsDirectoryW(buffer.data(), static_cast<UINT>(buffer.size()));
    if (count == 0 || count >= buffer.size()) abortLaunch("SYSTEM_DIRECTORY");
    const std::wstring windows(buffer.data(), count);
    const auto home = base / L"home", temp = base / L"temp";
    std::filesystem::create_directories(home); std::filesystem::create_directories(temp);
    // Construct from zero; callers supply fixed trusted paths, never inherited PATH/home.
    std::vector<std::wstring> entries{
        L"APPDATA=" + home.wstring(), L"HOME=" + home.wstring(), L"LOCALAPPDATA=" + home.wstring(),
        L"PATH=" + runtime.parent_path().wstring() + L";" + windows + L"\\System32", L"SYSTEMROOT=" + windows,
        L"TEMP=" + temp.wstring(), L"TMP=" + temp.wstring(), L"USERPROFILE=" + home.wstring(), L"WINDIR=" + windows
    };
    std::sort(entries.begin(), entries.end());
    std::vector<wchar_t> result;
    for (const auto& entry : entries) { result.insert(result.end(), entry.begin(), entry.end()); result.push_back(0); }
    result.push_back(0); return result;
}
}
