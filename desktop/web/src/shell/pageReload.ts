// 当前页刷新登记处（合同「当前页刷新登记处」）：叶子模块，不引 routes、shortcuts、api、页面与组件。
// PageFrame 挂载时登记 [刷新] 那条路的 reload（request(true)，与按钮同一条路），Ctrl+R 经这里找到
// 当前页重读一次。同一时刻可以有多个登记（页签切换时旧页面的登记在卸载时撤销）：模块内按登记先后
// 排一个列表，最后登记、仍挂载的那个优先，不靠时间戳。

type Reload = () => void | Promise<void>;

const registrations: Reload[] = [];

/** 登记当前页的 reload，返回撤销函数（只撤掉自己那一次登记，可重复调）。 */
export function registerPageReload(fn: () => void | Promise<void>): () => void {
  registrations.push(fn);
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    const at = registrations.indexOf(fn);
    if (at >= 0) registrations.splice(at, 1);
  };
}

/** 让最后登记的那个页面重读一次；没有登记就什么都不做，回 false。 */
export function reloadCurrentPage(): boolean {
  const reload = registrations[registrations.length - 1];
  if (reload === undefined) return false;
  reload();
  return true;
}
