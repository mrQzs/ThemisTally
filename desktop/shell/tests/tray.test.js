"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { trayTooltip, closeAction } = require("../src/tray.js");

test("导出形状：恰好 trayTooltip 与 closeAction 两个函数", () => {
  assert.deepEqual(Object.keys(require("../src/tray.js")).sort(), ["closeAction", "trayTooltip"]);
  assert.equal(typeof trayTooltip, "function");
  assert.equal(typeof closeAction, "function");
});

test("trayTooltip：有仓库名时逐字是 Themis Tally — <名字>（破折号用 \\u2014 转义写法断言）", () => {
  assert.equal(trayTooltip("demo"), "Themis Tally \u2014 demo");
  assert.equal(trayTooltip("仓库 甲"), "Themis Tally \u2014 仓库 甲");
});

test("trayTooltip：破折号两侧各一个半角空格、没有尾随空白", () => {
  const got = trayTooltip("demo");
  assert.ok(got.startsWith("Themis Tally \u2014 "), "前缀逐字是 Themis Tally — 加一个空格");
  assert.equal(got.indexOf("\u2014"), "Themis Tally ".length, "破折号紧跟在一个半角空格之后");
  assert.equal(got.indexOf("\u2014 ", "Themis Tally ".length), "Themis Tally ".length, "破折号之后也只有一个半角空格");
  assert.ok(!/\s$/.test(got), "不许有尾随空白");
});

test("trayTooltip：空名与非字符串退回逐字的 Themis Tally", () => {
  for (const bad of ["", null, undefined, 0, 123, true, {}, []]) {
    assert.equal(trayTooltip(bad), "Themis Tally", "入参 " + JSON.stringify(bad));
  }
  assert.equal(trayTooltip("").length, "Themis Tally".length, "空名不给破折号、也不给尾随空格");
});

test("closeAction：8 种布尔组合只有 {quitting:false,current:true,gone:false} 回 hide", () => {
  for (const quitting of [false, true]) {
    for (const current of [false, true]) {
      for (const gone of [false, true]) {
        const want = !quitting && current && !gone ? "hide" : "allow";
        assert.equal(closeAction({ quitting, current, gone }), want, JSON.stringify({ quitting, current, gone }));
      }
    }
  }
});

test("closeAction：缺字段等价于假（缺 current 就放行；缺 quitting 与缺 gone 仍算 hide）", () => {
  assert.equal(closeAction({}), "allow");
  assert.equal(closeAction({ quitting: false, gone: false }), "allow", "缺 current");
  assert.equal(closeAction({ current: true }), "hide", "缺 quitting 等价于假，缺 gone 也等价于假");
  assert.equal(closeAction({ quitting: false, current: true }), "hide", "缺 gone 等价于假");
});

test("closeAction：入参不是对象 → allow，不抛错", () => {
  for (const bad of [null, undefined, 0, 123, "x"]) {
    assert.equal(closeAction(bad), "allow", "入参 " + JSON.stringify(bad));
  }
});

test("closeAction：三个标志只有严格等于 true 才算真", () => {
  assert.equal(closeAction({ quitting: 0, current: true, gone: false }), "hide", "quitting:0 算假");
  assert.equal(closeAction({ quitting: null, current: true, gone: undefined }), "hide", "null / undefined 算假");
  assert.equal(closeAction({ quitting: false, current: 1, gone: false }), "allow", "current:1 不算真");
  assert.equal(closeAction({ quitting: false, current: "yes", gone: false }), "allow", "current 的真值但非严格 true 算假");
  assert.equal(closeAction({ quitting: false, current: true, gone: 0 }), "hide", "gone:0 算假");
  assert.equal(closeAction({ quitting: false, current: true, gone: null }), "hide", "gone:null 算假");
  assert.equal(closeAction({ quitting: 1, current: true, gone: false }), "hide", "quitting:1 不是严格 true，仍算假");
});
