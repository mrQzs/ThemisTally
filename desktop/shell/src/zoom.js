"use strict";

// 窗口缩放档位（站主 2026-11-25 用 Electron 44.9.0 实测核实，合同「外壳缩放」）：八个固定档，
// 每个窗口各持自己的系数、互不影响，不持久化（新窗口从 1.0 起）。
// setZoomFactor 之后 getZoomFactor 读回有 2.2e-16 量级的浮点误差，所以档位比较按 0.001 容差：
// 与某一档的差不超过容差就视为「就在这一档」，否则按普通大小关系取相邻的一档。

const ZOOM_STEPS = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

const ZOOM_TOLERANCE = 0.001;

// 当前值落在哪一档：不落在任何一档上时给 -1（调用方按大小关系取相邻档）。
function stepIndexOf(current) {
  for (let i = 0; i < ZOOM_STEPS.length; i += 1) {
    if (Math.abs(ZOOM_STEPS[i] - current) <= ZOOM_TOLERANCE) return i;
  }
  return -1;
}

// 这一键归不归缩放管：归管就给新系数，不归管给 null（调用方一个动作都不做）。
// 只认 keyDown 与 control，按 input.key 判不按 code：Ctrl+= 与 Ctrl+Shift+= 都报「=」/「+」，
// 小键盘加号报「+」、小键盘减号报「-」、小键盘 0 报「0」。Ctrl+1…9 与 Ctrl+0 归前端，这里返回 null。
function nextZoomFactor(input, current) {
  if (input === null || typeof input !== "object") return null;
  if (typeof current !== "number" || !Number.isFinite(current)) return null;
  if (input.type !== "keyDown") return null;
  if (!input.control || input.alt || input.meta) return null;
  if (typeof input.key !== "string") return null;
  let mode = null;
  // 「+」允许带 Shift（Ctrl+Shift+= 与小键盘加号都报它）；「=」「-」「0」不许带 Shift。
  if (input.key === "+") mode = "in";
  else if (input.key === "=" && !input.shift) mode = "in";
  else if (input.key === "-" && !input.shift) mode = "out";
  else if (input.key === "0" && !input.shift) mode = "reset";
  if (mode === null) return null;
  if (mode === "reset") return 1.0;
  const at = stepIndexOf(current);
  if (mode === "in") {
    // 到头停住：已在最大一档就仍是它（按键照样被调用方拦下）。
    if (at >= 0) return at + 1 < ZOOM_STEPS.length ? ZOOM_STEPS[at + 1] : ZOOM_STEPS[at];
    for (let i = 0; i < ZOOM_STEPS.length; i += 1) {
      if (ZOOM_STEPS[i] > current) return ZOOM_STEPS[i];
    }
    return ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
  if (at >= 0) return at > 0 ? ZOOM_STEPS[at - 1] : ZOOM_STEPS[0];
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
    if (ZOOM_STEPS[i] < current) return ZOOM_STEPS[i];
  }
  return ZOOM_STEPS[0];
}

module.exports = { ZOOM_STEPS, nextZoomFactor };
