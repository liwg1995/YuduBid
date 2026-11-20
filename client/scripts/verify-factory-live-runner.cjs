const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工程真实验收-'));
const child = spawn(require('electron'), [path.join(__dirname, 'verify-factory-live.cjs')], {
  cwd: path.resolve(__dirname, '..'), stdio: 'inherit', env: { ...process.env, FACTORY_LIVE_OUTPUT: root },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { child.kill(signal); });
function cleanConfig() { fs.rmSync(path.join(root, 'user_config.json'), { force: true }); }
child.once('error', () => { cleanConfig(); console.error('真实验收进程未能启动。'); process.exitCode = 1; });
child.once('exit', (code, signal) => {
  cleanConfig();
  const file = path.join(root, '验收结果.json');
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { /* 未产生完整报告视为未完成 */ }
  if (code !== 0 || report?.status !== 'pipeline-passed-content-review-required') {
    if (!report) fs.writeFileSync(file, JSON.stringify({ status: 'interrupted', exitCode: code, signal, message: '真实验收未产生完整结果，不能判为通过。', outputDirectory: root }, null, 2), 'utf-8');
    console.error('真实验收未完成或未通过，产物目录：' + root);
    process.exitCode = 1;
  }
});
