"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ZOOM_STEPS, nextZoomFactor } = require("../src/zoom.js");

// before-input-event 的 input 形状（站主 2026-11-25 实测 Electron 44.9.0）：Ctrl+= 报「=」/Equal、
// Ctrl+Shift+= 报「+」/Equal、小键盘加号报「+」/NumpadAdd、小键盘减号报「-」/NumpadSubtract、
// 小键盘 0 报「0」/Numpad0。判键只看 keyDown：被拦的 keyDown 之后同一键的 keyUp 不再触发。
function key(keyName, extra) {
  return Object.assign({ type: "keyDown", key: keyName, control: true }, extra || {});
}

test("ZOOM_STEPS：八个固定档，逐字", () => {
  assert.deepEqual(ZOOM_STEPS, [0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]);
  assert.equal(ZOOM_STEPS.length, 8);
});

test("放大：=、带 Shift 的 +、小键盘加号各放大一档", () => {
  assert.equal(nextZoomFactor(key("="), 1.0), 1.1);
  assert.equal(nextZoomFactor(key("+", { shift: true }), 1.0), 1.1);
  assert.equal(nextZoomFactor(key("+", { code: "NumpadAdd" }), 1.0), 1.1);
  // 逐档往上：每一档放大都落到下一档。
  for (let i = 0; i < ZOOM_STEPS.length - 1; i += 1) {
    assert.equal(nextZoomFactor(key("="), ZOOM_STEPS[i]), ZOOM_STEPS[i + 1]);
  }
});

test("缩小：- 与小键盘减号各缩小一档", () => {
  assert.equal(nextZoomFactor(key("-"), 1.0), 0.9);
  assert.equal(nextZoomFactor(key("-", { code: "NumpadSubtract" }), 1.0), 0.9);
  for (let i = 1; i < ZOOM_STEPS.length; i += 1) {
    assert.equal(nextZoomFactor(key("-"), ZOOM_STEPS[i]), ZOOM_STEPS[i - 1]);
  }
});

test("复原：0 与小键盘 0 都回到 100%", () => {
  assert.equal(nextZoomFactor(key("0"), 1.5), 1.0);
  assert.equal(nextZoomFactor(key("0", { code: "Numpad0" }), 2.0), 1.0);
  assert.equal(nextZoomFactor(key("0"), 0.8), 1.0);
});

test("两端停住：2.0 放大仍 2.0、0.8 缩小仍 0.8", () => {
  assert.equal(nextZoomFactor(key("="), 2.0), 2.0);
  assert.equal(nextZoomFactor(key("+", { shift: true }), 2.0), 2.0);
  assert.equal(nextZoomFactor(key("-"), 0.8), 0.8);
});

test("不在档位上的当前值照同一规则：1.05 放大得 1.1、缩小得 1.0", () => {
  assert.equal(nextZoomFactor(key("="), 1.05), 1.1);
  assert.equal(nextZoomFactor(key("-"), 1.05), 1.0);
  assert.equal(nextZoomFactor(key("="), 0.85), 0.9);
  assert.equal(nextZoomFactor(key("-"), 0.85), 0.8);
});

test("浮点误差按 0.001 容差：读回值差一丝也算就在那一档", () => {
  assert.equal(nextZoomFactor(key("="), 1.0999999999999999), 1.25);
  assert.equal(nextZoomFactor(key("="), 1.7499999999999998), 2.0);
  assert.equal(nextZoomFactor(key("-"), 0.9999999999999999), 0.9);
  // 差出一档以上（0.001 容差之外）就按大小关系取相邻档，不当成同一档。
  assert.equal(nextZoomFactor(key("="), 1.101), 1.25);
  assert.equal(nextZoomFactor(key("-"), 1.099), 1.0);
});

test("只认 keyDown：keyUp 与别的 type 都不归我管", () => {
  assert.equal(nextZoomFactor(Object.assign(key("="), { type: "keyUp" }), 1.0), null);
  assert.equal(nextZoomFactor(Object.assign(key("="), { type: "keypress" }), 1.0), null);
  assert.equal(nextZoomFactor(Object.assign(key("="), { type: "char" }), 1.0), null);
});

test("不带 Ctrl 的 =/-/0/+ 都不归我管", () => {
  assert.equal(nextZoomFactor({ type: "keyDown", key: "=" }, 1.0), null);
  assert.equal(nextZoomFactor({ type: "keyDown", key: "-" }, 1.0), null);
  assert.equal(nextZoomFactor({ type: "keyDown", key: "0" }, 1.0), null);
  assert.equal(nextZoomFactor({ type: "keyDown", key: "+", shift: true }, 1.0), null);
  // 同一个键带上 control 就归我管（反例的合法基线）。
  assert.equal(nextZoomFactor(key("="), 1.0), 1.1);
});

test("Ctrl+1、Ctrl+Insert（NumLock 关时的小键盘 0）、Escape、a、ArrowRight 都不归我管", () => {
  assert.equal(nextZoomFactor(key("1"), 1.0), null);
  assert.equal(nextZoomFactor(key("Insert", { code: "Numpad0" }), 1.0), null);
  assert.equal(nextZoomFactor(key("Escape"), 1.0), null);
  assert.equal(nextZoomFactor(key("a"), 1.0), null);
  assert.equal(nextZoomFactor(key("ArrowRight"), 1.0), null);
});

test("带 Alt 或 Meta 的组合不归我管", () => {
  assert.equal(nextZoomFactor(key("=", { alt: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("+", { alt: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("=", { meta: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("-", { meta: true }), 1.0), null);
});

test("=/-/0 不许带 Shift；+ 允许带 Shift", () => {
  assert.equal(nextZoomFactor(key("=", { shift: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("-", { shift: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("0", { shift: true }), 1.0), null);
  assert.equal(nextZoomFactor(key("+", { shift: true }), 1.0), 1.1);
  assert.equal(nextZoomFactor(key("+"), 1.0), 1.1);
});

test("入参不合法：不抛异常，返回 null", () => {
  assert.equal(nextZoomFactor(key("="), NaN), null);
  assert.equal(nextZoomFactor(key("="), "abc"), null);
  assert.equal(nextZoomFactor(key("=")), null);
  assert.equal(nextZoomFactor(key("="), null), null);
  assert.equal(nextZoomFactor(null, 1.0), null);
  assert.equal(nextZoomFactor(undefined, 1.0), null);
  assert.equal(nextZoomFactor(key(undefined), 1.0), null);
  assert.equal(nextZoomFactor("=", 1.0), null);
});
