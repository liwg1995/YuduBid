const assert = require('node:assert/strict');
const { createAiService } = require('../electron/services/aiService.cjs');
const { _internals: { candidateRequest, normalizeMatchResult, normalizeRecoveryResult } } = require('../electron/services/knowledgeBaseService.cjs');

const service = createAiService({
  app: {},
  configStore: { load: () => ({
    text_model_provider: 'custom', base_url: 'https://model.invalid/v1', model_name: 'offline',
    api_key: 'mock', text_model_profiles: { custom: { request_mode: 'normal' } },
  }) },
});
const originalFetch = global.fetch;
const source = '[P000001]\n知识库隔离原文' + '出厂检测时记录生产日期、设备型号并复核每项检测结果。'.repeat(1500);
const item = { title: '质量验收', summary: '核验设备型号与检测记录' };
const valid = JSON.stringify({ items: [item] });
const invalid = valid.replace(',"summary"', ' "summary"');
const calls = [];
function respond(...samples) {
  calls.length = 0;
  global.fetch = async (_, options) => {
    calls.push(JSON.parse(options.body).messages);
    const content = samples.shift();
    assert(content, '禁止额外重发全文');
    if (content instanceof Response) return content;
    return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
  };
}

async function checkRepair(firstItems) {
  const request = candidateRequest('隔离样本.md', source, firstItems);
  respond(invalid, valid);
  const started = performance.now();
  assert.deepEqual(await service.collectJsonResponse(request), { items: [item] });
  const elapsed = performance.now() - started;
  assert.equal(calls.length, 2);
  const [primary, repair] = calls;
  assert(primary.some(m => m.content.includes(source)));
  const prompt = repair.map(m => m.content).join('\n');
  assert(!prompt.includes('知识库隔离原文'));
  assert(prompt.includes('summary') && prompt.includes(invalid) && prompt.includes('语法错误'));
  assert(!prompt.includes('上一轮条目'));
  // 与客户端输入预算保持同一估算方法，比较旧版原请求重发与新修复请求，不模拟模型计费。
  const estimate = messages => Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 2);
  assert(estimate(repair) < estimate(primary) / 10);
  console.log(`${request.progressLabel}，修复输入估算 ${estimate(primary)} → ${estimate(repair)} Token，本地模拟两次请求共 ${elapsed.toFixed(1)} ms`);

  respond('{"items":[{"title":"缺少摘要"}]}');
  await assert.rejects(service.collectJsonResponse(request), { code: 'JSON_STRUCTURE_INVALID' });
  assert.equal(calls.length, 1, '缺失事实不能让模型猜测补齐');
  for (const changed of [valid.replace('质量验收', '补造内容'), '{"items":[]}', invalid]) {
    respond(invalid, changed);
    await assert.rejects(service.collectJsonResponse(request), /结果不完整/);
    assert.equal(calls.length, 2);
  }
  respond(invalid, new Response('unauthorized', { status: 401 }));
  await assert.rejects(service.collectJsonResponse(request), { status: 401 });
  assert.equal(calls.length, 2);
  respond('{"items":"' + '长'.repeat(61000));
  await assert.rejects(service.collectJsonResponse(request), { code: 'JSON_REPAIR_TOO_LARGE' });
  assert.equal(calls.length, 1);
  respond('以下是提取结果：\n' + valid + '\n已完成');
  assert.deepEqual(await service.collectJsonResponse(request), { items: [item] });
  assert.equal(calls.length, 1);
  respond('{"items":[]}');
  assert.deepEqual(await service.collectJsonResponse(request), { items: [] });
}

async function checkRepairBoundaries() {
  const request = candidateRequest('样本.md', source);
  respond('{"items":[{"title":"A","summary":"a"} {"title":"B","summary":"b"}]}',
    '{"items":[{"title":"A","summary":"a","title":"B","summary":"b"}]}');
  await assert.rejects(service.collectJsonResponse(request), /结果不完整/);
  respond('{"ranges":[["P1"] ["P3"]]}', '{"ranges":[["P1","P3"]]}');
  await assert.rejects(service.collectJsonResponse({ ...request, normalizer: value => value }), /结果不完整/);

  const profile = { provider: 'custom', base_url: 'https://offline.invalid', api_key: 'mock', context_length_limit: 65536 };
  const routed = createAiService({ app: {}, configStore: { load: () => ({
    ...profile, model_name: '主模型', text_model_provider: 'custom',
    text_model_presets: { entries: [{ id: 'backup', config: { ...profile, model_name: '备用' } }] },
    text_model_routing: { enabled: true, backup_ids: ['backup'] },
  }) } });
  respond(invalid, new Response('unauthorized', { status: 401 }), valid);
  assert.deepEqual(await routed.requestJson(request), { items: [item] });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1], calls[2], '切换模型后也只发送修复请求');
  assert(!JSON.stringify(calls[2]).includes('知识库隔离原文'));
}

function checkRanges() {
  const blocks = ['P1', 'P2', 'P3'].map(id => ({ id }));
  const args = [new Set(['K1']), blocks, new Map(blocks.map((block, i) => [block.id, i]))];
  const row = { id: 'K1', ranges: [['P1', 'P3']] };
  const match = payload => normalizeMatchResult(payload, ...args);
  assert.deepEqual(match({ matches: [row] }).matches[0].block_ids, ['P1', 'P2', 'P3']);
  assert.deepEqual(match({ matches: [] }), { matches: [] });
  for (const payload of [{}, { matches: [row, { ...row, id: 'K2' }] },
    ...[[['P3','P1']], [['P1','P2'], ['P4']], [], [[{}]], [['P1','P2','P3']]].map(ranges => ({ matches: [{...row, ranges}] }))]) {
    assert.throws(() => match(payload));
  }
  const recover = patch => normalizeRecoveryResult({ matches: [], new_items: [], discarded: [], ...patch }, ...args, [blocks[0], blocks[2]]);
  const recovered = { ...item, ranges: [['P1','P1']] };
  assert.throws(() => recover({ matches: [row] }), /范围外/);
  assert.throws(() => recover({ new_items: [recovered, recovered] }), /重复/);
  assert.throws(() => recover({ new_items: [{}] }), /标题/);
  assert.throws(() => recover({ discarded: [recovered] }), /原因/);
  assert.throws(() => recover({ new_items: null }), /数组/);
  assert.equal(recover({ new_items: [recovered], discarded: [{ reason: '重复内容', ranges: ['P3'] }] }).new_items[0].title, item.title);
}

(async () => {
  try {
    checkRanges();
    await checkRepairBoundaries();
    await checkRepair();
    await checkRepair([{ title: '上一轮条目', summary: '原摘要' }]);
    console.log('通过知识库提取、补充、修复、越界和跨批编号、重复补漏检查。');
  } finally { global.fetch = originalFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
