// 宿主接口的凭据小窗口读取点：服务窗口 preload 暴露的 openSecretWindow。凭据页只经本模块开一次性录入窗口，
// 别处不直接碰那个宿主对象。读法照 hostRepos.ts——用类型断言取宿主对象，成员判成函数才算有凭据窗口能力；
// 调用抛错、promise 拒绝或回值形状不对时收敛成固定的失败信封，不把异常抛到调用方。
export type HostSecretWindowResult = { ok: true } | { ok: false; reason: string };

interface HostBridge {
  openSecretWindow?: (url: string, jobId: string) => unknown;
}

function hostBridge(): HostBridge | null {
  return (window as unknown as { themisHost?: HostBridge | null }).themisHost ?? null;
}

/** 有没有凭据窗口能力：openSecretWindow 是函数才 true；只判断，不调用。 */
export function hostHasSecretWindow(): boolean {
  const host = hostBridge();
  return typeof host?.openSecretWindow === 'function';
}

// 开窗信封：{ok:true} 原样；{ok:false, reason 非空字符串} 原样；别的形状（不是对象、ok 非布尔、
// ok:false 而 reason 空/非字符串）→ internal。
function readSecretWindowResult(value: unknown): HostSecretWindowResult {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'internal' };
  const r = value as { ok?: unknown; reason?: unknown };
  if (r.ok === true) return { ok: true };
  if (r.ok === false && typeof r.reason === 'string' && r.reason.length > 0) {
    return { ok: false, reason: r.reason };
  }
  return { ok: false, reason: 'internal' };
}

/** 开凭据小窗口：只把 url、jobId 两个实参转交出去。拿不到能力 → unavailable；同步抛 / 拒绝 / 形状不对 → internal。 */
export function hostOpenSecretWindow(url: string, jobId: string): Promise<HostSecretWindowResult> {
  const open = hostBridge()?.openSecretWindow;
  if (typeof open !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });
  try {
    return Promise.resolve(open(url, jobId)).then(readSecretWindowResult, (): HostSecretWindowResult => ({ ok: false, reason: 'internal' }));
  } catch {
    return Promise.resolve({ ok: false, reason: 'internal' });
  }
}
