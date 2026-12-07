const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createHash } = require('node:crypto');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFullAccessTools } = require('../electron/services/factoryFullAccessTools.cjs');
(async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), '自动父目录回归-'));
  try {
    const root = fs.realpathSync(temporary), repo = path.join(root, '源码 中文'), outside = path.join(root, '外部');
    fs.mkdirSync(repo); fs.mkdirSync(outside);
    let planned = [], results = [];
    const service = createFactoryProjects({ app: { getPath: () => path.join(root, 'state') }, dialog: { showOpenDialog: async () => ({ filePaths: [repo] }) }, aiService: { chat: async ({ messages }) => {
      const last = JSON.parse(messages.at(-1).content);
      if (last.toolResult) results.push(last.toolResult);
      return JSON.stringify(planned.shift() || { action: 'finish', summary: '工具验证结束' });
    } } });
    const project = await service.open();
    async function write(file, content = '中文内容\n', expectedHash = null) {
      return call({ action: 'write', path: file, content, expectedHash });
    }
    async function call(action) {
      planned = [action]; results = [];
      const runId = service.startCoding({ id: project.id, executor: 'model', request: '保存文件验证' });
      for (let attempt = 0; attempt < 200; attempt++) {
        const run = service.get(project.id).runs.find(item => item.id === runId);
        if (!['running', 'stopping'].includes(run.status)) break;
        await delay(10);
      }
      assert(!['running', 'stopping'].includes(service.get(project.id).runs.find(item => item.id === runId).status));
      assert.equal(results.length, 1);
      return results[0];
    }
    const file = 'source/src/公共组件/多层/response.interceptor.ts';
    let result = await write(file);
    assert(!result.error, result.error); assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), '中文内容\n');
    const originalHash = createHash('sha256').update('中文内容\n').digest('hex');
    result = await write(file, '更新\n', originalHash); assert(!result.error, result.error);
    result = await write(file, '不应覆盖', null); assert(result.error); assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), '更新\n');
    result = await write('不应创建/不存在.txt', '内容', 'stale-hash'); assert(result.error); assert(!fs.existsSync(path.join(repo, '不应创建')));
    result = await write('invalid/../../outside.txt'); assert(result.error); assert(!fs.existsSync(path.join(repo, 'invalid')));
    result = await write('blocked/archive/file.txt'); assert(result.error); assert(!fs.existsSync(path.join(repo, 'blocked')));
    fs.symlinkSync(outside, path.join(repo, 'linked'), 'dir');
    result = await write('linked/nested/file.txt'); assert(result.error); assert(!fs.existsSync(path.join(outside, 'nested')));
    fs.writeFileSync(path.join(repo, '普通文件'), 'text', 'utf8');
    result = await write('普通文件/nested/file.txt'); assert(result.error);
    result = await write('超限/file.txt', 'a'.repeat(262145)); assert(result.error); assert(!fs.existsSync(path.join(repo, '超限')));
    const folder = '新建目录/子目录/空目录';
    assert.deepEqual(await call({action:'mkdir', path:folder}),{created:folder,alreadyExists:false});
    assert.deepEqual(await call({action:'mkdir', path:folder}),{created:folder,alreadyExists:true});
    assert(fs.statSync(path.join(repo,folder)).isDirectory());
    assert((await call({action:'mkdir',path:'linked/越界目录'})).error);
    assert(!fs.existsSync(path.join(outside,'越界目录')));
    const full = createFullAccessTools({ root: repo, signal: new AbortController().signal, onWrite: () => {} });
    full.write({ path: '完整权限/多级/file.txt', content: 'full', expectedHash: null });
    assert.equal(fs.readFileSync(path.join(repo, '完整权限/多级/file.txt'), 'utf8'), 'full');
    console.log('自动创建父目录通过：真实模型工具链、多层中文路径、完整权限、已有文件防覆盖、hash校验、越界/归档/符号链接拒绝、非法路径无目录副作用。');
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
