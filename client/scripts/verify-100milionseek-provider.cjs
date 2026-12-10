const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfigStore } = require('../electron/services/configStore.cjs');
const { createAiService } = require('../electron/services/aiService.cjs');
const { getKnownCapability } = require('../electron/utils/modelCapabilities.cjs');

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), '100milionseek-'));
  const app = { getPath: () => directory };
  const request = global.fetch;
  const storage = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'keychain',
    encryptString: value => Buffer.from(value, 'utf8'), decryptString: value => value.toString('utf8') };
  try {
    const store = createConfigStore(app, { safeStorage: storage });
    const defaults = store.load().text_model_profiles['100milionseek'];
    assert.equal(defaults.base_url, 'https://100milionseek.top/v1');
    assert.equal(defaults.model_name, 'deepseek-v4.1-flash-free');
    assert.equal(defaults.concurrency_limit, 5);
    assert.equal(defaults.api_protocol, 'chat');
    const preset = { id: 'test-hms', name: '100milionseek', models: [defaults.model_name],
      config: { ...defaults, provider: '100milionseek', api_key: 'hms-test-only', concurrency_limit: 99 } };
    store.save({ text_model_provider: '100milionseek', api_key: preset.config.api_key, model_name: defaults.model_name,
      text_model_profiles: { '100milionseek': preset.config }, text_model_presets: { active_id: preset.id, entries: [preset] } });
    const config = store.load();
    assert.equal(config.text_model_provider, '100milionseek');
    assert.equal(config.api_key, 'hms-test-only');
    assert.equal(config.text_model_profiles['100milionseek'].concurrency_limit, 5);
    assert(!fs.readFileSync(path.join(directory, 'user_config.json'), 'utf8').includes('hms-test-only'));
    const capability = getKnownCapability({ provider: '100milionseek', model: defaults.model_name });
    assert.equal(capability.contextLength, 198000);
    assert.equal(capability.maxOutputTokens, 65536);
    const calls = [];
    global.fetch = async (url, options = {}) => {
      assert.equal(new URL(url).origin, 'https://100milionseek.top');
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer hms-test-only');
      if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: defaults.model_name }] }));
      assert.equal(url, 'https://100milionseek.top/v1/chat/completions');
      const body = JSON.parse(options.body); calls.push(body);
      assert.equal(body.model, defaults.model_name);
      assert.equal(body.max_tokens, 65536, '请求覆盖值仍不超过厂商输出上限');
      if (body.stream) return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: '流式成功' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
      return new Response(JSON.stringify({ choices: [{ message: { content: '普通请求成功' }, finish_reason: 'stop' }] }));
    };
    const ai = createAiService({ app, configStore: store });
    const models = await ai.listModels();
    assert(models.success); assert.deepEqual(models.models, [defaults.model_name]);
    assert.equal(await ai.chat({ messages: [{ role: 'user', content: '测试' }], output_token_limit: 131072 }), '普通请求成功');
    assert.equal(await ai.chat({ messages: [{ role: 'user', content: '测试' }], stream: true }), '流式成功');
    assert.equal(calls.length, 2);
    console.log('100milionseek 通过：默认配置、保存重载与密钥保护、并发上限、模型列表、Chat Completions 普通/流式请求及输出上限。未调用真实付费接口。');
  } finally { global.fetch = request; fs.rmSync(directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
