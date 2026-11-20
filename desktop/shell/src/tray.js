"use strict";

// 托盘的提示文字与「关服务窗口是隐藏还是放行」两处判定：抽成纯模块，是为了不靠真 Electron 窗口
// 也能单测。破折号是 U+2014（em dash），两侧各一个半角空格；没有可用名字时连破折号与尾随空格都不给。
const TOOLTIP_PREFIX = "Themis Tally \u2014 ";

function trayTooltip(name) {
  if (typeof name !== "string" || name === "") return "Themis Tally";
  return TOOLTIP_PREFIX + name;
}

// 三个标志只有严格等于 true 才算真，缺字段等价于假。
// 只有「不是退出收尾、关的正是当前服务窗口、服务也没自己退」三种同时成立才隐藏；其余一律放行
// ——外壳自己关服务窗口的那几条路（意外退出先置 gone、切换仓库先清 current、退出收尾先置 quitting）
// 都靠这三个标志天然放行，不会把外壳自己的关窗误拦成隐藏。
function closeAction(state) {
  const flags = typeof state === "object" && state !== null ? state : {};
  if (flags.quitting !== true && flags.current === true && flags.gone !== true) return "hide";
  return "allow";
}

module.exports = { trayTooltip, closeAction };
