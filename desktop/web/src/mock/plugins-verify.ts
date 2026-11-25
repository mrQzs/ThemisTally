// 插件核对夹具（T076 第 5 步）：src/mock 下的桩只能是 .ts（不加 JSON）。形状只写真内核交得出的字段
// （scripts/kit_plugins.py 的 cmd_verify 与 ts/packages/ui/src/redaction.ts 的 PLUGINS_VERIFY_ALLOW）：
// ok、plugins_root_link、plugins 每行 id/lock/resource/problems，加 not_installed 与 problems。lock 取
// 「一致/漂移/无效/本轮不支持」四值，resource 取「一致/不一致」或 null（链接类失败）；problems 是自由文字，
// 这里只写普通文字（不放像凭据的内容，脱敏会整条遮掉）。
// 纯类型导入（编译后擦除，不产生运行时循环）。
import type { PluginsVerifyData, PluginsVerifyRow } from '../api';

// 三行：两行锁与资源都是一致，docs-checks 漂移且资源不一致（问题只写一句普通文字）。
export const PLUGINS_VERIFY_DATA: PluginsVerifyData = {
  ok: false,
  plugins_root_link: false,
  plugins: [
    { id: "decisions", lock: "一致", resource: "一致", problems: [] },
    { id: "code-change", lock: "一致", resource: "一致", problems: [] },
    { id: "docs-checks", lock: "漂移", resource: "不一致", problems: ["lock.json：锁与内容不一致"] },
  ],
  not_installed: [],
  problems: [],
};

// 空样例：一个插件都没有（没有装插件时的内核输出）。
export const EMPTY_PLUGINS_VERIFY: PluginsVerifyData = {
  ok: true,
  plugins_root_link: false,
  plugins: [],
  not_installed: [],
  problems: [],
};

/** 深拷贝一份：桩数据不许被上一次读改坏（照 api.ts 的 clone 口径）。 */
export function copyPluginsVerify(data: PluginsVerifyData): PluginsVerifyData {
  return {
    ok: data.ok,
    plugins_root_link: data.plugins_root_link,
    plugins: data.plugins.map((row: PluginsVerifyRow) => ({ ...row, problems: [...row.problems] })),
    not_installed: [...data.not_installed],
    problems: [...data.problems],
  };
}

/** 桩按 id 过滤：id 在表里只给那一行，不在表里给 null。 */
export function pluginsVerifyRow(id: string): PluginsVerifyRow | null {
  return PLUGINS_VERIFY_DATA.plugins.find((row) => row.id === id) ?? null;
}
