// 进程是否还在：pi_dispatch.pid_alive 的 TS 实现（迁移第 ① 步，目录锁的接管判断用它）。
//   pid 为 0 或没有：null（不知道）
//   Windows（第 226 轮）：process.kill(pid, 0)，不起子进程、不开线程。Node 与 Bun 都经 libuv 的 uv_kill（实测两边报的 errno 都是
//     libuv 的 -4040、-4048）：OpenProcess 开不出时没有这个进程报 ESRCH、拒绝访问报 EPERM；开得出就看退出码还是不是
//     STILL_ACTIVE，已退出（只是还有人拿着句柄）也报 ESRCH。ESRCH 为 false，EPERM（进程在、只是不让问）为 true，别的错误为
//     null（pid 超出 32 位整数时报 ERR_INVALID_ARG_TYPE，Python 那边同样答 None）。uv_kill 要的权限比 Python 那份多（还要
//     结束进程与同步），两边只在造出来的两种进程上答得不同：退出码恰是 259 的、已退出却只让查询不让结束的（r3 文档第 226 轮）。
//     原来起 tasklist：11-25 控制台没了起不来，一直是 null，接手不了主人已死的车道锁
//   POSIX：kill(pid, 0)，ESRCH 为 false，EPERM（进程在、只是没权限）为 true
export function pidAlive(pid: number | null | undefined): boolean | null {
  if (!pid) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform === "win32") return code === "ESRCH" ? false : code === "EPERM" ? true : null;
    return code === "EPERM";
  }
}
