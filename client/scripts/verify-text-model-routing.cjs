const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createAiService } = require('../electron/services/aiService.cjs');
const { createConfigStore } = require('../electron/services/configStore.cjs');
const { createTextModelRouter, consumeRoutingAttempt, normalizeRouting, compatible } = require('../electron/services/textModelRouting.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '文本模型切换-'));
  let seen = [], mode = 'empty';
  const server = http.createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); seen.push(body.model);
    res.setHeader('content-type', 'application/json');
    if (body.model === 'primary' && mode === 'limit') { res.statusCode = 429; res.setHeader('retry-after', '120'); res.end('{"error":"rate limited"}'); return; }
    if (body.model === 'primary' && mode === 'auth') { res.statusCode = 401; res.end('{"error":"invalid key"}'); return; }
    res.end(JSON.stringify({ choices: [{ message: { content: mode === 'all-empty' || body.model === 'primary' ? '' : '{"findings":[]}' }, finish_reason: 'length' }] }));
  });
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const profile = name => ({ provider: 'custom', base_url: `http://127.0.0.1:${server.address().port}/v1`, api_key: 'fixture', model_name: name, context_length_limit: 32768, output_token_limit: 2048 });
    const primary = profile('primary');
    const config = { ...primary, text_model_provider: 'custom', text_model_profiles: { custom: primary }, text_model_presets: { active_id: 'primary', entries: ['primary', 'b1', 'b2', 'b3'].map(id => ({ id, name: id, config: profile(id) })) }, text_model_routing: { enabled: true, backup_ids: ['b1', 'b2', 'b3'] } };
    const service = () => createAiService({ app: { getPath: () => root }, configStore: { load: () => structuredClone(config) } });
    const request = { messages: [{ role: 'user', content: '核验正文' }], progressCallback: () => {} };
    let logs = [], ai = service();
    assert.deepEqual(await ai.collectJsonResponse({ ...request, progressCallback: text => logs.push(text) }), { findings: [] });
    assert.deepEqual(seen, ['primary', 'primary', 'b1']);
    assert(logs.some(text => text.includes('已自动切换至 b1')));
    assert.equal(config.model_name, 'primary', '默认模型不变');
    seen = []; await ai.collectJsonResponse(request); assert.deepEqual(seen, ['b1'], '冷却中默认模型不会再次撞失败');
    seen = []; mode = 'auth'; ai = service(); await ai.collectJsonResponse(request); assert.deepEqual(seen, ['primary', 'b1'], '鉴权失败不在原模型重试');
    seen = []; mode = 'limit'; ai = service(); await ai.collectJsonResponse(request); assert.deepEqual(seen, ['primary', 'b1'], '限流立即切换而非再次触发限流');
    seen = []; mode = 'all-empty'; ai = service(); await assert.rejects(ai.collectJsonResponse(request), /自动切换未取得有效结果/);
    assert.deepEqual(seen, ['primary', 'primary', 'b1', 'b1', 'b2'], '最多三个模型五次网络请求');
    seen = []; config.text_model_routing.enabled = false; ai = service(); await assert.rejects(ai.chat({ ...request, max_request_attempts: 1 }), /空正文/); assert.deepEqual(seen, ['primary']);
    seen = []; config.text_model_routing.enabled = true; ai = service(); await assert.rejects(ai.withTextConfig(config).chat({ ...request, max_request_attempts: 1 }), /空正文/); assert.deepEqual(seen, ['primary'], '明确指定模型不参与全局切换');
    const route = createTextModelRouter(); let attempts = 0;
    await assert.rejects(route(config, { ...request, streamCallback: () => {} }, async (_, req) => { consumeRoutingAttempt(); attempts++; req.streamCallback({ content: '已输出' }); throw Object.assign(new Error('断流'), { aiRequestRetryable: true }); }), /断流/); assert.equal(attempts, 1, '已流出正文不可拼接其他模型输出');
    const controller = new AbortController(); attempts = 0;
    await assert.rejects(createTextModelRouter()(config, { ...request, signal: controller.signal }, async () => { consumeRoutingAttempt(); attempts++; controller.abort(); throw Object.assign(new Error('停止'), { name: 'AbortError' }); }), /停止/); assert.equal(attempts, 1);
    const small = { ...config, text_model_profiles: { custom: { ...primary, context_length_limit: 4096 } } };
    assert.equal(compatible(config, small, request), false, '能力不足候选跳过');
    seen = []; mode = 'all-empty';
    config.text_model_profiles.custom.concurrency_limit = 1;
    const concurrentAi = service();
    const outcomes = await Promise.allSettled([concurrentAi.collectJsonResponse(request), concurrentAi.collectJsonResponse(request)]);
    assert(outcomes.every(result => result.status === 'rejected'));
    assert(seen.length <= 10, '并发排队后每次请求独立保留总预算');
    const store = createConfigStore({ getPath: () => root });
    const loaded = store.load(); assert.deepEqual(loaded.text_model_routing, { enabled: false, backup_ids: [] });
    store.save({ ...loaded, text_model_routing: { enabled: true, backup_ids: ['b2', 'b1', 'b2', 123] } });
    assert.deepEqual(store.load().text_model_routing, { enabled: true, backup_ids: ['b2', 'b1'] }, '设置落盘去重保序');
    assert.equal(normalizeRouting({ enabled: 'true' }).enabled, false);
    console.log('通过：默认关闭、备用顺序、空响应重试切换、鉴权跳过、冷却、3模型5请求上限、流式正文保护、停止、能力过滤、指定模型隔离、配置持久化。');
  } finally { server.close(); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
