const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');
const { isRetryableAiRequestError } = require('../utils/aiRetry.cjs');
const budgets = new AsyncLocalStorage();
function normalizeRouting(value) {
  return { enabled: value?.enabled === true, backup_ids: [...new Set((Array.isArray(value?.backup_ids) ? value.backup_ids : []).filter(id => typeof id === 'string' && id.length <= 200))].slice(0, 30) };
}
function modelKey(config) {
  return crypto.createHash('sha256').update(JSON.stringify([config.text_model_provider, config.base_url, config.model_name, config.api_key])).digest('hex');
}
function bindRoutingBudget(runner) {
  const budget = budgets.getStore();
  return (...args) => budgets.run(budget, () => runner(...args));
}
function isRoutingActive() { return Boolean(budgets.getStore()); }
function consumeRoutingAttempt() {
  const budget = budgets.getStore();
  if (!budget) return;
  if (budget.signal?.aborted) { const error = new Error('AI 请求已取消'); error.name = 'AbortError'; throw error; }
  if (budget.used >= 5 || budget.modelUsed >= 2) {
    const error = new Error(budget.used >= 5 ? '自动切换已达到本次请求 5 次尝试上限' : '当前模型已达到 2 次尝试上限');
    error.code = budget.used >= 5 ? 'MODEL_ROUTING_BUDGET' : 'MODEL_ROUTING_NEXT';
    error.aiRequestRetryable = false;
    throw error;
  }
  budget.used += 1;
  budget.modelUsed += 1;
}
function failureReason(error) {
  const message = String(error?.message || '');
  if (error?.code === 'AI_EMPTY_OUTPUT') return '连续空正文';
  if (/余额|额度|quota|credit|balance|billing/i.test(message)) return '额度或余额不足';
  if ([401, 403].includes(Number(error?.status || error?.statusCode))) return '鉴权或权限异常';
  if (Number(error?.status || error?.statusCode) === 429) return '请求限流';
  if (/上下文|多模态|context.length|token.limit/i.test(message)) return '输入长度或模型能力不匹配';
  return '请求暂时失败';
}
function canSwitch(error, request) {
  if (request.signal?.aborted || error?.code === 'MODEL_ROUTING_BUDGET') return false;
  if (error?.name === 'AbortError' && !/超时|timeout/i.test(String(error.message))) return false;
  return error?.code === 'MODEL_ROUTING_NEXT' || isRetryableAiRequestError(error)
    || [401, 403, 413, 429].includes(Number(error?.status || error?.statusCode))
    || /余额|额度|quota|credit|balance|billing|上下文|多模态|context.length|token.limit|配置文本模型/i.test(String(error?.message || ''));
}
function compatible(primary, candidate, request) {
  const source = primary.text_model_profiles?.[primary.text_model_provider] || primary;
  const target = candidate.text_model_profiles?.[candidate.text_model_provider] || candidate;
  const images = (request.messages || []).some(message => Array.isArray(message.content) && message.content.some(part => ['local_image', 'image_url'].includes(part.type)));
  if (images && !target.multimodal_enabled) return false;
  if (Number(source.output_token_limit) > 0 && !(Number(target.output_token_limit) >= Number(source.output_token_limit))) return false;
  const chars = (request.messages || []).reduce((sum, message) => sum + (typeof message.content === 'string' ? message.content.length : JSON.stringify(message.content || '').length), 0);
  // Unknown long-context capabilities cannot be assumed to support a full document.
  if ((chars > 12000 || Number(source.context_length_limit) > 0) && !(Number(target.context_length_limit) >= Math.max(Number(source.context_length_limit) || 0, Math.ceil(chars / 2) + (Number(source.output_token_limit) || 1024)))) return false;
  return true;
}
function createTextModelRouter() {
  const cooling = new Map();
  return async function route(config, request, operation) {
    const setting = normalizeRouting(config.text_model_routing);
    if (!setting.enabled || !setting.backup_ids.length || request.disable_model_fallback) return operation(config, request);
    const entries = config.text_model_presets?.entries || [];
    const candidates = [{ config, name: config.model_name || '默认模型' }];
    for (const id of setting.backup_ids) {
      const preset = entries.find(entry => entry.id === id);
      if (!preset?.config) continue;
      const { provider, ...profile } = preset.config;
      if (!profile.base_url || !profile.model_name || (provider !== 'ollama' && !profile.api_key)) continue;
      const next = { ...config, ...profile, text_model_provider: provider, text_model_profiles: { ...config.text_model_profiles, [provider]: profile } };
      if (candidates.some(item => modelKey(item.config) === modelKey(next)) || !compatible(config, next, request)) continue;
      candidates.push({ config: next, name: preset.name || profile.model_name });
    }
    const budget = { used: 0, modelUsed: 0, signal: request.signal };
    let lastError, attempted = 0;
    for (const candidate of candidates) {
      if (attempted >= 3 || budget.used >= 5 || request.signal?.aborted) break;
      const key = modelKey(candidate.config);
      if ((cooling.get(key) || 0) > Date.now()) continue;
      attempted += 1;
      budget.modelUsed = 0;
      let streamed = false;
      const routedRequest = { ...request, max_request_attempts: Math.min(request.max_request_attempts || 2, 2), max_retries: 0,
        ...(request.streamCallback && { streamCallback: value => { if (typeof value === 'string' ? value.length : value?.content?.length) streamed = true; return request.streamCallback(value); } }) };
      if (attempted > 1 || candidate !== candidates[0]) await request.progressCallback?.(`已自动切换至 ${candidate.name}，继续当前请求；默认模型设置保持不变。`);
      try {
        const result = await budgets.run(budget, () => operation(candidate.config, routedRequest));
        cooling.delete(key);
        return result;
      } catch (error) {
        lastError = error;
        if (!streamed && error?.code === 'MODEL_ROUTING_BUDGET') break;
        if (streamed || !canSwitch(error, request)) throw error;
        const reason = failureReason(error);
        const cooldown = /鉴权|额度/.test(reason) ? 10 * 60_000 : 60_000;
        if (cooling.size > 100) cooling.clear();
        cooling.set(key, Date.now() + Math.max(cooldown, Math.min(24 * 60 * 60_000, Number(error.retryAfterMs) || 0)));
        await request.progressCallback?.(`${candidate.name}：${reason}，暂时避开该模型，正在选择已允许的备用模型。`);
      }
    }
    if (request.signal?.aborted) { const error = new Error('AI 请求已取消'); error.name = 'AbortError'; throw error; }
    if (lastError) {
      const error = new Error(`自动切换未取得有效结果（已尝试 ${attempted} 个模型、${budget.used} 次请求）：${lastError.message}`);
      error.code = 'MODEL_ROUTING_EXHAUSTED'; error.aiRequestRetryable = false;
      throw error;
    }
    const error = new Error('当前模型及允许的备用模型均在冷却中，请稍后重试；也可检查备用模型配置。');
    error.code = 'MODEL_ROUTING_COOLDOWN'; error.aiRequestRetryable = false;
    throw error;
  };
}
module.exports = { isRoutingActive, bindRoutingBudget, normalizeRouting, createTextModelRouter, consumeRoutingAttempt, compatible };
