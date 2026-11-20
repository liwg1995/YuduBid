const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '个人开发工作区-'));
  const repo = path.join(root, '中文项目'); fs.mkdirSync(repo);
  const app = { getPath: () => path.join(root, '用户数据') };
  const options = { app, dialog: { showOpenDialog: async () => ({ filePaths: [repo] }) } };
  const service = createFactoryProjects(options);
  let activeRun;
  try {
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'node pass.cjs', fail: 'node fail.cjs', wait: 'node wait.cjs', large: 'node large.cjs' } }), 'utf8');
    fs.writeFileSync(path.join(repo, 'pass.cjs'), "require('node:fs').writeFileSync('result.txt','实际执行');console.log('测试通过');", 'utf8');
    fs.writeFileSync(path.join(repo, 'fail.cjs'), "console.error('断言失败');process.exitCode=7;", 'utf8');
    fs.writeFileSync(path.join(repo, 'wait.cjs'), "console.log('ready');setInterval(()=>console.log('等待'),100);", 'utf8');
    fs.writeFileSync(path.join(repo, 'large.cjs'), "console.log('x'.repeat(300000));", 'utf8');
    fs.writeFileSync(path.join(repo, 'example.txt'), '原始代码', 'utf8');
    fs.writeFileSync(path.join(repo, '.env'), 'NOT_FOR_BROWSER', 'utf8');
    fs.writeFileSync(path.join(repo, 'binary.bin'), Buffer.from([0, 255]));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['add', 'example.txt'], { cwd: repo });
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture'], { cwd: repo });
    const project = await service.open(); const id = project.id;
    assert.equal((await service.open()).id, id); assert.equal(service.list().length, 1);
    const files = service.files({ id }); assert(!files.items.some((item) => ['.git', '.env'].includes(item.name)));
    assert.throws(() => service.readFile({ id, file: '../escape' }), /范围/);
    assert.throws(() => service.readFile({ id, file: '.env' }), /范围/);
    assert.throws(() => service.readFile({ id, file: 'binary.bin' }), /UTF-8/);
    if (process.platform !== 'win32') { fs.symlinkSync(root, path.join(repo, 'outside')); assert.throws(() => service.files({ id, directory: 'outside' }), /符号链接/); }
    const file = service.readFile({ id, file: 'example.txt' });
    service.writeFile({ id, file: file.file, content: '修改后的代码', expectedHash: file.hash });
    assert.throws(() => service.writeFile({ id, file: file.file, content: '覆盖旧内容', expectedHash: file.hash }), /外部修改/);
    assert((await service.git({ id })).diff.includes('修改后的代码'));
    assert.throws(() => service.start({ id, script: 'test', packageHash: 'stale' }), /变化/);
    async function finished(runId) { for (let i = 0; i < 200; i++) { const run = service.get(id).runs.find((item) => item.id === runId); if (!['running', 'stopping'].includes(run.status)) return run; await delay(50); } throw Error('命令等待超时'); }
    const first = service.start({ id, script: 'test', packageHash: project.packageHash });
    assert.throws(() => service.start({ id, script: 'test', packageHash: project.packageHash }), /正在执行/);
    const pass = await finished(first); assert.equal(pass.status, 'passed'); assert.equal(pass.exitCode, 0); assert(pass.output.includes('测试通过')); assert.equal(fs.readFileSync(path.join(repo, 'result.txt'), 'utf8'), '实际执行');
    const failure = await finished(service.start({ id, script: 'fail', packageHash: project.packageHash })); assert.equal(failure.status, 'failed'); assert.equal(failure.exitCode, 7);
    const big = await finished(service.start({ id, script: 'large', packageHash: project.packageHash })); assert(big.truncated); assert(big.output.length <= 256 * 1024);
    activeRun = { id, runId: service.start({ id, script: 'wait', packageHash: project.packageHash }) };
    assert.throws(() => service.writeFile({ id, file: file.file, content: '中途修改', expectedHash: file.hash }), /停止/);
    for (let i = 0; i < 80; i++) { if (service.get(id).runs.at(-1).output.includes('ready')) break; await delay(50); }
    service.stop(activeRun); assert.equal((await finished(activeRun.runId)).status, 'stopped'); activeRun = undefined;
    const cli = path.join(root, 'coding-fixture.cjs');
    fs.writeFileSync(cli, `if(process.argv.includes('--version')){console.log('codex fixture');process.exit(0);}let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{if(input.includes('SIMULATE_FAILURE')){console.log(JSON.stringify({type:'turn.failed',error:{message:'执行器失败样例'}}));return;}require('node:fs').writeFileSync('coded.txt',input);console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'已完成样例代码修改'}}));});`, 'utf8');
    const coding = createFactoryProjects({ ...options, codingExecutable: process.execPath, codingArguments: [cli] });
    assert.equal((await coding.codingStatus()).available, true);
    assert.throws(() => coding.startCoding({ id, request: '' }), /开发任务/);
    const codingId = coding.startCoding({ id, request: '为项目添加测试代码' });
    assert.throws(() => coding.startCoding({ id, request: '第二个任务' }), /正在执行/);
    async function codingFinished(runId) { for (let i=0;i<100;i++) { const value=coding.get(id).runs.find(item=>item.id===runId); if(!['running','stopping'].includes(value.status)) return value; await delay(50); } throw Error('编码等待超时'); }
    const coded = await codingFinished(codingId);
    assert.equal(coded.status,'passed'); assert.equal(coded.result,'已完成样例代码修改');
    assert(fs.readFileSync(path.join(repo,'coded.txt'),'utf8').includes('为项目添加测试代码'));
    assert.equal((await codingFinished(coding.startCoding({id,request:'SIMULATE_FAILURE'}))).status,'failed');
    const restored = createFactoryProjects(options); assert.equal(restored.get(id).runs[0].output, pass.output);
    const storage = path.join(app.getPath(), 'workspace', 'factory-projects', id + '.json');
    const saved = JSON.parse(fs.readFileSync(storage, 'utf8')); saved.runs.push({ id: 'old', status: 'running' }); fs.writeFileSync(storage, JSON.stringify(saved), 'utf8');
    assert.equal(restored.get(id).runs.at(-1).status, 'interrupted');
    console.log('本地项目、中文路径、UTF-8编辑冲突、路径与链接隔离、真实Git差异、真实npm通过/失败退出码、停止进程、日志上限及重启记录恢复通过。');
  } finally { if (activeRun) { service.stop(activeRun); await delay(3500); } fs.rmSync(root, { recursive: true, force: true }); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
