"""pid_alive 在 Windows 上不起子进程、不开线程（第 226 轮，内核候选 #99）。

原来每问一次起一个 tasklist，subprocess 还为它开两个读线程。11-25 排在重活车道最前的进程控制台没了，tasklist 起不来，
pid_alive 一直是 None，三个小时接手不了主人已死的车道锁；另一个等车道的进程开到第 1414 个读线程时提交内存用光，
Thread.start() 永远卡住。现在是 OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION) 加 GetExitCodeProcess：开得出看退出码是不是
STILL_ACTIVE，开不出看错误码（ERROR_INVALID_PARAMETER 不在，ERROR_ACCESS_DENIED 在，别的不知道）。

TS 那一份（process.kill(pid, 0)）的用例在 ts/packages/base/test/process.test.ts；locks 契约的 PA2 让三边（Python、Node、Bun）
在同样的进程号上各答一遍。
"""
from __future__ import annotations

import contextlib
import ctypes
import gc
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import pi_dispatch as pd  # noqa: E402

pytestmark = pytest.mark.skipif(not pd.IS_WINDOWS, reason="OpenProcess 与 GetExitCodeProcess 是 Windows 上的做法")

#: 不是 4 的倍数，不会是哪个进程的编号（OpenProcess 不看最低两位，问的是 999999988，也没有）
NEVER_VALID = 999999991
#: Win32 的值，照抄、不取 pd 的常量：pd 里的值被改了，用例的前提照样成立，才看得出 pid_alive 的回答变了
QUERY_LIMITED = 0x1000  # PROCESS_QUERY_LIMITED_INFORMATION
ACCESS_DENIED = 5
INVALID_PARAMETER = 87


def sleeper(seconds: int = 60) -> "subprocess.Popen[bytes]":
    """一个活着的子进程：seconds 秒后自己退出；收尾时用起它时拿到的句柄结束它（之后改 DACL 管不到这个句柄）。"""
    return subprocess.Popen([sys.executable, "-c", "__import__('time').sleep(%d)" % seconds], stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def exited() -> "subprocess.Popen[bytes]":
    """一个已经退出的子进程。Popen 对象还拿着它的句柄，系统不会把这个编号分给别的进程。"""
    proc = subprocess.Popen([sys.executable, "-c", "0"], stdin=subprocess.DEVNULL)
    proc.wait(timeout=60)
    return proc


def open_error(pid: int) -> int:
    """用例自己问一次 OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)：开得出为 0，开不出为错误码。确认用例走到了要测的那条路。"""
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel32.OpenProcess(QUERY_LIMITED, False, pid)
    if not handle:
        return ctypes.get_last_error()
    kernel32.CloseHandle(handle)
    return 0


def restrict(proc: "subprocess.Popen[bytes]", allow: int = 0) -> None:
    """把子进程的 DACL 换成只给 Everyone 这几样权限（0：空的 DACL，谁也不给）。"""
    from ctypes import wintypes

    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    advapi32.InitializeAcl.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD]
    advapi32.ConvertStringSidToSidW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p)]
    advapi32.AddAccessAllowedAce.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
    advapi32.SetSecurityInfo.restype = wintypes.DWORD
    advapi32.SetSecurityInfo.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p,
                                         ctypes.c_void_p, ctypes.c_void_p]
    acl = ctypes.create_string_buffer(64)
    assert advapi32.InitializeAcl(acl, 64, 2)  # ACL_REVISION
    if allow:
        everyone = ctypes.c_void_p()
        assert advapi32.ConvertStringSidToSidW("S-1-1-0", ctypes.byref(everyone))
        assert advapi32.AddAccessAllowedAce(acl, 2, allow, everyone)
    # SE_KERNEL_OBJECT、DACL_SECURITY_INFORMATION；Popen 的句柄是建进程时拿到的，带着改 DACL 的权限
    assert advapi32.SetSecurityInfo(int(proc._handle), 6, 4, None, None, acl, None) == 0


@contextlib.contextmanager
def debug_privilege_off():
    """关掉本进程的 SeDebugPrivilege，退出时照原样恢复。Git Bash 起的进程开着它，开着时 OpenProcess 不看 DACL。"""
    from ctypes import wintypes

    class Luid(ctypes.Structure):
        _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", ctypes.c_long)]

    class LuidAndAttributes(ctypes.Structure):
        _fields_ = [("Luid", Luid), ("Attributes", wintypes.DWORD)]

    class TokenPrivileges(ctypes.Structure):
        _fields_ = [("PrivilegeCount", wintypes.DWORD), ("Privileges", LuidAndAttributes * 1)]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi32.LookupPrivilegeValueW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.POINTER(Luid)]
    advapi32.AdjustTokenPrivileges.argtypes = [wintypes.HANDLE, wintypes.BOOL, ctypes.POINTER(TokenPrivileges), wintypes.DWORD,
                                               ctypes.POINTER(TokenPrivileges), ctypes.POINTER(wintypes.DWORD)]
    token = wintypes.HANDLE()
    assert advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0020 | 0x0008, ctypes.byref(token))  # ADJUST_PRIVILEGES、QUERY
    luid = Luid()
    assert advapi32.LookupPrivilegeValueW(None, "SeDebugPrivilege", ctypes.byref(luid))
    off = TokenPrivileges(1, (LuidAndAttributes * 1)(LuidAndAttributes(luid, 0)))
    previous = TokenPrivileges()
    size = wintypes.DWORD()
    assert advapi32.AdjustTokenPrivileges(token, False, ctypes.byref(off), ctypes.sizeof(previous), ctypes.byref(previous),
                                          ctypes.byref(size))
    try:
        yield
    finally:
        # previous 只列出这次真改了的（原来就关着时是 0 项，恢复什么也不做）
        advapi32.AdjustTokenPrivileges(token, False, ctypes.byref(previous), 0, None, None)
        kernel32.CloseHandle(token)


def handle_count() -> int:
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    count = wintypes.DWORD()
    assert kernel32.GetProcessHandleCount(kernel32.GetCurrentProcess(), ctypes.byref(count))
    return count.value


def test_live_exited_and_never_valid_pids():
    assert pd.pid_alive(os.getpid()) is True
    held = exited()
    assert open_error(held.pid) == 0  # 还拿着句柄：开得出，退出码不是 STILL_ACTIVE
    assert pd.pid_alive(held.pid) is False
    gone = exited()
    gone_pid = gone.pid
    del gone
    gc.collect()
    deadline = time.monotonic() + 10
    while open_error(gone_pid) != INVALID_PARAMETER and time.monotonic() < deadline:
        time.sleep(0.1)  # 句柄关了，别的进程（杀毒软件之类）一放手编号就不在了
    assert open_error(gone_pid) == INVALID_PARAMETER
    assert pd.pid_alive(gone_pid) is False
    assert pd.pid_alive(NEVER_VALID) is False


def test_access_denied_reads_as_alive_and_query_limited_is_all_it_asks_for():
    live = sleeper()
    held = exited()
    try:
        restrict(live)
        # 只给 PROCESS_QUERY_LIMITED_INFORMATION（GetExitCodeProcess 有它就够），结束进程、PROCESS_QUERY_INFORMATION 都不给
        restrict(held, QUERY_LIMITED)
        with debug_privilege_off():
            assert open_error(live.pid) == ACCESS_DENIED
            assert pd.pid_alive(live.pid) is True
            # 已退出、只让问 QUERY_LIMITED 的：开得出、退出码是 0，答 False。要的权限再多一样就开不出，会被当成“进程在”
            assert open_error(held.pid) == 0
            assert pd.pid_alive(held.pid) is False
    finally:
        live.kill()
        live.wait(timeout=60)


class FakeKernel32:
    """照真 kernel32 的样子：OpenProcess 失败时先设好错误码（use_last_error 读的那一份）再交回 NULL。"""

    def __init__(self, error=None):
        self.error = error
        self.opened = []
        self.closed = []

    def OpenProcess(self, access, inherit, pid):  # noqa: N802 - 照 Win32 的名字
        self.opened.append((access, inherit, pid))
        if self.error is None:
            return 4242
        ctypes.set_last_error(self.error)
        return None

    def GetExitCodeProcess(self, handle, code):  # noqa: N802
        ctypes.set_last_error(6)
        return 0

    def CloseHandle(self, handle):  # noqa: N802
        self.closed.append(handle)
        return 1


def test_other_failures_are_unknown(monkeypatch):
    # 8、1450：内存与系统资源不够；0：失败却取不到错误码
    for error, expected in ((INVALID_PARAMETER, False), (ACCESS_DENIED, True), (0, None), (8, None), (1450, None)):
        fake = FakeKernel32(error)
        monkeypatch.setattr(pd, "_process_query_api", fake)
        assert pd.pid_alive(1234) is expected, error
        assert fake.opened == [(QUERY_LIMITED, False, 1234)] and fake.closed == []
    fake = FakeKernel32()
    monkeypatch.setattr(pd, "_process_query_api", fake)
    assert pd.pid_alive(1234) is None  # 开得出、读不出退出码：不知道，句柄照样关掉
    assert fake.closed == [4242]


def test_pids_outside_32_bits_are_unknown_not_wrapped():
    # ctypes 把参数截成 32 位：2**32 加本进程的编号会问到本进程自己。TS 的 process.kill 只收 32 位整数，这些也答 null
    assert pd.pid_alive(2 ** 32 + os.getpid()) is None
    assert pd.pid_alive(2 ** 31) is None
    assert pd.pid_alive(-2 ** 31 - 4) is None
    assert pd.pid_alive(-8) is False  # 32 位以内的负数照样交给 OpenProcess（同 TS：没有这个进程）
    assert pd.pid_alive(0) is None and pd.pid_alive(None) is None


def test_no_child_process_and_no_thread(monkeypatch):
    held = exited()

    def refuse(*_args, **_kwargs):
        raise AssertionError("pid_alive 起了子进程或线程")

    monkeypatch.setattr(subprocess, "Popen", refuse)
    monkeypatch.setattr("_winapi.CreateProcess", refuse)
    monkeypatch.setattr(threading.Thread, "start", refuse)
    assert pd.pid_alive(os.getpid()) is True
    assert pd.pid_alive(held.pid) is False
    assert pd.pid_alive(NEVER_VALID) is False


def test_every_handle_is_closed():
    held = exited()
    gc.collect()
    before = handle_count()
    for _ in range(300):
        assert pd.pid_alive(os.getpid()) is True
        assert pd.pid_alive(held.pid) is False
    assert handle_count() - before < 30
