const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
(async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), '流程行数验证-'));
  try {
    const root = fs.realpathSync(temporary), work = path.join(root, '代码 中文');
    fs.mkdirSync(work);
    const git = args => execFileSync('git', ['-c', 'user.name=Local check', '-c', 'user.email=local@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git(['init']);
    fs.writeFileSync(path.join(work, '说明.txt'), '旧行\n保留\n', 'utf8');
    git(['add', '.']); git(['commit', '-m', 'baseline']); const baseline = git(['rev-parse', 'HEAD']);
    fs.writeFileSync(path.join(work, '说明.txt'), '新行\n保留\n新增\n', 'utf8');
    fs.writeFileSync(path.join(work, '二进制.bin'), Buffer.from([0, 1, 2]));
    git(['add', '.']); git(['commit', '-m', '自动保存']);
    fs.writeFileSync(path.join(work, '说明.txt'), '新行\n保留\n新增\n再次新增\n', 'utf8');
    fs.writeFileSync(path.join(work, '新增.ts'), '第一行\n第二行\n', 'utf8');
    const id = randomUUID(), runId = randomUUID(), store = path.join(root, 'workspace', 'factory-projects');
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(store, id + '.json'), JSON.stringify({ id, root: work, scripts: [], runs: [{ id: runId, status: 'passed', versionBefore: baseline }] }), 'utf8');
    const service = createFactoryProjects({ app: { getPath: () => root } });
    const result = await service.git({ id, baselineRunId: runId });
    assert(result.available); assert.equal(result.changeStats.baselineRunId, runId);
    assert.deepEqual(result.changeStats.files.find(file => file.path === '说明.txt'), { path: '说明.txt', added: 3, removed: 1 });
    assert.deepEqual(result.changeStats.files.find(file => file.path === '二进制.bin'), { path: '二进制.bin', added: null, removed: null });
    assert.deepEqual(result.changeStats.files.find(file => file.path === '新增.ts'), { path: '新增.ts', added: 2, removed: 0 });
    assert.equal((await service.git({ id, baselineRunId: randomUUID() })).changeStats, undefined);
    console.log('流程增删统计通过：中文路径、已自动保存与未提交改动合并、真实新增/删除行、二进制和缺少基准。');
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
