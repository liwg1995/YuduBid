const { isRetryableAiRequestError } = require('../utils/aiRetry.cjs');

const limit = 10;

function cancelled(error) {
  return error?.name === 'AbortError' || ['ABORT_ERR', 'AI_QUEUE_SCOPE_PAUSED'].includes(error?.code);
}

function unavailable(error) {
  if (!error || cancelled(error)) return false;
  if (error.code === 'CONTENT_BATCH_PAUSED') return true;
  const status = Number(error.status || error.statusCode);
  // 请求内容、结构校验和模型长度限制不代表服务不可用。
  if (status >= 400 && status < 500) return [401, 402, 403, 408, 429].includes(status);
  return error.isAiRequestError === true || !!error.connectionIssue || isRetryableAiRequestError(error);
}

// 每次启动只绑定一个文本配置。底层单次调用的重试和退避结束后才记一次，不影响图片服务或其他项目。
function createContentBatchGuard(service, interrupted) {
  let failures = 0;
  let paused = false;
  async function request(method, input) {
    if (paused) throw Object.assign(Error('本轮文本请求已暂停'), { code: 'CONTENT_BATCH_PAUSED' });
    try {
      const value = await service[method](input);
      if (!paused) failures = 0;
      return value;
    } catch (error) {
      if (!paused && !interrupted() && !input.signal?.aborted && !cancelled(error)) {
        failures = unavailable(error) ? failures + 1 : 0;
        if (failures >= limit) {
          paused = true;
          console.warn('[content-generation:unavailable]', { failures, status: error?.status, code: error?.code });
        }
      }
      throw error;
    }
  }
  return {
    get paused() { return paused; },
    message: `文本模型连续 ${limit} 次请求失败，已暂停新请求并保留完成结果。请检查模型服务，恢复后点击继续。`,
    chat: input => request('chat', input),
    collectJsonResponse: input => request('collectJsonResponse', input),
  };
}

module.exports = { createContentBatchGuard, unavailable };
