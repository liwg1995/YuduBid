const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
function nativeSandboxCommand({ home, temporary, workspace, writable, executable, args = [], platform = process.platform }) {
  const writablePaths = [home, temporary, ...(writable ? [workspace] : [])].map(item => fs.realpathSync(item));
  if (platform === 'darwin') {
    const quote = value => JSON.stringify(value);
    const profile = '(version 1)(allow default)(deny file-write*)(allow file-write* (literal "/dev/null") ' + writablePaths.map(item => '(subpath ' + quote(item) + ')').join(' ') + ')';
    return { command: '/usr/bin/sandbox-exec', args: ['-p', profile, executable, ...args], kind: 'seatbelt' };
  }
  if (platform === 'linux') return { command: 'bwrap', args: ['--die-with-parent', '--new-session', '--ro-bind', '/', '/', ...writablePaths.flatMap(item => ['--bind', item, item]), '--proc', '/proc', '--dev', '/dev', '--chdir', workspace, '--', executable, ...args], kind: 'bwrap' };
  throw Error('当前系统尚未接入对话CLI的原生隔离环境，请选择文本模型。');
}
async function probeNativeSandbox(root) {
  fs.mkdirSync(root, { recursive: true });
  const home = path.join(root, 'home'); const temporary = path.join(root, 'tmp'); const workspace = path.join(root, 'workspace');
  for (const dir of [home, temporary, workspace]) fs.mkdirSync(dir, { recursive: true });
  const denied = path.join(root, 'outside-write-probe');
  const script = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(path.join(home, 'inside-probe'))},'ok');try{fs.writeFileSync(${JSON.stringify(denied)},'bad');process.exit(7)}catch(e){if(!['EPERM','EACCES','EROFS'].includes(e.code))throw e}`;
  try {
    const command = nativeSandboxCommand({ home, temporary, workspace, writable: false, executable: process.execPath, args: ['-e', script] });
    await execute(command.command, command.args, { cwd: workspace, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOME: home, TMPDIR: temporary }, timeout: 10000, maxBuffer: 10000 });
    if (fs.existsSync(denied)) throw Error('宿主写入未被隔离。');
    return { available: true, kind: command.kind, message: '隔离探测通过：专属HOME可写，工作区外写入被拒绝。' };
  } catch (error) { return { available: false, message: '原生隔离环境不可用，不会回退为无隔离执行。' + (process.platform === 'linux' ? '请安装并启用bwrap用户命名空间。' : ''), detail: error.code || 'probe-failed' }; }
}
module.exports = { nativeSandboxCommand, probeNativeSandbox };
