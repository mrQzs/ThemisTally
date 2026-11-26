// 宿主接口的打开与定位读取点：服务窗口 preload 暴露的 openExternal(url) 与 reveal(relPath)。
// 任务页只经本模块调这两个宿主能力，别处不直接碰那个宿主对象。读法照 hostSecrets.ts——
// 用类型断言取宿主对象，成员判成函数才算有能力；调用抛错、promise 拒绝或回值形状不对时
// 收敛成固定的失败信封，不把异常抛到调用方。
export type HostOpenResult = { ok: true } | { ok: false; reason: string };

interface HostBridge {
  openExternal?: (url: string) => unknown;
  reveal?: (relPath: string) => unknown;
}

function hostBridge(): HostBridge | null {
  return (window as unknown as { themisHost?: HostBridge | null }).themisHost ?? null;
}

/** 有没有 openExternal 能力：openExternal 是函数才 true；只判断，不调用。 */
export function hostHasOpenExternal(): boolean {
  const host = hostBridge();
  return typeof host?.openExternal === 'function';
}

/** 有没有 reveal 能力：reveal 是函数才 true；只判断，不调用。 */
export function hostHasReveal(): boolean {
  const host = hostBridge();
  return typeof host?.reveal === 'function';
}

// 开窗信封：{ok:true} 原样；{ok:false, reason 非空字符串} 原样；别的形状（不是对象、ok 非布尔、
// ok:false 而 reason 空/非字符串）→ internal。
function readOpenResult(value: unknown): HostOpenResult {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'internal' };
  const r = value as { ok?: unknown; reason?: unknown };
  if (r.ok === true) return { ok: true };
  if (r.ok === false && typeof r.reason === 'string' && r.reason.length > 0) {
    return { ok: false, reason: r.reason };
  }
  return { ok: false, reason: 'internal' };
}

/** 打开外部链接：只把 url 这一个实参转交出去。拿不到能力 → unavailable；同步抛 / 拒绝 / 形状不对 → internal。 */
export function hostOpenExternal(url: string): Promise<HostOpenResult> {
  const open = hostBridge()?.openExternal;
  if (typeof open !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });
  try {
    return Promise.resolve(open(url)).then(readOpenResult, (): HostOpenResult => ({ ok: false, reason: 'internal' }));
  } catch {
    return Promise.resolve({ ok: false, reason: 'internal' });
  }
}

/** 在资源管理器里定位：只把 relPath 这一个实参转交出去。拿不到能力 → unavailable；同步抛 / 拒绝 / 形状不对 → internal。 */
export function hostReveal(relPath: string): Promise<HostOpenResult> {
  const reveal = hostBridge()?.reveal;
  if (typeof reveal !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });
  try {
    return Promise.resolve(reveal(relPath)).then(readOpenResult, (): HostOpenResult => ({ ok: false, reason: 'internal' }));
  } catch {
    return Promise.resolve({ ok: false, reason: 'internal' });
  }
}
