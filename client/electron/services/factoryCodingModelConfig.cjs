const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createConfigStore } = require('./configStore.cjs');
function createFactoryCodingModelConfig({ app, aiService, storageOptions = {} }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-coding-model');
  const pointer = path.join(root, 'selection.json');
  function selection() { return fs.existsSync(pointer) ? JSON.parse(fs.readFileSync(pointer, 'utf8')) : { mode: 'global', revision: 0 }; }
  function profile(profileId) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(profileId)) throw Error('编程模型版本无效。');
    return createConfigStore({ getPath: () => path.join(root, profileId) }, storageOptions);
  }
  function get() {
    const value = selection(); const config = value.profileId ? profile(value.profileId).load() : undefined;
    const active = config?.text_model_profiles?.[config.text_model_provider];
    return { mode: value.mode, revision: value.revision, provider: config?.text_model_provider || 'custom', baseUrl: config?.base_url || '', modelName: config?.model_name || '', hasApiKey: Boolean(config?.api_key), outputLimit: active?.output_token_limit || 8192, requestMode: active?.request_mode || 'normal' };
  }
  function save(input) {
    const current = selection();
    if (input.expectedRevision !== current.revision) throw Error('编程模型配置已变化，请重新加载后保存。');
    if (!['global', 'custom'].includes(input.mode)) throw Error('请选择模型配置来源。');
    let profileId = current.profileId;
    if (input.mode === 'custom') {
      if (!['custom', 'ollama'].includes(input.provider)) throw Error('编程模型服务类型无效。');
      let url; try { url = new URL(input.baseUrl); } catch { throw Error('服务地址无效。'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('请填写不含凭据和查询参数的HTTP服务地址。');
      if (typeof input.modelName !== 'string' || !input.modelName.trim() || input.modelName.length > 200) throw Error('请填写200字以内的模型名称。');
      const previous = current.profileId ? profile(current.profileId).load() : {};
      if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length > 8192)) throw Error('密钥格式无效。');
      const apiKey = input.apiKey?.trim() || (input.clearApiKey ? '' : previous.api_key || '');
      if (!apiKey && input.provider !== 'ollama') throw Error('请填写API Key；Ollama服务可不填。');
      const output = Number(input.outputLimit);
      if (!Number.isInteger(output) || output < 256 || output > 131072) throw Error('输出上限应为256～131072之间的整数。');
      if (!['normal', 'stream'].includes(input.requestMode)) throw Error('请求模式无效。');
      profileId = randomUUID();
      const provider = input.provider;
      const result = profile(profileId).save({ text_model_provider: provider, base_url: input.baseUrl.trim(), model_name: input.modelName.trim(), api_key: apiKey, text_model_profiles: { [provider]: { base_url: input.baseUrl.trim(), model_name: input.modelName.trim(), api_key: apiKey, output_token_limit: output, request_mode: input.requestMode, concurrency_limit: 1 } } });
      if (!result.success) throw Error(result.message || '编程模型保存失败。');
    }
    const next = { mode: input.mode, revision: current.revision + 1, ...(profileId && { profileId }) };
    fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(pointer + '.tmp', JSON.stringify(next), 'utf8'); fs.renameSync(pointer + '.tmp', pointer);
    return get();
  }
  function capture() { const value = selection(); return { mode: value.mode, revision: value.revision, ...(value.mode === 'custom' && { profileId: value.profileId }) }; }
  function resolve(token = capture()) {
    if (token.mode === 'global') return { service: aiService, metadata: { mode: 'global', revision: token.revision } };
    const config = profile(token.profileId).load();
    if (!aiService?.withTextConfig) throw Error('当前文本模型服务不支持独立配置，请重启客户端。');
    const service = aiService.withTextConfig(config);
    return { metadata: { mode: 'custom', revision: token.revision, modelName: config.model_name }, service: { chat: async (request) => { try { return await service.chat(request); } catch (error) { let message = error.message || String(error); if (config.api_key) message = message.split(config.api_key).join('[凭据已隐藏]'); throw Error(message); } } } };
  }
  async function test() {
    const token = capture(); const { service } = resolve(token);
    if (!service?.chat) throw Error('文本模型服务不可用。');
    await service.chat({ messages: [{ role: 'user', content: '连接测试，请只回复OK。' }], reject_truncated_output: true, logTitle: '软件工程 · 编程模型连接测试', progressLabel: '编程模型连接测试' });
    return { success: true, message: '模型连接成功。连接测试不代表代码能力或完整工具流程已通过。', revision: token.revision };
  }
  return { get, save, capture, resolve, test };
}
module.exports = { createFactoryCodingModelConfig };
