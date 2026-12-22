const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// 只修改应用管理的副本。旧副本可能是只读，不能沿链接或硬链接改变原文件的权限。
function makeWritable(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || (stat.mode & 0o200)) return;
  fs.chmodSync(file, (stat.mode & 0o777) | 0o200);
}

function installCopy(source, temp, target) {
  makeWritable(temp);
  if (fs.existsSync(target) && fs.realpathSync.native(source) === fs.realpathSync.native(target)) {
    throw new Error('工作副本与原文件路径相同，请选择其他源文件');
  }
  if (process.platform === 'win32') makeWritable(target);
  fs.renameSync(temp, target);
}

function copyWorkspaceFileSync(source, target) {
  const temp = path.join(path.dirname(target), randomUUID() + '.tmp');
  fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
  try {
    installCopy(source, temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

async function copyWorkspaceFile(source, target) {
  const temp = path.join(path.dirname(target), randomUUID() + '.tmp');
  await fs.promises.copyFile(source, temp, fs.constants.COPYFILE_EXCL);
  try {
    installCopy(source, temp, target);
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}

module.exports = { copyWorkspaceFile, copyWorkspaceFileSync };
