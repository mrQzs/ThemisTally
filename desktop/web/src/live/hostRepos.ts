// 宿主接口的仓库三操作（列清单、切换、添加）读取点：服务窗口 preload 暴露的那组函数里的三个成员。
// TitleBar 只经本模块取数，别处不直接碰那个宿主对象。读法照 hostSettings.ts——用类型断言取宿主对象，
// 三个成员都判成函数才算有仓库能力；调用抛错或回值形状不对时收敛成固定的失败信封，不把异常抛到调用方。
export interface HostRepo {
  id: string;
  name: string;
  current: boolean;
}

export type HostRepoResult = { ok: true } | { ok: false; reason: string };
export type HostAddRepoResult = { ok: true; id: string } | { ok: false; reason: string };

interface HostBridge {
  listRepos?: () => unknown;
  switchRepo?: (id: string) => unknown;
  addRepo?: () => unknown;
}

function hostBridge(): HostBridge | null {
  return (window as unknown as { themisHost?: HostBridge | null }).themisHost ?? null;
}

/** 有没有仓库能力：三个成员都是函数才 true；只判断，不调用。 */
export function hostHasRepoOps(): boolean {
  const host = hostBridge();
  return (
    typeof host?.listRepos === 'function' &&
    typeof host?.switchRepo === 'function' &&
    typeof host?.addRepo === 'function'
  );
}

// 只留 id 是非空字符串的条目；name 是字符串才用、否则回退成 id；current 只认 === true；条目不是对象就丢掉；
// 多余键（如 path）自然不进结果。信封形状不对（不是对象、ok 不为 true、repos 不是数组）回 null；空数组照回 []。
function readRepoList(value: unknown): HostRepo[] | null {
  if (value === null || typeof value !== 'object') return null;
  const envelope = value as { ok?: unknown; repos?: unknown };
  if (envelope.ok !== true || !Array.isArray(envelope.repos)) return null;
  const out: HostRepo[] = [];
  for (const entry of envelope.repos) {
    if (entry === null || typeof entry !== 'object') continue;
    const item = entry as { id?: unknown; name?: unknown; current?: unknown };
    if (typeof item.id !== 'string' || item.id.length === 0) continue;
    out.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : item.id,
      current: item.current === true,
    });
  }
  return out;
}

// 切换信封：{ok:true} 原样；{ok:false, reason 非空字符串} 原样；别的形状（含 reason 空/非字符串、ok 非布尔）→ internal。
function readRepoResult(value: unknown): HostRepoResult {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'internal' };
  const r = value as { ok?: unknown; reason?: unknown };
  if (r.ok === true) return { ok: true };
  if (r.ok === false && typeof r.reason === 'string' && r.reason.length > 0) {
    return { ok: false, reason: r.reason };
  }
  return { ok: false, reason: 'internal' };
}

// 添加信封：{ok:true, id 非空字符串} 原样；{ok:false, reason 非空字符串} 原样；别的形状 → internal。
function readAddResult(value: unknown): HostAddRepoResult {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'internal' };
  const r = value as { ok?: unknown; id?: unknown; reason?: unknown };
  if (r.ok === true && typeof r.id === 'string' && r.id.length > 0) {
    return { ok: true, id: r.id };
  }
  if (r.ok === false && typeof r.reason === 'string' && r.reason.length > 0) {
    return { ok: false, reason: r.reason };
  }
  return { ok: false, reason: 'internal' };
}

/** 列仓库：拿不到能力、同步抛 / promise 拒绝、信封形状不对都 resolve(null)；否则 resolve 过滤后的数组。 */
export function hostListRepos(): Promise<HostRepo[] | null> {
  const list = hostBridge()?.listRepos;
  if (typeof list !== 'function') return Promise.resolve(null);
  try {
    return Promise.resolve(list()).then(readRepoList, () => null);
  } catch {
    return Promise.resolve(null);
  }
}

/** 切换仓库：只把 id 一个实参转交出去。拿不到能力 → unavailable；调用抛错 / 形状不对 → internal。 */
export function hostSwitchRepo(id: string): Promise<HostRepoResult> {
  const sw = hostBridge()?.switchRepo;
  if (typeof sw !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });
  try {
    return Promise.resolve(sw(id)).then(readRepoResult, (): HostRepoResult => ({ ok: false, reason: 'internal' }));
  } catch {
    return Promise.resolve({ ok: false, reason: 'internal' });
  }
}

/** 添加仓库：不收实参。拿不到能力 → unavailable；调用抛错 / 形状不对 → internal。 */
export function hostAddRepo(): Promise<HostAddRepoResult> {
  const add = hostBridge()?.addRepo;
  if (typeof add !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });
  try {
    return Promise.resolve(add()).then(readAddResult, (): HostAddRepoResult => ({ ok: false, reason: 'internal' }));
  } catch {
    return Promise.resolve({ ok: false, reason: 'internal' });
  }
}
