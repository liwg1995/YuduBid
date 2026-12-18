// 仅供 temp@0.9.4 清理已登记的文件和目录。该调用方使用旧版回调 API，路径始终按字面值处理。
const fs = require('node:fs');

function options({ maxBusyTries = 3 } = {}) {
  return { recursive: true, force: true, maxRetries: maxBusyTries };
}

module.exports = (path, settings, callback) => fs.rm(path, options(settings), callback);
module.exports.sync = (path, settings) => fs.rmSync(path, options(settings));
