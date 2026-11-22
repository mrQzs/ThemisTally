"use strict";

const path = require("node:path");

// 外壳自己的文件在 resources/app.asar 里，所以 __dirname 打包后指向 asar 内部；asar 里的路径读不了
// 另一个进程（服务）要用的资源，前端产物因此放在 asar 之外的 resources/web。
// 服务程序同理：resources/service/themis-ui.exe（片 B）。
function shellAssetsRoot(options) {
  const opts = options || {};
  if (opts.isPackaged) return path.join(opts.resourcesPath, "web");
  return path.join(opts.dirname, "..", "web", "dist");
}

function serviceProgramPath(options) {
  const opts = options || {};
  if (!opts.isPackaged) return "";
  return path.join(opts.resourcesPath, "service", "themis-ui.exe");
}

module.exports = { shellAssetsRoot, serviceProgramPath };
