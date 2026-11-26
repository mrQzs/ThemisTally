"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { allowPermission } = require("../src/permissions.js");
const { isServiceUrl } = require("../src/window.js");
const { isShellPageUrl } = require("../src/shellprotocol.js");

const NAME = "clipboard-sanitized-write";
const ORIGIN = "http://127.0.0.1:8123";
const OWN = ORIGIN + "/";
const MAIN_PATH = path.join(__dirname, "..", "main.js");

// 服务窗口的来源判定：与主进程给 guardedWindow 的同一条规则（凭据窗口、两个分支的服务窗口都吃它）
const service = (url) => isServiceUrl(url, ORIGIN);
// 总回真的替身：只在这一组里用，为的是让 typeof 判定成为唯一能拒绝的理由
const yes = () => true;

function call(permission, url, nav) {
  return allowPermission(permission, url, nav);
}

test("规则 1：权限名逐字等于 clipboard-sanitized-write 才继续", () => {
  assert.equal(call(NAME, OWN, service), true);
  // 超串、子串、大小写不同、空串与别的权限名都拒
  assert.equal(call("clipboard-sanitized-write2", OWN, service), false);
  assert.equal(call("clipboard", OWN, service), false);
  assert.equal(call("Clipboard-Sanitized-Write", OWN, service), false);
  assert.equal(call("", OWN, service), false);
  assert.equal(call("clipboard-read", OWN, service), false);
  assert.equal(call("notifications", OWN, service), false);
  assert.equal(call("media", OWN, service), false);
  assert.equal(call("geolocation", OWN, service), false);
});

test("规则 2：地址必须是字符串（这一组用总回真的 allowNavigation）", () => {
  assert.equal(call(NAME, undefined, yes), false);
  assert.equal(call(NAME, null, yes), false);
  assert.equal(call(NAME, 7, yes), false);
  assert.equal(call(NAME, { origin: ORIGIN }, yes), false);
  assert.equal(call(NAME, true, yes), false);
  assert.equal(call(NAME, OWN, yes), true);
});

test("规则 3：allowNavigation 必须是函数", () => {
  assert.equal(call(NAME, OWN, undefined), false);
  assert.equal(call(NAME, OWN, null), false);
  assert.equal(call(NAME, OWN, "yes"), false);
  assert.equal(call(NAME, OWN, 1), false);
  assert.equal(call(NAME, OWN, { call: () => true }), false);
  assert.equal(call(NAME, OWN, true), false);
});

test("规则 4：allowNavigation 必须严格回 true，抛错也算拒", () => {
  assert.equal(call(NAME, OWN, () => false), false);
  assert.equal(call(NAME, OWN, () => 1), false);
  assert.equal(call(NAME, OWN, () => "true"), false);
  assert.equal(call(NAME, OWN, () => ({})), false);
  assert.equal(call(NAME, OWN, () => null), false);
  assert.equal(call(NAME, OWN, () => undefined), false);
  assert.equal(call(NAME, OWN, () => {
    throw new Error("boom");
  }), false);
  assert.equal(call(NAME, OWN, yes), true);
});

test("规则 5：三条都过才放行，返回值严格是布尔，allowNavigation 收到的是 requestingUrl", () => {
  const allowed = call(NAME, OWN, service);
  assert.equal(allowed, true);
  assert.equal(typeof allowed, "boolean");
  assert.equal(typeof call("clipboard-read", OWN, service), "boolean");
  assert.equal(typeof call(NAME, undefined, yes), "boolean");
  let seen = "没有被调用";
  call(NAME, OWN + "attempt/x", (url) => {
    seen = url;
    return true;
  });
  assert.equal(seen, OWN + "attempt/x");
});

test("服务窗口放行：本 origin 的地址（带尾斜杠、带路径与查询串、不带尾斜杠）", () => {
  assert.equal(call(NAME, OWN, service), true);
  assert.equal(call(NAME, OWN + "attempt/abc?tab=report#top", service), true);
  assert.equal(call(NAME, ORIGIN, service), true);
});

test("服务窗口拒绝：另一个端口、另一个主机、另一种协议与解析不了的地址", () => {
  assert.equal(call(NAME, "http://127.0.0.1:9999/", service), false);
  assert.equal(call(NAME, "http://localhost:8123/", service), false);
  assert.equal(call(NAME, "themis-shell://app/", service), false);
  assert.equal(call(NAME, "not a url", service), false);
});

test("服务窗口同一条判定只放写入：clipboard-read 与别的权限名都拒", () => {
  assert.equal(call("clipboard-read", OWN, service), false);
  assert.equal(call("clipboard-read", OWN + "attempt/abc?tab=report#top", service), false);
  assert.equal(call("notifications", OWN, service), false);
  assert.equal(call("media", OWN, service), false);
  assert.equal(call("geolocation", OWN, service), false);
  assert.equal(call("", OWN, service), false);
  assert.equal(call("Clipboard-Sanitized-Write", OWN, service), false);
  assert.equal(call("clipboard-sanitized-write2", OWN, service), false);
  assert.equal(call("clipboard", OWN, service), false);
});

test("外壳页窗口按 isShellPageUrl 放行，服务页地址拒", () => {
  assert.equal(call(NAME, "themis-shell://app/", isShellPageUrl), true);
  assert.equal(call(NAME, "themis-shell://app/index.html#/first-run", isShellPageUrl), true);
  assert.equal(call(NAME, OWN, isShellPageUrl), false);
});

// 括号配平取调用文本：不写依赖行号的正则，注释与字符串都跳过
function matchBracket(text, openAt) {
  const closeFor = { "(": ")", "{": "}" };
  const stack = [];
  let i = openAt;
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (c === "(" || c === "{") stack.push(closeFor[c]);
    else if (c === ")" || c === "}") {
      if (stack.length === 0 || stack[stack.length - 1] !== c) return -1;
      stack.pop();
      if (stack.length === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function callSpan(text, token) {
  const at = text.indexOf(token);
  if (at < 0) return "";
  const end = matchBracket(text, at + token.length - 1);
  return end < 0 ? "" : text.slice(at, end + 1);
}

function functionBody(text, header) {
  const at = text.indexOf(header);
  if (at < 0) return "";
  const paramsEnd = matchBracket(text, at + header.length - 1);
  if (paramsEnd < 0) return "";
  const brace = text.indexOf("{", paramsEnd + 1);
  if (brace < 0) return "";
  const end = matchBracket(text, brace);
  return end < 0 ? "" : text.slice(at, end + 1);
}

const flat = (text) => text.replace(/\s+/g, "");

test("main.js 接线：请求与检查两个处理函数都接同一条判定", () => {
  const text = fs.readFileSync(MAIN_PATH, "utf8").replace(/\r\n/g, "\n");
  const body = functionBody(text, "function guardedWindow(");
  assert.ok(body.length > 0, "main.js 里应有 function guardedWindow(");

  const request = callSpan(body, "setPermissionRequestHandler(");
  assert.ok(request.length > 0, "guardedWindow 体内应注册 setPermissionRequestHandler");
  const reqFlat = flat(request);
  assert.ok(reqFlat.includes("callback(allowPermission(permission,details?.requestingUrl,allowNavigation)"), request);
  assert.ok(reqFlat.includes("allowNavigation"), request);
  assert.ok(!reqFlat.includes("callback(false)"), "请求处理函数不再一律拒绝");

  const check = callSpan(body, "setPermissionCheckHandler(");
  assert.ok(check.length > 0, "guardedWindow 体内应注册 setPermissionCheckHandler");
  const checkFlat = flat(check);
  assert.ok(
    checkFlat.includes("=>allowPermission(permission,details?.requestingUrl??requestingOrigin,allowNavigation)"),
    check,
  );
  assert.ok(checkFlat.includes("allowNavigation"), check);
  assert.ok(!checkFlat.includes("=>false)"), "检查处理函数不再一律拒绝");
  assert.ok(!checkFlat.includes("callback(false)"), "检查处理函数不走 callback");

  // 两个处理函数各只注册一处，且都在 guardedWindow 体内：五个窗口都经同一个工厂拿自己的会话
  assert.equal(text.split("setPermissionRequestHandler(").length - 1, 1);
  assert.equal(text.split("setPermissionCheckHandler(").length - 1, 1);
  assert.ok(body.includes("setPermissionRequestHandler("), "请求处理函数应注册在 guardedWindow 体内");
  assert.ok(body.includes("setPermissionCheckHandler("), "检查处理函数应注册在 guardedWindow 体内");
});
