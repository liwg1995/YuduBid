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
  if (error?.code === 'AI_GATEWAY_HTML') return `服务返回网页（HTTP ${error.status}）`;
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
function createTextModelRouter(clock = Date.now) {
  const probing = new Map();
  const cooling = new Map();
  const transientFailures = new Map();
  return async function route(config, request, operation) {
    const setting = normalizeRouting(config.text_model_routing);
    if (!setting.enabled || !setting.backup_ids.length || request.disable_model_fallback) return operation(config, request);
    const entries = config.text_model_presets?.entries || [];
    const candidates = [{ config, name: config.model_name || '默认模型' }];
    let incompatible = 0, skippedCooling = 0;
    for (const id of setting.backup_ids) {
      const preset = entries.find(entry => entry.id === id);
      if (!preset?.config) continue;
      const { provider, ...profile } = preset.config;
      if (!profile.base_url || !profile.model_name || (provider !== 'ollama' && !profile.api_key)) continue;
      const next = { ...config, ...profile, text_model_provider: provider, text_model_profiles: { ...config.text_model_profiles, [provider]: profile } };
      if (candidates.some(item => modelKey(item.config) === modelKey(next))) continue;
      if (!compatible(config, next, request)) { incompatible++; continue; }
      candidates.push({ config: next, name: preset.name || profile.model_name });
    }
    const budget = { used: 0, modelUsed: 0, signal: request.signal };
    let lastError, attempted = 0, lastReason;
    for (const candidate of candidates) {
      if (attempted >= 3 || budget.used >= 5 || request.signal?.aborted) break;
      const key = modelKey(candidate.config);
      // 冷却到期后只让一个真实请求试用默认模型，避免并发任务同时重试。
      const isPrimary = candidate === candidates[0];
      if (isPrimary && probing.has(key) && !candidates.slice(1).some(item => {
        const other = modelKey(item.config);
        return !probing.has(other) && (cooling.get(other) || 0) <= clock();
      })) {
        // 没有兼容的备用模型时等待探测结束，取消请求无需等到探测返回。
        const pending = probing.get(key);
        await new Promise((resolve, reject) => {
          const cancel = () => reject(Object.assign(new Error('AI 请求已取消'), { name: 'AbortError' }));
          request.signal?.addEventListener('abort', cancel, { once: true });
          pending.then(() => {
            request.signal?.removeEventListener('abort', cancel);
            resolve();
          });
        });
      }
      if ((cooling.get(key) || 0) > clock() || probing.has(key)) {
        if (probing.has(key)) lastReason = '默认模型正在恢复验证';
        skippedCooling++;
        continue;
      }
      const probe = isPrimary && cooling.has(key);
      attempted += 1;
      budget.modelUsed = 0;
      let streamed = false, finishProbe;
      const routedRequest = { ...request, max_request_attempts: Math.min(request.max_request_attempts || 2, 2), max_retries: 0,
        ...(request.streamCallback && { streamCallback: value => { if (typeof value === 'string' ? value.length : value?.content?.length) streamed = true; return request.streamCallback(value); } }) };
      if (attempted > 1 || candidate !== candidates[0]) await request.progressCallback?.(`${lastReason || "默认模型冷却中"}，已自动切换至 ${candidate.name}，仅重试当前请求。`);
      try {
        if (probe) {
          probing.set(key, new Promise(resolve => { finishProbe = resolve; }));
          await request.progressCallback?.('默认模型冷却结束，使用当前请求验证恢复情况。');
        }
        const result = await budgets.run(budget, () => operation(candidate.config, routedRequest));
        cooling.delete(key);
        transientFailures.delete(key);
        if (probe) {
          console.debug('[text-model-routing]', { recovered: true });
          Promise.resolve().then(() => request.progressCallback?.('默认模型已恢复，后续请求优先使用默认模型。')).catch(() => {});
        }
        return result;
      } catch (error) {
        lastError = error;
        if (!streamed && error?.code === 'MODEL_ROUTING_BUDGET') break;
        if (streamed || !canSwitch(error, request)) throw error;
        const reason = failureReason(error);
        lastReason = reason;
        const status = Number(error.status || error.statusCode);
        const hardFailure = [401, 403].includes(status) || /鉴权|额度/.test(reason);
        const retryAfter = Math.min(24 * 60 * 60_000, Number(error.retryAfterMs) || 0);
        const requestSpecific = status === 413 || /能力不匹配/.test(reason) || error.code === 'MODEL_ROUTING_NEXT';
        const now = clock();
        // 单次请求耗尽重试后只切换该请求，避免短时抖动使整批章节绕过默认模型。
        const repeated = (transientFailures.get(key) || 0) > now;
        const cool = hardFailure || retryAfter > 0 || (!requestSpecific && (!isPrimary || probe || repeated));
        if (cool) {
          if (cooling.size > 100) cooling.clear();
          cooling.set(key, now + Math.max(hardFailure ? 600_000 : 60_000, retryAfter));
          transientFailures.delete(key);
        } else if (!requestSpecific) {
          if (transientFailures.size > 100) transientFailures.clear();
          transientFailures.set(key, now + 60_000);
        }
        console.debug('[text-model-routing]', { attempt: attempted, requests: budget.used, status: status || undefined, reason, cool, incompatible, skippedCooling });
        await request.progressCallback?.(`${candidate.name}：${reason}。${cool ? '该模型暂时冷却。' : '仅本次请求尝试备用模型。'}`);
      } finally {
        if (finishProbe) { probing.delete(key); finishProbe(); }
      }
    }
    if (request.signal?.aborted) { const error = new Error('AI 请求已取消'); error.name = 'AbortError'; throw error; }
    if (lastError) {
      const skipped = [
        incompatible ? `${incompatible} 个备用模型的上下文、输出或图片能力不足或未配置` : '',
        skippedCooling ? `${skippedCooling} 个模型冷却中` : '',
      ].filter(Boolean).join('，');
      const error = new Error(`模型请求失败（已尝试 ${attempted} 个模型、${budget.used} 次请求）：${lastError.message}${skipped ? '（' + skipped + '）' : ''}`);
      error.code = 'MODEL_ROUTING_EXHAUSTED'; error.aiRequestRetryable = false;
      throw error;
    }
    const error = new Error('当前模型及允许的备用模型均在冷却中，请稍后重试；也可检查备用模型配置。');
    error.code = 'MODEL_ROUTING_COOLDOWN'; error.aiRequestRetryable = false;
    throw error;
  };
}
module.exports = { isRoutingActive, bindRoutingBudget, normalizeRouting, createTextModelRouter, consumeRoutingAttempt, compatible };
