"use strict";

// 只放这一种权限：网页 navigator.clipboard.writeText 用的权限名就是它（站主 2026-11-26 实测 Electron 44.9.0）。
// 写入成败看请求处理函数、permissions.query 的结果看检查处理函数，两处都走本函数；来源判定由调用方给。
const NAME = "clipboard-sanitized-write";

function allowPermission(permission, requestingUrl, allowNavigation) {
  if (permission !== NAME) return false;
  if (typeof requestingUrl !== "string") return false;
  if (typeof allowNavigation !== "function") return false;
  try {
    return allowNavigation(requestingUrl) === true;
  } catch {
    return false;
  }
}

module.exports = { allowPermission };
