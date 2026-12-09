// 原生调用（FFI）：TS 迁移里唯一调操作系统原语的模块。设计文档 §3.3 要求 FFI 单列审计：
// 外部函数只在本文件声明，改动时在提交说明里点名。
//
// 外部函数与约定
//   Windows（kernel32.dll；句柄按 64 位整数传，INVALID_HANDLE_VALUE 为 -1）
//     CreateFileW(lpFileName: UTF-16LE 以 0 结尾, dwDesiredAccess = GENERIC_READ | GENERIC_WRITE,
//                 dwShareMode = FILE_SHARE_READ | FILE_SHARE_WRITE, lpSecurityAttributes = NULL,
//                 dwCreationDisposition = OPEN_ALWAYS, dwFlagsAndAttributes = FILE_ATTRIBUTE_NORMAL,
//                 hTemplateFile = NULL) -> HANDLE
//       不申请 DELETE 访问：Python 的 open(path, "a+b") 不带共享删除，带了它 Python 开着文件时这边打不开。
//     LockFileEx(hFile, dwFlags = LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, dwReserved = 0,
//                nNumberOfBytesToLockLow = 1, nNumberOfBytesToLockHigh = 0, lpOverlapped: 32 字节、Offset = 0) -> BOOL
//       锁第 0 个字节、长度 1，与 Python 的 msvcrt.locking(fd, LK_NBLCK, 1)（_locking 即 LockFile）锁同一个区间，互斥。
//     UnlockFileEx(hFile, dwReserved = 0, 1, 0, lpOverlapped) -> BOOL
//     CloseHandle(hObject) -> BOOL
//     GetFullPathNameW(lpFileName: UTF-16LE 以 0 结尾, nBufferLength: 字符数, lpBuffer, lpFilePart = NULL) -> DWORD
//       （写进的字符数，不含结尾的 0；缓冲区不够时交回需要的大小，失败为 0）：Python 的 ntpath.abspath 就调它。它会去掉段尾的点
//       与空格，把末段的 nul（可带结尾的点、空格、冒号）映射成 NUL 设备，规则随系统版本变，所以照调、不手写。
//     os.stat 与 nt._getfinalpathname 的做法（CPython 3.12 的 win32_xstat_impl、os__getfinalpathname_impl）：
//       CreateFileW(path, FILE_READ_ATTRIBUTES 0x80 或 0, 0, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS 0x02000000, NULL)
//       -> HANDLE；拒绝访问（5）或共享冲突（32，例如页面文件）时 FindFirstFileW(path, WIN32_FIND_DATAW 592 字节，属性在
//       第 0 字节) -> HANDLE、FindClose；参数错误（87，例如控制台设备）时加 GENERIC_READ 0x80000000、共享读写再开；
//       ERROR_CANT_ACCESS_FILE（1920）时加 FILE_FLAG_OPEN_REPARSE_POINT 0x00200000 再开。
//       GetFinalPathNameByHandleW(hFile, 缓冲, 字符数, VOLUME_NAME_DOS = 0) -> DWORD；CloseHandle(hFile) -> BOOL
//     LCMapStringEx(lpLocaleName = LOCALE_NAME_INVARIANT（空串）, dwMapFlags = LCMAP_LOWERCASE 0x100, lpSrcStr: UTF-16LE,
//                   cchSrc: 字符数, lpDestStr, cchDest, NULL, NULL, 0) -> int（写进的字符数；cchDest 为 0 时交回需要的大小）
//       Python 3.12 的 ntpath.normcase 就调它（_winapi.LCMapStringEx）：与 str.lower() 不同，İ、ẞ 原样不动，词尾的 Σ 得 σ
//       （第 ⑤c 片：guard_config 要把 normcase 的结果原样写出去）。
//     GetFileAttributesW(lpFileName: UTF-16LE 以 0 结尾) -> DWORD，INVALID_FILE_ATTRIBUTES 为 0xFFFFFFFF
//       不跟随重解析点，与 Python os.lstat 的 st_file_attributes 同一个值。pi_dispatch.is_link_or_junction 把带
//       FILE_ATTRIBUTE_REPARSE_POINT（0x400）的条目一律当链接；Node 的 lstat 只认符号链接与 junction（第 ② 步）。
//   进程监督（迁移计划第 8.2 节 ④a；kernel32，结构体按 x64 布局）
//     CreateJobObjectW(NULL, NULL) -> HANDLE；SetInformationJobObject(hJob, JobObjectExtendedLimitInformation = 9,
//       JOBOBJECT_EXTENDED_LIMIT_INFORMATION（144 字节，LimitFlags 在第 16 字节 = KILL_ON_JOB_CLOSE 0x2000）, 144) -> BOOL
//     QueryInformationJobObject(hJob, JobObjectBasicAccountingInformation = 1, 48 字节（ActiveProcesses 在第 40
//       字节）, 48, NULL) -> BOOL；AssignProcessToJobObject(hJob, hProcess) -> BOOL；TerminateJobObject(hJob, 1) -> BOOL
//     CreateFileW（同上；进程监督另用 SECURITY_ATTRIBUTES（24 字节，bInheritHandle 在第 16 字节 = TRUE）开可继承的
//       句柄：标准流的文件与空设备 NUL）
//     InitializeProcThreadAttributeList(list, 1, 0, &size) -> BOOL；UpdateProcThreadAttribute(list, 0,
//       PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x20002, 句柄数组, 8 × 个数, NULL, NULL) -> BOOL；
//       DeleteProcThreadAttributeList(list)：只让标准流这几个句柄被子进程继承
//     CreateProcessW(lpApplicationName = NULL, 命令行（可写的 UTF-16LE）, NULL, NULL, bInheritHandles = TRUE,
//       CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT,
//       环境块, 工作目录, STARTUPINFOEXW（112 字节：cb、dwFlags = STARTF_USESTDHANDLES 在第 60 字节，三个标准流句柄在
//       第 80、88、96 字节，属性表在第 104 字节）, PROCESS_INFORMATION（24 字节）) -> BOOL
//       lpApplicationName 传 NULL，与 Python 的 subprocess 相同：碰到 .cmd、.bat 照样隐式起 cmd.exe
//     ResumeThread(hThread) -> DWORD（0xFFFFFFFF 为失败）；TerminateProcess(hProcess, 1) -> BOOL
//     WaitForSingleObject(hProcess, 毫秒) -> DWORD（0 为已结束）；GetExitCodeProcess(hProcess, &code) -> BOOL
//     GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT = 1, 进程组号) -> BOOL
//     GetConsoleProcessList(list, 1) -> DWORD：本进程没有控制台时为 0（第 128 轮）。这时 CreateProcessW 加 CREATE_NO_WINDOW
//       （0x08000000），子进程的控制台开在后台，不弹窗口；有控制台时不加，CTRL_BREAK 要靠父子共用同一个控制台
//     AttachConsole(调用方的进程号) -> BOOL：Node 后备的辅助进程以 DETACHED_PROCESS 起，再挂到调用方的控制台上
//       （调用方没有控制台就挂不上），控制台的有无与进程内调用一致，CTRL_BREAK 发不发得出去也一致
//     GetLastError() -> DWORD：失败之后立即取；两次 FFI 调用之间偶尔被运行时清成 0，一律经 retryWin32 取（第 130 轮）
//     FormatMessageW(FROM_SYSTEM | IGNORE_INSERTS, NULL, 错误码, MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT), 缓冲,
//       字符数, NULL) -> DWORD：与 CPython 给 OSError 取文字的调用相同
//     CompareStringOrdinal(a, 长度, b, 长度, bIgnoreCase = TRUE) -> int（1 小于、2 等于、3 大于）：环境块的排序与
//       大小写不同的同名变量，与 CPython 的 getenvironment 用同一个比较
//   POSIX（libc；未实机验证，见迁移计划第 8.2 节）
//     flock(fd: int, operation = LOCK_EX | LOCK_NB 或 LOCK_UN) -> int，0 为成功
//
// 文件锁的语义与 kit_hub.file_lock（kit_hub.py:303-335）逐项一致：同一个哨兵文件（不存在就建，父目录也建），
// 第 0 字节、长度 1，非阻塞，每 10ms 重试，FILE_LOCK_SECONDS 秒超时，超时报“等文件锁超时：<路径>”。
// 持有锁的进程退出时操作系统自动放锁。
//
// 运行方式：只在 Bun 下在本进程里经 bun:ffi 调用（Step ⑥ 已移除 Node 24 辅助进程后备）。
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** kit_hub.FILE_LOCK_SECONDS：拿锁的都是几毫秒的读写，等这么久说明有进程卡死。 */
export const FILE_LOCK_SECONDS = 60;
const RETRY_MS = 10;

/** 等满了还没拿到：文字与 Python 的 HubError 相同。 */
export class FileLockTimeout extends Error {
  override readonly name = "FileLockTimeout";
  constructor(path: string) {
    super(`等文件锁超时：${path}`);
  }
}

/** 持锁的辅助进程意外退出：锁已经不在了，不能再开始新的写入。 */
export class FileLockLost extends Error {
  override readonly name = "FileLockLost";
}

export interface FileLock {
  /** 写入之前调用：锁已丢就报 FileLockLost。 */
  assertHeld(): void;
  release(): Promise<void>;
  /** 经辅助进程拿的锁：辅助进程的编号（进程内拿的没有）。 */
  readonly helperPid?: number;
}

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

function sleep(milliseconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, milliseconds));
}

// ---------------------------------------------------------------------------
// 进程内（Bun FFI）
// ---------------------------------------------------------------------------

interface PlatformLock {
  tryLock(): boolean;
  unlock(): void;
}

const GENERIC_READ = 0x80000000;
const GENERIC_WRITE = 0x40000000;
const FILE_SHARE_READ = 0x1;
const FILE_SHARE_WRITE = 0x2;
const OPEN_ALWAYS = 4;
const FILE_ATTRIBUTE_NORMAL = 0x80;
const LOCKFILE_FAIL_IMMEDIATELY = 0x1;
const LOCKFILE_EXCLUSIVE_LOCK = 0x2;
const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;

async function openPlatformLock(path: string): Promise<PlatformLock> {
  const ffi = await import("bun:ffi");
  const { FFIType } = ffi;
  if (process.platform === "win32") {
    const kernel32 = ffi.dlopen("kernel32.dll", {
      CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i64 },
      LockFileEx: { args: [FFIType.i64, FFIType.u32, FFIType.u32, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
      UnlockFileEx: { args: [FFIType.i64, FFIType.u32, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
    });
    const call = kernel32.symbols as unknown as {
      CreateFileW(name: number, access: number, share: number, security: null, disposition: number, flags: number, template: null): bigint;
      LockFileEx(handle: bigint, flags: number, reserved: number, low: number, high: number, overlapped: number): number;
      UnlockFileEx(handle: bigint, reserved: number, low: number, high: number, overlapped: number): number;
      CloseHandle(handle: bigint): number;
    };
    const name = Buffer.from(`${path}\0`, "utf16le");
    const handle = call.CreateFileW(
      ffi.ptr(name),
      GENERIC_READ | GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE,
      null,
      OPEN_ALWAYS,
      FILE_ATTRIBUTE_NORMAL,
      null,
    );
    if (handle === -1n || handle === 0n) {
      kernel32.close();
      throw new Error(`打不开锁文件：${path}`);
    }
    // OVERLAPPED（x64，32 字节）：Internal 0–7、InternalHigh 8–15、Offset 16–19、OffsetHigh 20–23、hEvent 24–31，全 0
    const overlapped = new Uint8Array(32);
    return {
      tryLock: () => call.LockFileEx(handle, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, ffi.ptr(overlapped)) !== 0,
      unlock: () => {
        call.UnlockFileEx(handle, 0, 1, 0, ffi.ptr(overlapped));
        call.CloseHandle(handle);
        kernel32.close();
      },
    };
  }
  const libc = ffi.dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  });
  const flock = (libc.symbols as unknown as { flock(fd: number, operation: number): number }).flock;
  const fd = openSync(path, "a+");
  return {
    tryLock: () => flock(fd, LOCK_EX | LOCK_NB) === 0,
    unlock: () => {
      flock(fd, LOCK_UN);
      closeSync(fd);
      libc.close();
    },
  };
}

async function acquireInProcess(path: string, waitSeconds: number): Promise<FileLock> {
  mkdirSync(dirname(path), { recursive: true });
  const lock = await openPlatformLock(path);
  const deadline = performance.now() + waitSeconds * 1000;
  while (!lock.tryLock()) {
    if (performance.now() >= deadline) {
      lock.unlock();
      throw new FileLockTimeout(path);
    }
    await sleep(RETRY_MS);
  }
  let held = true;
  return {
    assertHeld: () => {
      if (!held) throw new FileLockLost(`文件锁已经释放：${path}`);
    },
    release: async () => {
      if (!held) return;
      held = false;
      lock.unlock();
    },
  };
}

// ---------------------------------------------------------------------------
// Bun 查找（供 dispatcher/hub/tests 解析 PATH 上的 bun.exe）
// ---------------------------------------------------------------------------

/** TS 工作区的根（本文件在 ts/packages/base/src；编译态不依赖它）。 */
const TS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** pi_dispatch.find_bun：PATH 里的绝对路径上找 bun.exe，没有时取 PATH 上第一个 npm 垫片 bun.cmd 旁边的
 * node_modules/bun/bin/bun.exe；POSIX 找可执行的 bun。空项与相对路径跳过（当前目录里放一个 bun 就能顶替）。 */
export function findBunOnPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = Object.entries(env).find(([name]) => (process.platform === "win32" ? name.toUpperCase() : name) === "PATH")?.[1] ?? "";
  const dirs = value.split(delimiter).filter((item) => item !== "" && isAbsolute(item));
  const isFile = (path: string): boolean => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  };
  if (process.platform !== "win32") return dirs.map((d) => join(d, "bun")).find(isFile) ?? null;
  const exe = dirs.map((d) => join(d, "bun.exe")).find(isFile);
  if (exe !== undefined) return exe;
  const shim = dirs.find((d) => isFile(join(d, "bun.cmd")));
  if (shim === undefined) return null;
  const candidate = join(shim, "node_modules", "bun", "bin", "bun.exe");
  return isFile(candidate) ? candidate : null;
}

/** 起 Bun 用哪一个可执行文件：环境变量 THEMIS_BUN；装好戳记里记的 bun_path；PATH 上照 find_bun 的规则找。 */
export function bunExecutable(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env["THEMIS_BUN"];
  if (configured) return configured;
  try {
    const stamp = JSON.parse(readFileSync(join(TS_ROOT, "node_modules", ".themis-installed"), "utf8")) as { bun_path?: unknown };
    if (typeof stamp.bun_path === "string" && statSync(stamp.bun_path).isFile()) return stamp.bun_path;
  } catch {
    // 没有戳记或戳记里的路径不在了：照 PATH 找
  }
  const found = findBunOnPath(env);
  if (found !== null) return found;
  throw new Error("找不到 Bun：没有设 THEMIS_BUN，装好戳记里没有可用的 bun_path，PATH 上也没有 bun.exe 或 npm 的 bun.cmd 垫片");
}

// ---------------------------------------------------------------------------
// 对外接口
// ---------------------------------------------------------------------------

/** 拿 path 上的文件锁（kit_hub.file_lock）。只在 Bun 下进程内拿。 */
export async function acquireFileLock(path: string, waitSeconds: number = FILE_LOCK_SECONDS): Promise<FileLock> {
  if (!isBun) throw new Error("acquireFileLock 只在 Bun 下可用");
  return acquireInProcess(path, waitSeconds);
}

/** 拿着文件锁做一件事，做完（或出错）释放。 */
export async function withFileLock<T>(
  path: string,
  action: (lock: FileLock) => T | Promise<T>,
  waitSeconds: number = FILE_LOCK_SECONDS,
): Promise<T> {
  const lock = await acquireFileLock(path, waitSeconds);
  try {
    lock.assertHeld();
    return await action(lock);
  } finally {
    await lock.release();
  }
}

// ---------------------------------------------------------------------------
// 文件属性（Windows，Bun FFI）
// ---------------------------------------------------------------------------

export const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
const INVALID_FILE_ATTRIBUTES = 0xffffffff;

/** INVALID_HANDLE_VALUE（-1）或 NULL：i64_fast 交回 number，超出 2^53 时是 BigInt。 */
const invalidHandle = (handle: number | bigint): boolean => handle === -1 || handle === 0 || handle === -1n || handle === 0n;
const FILE_READ_ATTRIBUTES = 0x80;
const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000;

let statPath: ((path: string) => number) | null | undefined;
let finalPathName: ((path: string) => { readonly path: string } | { readonly winerror: number }) | null | undefined;

/** os.stat(path) 照 CPython 打开：成功为 0，失败为 Windows 错误码；没有绑定（Node 后备）为 null。path 里不能有 NUL 字符。 */
export function win32Stat(path: string): number | null {
  return statPath ? statPath(path) : null;
}

/** nt._getfinalpathname(path)：带长路径前缀的最终路径，或失败的 Windows 错误码；没有绑定为 null。 */
export function win32FinalPathName(path: string): { readonly path: string } | { readonly winerror: number } | null {
  return finalPathName ? finalPathName(path) : null;
}

const LCMAP_LOWERCASE = 0x100;

/** undefined 或 null：没有绑定（还没初始化、Node 后备、非 Windows）。 */
let lowerCase: ((text: string) => string | null) | null | undefined;

/** LCMapStringEx 的不变区域小写（ntpath.normcase 用的那个）：没有绑定或调用失败时为 null（调用方退回 toLowerCase）。 */
export function win32LowerCase(text: string): string | null {
  return lowerCase ? lowerCase(text) : null;
}

/** undefined 或 null：没有绑定（还没初始化、Node 后备、非 Windows）。 */
let fullPathName: ((path: string) => string | null) | null | undefined;

/** GetFullPathNameW：没有绑定、路径里有 NUL 字符或调用失败时为 null（调用方退回自己的算法）。 */
export function win32FullPathName(value: string): string | null {
  if (!fullPathName || value.includes(String.fromCharCode(0))) return null;
  return fullPathName(value);
}

/** undefined：还没初始化；null：没有绑定（Node 后备、非 Windows）。 */
let getFileAttributes: ((path: string) => number) | null | undefined;

/** 程序开头调一次：Bun 在 Windows 上绑定 GetFileAttributesW，之后 fileAttributes 同步可用。 */
export async function initFileAttributes(): Promise<void> {
  if (getFileAttributes !== undefined) return;
  if (!isBun || process.platform !== "win32") {
    getFileAttributes = null;
    lowerCase = null;
    fullPathName = null;
    statPath = null;
    finalPathName = null;
    win32Files = null;
    win32Message = null;
    return;
  }
  const ffi = await import("bun:ffi");
  const T = ffi.FFIType;
  const kernel32 = ffi.dlopen("kernel32.dll", {
    GetFileAttributesW: { args: [T.ptr], returns: T.u32 },
    GetFullPathNameW: { args: [T.ptr, T.u32, T.ptr, T.ptr], returns: T.u32 },
    LCMapStringEx: { args: [T.ptr, T.u32, T.ptr, T.i32, T.ptr, T.i32, T.ptr, T.ptr, T.ptr], returns: T.i32 },
    // 句柄用 i64_fast：小整数交回 number，调用与随后的 GetLastError 之间没有 BigInt 分配（themistally-15 建议）
    CreateFileW: { args: [T.ptr, T.u32, T.u32, T.ptr, T.u32, T.u32, T.ptr], returns: T.i64_fast },
    CloseHandle: { args: [T.i64], returns: T.i32 },
    FindFirstFileW: { args: [T.ptr, T.ptr], returns: T.i64_fast },
    FindClose: { args: [T.i64], returns: T.i32 },
    GetFinalPathNameByHandleW: { args: [T.i64, T.ptr, T.u32, T.u32], returns: T.u32 },
    MoveFileExW: { args: [T.ptr, T.ptr, T.u32], returns: T.i32 },
    CreateDirectoryW: { args: [T.ptr, T.ptr], returns: T.i32 },
    GetLastError: { args: [], returns: T.u32 },
    FormatMessageW: { args: [T.u32, T.ptr, T.u32, T.u32, T.ptr, T.u32, T.ptr], returns: T.u32 },
  });
  const call = kernel32.symbols as unknown as {
    GetFileAttributesW(name: number): number;
    GetFullPathNameW(name: number, size: number, buffer: number, part: null): number;
    LCMapStringEx(locale: number, flags: number, src: number, srcSize: number, dest: number | null, destSize: number, version: null, reserved: null, param: null): number;
    CreateFileW(name: number, access: number, share: number, security: null, disposition: number, flags: number, template: null): number | bigint;
    CloseHandle(handle: number | bigint): number;
    FindFirstFileW(name: number, data: number): number | bigint;
    FindClose(handle: number | bigint): number;
    GetFinalPathNameByHandleW(handle: number | bigint, buffer: number, size: number, flags: number): number;
    MoveFileExW(src: number, dst: number, flags: number): number;
    CreateDirectoryW(path: number, security: null): number;
    GetLastError(): number;
    FormatMessageW(flags: number, source: null, id: number, language: number, buffer: number, size: number, args: null): number;
  };
  const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");
  const lastError = (): number => call.GetLastError();
  getFileAttributes = (path) => call.GetFileAttributesW(ffi.ptr(wide(path)));
  /**
   * 打开：交回句柄（包成对象，与错误码区分），失败交回错误码。返回值原先是 BigInt，分配可能赶上垃圾回收，回收里的
   * 系统调用会把本线程的 last error 清成 0（契约里约一半的运行把不存在的路径判成存在）；现在用 i64_fast 交回 number，
   * 取到 0 时照 retryWin32 重开，绝不把 0 当成功；一直取不到就当找不到（2）。
   */
  const open = (path: string, access: number, share: number, flags: number): { readonly handle: number | bigint } | number => {
    const name = wide(path); // 调用期间一直被引用
    const result = retryWin32(() => call.CreateFileW(ffi.ptr(name), access, share, null, 3, flags, null), invalidHandle, lastError);
    if ("value" in result) return { handle: result.value };
    return result.winerror === 0 ? 2 : result.winerror;
  };
  const opened = (result: { readonly handle: number | bigint } | number): number => {
    if (typeof result === "number") return result;
    call.CloseHandle(result.handle);
    return 0;
  };
  statPath = (path) => {
    const error = opened(open(path, FILE_READ_ATTRIBUTES, 0, FILE_FLAG_BACKUP_SEMANTICS));
    if (error === 0) return 0;
    if (error === 5 || error === 32) {
      // 拒绝访问或共享冲突（页面文件）：改读上一级目录里的条目
      const name = wide(path);
      const data = new Uint8Array(592);
      const found = retryWin32(() => call.FindFirstFileW(ffi.ptr(name), ffi.ptr(data)), invalidHandle, lastError);
      if ("winerror" in found) return [2, 3, 21, 67].includes(found.winerror) ? found.winerror : error;
      call.FindClose(found.value);
      return new DataView(data.buffer).getUint32(0, true) & FILE_ATTRIBUTE_REPARSE_POINT ? error : 0;
    }
    if (error === 87) return opened(open(path, FILE_READ_ATTRIBUTES | GENERIC_READ, 3, FILE_FLAG_BACKUP_SEMANTICS)) === 0 ? 0 : error;
    // 打不开的重解析点：带 OPEN_REPARSE_POINT 再开一次，还失败就照 CPython 交回原来的 1920
    if (error === 1920) return opened(open(path, FILE_READ_ATTRIBUTES, 0, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)) === 0 ? 0 : error;
    return error;
  };
  finalPathName = (path) => {
    const result = open(path, 0, 0, FILE_FLAG_BACKUP_SEMANTICS);
    if (typeof result === "number") return { winerror: result };
    const handle = result.handle;
    try {
      for (let size = 1024; ; ) {
        const buffer = new Uint16Array(size);
        const got = retryWin32(() => call.GetFinalPathNameByHandleW(handle, ffi.ptr(buffer), size, 0), (length) => length === 0, lastError);
        if ("winerror" in got) return { winerror: got.winerror };
        const length = got.value;
        if (length < size) return { path: Buffer.from(buffer.buffer, 0, length * 2).toString("utf16le") };
        size = length + 1;
      }
    } finally {
      call.CloseHandle(handle);
    }
  };
  const invariant = wide(""); // LOCALE_NAME_INVARIANT，一直被引用
  lowerCase = (text) => {
    const source = Buffer.from(text, "utf16le"); // 按长度传，不加结尾的 0：中间的 NUL 照样转换
    const size = call.LCMapStringEx(ffi.ptr(invariant), LCMAP_LOWERCASE, ffi.ptr(source), text.length, null, 0, null, null, null);
    if (size <= 0) return null;
    const buffer = new Uint16Array(size);
    const written = call.LCMapStringEx(ffi.ptr(invariant), LCMAP_LOWERCASE, ffi.ptr(source), text.length, ffi.ptr(buffer), size, null, null, null);
    return written > 0 ? Buffer.from(buffer.buffer, 0, written * 2).toString("utf16le") : null;
  };
  fullPathName = (path) => {
    const name = wide(path); // 调用期间一直被引用
    for (let size = 1024; ; ) {
      const buffer = new Uint16Array(size);
      const written = call.GetFullPathNameW(ffi.ptr(name), size, ffi.ptr(buffer), null);
      if (written === 0) return null;
      if (written < size) return Buffer.from(buffer.buffer, 0, written * 2).toString("utf16le");
      size = written + 1;
    }
  };
  win32Message = (winerror) => {
    const buffer = new Uint16Array(2048);
    const n = call.FormatMessageW(0x1000 | 0x200, null, winerror, 0x0400, ffi.ptr(buffer), buffer.length, null);
    return Buffer.from(buffer.buffer, 0, n * 2).toString("utf16le");
  };
  // 失败时没有改动（MoveFileExW 不带 COPY_ALLOWED，只在同一个卷上改名），可以重做。拿 mkdir 占位的（检查记录的编号目录、
  // mkdtemp）重做时建成了，与正常重试建成一样
  const outcome = (result: Win32Outcome<number>): Win32Failure | null =>
    "value" in result ? null : { winerror: result.winerror, message: (win32Message as (code: number) => string)(result.winerror) };
  const falsy = (ok: number): boolean => !ok;
  win32Files = (request) => {
    // 缓冲区放在局部变量里，调用期间一直被引用
    if (request.op === "mkdir") {
      const path = wide(request.path);
      return outcome(retryWin32(() => call.CreateDirectoryW(ffi.ptr(path), null), falsy, lastError));
    }
    const [src, dst] = [wide(request.src), wide(request.dst)];
    const flags = request.op === "replace" ? MOVEFILE_REPLACE_EXISTING : 0;
    return outcome(retryWin32(() => call.MoveFileExW(ffi.ptr(src), ffi.ptr(dst), flags), falsy, lastError));
  };
}

// ---------------------------------------------------------------------------
// Win32 的文件操作（迁移第 ③ 步补，themistally-15 复核查出）：配置中心会把 os.replace、os.rename、os.mkdir 的报错原样
// 写进输出，CPython 在 Windows 上直接调 Win32，文字是 [WinError N] 加 FormatMessageW。libuv 把错误码映射成 EPERM、
// EACCES 之类，反推不回原来的码（5 与 32 都会映射走），所以这里也直接调：Bun 下由 initFileAttributes 一起绑好、
// 同步调用；Node 下（后备，或入口没有先 init）每次同步起一个辅助进程问一次。
//   MoveFileExW(src, dst, flags) -> BOOL：os.replace 带 MOVEFILE_REPLACE_EXISTING，os.rename 不带
//   CreateDirectoryW(path, NULL) -> BOOL：os.mkdir
// ---------------------------------------------------------------------------

const MOVEFILE_REPLACE_EXISTING = 0x1;

export type Win32FileOp = { readonly op: "replace" | "rename"; readonly src: string; readonly dst: string } | { readonly op: "mkdir"; readonly path: string };

/** 失败时的 Windows 错误码与 FormatMessageW 的原文（未去掉末尾的换行与句点）。 */
export interface Win32Failure {
  readonly winerror: number;
  readonly message: string;
}

let win32Files: ((request: Win32FileOp) => Win32Failure | null) | null | undefined;
let win32Message: ((winerror: number) => string) | null | undefined;

/** 做一次 Win32 文件操作：成功为 null，失败给出错误码与文字。只在 Windows + Bun 下调用（需先 initFileAttributes）。 */
export function win32FileOp(request: Win32FileOp): Win32Failure | null {
  if (!win32Files) throw new Error("win32FileOp 只在 Bun、Windows 下且 initFileAttributes() 之后可用");
  return win32Files(request);
}

/** FormatMessageW 给这个错误码的原文（未去掉末尾的换行与句点；跟着系统界面的语言）。只在 Windows + Bun 下调用（需先 initFileAttributes）。 */
export function win32ErrorMessage(winerror: number): string {
  if (!win32Message) throw new Error("win32ErrorMessage 只在 Bun、Windows 下且 initFileAttributes() 之后可用");
  return win32Message(winerror);
}

/** GetFileAttributesW 的值；没有绑定、或取不到（路径不存在等）时为 null，调用方退回 lstat。 */
export function fileAttributes(path: string): number | null {
  if (!getFileAttributes) return null;
  const value = getFileAttributes(path) >>> 0;
  return value === INVALID_FILE_ATTRIBUTES ? null : value;
}

// ---------------------------------------------------------------------------
// Windows 凭据管理器（迁移第 ③a2 片：config show、secret check、secret remove；advapi32，Bun FFI，Node 后备经辅助进程）
//   CredReadW(TargetName: UTF-16LE 以 0 结尾, Type = CRED_TYPE_GENERIC, Flags = 0, &PCREDENTIALW) -> BOOL
//   CredFree(PCREDENTIALW)；CredDeleteW(TargetName, CRED_TYPE_GENERIC, 0) -> BOOL
//   CREDENTIALW（x64）：Flags 0、Type 4、TargetName 8、Comment 16、LastWritten 24、CredentialBlobSize 32、CredentialBlob 40…
// 配置中心只要知道“这一项在不在、值是不是空的”：只取 CredentialBlobSize，不读、不拷贝凭据的内容。
// ---------------------------------------------------------------------------

const CRED_TYPE_GENERIC = 1;
const CRED_PERSIST_LOCAL_MACHINE = 2;
const ERROR_NOT_FOUND = 1168;

interface CredentialApi {
  blobSize(target: string): number | null;
  blob(target: string): Buffer | null;
  write(target: string, blob: Buffer | Uint8Array): boolean;
  remove(target: string): boolean;
}

let credentialApi: Promise<CredentialApi> | undefined;

async function bindCredentialApi(): Promise<CredentialApi> {
  const ffi = await import("bun:ffi");
  const { FFIType } = ffi;
  const advapi32 = ffi.dlopen("advapi32.dll", {
    CredReadW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
    CredWriteW: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    CredDeleteW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32], returns: FFIType.i32 },
    CredFree: { args: [FFIType.ptr], returns: FFIType.void },
  });
  const kernel32 = ffi.dlopen("kernel32.dll", {
    GetLastError: { args: [], returns: FFIType.u32 },
  });
  const readLastError = (kernel32.symbols as unknown as { GetLastError: () => number }).GetLastError;
  const call = advapi32.symbols as unknown as {
    CredReadW(target: number, type: number, flags: number, out: number): number;
    CredWriteW(credential: number, flags: number): number;
    CredDeleteW(target: number, type: number, flags: number): number;
    CredFree(credential: number): void;
  };
  return {
    blobSize(target) {
      const name = Buffer.from(`${target}\0`, "utf16le");
      const out = new BigUint64Array(1);
      try {
        const res = retryWin32(() => call.CredReadW(ffi.ptr(name), CRED_TYPE_GENERIC, 0, ffi.ptr(out)), (ok) => ok === 0, readLastError);
        if ("winerror" in res) {
          if (res.winerror === ERROR_NOT_FOUND) return null;
          throw new Win32CredentialError("CredReadW", res.winerror);
        }
        const credential = Number(out[0]);
        try {
          return ffi.read.u32(credential, 32);
        } finally {
          call.CredFree(credential);
        }
      } finally {
        name.fill(0);
      }
    },
    blob(target) {
      const name = Buffer.from(`${target}\0`, "utf16le");
      const out = new BigUint64Array(1);
      try {
        const res = retryWin32(() => call.CredReadW(ffi.ptr(name), CRED_TYPE_GENERIC, 0, ffi.ptr(out)), (ok) => ok === 0, readLastError);
        if ("winerror" in res) {
          if (res.winerror === ERROR_NOT_FOUND) return null;
          throw new Win32CredentialError("CredReadW", res.winerror);
        }
        const credential = Number(out[0]);
        try {
          const size = ffi.read.u32(credential, 32);
          return size ? Buffer.from(ffi.toArrayBuffer(ffi.read.ptr(credential, 40), 0, size).slice(0)) : Buffer.alloc(0);
        } finally {
          call.CredFree(credential);
        }
      } finally {
        name.fill(0);
      }
    },
    write(target, blob) {
      const name = Buffer.from(`${target}\0`, "utf16le");
      const payload = Buffer.from(blob);
      const credential = new Uint8Array(80);
      try {
        const view = new DataView(credential.buffer);
        view.setUint32(0, 0, true);
        view.setUint32(4, CRED_TYPE_GENERIC, true);
        view.setBigUint64(8, BigInt(ffi.ptr(name)), true);
        view.setUint32(32, payload.byteLength, true);
        view.setBigUint64(40, payload.byteLength > 0 ? BigInt(ffi.ptr(payload)) : 0n, true);
        view.setUint32(48, CRED_PERSIST_LOCAL_MACHINE, true);
        return call.CredWriteW(ffi.ptr(credential), 0) !== 0;
      } finally {
        payload.fill(0);
        credential.fill(0);
        name.fill(0);
      }
    },
    remove(target) {
      const name = Buffer.from(`${target}\0`, "utf16le");
      try {
        return call.CredDeleteW(ffi.ptr(name), CRED_TYPE_GENERIC, 0) !== 0;
      } finally {
        name.fill(0);
      }
    },
  };
}

/** 凭据管理器里 target 这一项的 CredentialBlobSize（字节数）；没有这一项、或不在 Windows 上时为 null。 */
export async function credentialBlobSize(target: string): Promise<number | null> {
  if (process.platform !== "win32") return null;
  if (!isBun) throw new Error("credentialBlobSize 只在 Bun、Windows 下可用");
  credentialApi ??= bindCredentialApi();
  return (await credentialApi).blobSize(target);
}

/**
 * 凭据管理器里 target 这一项的值（CredentialBlob 的原始字节）；没有这一项为 null。只给决策会话构造请求头用（④b4，
 * codekit/secrets.resolve），调用方不打印、不记录。
 */
export async function credentialRead(target: string): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  if (!isBun) throw new Error("credentialRead 只在 Bun、Windows 下可用");
  credentialApi ??= bindCredentialApi();
  return (await credentialApi).blob(target);
}

/** 写入凭据管理器里 target 这一项的值；成功为 true。 */
export async function credentialWrite(target: string, blob: Buffer | Uint8Array): Promise<boolean> {
  if (process.platform !== "win32") return false;
  if (!isBun) throw new Error("credentialWrite 只在 Bun、Windows 下可用");
  credentialApi ??= bindCredentialApi();
  return (await credentialApi).write(target, blob);
}

/** 删掉凭据管理器里 target 这一项；删掉了为 true。 */
export async function credentialDelete(target: string): Promise<boolean> {
  if (process.platform !== "win32") return false;
  if (!isBun) throw new Error("credentialDelete 只在 Bun、Windows 下可用");
  credentialApi ??= bindCredentialApi();
  return (await credentialApi).remove(target);
}

// ---------------------------------------------------------------------------
// 进程监督（迁移计划第 8.2 节 ④a；Windows，Bun FFI）
// 这里只做最薄的一层：每个调用照 Win32 的语义，失败时带 GetLastError 的错误码抛 Win32Error。run_supervised 的
// 语义（环境块、命令行、宽限、残留进程）在 supervise.ts。
// ---------------------------------------------------------------------------

/** Win32 调用失败：带 GetLastError 的错误码。 */
export class Win32Error extends Error {
  override readonly name: string = "Win32Error";
  readonly winerror: number;

  constructor(call: string, winerror: number) {
    super(`${call} 失败（错误码 ${winerror}）`);
    this.winerror = winerror;
  }
}

/** Windows 凭据管理器 Win32 调用失败（如 ERROR_ACCESS_DENIED）。 */
export class Win32CredentialError extends Win32Error {
  override readonly name = "Win32CredentialError";
  readonly operation: "CredReadW" | "CredWriteW" | "CredDeleteW";

  constructor(operation: "CredReadW" | "CredWriteW" | "CredDeleteW", winerror: number) {
    super(operation, winerror);
    this.operation = operation;
  }
}

/** 一次 Win32 调用的结果：成功交回返回值，失败交回错误码。 */
export type Win32Outcome<T> = { readonly value: T } | { readonly winerror: number };

const WIN32_ATTEMPTS = 5;

/**
 * 调一次 Win32，失败时取错误码。失败却取到 0 时把这次调用重做，最多 5 次；重做成功就照成功走。取到 0 是因为两次 FFI 调用
 * 之间，运行时自己的系统调用把本线程的 last error 清成了 0（负载高时偶发；推测是访问线程局部存储，TlsGetValue 成功时会
 * 清成 0），r3 §10 第 130 轮。只用于失败时没有副作用、可以重做的调用。5 次都取到 0 时交 0：Python 不会报 0，那时两边的
 * 文字不同（迁移计划第 10 节）。native.ts 里的 GetLastError 一律经这里取，测试按源码核对。
 */
export function retryWin32<T>(attempt: () => T, failed: (value: T) => boolean, readError: () => number): Win32Outcome<T> {
  for (let tries = 1; ; tries += 1) {
    const value = attempt();
    if (!failed(value)) return { value };
    const winerror = readError();
    if (winerror !== 0 || tries === WIN32_ATTEMPTS) return { winerror };
  }
}

/** 交给子进程的三个标准流句柄（都要可继承）。 */
export interface StdHandles {
  readonly stdin: bigint;
  readonly stdout: bigint;
  readonly stderr: bigint;
}

export interface Spawned {
  readonly process: bigint;
  readonly thread: bigint;
  readonly pid: number;
}

/** 可继承句柄的打开方式：新建（已存在就失败，同 Python 的 "xb"）、清空重写、追加、只读（空设备 NUL）。 */
export type OpenHow = "create-new" | "truncate" | "append" | "read";

export interface WinProcessApi {
  createKillOnCloseJob(): bigint;
  openInheritable(path: string, how: OpenHow): bigint;
  /** 挂起创建、另起进程组；只让 std 这几个句柄被继承。environment 为 null 时继承本进程的环境。 */
  spawnSuspended(cmdline: string, environment: Buffer | null, cwd: string | null, std: StdHandles): Spawned;
  /**
   * 照 flags 创建（另加 EXTENDED_STARTUPINFO_PRESENT，给了环境块时加 CREATE_UNICODE_ENVIRONMENT），只让 std 这几个句柄被继承。⑤j2 的 hub
   * 起长命子进程用（flags 照 Python Popen 的 creationflags）。
   */
  spawn(cmdline: string, environment: Buffer | null, cwd: string | null, std: StdHandles, flags: number): Spawned;
  /** 本进程的标准输出或标准错误复制成可继承的一份（同 Python subprocess 的 _make_inheritable）；没有（空句柄或无效句柄）为 null。 */
  inheritableStd(which: "stdout" | "stderr"): bigint | null;
  assign(job: bigint, process: bigint): boolean;
  resume(thread: bigint): boolean;
  terminateProcess(process: bigint): void;
  /** 等最多 milliseconds 毫秒；进程已结束为 true。 */
  exited(process: bigint, milliseconds: number): boolean;
  exitCode(process: bigint): number;
  /** 给进程组发 CTRL_BREAK：成功为 null，失败为错误码。 */
  ctrlBreak(pid: number): number | null;
  /** 挂到 pid 的控制台上（本进程须没有控制台）；挂上为 true。 */
  attachConsole(pid: number): boolean;
  terminateJob(job: bigint): void;
  /** Job 里还活着的进程数；查不到为 -1。 */
  activeProcesses(job: bigint): number;
  close(handle: bigint): void;
  /** CompareStringOrdinal(a, b, 不分大小写)：小于为负、等于为 0、大于为正。 */
  compareIgnoreCase(a: string, b: string): number;
  /** FormatMessageW 的原文（未去掉末尾的换行与句点）。 */
  message(winerror: number): string;
}

const CREATE_SUSPENDED = 0x4;
const CREATE_NEW_PROCESS_GROUP = 0x200;
const CREATE_UNICODE_ENVIRONMENT = 0x400;
const EXTENDED_STARTUPINFO_PRESENT = 0x80000;
const CREATE_NO_WINDOW = 0x08000000;
export const CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
const STARTF_USESTDHANDLES = 0x100;
const PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x20002n;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
export const JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x800;
const JOB_EXTENDED_LIMIT_INFORMATION = 9;
const JOB_BASIC_ACCOUNTING_INFORMATION = 1;
const FILE_APPEND_DATA = 0x4;
const CREATE_NEW = 1;
const CREATE_ALWAYS = 2;
const OPEN_EXISTING = 3;
const CTRL_BREAK_EVENT = 1;
const WAIT_OBJECT_0 = 0;
const DUPLICATE_SAME_ACCESS = 0x2;
export const HANDLE_FLAG_INHERIT = 0x1;
/** GetStdHandle 的参数（DWORD 的 -10、-11、-12）。 */
const STD_INPUT_HANDLE = 0xfffffff6;
const STD_OUTPUT_HANDLE = 0xfffffff5;
const STD_ERROR_HANDLE = 0xfffffff4;
const ENABLE_ECHO_INPUT = 0x4;
const ERROR_BROKEN_PIPE = 109;
const INVALID_HANDLE = -1n;

export interface AnonymousPipe {
  readonly readHandle: bigint;
  readonly writeHandle: bigint;
}

interface ExtendedKernelApi {
  createBreakawayJob(): bigint;
  createPipe(inheritRead: boolean, inheritWrite: boolean, bufferSize: number): AnonymousPipe;
  writePipeAndClose(handle: bigint, data: Uint8Array): void;
  readPipeAndClose(handle: bigint, maxBytes: number): Buffer;
  closeHandle(handle: bigint): void;
  spawnWithHandles(
    cmdline: string,
    environment: Buffer | null,
    cwd: string | null,
    std: StdHandles,
    extraHandles: readonly bigint[],
    flags: number,
  ): Spawned;
  isConsoleStdin(): boolean;
  readHiddenConsoleLine(): string | null;
}

let processApi: Promise<WinProcessApi> | undefined;
let extendedKernelApi: ExtendedKernelApi | undefined;

/** 让缓冲区活到这里：存进模块级变量（可观察的写入，JIT 不会删掉），下一次调用时才换掉。 */
let retained: unknown = null;
function retain(value: unknown): void {
  retained = value;
}

/** 进程监督要用的 Win32 调用（只在 Bun、Windows 下可用；进程里只绑定一次）。 */
export function winProcessApi(): Promise<WinProcessApi> {
  processApi ??= bindWinProcessApi();
  return processApi;
}

async function bindWinProcessApi(): Promise<WinProcessApi> {
  if (!isBun || process.platform !== "win32") throw new Error("进程监督的 Win32 调用只在 Bun、Windows 下可用");
  const ffi = await import("bun:ffi");
  const { FFIType: T } = ffi;
  const kernel32 = ffi.dlopen("kernel32.dll", {
    CreateJobObjectW: { args: [T.ptr, T.ptr], returns: T.i64 },
    SetInformationJobObject: { args: [T.i64, T.i32, T.ptr, T.u32], returns: T.i32 },
    QueryInformationJobObject: { args: [T.i64, T.i32, T.ptr, T.u32, T.ptr], returns: T.i32 },
    AssignProcessToJobObject: { args: [T.i64, T.i64], returns: T.i32 },
    TerminateJobObject: { args: [T.i64, T.u32], returns: T.i32 },
    CreateFileW: { args: [T.ptr, T.u32, T.u32, T.ptr, T.u32, T.u32, T.ptr], returns: T.i64 },
    InitializeProcThreadAttributeList: { args: [T.ptr, T.u32, T.u32, T.ptr], returns: T.i32 },
    UpdateProcThreadAttribute: { args: [T.ptr, T.u32, T.i64, T.ptr, T.i64, T.ptr, T.ptr], returns: T.i32 },
    DeleteProcThreadAttributeList: { args: [T.ptr], returns: T.i32 },
    CreateProcessW: { args: [T.ptr, T.ptr, T.ptr, T.ptr, T.i32, T.u32, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
    ResumeThread: { args: [T.i64], returns: T.u32 },
    TerminateProcess: { args: [T.i64, T.u32], returns: T.i32 },
    WaitForSingleObject: { args: [T.i64, T.u32], returns: T.u32 },
    GetExitCodeProcess: { args: [T.i64, T.ptr], returns: T.i32 },
    GenerateConsoleCtrlEvent: { args: [T.u32, T.u32], returns: T.i32 },
    AttachConsole: { args: [T.u32], returns: T.i32 },
    GetConsoleProcessList: { args: [T.ptr, T.u32], returns: T.u32 },
    CloseHandle: { args: [T.i64], returns: T.i32 },
    GetStdHandle: { args: [T.u32], returns: T.i64 },
    GetConsoleMode: { args: [T.i64, T.ptr], returns: T.i32 },
    SetConsoleMode: { args: [T.i64, T.u32], returns: T.i32 },
    ReadConsoleW: { args: [T.i64, T.ptr, T.u32, T.ptr, T.ptr], returns: T.i32 },
    CreatePipe: { args: [T.ptr, T.ptr, T.ptr, T.u32], returns: T.i32 },
    SetHandleInformation: { args: [T.i64, T.u32, T.u32], returns: T.i32 },
    ReadFile: { args: [T.i64, T.ptr, T.u32, T.ptr, T.ptr], returns: T.i32 },
    WriteFile: { args: [T.i64, T.ptr, T.u32, T.ptr, T.ptr], returns: T.i32 },
    GetCurrentProcess: { args: [], returns: T.i64 },
    DuplicateHandle: { args: [T.i64, T.i64, T.i64, T.ptr, T.u32, T.i32, T.u32], returns: T.i32 },
    GetLastError: { args: [], returns: T.u32 },
    FormatMessageW: { args: [T.u32, T.ptr, T.u32, T.u32, T.ptr, T.u32, T.ptr], returns: T.u32 },
    CompareStringOrdinal: { args: [T.ptr, T.i32, T.ptr, T.i32, T.i32], returns: T.i32 },
  });
  // 指针参数一律直接传 TypedArray（Bun 在调用期间保活它），不先换成 ffi.ptr() 的数字：数字不受 GC 追踪，长时间运行、
  // 被 JIT 优化的进程（本机服务）里缓冲区可能在调用之前就被回收（themistally-15 复核 ④a 的加固）。地址被嵌进结构体、
  // 要活过这一次调用的缓冲区另见 spawnSuspended 的 keep。
  type Buf = ArrayBufferView;
  const k = kernel32.symbols as unknown as {
    CreateJobObjectW(a: null, n: null): bigint;
    SetInformationJobObject(job: bigint, kind: number, info: Buf, size: number): number;
    QueryInformationJobObject(job: bigint, kind: number, info: Buf, size: number, ret: null): number;
    AssignProcessToJobObject(job: bigint, process: bigint): number;
    TerminateJobObject(job: bigint, code: number): number;
    CreateFileW(name: Buf, access: number, share: number, security: Buf, disposition: number, flags: number, template: null): bigint;
    InitializeProcThreadAttributeList(list: Buf | null, count: number, flags: number, size: Buf): number;
    UpdateProcThreadAttribute(list: Buf, flags: number, attribute: bigint, value: Buf, size: bigint, previous: null, returned: null): number;
    DeleteProcThreadAttributeList(list: Buf): number;
    CreateProcessW(app: null, cmdline: Buf, pa: null, ta: null, inherit: number, flags: number, env: Buf | null, cwd: Buf | null, si: Buf, pi: Buf): number;
    ResumeThread(thread: bigint): number;
    TerminateProcess(process: bigint, code: number): number;
    WaitForSingleObject(handle: bigint, milliseconds: number): number;
    GetExitCodeProcess(process: bigint, code: Buf): number;
    GenerateConsoleCtrlEvent(event: number, group: number): number;
    AttachConsole(pid: number): number;
    GetConsoleProcessList(list: Uint32Array, count: number): number;
    CloseHandle(handle: bigint): number;
    GetStdHandle(which: number): bigint;
    GetConsoleMode(handle: bigint, mode: Buf): number;
    SetConsoleMode(handle: bigint, mode: number): number;
    ReadConsoleW(handle: bigint, buffer: Buf, charsToRead: number, charsRead: Buf, inputControl: null): number;
    CreatePipe(readPipe: Buf, writePipe: Buf, security: Buf | null, size: number): number;
    SetHandleInformation(handle: bigint, mask: number, flags: number): number;
    ReadFile(handle: bigint, buffer: Buf, bytesToRead: number, bytesRead: Buf, overlapped: null): number;
    WriteFile(handle: bigint, buffer: Buf, bytesToWrite: number, bytesWritten: Buf, overlapped: null): number;
    GetCurrentProcess(): bigint;
    DuplicateHandle(source: bigint, handle: bigint, target: bigint, copy: Buf, access: number, inherit: number, options: number): number;
    GetLastError(): number;
    FormatMessageW(flags: number, source: null, id: number, language: number, buffer: Buf, size: number, args: null): number;
    CompareStringOrdinal(a: Buf, la: number, b: Buf, lb: number, ignoreCase: number): number;
  };
  const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");
  const lastError = (): number => k.GetLastError();
  // 下面经 check 调的几个，失败时都没有副作用（不建进程、不给句柄、不改 Job），取到 0 时可以重做（retryWin32）
  const check = <T>(call: string, attempt: () => T, failed: (value: T) => boolean): T => {
    const result = retryWin32(attempt, failed, lastError);
    if ("winerror" in result) throw new Win32Error(call, result.winerror);
    return result.value;
  };
  const falsy = (ok: number): boolean => !ok;
  // SECURITY_ATTRIBUTES（x64，24 字节）：nLength、lpSecurityDescriptor = NULL、bInheritHandle = TRUE
  const inheritable = new Uint8Array(24);
  new DataView(inheritable.buffer).setUint32(0, 24, true);
  new DataView(inheritable.buffer).setUint32(16, 1, true);
  const createWithHandles = (
    cmdline: string,
    environment: Buffer | null,
    cwd: string | null,
    std: StdHandles,
    extraHandles: readonly bigint[],
    flags: number,
  ): Spawned => {
    const handles = [...new Set([std.stdin, std.stdout, std.stderr, ...extraHandles])];
    const size = new BigUint64Array(1);
    k.InitializeProcThreadAttributeList(null, 1, 0, size); // 先问要多大（这一次照例失败）
    const list = new Uint8Array(Number(size[0]));
    check("InitializeProcThreadAttributeList", () => k.InitializeProcThreadAttributeList(list, 1, 0, size), falsy);
    // 属性表里存的是句柄数组的地址，STARTUPINFOEXW 里存的是属性表的地址：这两块要活到 DeleteProcThreadAttributeList
    // 之后，不能只靠调用期间的保活
    const inherited = new BigUint64Array(handles);
    try {
      check("UpdateProcThreadAttribute", () => k.UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited,
        BigInt(8 * handles.length), null, null), falsy);
      const startup = new Uint8Array(112); // STARTUPINFOEXW
      const view = new DataView(startup.buffer);
      view.setUint32(0, 112, true);
      view.setUint32(60, STARTF_USESTDHANDLES, true);
      view.setBigUint64(80, BigInt.asUintN(64, std.stdin), true);
      view.setBigUint64(88, BigInt.asUintN(64, std.stdout), true);
      view.setBigUint64(96, BigInt.asUintN(64, std.stderr), true);
      view.setBigUint64(104, BigInt(ffi.ptr(list)), true);
      const info = new Uint8Array(24); // PROCESS_INFORMATION
      const all = flags | EXTENDED_STARTUPINFO_PRESENT | (environment === null ? 0 : CREATE_UNICODE_ENVIRONMENT);
      // 命令行给一份可写的（CreateProcessW 可能改写它），重做时也现做一份新的：失败的那一次可能已经改了一半；
      // 环境块、工作目录、两个结构体都直接传，调用期间保活
      check("CreateProcessW", () => k.CreateProcessW(null, wide(cmdline), null, null, 1, all, environment,
        cwd === null ? null : wide(cwd), startup, info), falsy);
      const out = new DataView(info.buffer);
      return { process: out.getBigInt64(0, true), thread: out.getBigInt64(8, true), pid: out.getUint32(16, true) };
    } finally {
      k.DeleteProcThreadAttributeList(list);
      retain([list, inherited]);
    }
  };
  /** CreateProcessW：只让 std 这几个句柄被继承（PROC_THREAD_ATTRIBUTE_HANDLE_LIST）；flags 由调用方给，另加 EXTENDED_STARTUPINFO_PRESENT。 */
  const create = (cmdline: string, environment: Buffer | null, cwd: string | null, std: StdHandles, flags: number): Spawned =>
    createWithHandles(cmdline, environment, cwd, std, [], flags);
  extendedKernelApi = {
    createBreakawayJob() {
      const job = check("CreateJobObjectW", () => k.CreateJobObjectW(null, null), (handle) => handle === 0n);
      const limit = new Uint8Array(144);
      new DataView(limit.buffer).setUint32(16, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK, true);
      const set = retryWin32(() => k.SetInformationJobObject(job, JOB_EXTENDED_LIMIT_INFORMATION, limit, 144), falsy, lastError);
      if ("winerror" in set) {
        k.CloseHandle(job);
        throw new Win32Error("SetInformationJobObject", set.winerror);
      }
      return job;
    },
    createPipe(inheritRead, inheritWrite, bufferSize) {
      const readOut = new BigInt64Array(1);
      const writeOut = new BigInt64Array(1);
      check("CreatePipe", () => k.CreatePipe(readOut, writeOut, inheritRead || inheritWrite ? inheritable : null, bufferSize), falsy);
      const readHandle = readOut[0] as bigint;
      const writeHandle = writeOut[0] as bigint;
      try {
        check("SetHandleInformation", () => k.SetHandleInformation(readHandle, HANDLE_FLAG_INHERIT, inheritRead ? HANDLE_FLAG_INHERIT : 0), falsy);
        check("SetHandleInformation", () => k.SetHandleInformation(writeHandle, HANDLE_FLAG_INHERIT, inheritWrite ? HANDLE_FLAG_INHERIT : 0), falsy);
        return { readHandle, writeHandle };
      } catch (error) {
        k.CloseHandle(readHandle);
        k.CloseHandle(writeHandle);
        throw error;
      }
    },
    writePipeAndClose(handle, data) {
      try {
        let offset = 0;
        const written = new Uint32Array(1);
        while (offset < data.byteLength) {
          const slice = data.subarray(offset);
          check("WriteFile", () => k.WriteFile(handle, slice, slice.byteLength, written, null), falsy);
          const count = written[0] ?? 0;
          if (count === 0) throw new Win32Error("WriteFile", 29);
          offset += count;
        }
      } finally {
        k.CloseHandle(handle);
      }
    },
    readPipeAndClose(handle, maxBytes) {
      try {
        const chunks: Buffer[] = [];
        let total = 0;
        const chunk = new Uint8Array(65536);
        const readCount = new Uint32Array(1);
        for (;;) {
          const outcome = retryWin32(() => k.ReadFile(handle, chunk, chunk.byteLength, readCount, null), falsy, lastError);
          if ("winerror" in outcome) {
            if (outcome.winerror === ERROR_BROKEN_PIPE) break;
            throw new Win32Error("ReadFile", outcome.winerror);
          }
          const n = readCount[0] ?? 0;
          if (n === 0) break;
          total += n;
          if (total > maxBytes) throw new Error(`Inherited pipe payload exceeds ${maxBytes} bytes`);
          chunks.push(Buffer.from(chunk.subarray(0, n)));
        }
        return Buffer.concat(chunks, total);
      } finally {
        k.CloseHandle(handle);
      }
    },
    closeHandle: (handle) => void k.CloseHandle(handle),
    spawnWithHandles: (cmdline, environment, cwd, std, extraHandles, flags) =>
      createWithHandles(cmdline, environment, cwd, std, extraHandles, flags),
    isConsoleStdin() {
      const handle = k.GetStdHandle(STD_INPUT_HANDLE);
      if (handle === 0n || handle === INVALID_HANDLE) return false;
      const mode = new Uint32Array(1);
      return k.GetConsoleMode(handle, mode) !== 0;
    },
    readHiddenConsoleLine() {
      const handle = k.GetStdHandle(STD_INPUT_HANDLE);
      if (handle === 0n || handle === INVALID_HANDLE) return null;
      const origMode = new Uint32Array(1);
      if (k.GetConsoleMode(handle, origMode) === 0) return null;
      const previous = origMode[0] ?? 0;
      check("SetConsoleMode", () => k.SetConsoleMode(handle, previous & ~ENABLE_ECHO_INPUT), falsy);
      try {
        const parts: string[] = [];
        const buffer = new Uint16Array(4096);
        const readChars = new Uint32Array(1);
        for (;;) {
          check("ReadConsoleW", () => k.ReadConsoleW(handle, buffer, buffer.length, readChars, null), falsy);
          const count = readChars[0] ?? 0;
          if (count === 0) break;
          const text = Buffer.from(buffer.buffer, 0, count * 2).toString("utf16le");
          parts.push(text);
          if (text.includes("\n") || text.includes("\r")) break;
        }
        return parts.join("").replace(/[\r\n]+$/u, "");
      } finally {
        k.SetConsoleMode(handle, previous);
      }
    },
  };
  return {
    createKillOnCloseJob() {
      const job = check("CreateJobObjectW", () => k.CreateJobObjectW(null, null), (handle) => handle === 0n);
      const limit = new Uint8Array(144);
      new DataView(limit.buffer).setUint32(16, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, true);
      const set = retryWin32(() => k.SetInformationJobObject(job, JOB_EXTENDED_LIMIT_INFORMATION, limit, 144), falsy, lastError);
      if ("winerror" in set) {
        k.CloseHandle(job);
        throw new Win32Error("SetInformationJobObject", set.winerror);
      }
      return job;
    },
    openInheritable(path, how) {
      const access = how === "read" ? GENERIC_READ : how === "append" ? FILE_APPEND_DATA : GENERIC_WRITE;
      const disposition = how === "create-new" ? CREATE_NEW : how === "truncate" ? CREATE_ALWAYS
        : how === "append" ? OPEN_ALWAYS : OPEN_EXISTING;
      return check("CreateFileW", () => k.CreateFileW(wide(path), access, FILE_SHARE_READ | FILE_SHARE_WRITE, inheritable, disposition,
        FILE_ATTRIBUTE_NORMAL, null), (handle) => handle === INVALID_HANDLE || handle === 0n);
    },
    spawnSuspended(cmdline, environment, cwd, std) {
      // 本进程没有控制台时子进程加 CREATE_NO_WINDOW（第 128 轮，与 pi_dispatch.run_supervised 相同）
      return create(cmdline, environment, cwd, std, CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP
        | (k.GetConsoleProcessList(new Uint32Array(1), 1) === 0 ? CREATE_NO_WINDOW : 0));
    },
    spawn: (cmdline, environment, cwd, std, flags) => create(cmdline, environment, cwd, std, flags),
    inheritableStd(which) {
      const handle = k.GetStdHandle(which === "stdout" ? STD_OUTPUT_HANDLE : STD_ERROR_HANDLE);
      if (handle === 0n || handle === INVALID_HANDLE) return null;
      const copy = new BigInt64Array(1);
      const self = k.GetCurrentProcess();
      check("DuplicateHandle", () => k.DuplicateHandle(self, handle, self, copy, 0, 1, DUPLICATE_SAME_ACCESS), falsy);
      return copy[0] as bigint;
    },
    assign: (job, child) => k.AssignProcessToJobObject(job, child) !== 0,
    resume: (thread) => k.ResumeThread(thread) >>> 0 !== 0xffffffff,
    terminateProcess: (child) => void k.TerminateProcess(child, 1),
    exited: (child, milliseconds) => k.WaitForSingleObject(child, Math.max(0, Math.floor(milliseconds))) === WAIT_OBJECT_0,
    exitCode(child) {
      const code = new Uint32Array(1);
      check("GetExitCodeProcess", () => k.GetExitCodeProcess(child, code), falsy);
      return code[0] as number;
    },
    ctrlBreak(pid) {
      // 失败时没有发出去，重做成功也只发了一次
      const sent = retryWin32(() => k.GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, pid), falsy, lastError);
      return "winerror" in sent ? sent.winerror : null;
    },
    attachConsole: (pid) => k.AttachConsole(pid) !== 0,
    terminateJob: (job) => void k.TerminateJobObject(job, 1),
    activeProcesses(job) {
      const accounting = new Uint8Array(48);
      if (!k.QueryInformationJobObject(job, JOB_BASIC_ACCOUNTING_INFORMATION, accounting, 48, null)) return -1;
      return new DataView(accounting.buffer).getUint32(40, true);
    },
    close: (handle) => void k.CloseHandle(handle),
    compareIgnoreCase(a, b) {
      return k.CompareStringOrdinal(wide(a), a.length, wide(b), b.length, 1) - 2;
    },
    message(winerror) {
      const buffer = new Uint16Array(2048);
      const n = k.FormatMessageW(0x1000 | 0x200, null, winerror, 0x0400, buffer, buffer.length, null);
      return Buffer.from(buffer.buffer, 0, n * 2).toString("utf16le");
    },
  };
}

async function getExtendedKernelApi(): Promise<ExtendedKernelApi> {
  await winProcessApi();
  if (!extendedKernelApi) throw new Error("Extended Win32 kernel API unavailable");
  return extendedKernelApi;
}

/** 创建带 KILL_ON_JOB_CLOSE | BREAKAWAY_OK 的 Job Object（用于允许浏览器脱离 Job）。 */
export async function createBreakawayJob(): Promise<bigint> {
  return (await getExtendedKernelApi()).createBreakawayJob();
}

/** 创建匿名管道；按需只允许读端或写端可继承。 */
export async function createAnonymousPipe(options: {
  readonly inheritRead?: boolean;
  readonly inheritWrite?: boolean;
  readonly bufferSize?: number;
} = {}): Promise<AnonymousPipe> {
  if (process.platform === "win32") {
    const api = await getExtendedKernelApi();
    return api.createPipe(options.inheritRead ?? false, options.inheritWrite ?? false, options.bufferSize ?? 0);
  }
  const ffi = await import("bun:ffi");
  const libc = ffi.dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", {
    pipe: { args: [ffi.FFIType.ptr], returns: ffi.FFIType.i32 },
  });
  const fds = new Int32Array(2);
  try {
    const rc = (libc.symbols as unknown as { pipe(fds: Int32Array): number }).pipe(fds);
    if (rc !== 0) throw new Error("POSIX pipe() failed");
    return { readHandle: BigInt(fds[0]!), writeHandle: BigInt(fds[1]!) };
  } finally {
    libc.close();
  }
}

/** 将完整数据写入管道写端后关闭句柄。 */
export async function writePipeAndClose(handle: bigint, data: Uint8Array | string): Promise<void> {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  if (process.platform === "win32") {
    const api = await getExtendedKernelApi();
    api.writePipeAndClose(handle, bytes);
    return;
  }
  const { writeSync } = await import("node:fs");
  const fd = Number(handle);
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      offset += writeSync(fd, bytes, offset, bytes.byteLength - offset);
    }
  } finally {
    closeSync(fd);
  }
}

/** 从子进程继承的管道句柄读取全部字节并关闭该句柄（--launch-fd 启动信封专用）。 */
export async function readInheritedPipe(handleArg: string | number | bigint, maxBytes = 4 * 1024 * 1024): Promise<Buffer> {
  let handle: bigint;
  if (typeof handleArg === "bigint") {
    handle = handleArg;
  } else if (typeof handleArg === "number") {
    if (!Number.isSafeInteger(handleArg) || handleArg < 0) throw new RangeError("Invalid inherited pipe handle");
    handle = BigInt(handleArg);
  } else {
    if (!/^[0-9]+$/.test(handleArg)) throw new RangeError("Invalid inherited pipe handle");
    handle = BigInt(handleArg);
  }
  if (process.platform === "win32") {
    const api = await getExtendedKernelApi();
    return api.readPipeAndClose(handle, maxBytes);
  }
  const { readSync } = await import("node:fs");
  const fd = Number(handle);
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    const chunk = Buffer.allocUnsafe(65536);
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) throw new Error(`Inherited pipe payload exceeds ${maxBytes} bytes`);
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}

/** 关闭原生句柄（Windows HANDLE / POSIX fd）。 */
export async function closeNativeHandle(handle: bigint): Promise<void> {
  if (process.platform === "win32") {
    (await getExtendedKernelApi()).closeHandle(handle);
    return;
  }
  closeSync(Number(handle));
}

/** 创建进程并只继承 std 与 extraHandles 列出的句柄。 */
export async function spawnWithInheritedHandles(
  cmdline: string,
  environment: Buffer | null,
  cwd: string | null,
  std: StdHandles,
  extraHandles: readonly bigint[],
  flags = CREATE_NEW_PROCESS_GROUP,
): Promise<Spawned> {
  return (await getExtendedKernelApi()).spawnWithHandles(cmdline, environment, cwd, std, extraHandles, flags);
}

/** 判断 stdin 是否是交互式 Windows 控制台。 */
export async function isConsoleStdin(): Promise<boolean> {
  if (process.platform !== "win32") return Boolean(process.stdin.isTTY);
  return (await getExtendedKernelApi()).isConsoleStdin();
}

/** 在关闭回显下从控制台读取一行密钥（--tty 专用）；非控制台 stdin 返回 null。 */
export async function readHiddenConsoleLine(): Promise<string | null> {
  if (process.platform !== "win32") return null;
  return (await getExtendedKernelApi()).readHiddenConsoleLine();
}
