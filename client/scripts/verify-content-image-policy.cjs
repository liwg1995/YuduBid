const assert = require('node:assert/strict');
const { enabledIllustrationTypes } = require('../electron/services/contentImagePolicy.cjs');
const cached = ['ai', 'mermaid', 'diagram'];
for (let mask = 0; mask < 8; mask++) {
  const enabled = Object.fromEntries(cached.map((type, i) => [type, Boolean(mask & (1 << i))]));
  const result = enabledIllustrationTypes(cached, enabled);
  assert.deepEqual(result, cached.filter(type => enabled[type]));
  assert.deepEqual(cached, ['ai', 'mermaid', 'diagram']);
}
assert.deepEqual(enabledIllustrationTypes(['unknown', 'ai'], {}), []);
console.log('配图缓存开关验证通过：全部八种开关组合及未知类型。');
// 复现单节复用历史编排的入口：缓存仍包含全部类型，本轮仅开启一种或全部关闭。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../electron/services/contentGenerationTask.cjs'), 'utf8');
const file = ts.createSourceFile('contentGenerationTask.cjs', source, ts.ScriptTarget.Latest, true);
let entry;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'applyIllustrationTargets') entry = node.getText(file);
  ts.forEachChild(node, visit);
}
visit(file);
assert(entry, '找不到缓存复用入口');
for (let mask = 0; mask < 8; mask++) {
  const context = {
    enabledIllustrationTypes, normalizeIllustrationTypes: value => value,
    aiImagesEnabled: Boolean(mask & 1), mermaidImagesEnabled: Boolean(mask & 2), technicalDiagramEnabled: Boolean(mask & 4),
    imageStats: { ai: {}, mermaid: {}, diagram: {} }, Set,
  };
  vm.createContext(context);
  vm.runInContext(`${entry}; applyIllustrationTargets([{ item: { id: 'cached-section' } }], () => ['ai', 'mermaid', 'diagram']);`, context);
  assert.equal(context.imageStats.ai.planned, mask & 1 ? 1 : 0);
  assert.equal(context.imageStats.mermaid.planned, mask & 2 ? 1 : 0);
  assert.equal(context.imageStats.diagram.planned, mask & 4 ? 1 : 0);
}
console.log('单节历史编排入口验证通过：关闭类型不进入执行队列。');

async function verifyImageRetry() {
  const { imageRequestError } = require('../electron/utils/imageRequestError.cjs');
  const { generateImageWithRetry } = require('../electron/services/imageGenerationRetry.cjs');
  const { augmentExpansion } = require('../electron/services/planExpansionOptions.cjs');
  const failure = (values, stage = 'generate') => imageRequestError(Object.assign(Error('模拟请求失败'), values), stage);
  const request = { logTitle: '生图测试', prompt: '阶段交付' };
  for (const error of [
    ...[400,401,403,404].map(status => failure({ status })),
    failure({ status:429, aiRequestRetryable:false }), failure({ status:429, retryAfterMs:120000 }),
    failure({ status:503 }, 'poll'), failure({ status:502 }, 'download'), failure({ code:'ENOSPC' }, 'save'),
    failure({ name:'AbortError' }),
  ]) {
    let calls = 0;
    const service = { generateImage: async () => { calls++; throw error; } };
    await assert.rejects(generateImageWithRetry(service, request), err => err === error);
    assert.equal(calls, 1, error.message);
  }
  const controller = new AbortController();
  let calls = 0;
  const unavailable = { generateImage: async () => { calls++; throw failure({ status:503 }); } };
  await assert.rejects(generateImageWithRetry(unavailable, { ...request, signal: controller.signal }, {
    onRetry: () => controller.abort(),
  }), { name:'AbortError' });
  assert.equal(calls, 1);

  const old = '已保存的扩写正文。\n\n![原图](yibiao-asset://generated-images/old.png)';
  const checkpoint = {};
  const notes = [];
  const errors = [];
  const tasks = {
    item: { id:'1', title:'实施' }, content:old, stopped:() => false, index:0, checkpoint,
    options:{ useAiImages:true, maxAiImages:1 },
    onFigureFailure: (key, reason) => errors.push([key, reason]),
    onFigureProgress: text => notes.push(text),
    aiService: {
      getImageModelAvailability: () => ({ available:true }),
      collectJsonResponse: async () => ({ needed:true, title:'交付', prompt:'验收' }),
      generateImage: async () => { throw failure({ status:403 }); },
    },
  };
  assert.equal((await augmentExpansion(tasks)).content, old);
  assert.equal(errors[0][0], 'image');
  assert.match(errors[0][1], /HTTP 403/);
  assert.deepEqual(checkpoint, {});
  const retries = [];
  tasks.aiService.generateImage = async ({ logTitle }) => {
    retries.push(logTitle);
    if (retries.length === 1) throw failure({ status:429, retryAfterMs:1000 });
    if (retries.length === 2) throw failure({ name:'TimeoutError' });
    return { file_path:path.join(__dirname, '../assets/dock/main.png'), asset_url:'yibiao-asset://generated-images/new.png' };
  };
  const done = await augmentExpansion(tasks);
  assert.equal(errors.length, 1);
  assert.equal(retries.length, 3);
  assert.match(notes[0], /1 秒后重试/);
  assert.match(notes[1], /1.6 秒后重试/);
  assert(done.content.startsWith(old));
  assert.match(done.content, /new\.png/);
  assert.equal((await augmentExpansion(tasks)).content, done.content);
  assert.equal(retries.length, 3, '恢复后不再次生成已有配图');
  console.log('通过 生图按阶段和状态有限重试、限流等待、取消、扩写正文与成功图片保护');
}
verifyImageRetry().catch(error => { console.error(error); process.exitCode = 1; });
