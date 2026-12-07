const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createConfigStore } = require('./configStore.cjs');
function createFactoryCodingModelConfig({ app, aiService, storageOptions = {} }) {
  const usage=require('./factoryUsage.cjs').createFactoryUsage({app});
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-coding-model');
  function pointer(scope) {
    if (scope !== undefined && (typeof scope !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(scope))) throw Error('角色模型配置编号无效。');
    return path.join(root, scope ? 'role-'+scope+'.json' : 'selection.json');
  }
  function selection(scope) { const file=pointer(scope); return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mode: 'global', revision: 0 }; }
  function assertTested(token) {
    if (!token || token.mode!=='custom' || !Number.isInteger(token.revision) || token.revision<1) throw Error('角色独立模型尚未配置并检测。');
    profile(token.profileId);
    const file=path.join(root,token.profileId,'connection-tested.json');
    if(!fs.existsSync(file)||JSON.parse(fs.readFileSync(file,'utf8')).revision!==token.revision)throw Error('请先检测已保存的角色模型，再保存角色。');
    return token;
  }
  function profile(profileId) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(profileId)) throw Error('编程模型版本无效。');
    return createConfigStore({ getPath: () => path.join(root, profileId) }, storageOptions);
  }
  function get(scope) {
    const value = selection(scope); if(value.archived)throw Error('模型配置已删除，请重新选择。');const effective=!scope&&value.resourceScope?selection(value.resourceScope):value; const config = effective.profileId ? profile(effective.profileId).load() : undefined;
    const active = config?.text_model_profiles?.[config.text_model_provider];
    return { name:value.name||config?.model_name||'', tested: Boolean(effective.profileId && fs.existsSync(path.join(root,effective.profileId,'connection-tested.json'))), mode: value.mode, revision: value.revision, provider: config?.text_model_provider || 'custom', baseUrl: config?.base_url || '', modelName: config?.model_name || '', hasApiKey: Boolean(config?.api_key), outputLimit: active?.output_token_limit || 8192, requestMode: active?.request_mode || 'normal', apiProtocol: active?.api_protocol || 'auto' };
  }
  function save(input) {
    const current = selection(input.scope);if(current.archived)throw Error('模型配置已删除。');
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
      if(input.apiProtocol!==undefined&&!['auto','chat','responses'].includes(input.apiProtocol))throw Error('接口类型无效。');
      if (!['normal', 'stream'].includes(input.requestMode)) throw Error('请求模式无效。');
      profileId = randomUUID();
      const provider = input.provider;
      const result = profile(profileId).save({ text_model_provider: provider, base_url: input.baseUrl.trim(), model_name: input.modelName.trim(), api_key: apiKey, text_model_profiles: { [provider]: { base_url: input.baseUrl.trim(), model_name: input.modelName.trim(), api_key: apiKey, output_token_limit: output, request_mode: input.requestMode, api_protocol:input.apiProtocol||'auto', concurrency_limit: 1 } } });
      if (!result.success) throw Error(result.message || '编程模型保存失败。');
    }
    const next = { name: typeof input.name==='string'?input.name.trim().slice(0,80):current.name, mode: input.mode, revision: current.revision + 1, ...(profileId && { profileId }) };
    const file=pointer(input.scope);
    fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(next), 'utf8'); fs.renameSync(file + '.tmp', file);
    return get(input.scope);
  }
  function capture(scope) { const selected=selection(scope);if(selected.archived)throw Error('模型配置已删除，请重新选择。');if(!scope&&selected.resourceScope)return assertTested(capture(selected.resourceScope));const value=selected; return { mode: value.mode, revision: value.profileRevision ?? value.revision, ...(value.mode === 'custom' && { profileId: value.profileId }) }; }
  function listResources() {
    if(!fs.existsSync(root))return [];
    const active=selection();
    const scopes=fs.readdirSync(root).filter(name=>/^role-[a-f\d-]{36}\.json$/i.test(name)).map(name=>name.slice(5,-5));
    if(!active.resourceScope&&active.mode==='custom'&&active.profileId&&!scopes.some(scope=>selection(scope).profileId===active.profileId)){
      const scope=randomUUID();const value={mode:'custom',revision:active.profileRevision??active.revision,profileId:active.profileId,name:get().modelName};fs.writeFileSync(pointer(scope),JSON.stringify(value),'utf8');scopes.push(scope);
    }
    if(!active.resourceScope&&active.mode==='custom'){const scope=scopes.find(scope=>selection(scope).profileId===active.profileId);if(scope){fs.writeFileSync(pointer()+'.tmp',JSON.stringify({...active,resourceScope:scope}),'utf8');fs.renameSync(pointer()+'.tmp',pointer());}}
    return scopes.filter(scope=>!selection(scope).archived&&selection(scope).mode==='custom').map(scope=>{const value=selection(scope),config=get(scope);return {id:scope,name:value.name||config.modelName,revision:value.revision,tested:config.tested,modelName:config.modelName,baseUrl:config.baseUrl};});
  }
  function defaultResourceId(){const active=selection();if(active.resourceScope)return active.resourceScope;if(active.mode==='global')return 'global';return listResources().find(item=>selection(item.id).profileId===active.profileId)?.id||'global';}
  function setDefaultResource(id){const current=selection();let next;if(id==='global')next={mode:'global',revision:current.revision+1};else{const token=assertTested(capture(id));next={mode:'custom',resourceScope:id,revision:current.revision+1,profileId:token.profileId,profileRevision:token.revision};}fs.mkdirSync(root,{recursive:true});fs.writeFileSync(pointer()+'.tmp',JSON.stringify(next),'utf8');fs.renameSync(pointer()+'.tmp',pointer());}
  function remove({id,expectedRevision}){const current=selection(id);if(current.archived||current.revision!==expectedRevision)throw Error('模型配置已变化，请刷新。');if(defaultResourceId()===id)setDefaultResource('global');fs.writeFileSync(pointer(id)+'.tmp',JSON.stringify({...current,archived:true}),'utf8');fs.renameSync(pointer(id)+'.tmp',pointer(id));}
  function resolve(token = capture()) {
    if (token.mode === 'global') return { service: usage.wrap(aiService), metadata: { mode: 'global', revision: token.revision } };
    const config = profile(token.profileId).load();
    if (!aiService?.withTextConfig) throw Error('当前文本模型服务不支持独立配置，请重启客户端。');
    const service = aiService.withTextConfig(config);
    return { metadata: { mode: 'custom', revision: token.revision, modelName: config.model_name }, service: usage.wrap({ contextLimits:()=>service.contextLimits?.()||{},chat: async (request) => { try { return await service.chat(request); } catch (error) { let message = error.message || String(error); if (config.api_key) message = message.split(config.api_key).join('[凭据已隐藏]'); const failure=Error(message);if(error.code==='FACTORY_OUTPUT_TRUNCATED')failure.code=error.code;const issue=require('../utils/modelConnectionError.cjs').modelConnectionIssue(error);if(issue)failure.connectionIssue=issue;throw failure; } } }, {modelName:config.model_name}) };
  }
  async function listModels(input = {}) {
    if (!['custom', 'ollama'].includes(input.provider)) throw Error('请选择服务类型。');
    let url; try { url = new URL(input.baseUrl); } catch { throw Error('请先填写有效的服务地址。'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('请填写不含凭据和查询参数的HTTP服务地址。');
    const current = selection(input.scope);
    if (current.archived) throw Error('模型配置已删除。');
    const effective = !input.scope && current.resourceScope ? selection(current.resourceScope) : current;
    const previous = effective.profileId ? profile(effective.profileId).load() : {};
    if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length > 8192)) throw Error('密钥格式无效。');
    const sameAddress = String(previous.base_url || '').replace(/\/+$/, '') === input.baseUrl.trim().replace(/\/+$/, '');
    const apiKey = input.apiKey?.trim() || (!input.clearApiKey && sameAddress ? previous.api_key || '' : '');
    if (!apiKey && input.provider !== 'ollama') throw Error(sameAddress ? '请先填写 API Key。' : '新服务地址需要填写对应的 API Key。');
    try {
      const result = await aiService.listModels({ text_model_provider: input.provider, base_url: input.baseUrl.trim(), api_key: apiKey });
      const models = [...new Set((result.models || []).filter(value => typeof value === 'string' && value.trim() && value.length <= 200))].sort();
      return { success: result.success && models.length > 0, message: result.success ? (models.length ? `已获取 ${models.length} 个模型，请选择。` : '服务未返回可用模型，可手动填写模型名称。') : result.message, models };
    } catch (error) {
      // Never forward a provider response that could echo the Authorization header.
      console.warn('[factory-model-discovery]', { provider: input.provider, status: error?.status || 'request-failed' });
      return { success: false, message: '获取模型失败，请检查地址、密钥和网络；也可以手动填写模型名称。', models: [] };
    }
  }
  async function test(scope) {
    scope ||= selection().resourceScope;
    const token = capture(scope); const { service } = resolve(token);
    if (!service?.chat) throw Error('文本模型服务不可用。');
    await service.chat({ messages: [{ role: 'user', content: '连接测试，请只回复OK。' }], reject_truncated_output: true, logTitle: scope ? '软件工厂 · 角色模型连接测试' : '软件工厂 · 编程模型连接测试', progressLabel: scope ? '角色模型连接测试' : '编程模型连接测试' });
    const current=capture(scope);
    if(JSON.stringify(current)!==JSON.stringify(token))throw Error('检测期间配置已变化，请重新检测。');
    if(token.mode==='custom')fs.writeFileSync(path.join(root,token.profileId,'connection-tested.json'),JSON.stringify({revision:token.revision,at:new Date().toISOString()}),'utf8');
    return { success: true, message: '模型连接成功。连接测试不代表代码能力或完整工具流程已通过。', revision: token.revision };
  }
  return { globalInfo:()=>{const config=createConfigStore(app,storageOptions).load();return {modelName:config.model_name||''};},get, save, remove, capture, resolve, test, listModels, assertTested, listResources, defaultResourceId, setDefaultResource };
}
module.exports = { createFactoryCodingModelConfig };
