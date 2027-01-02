const { setTimeout: delay } = require('node:timers/promises');
const { AI_REQUEST_MAX_ATTEMPTS, getAiRetryDelayMs, isRetryableHttpStatus } = require('../utils/aiRetry.cjs');

// 只重试模型请求。图片已生成后的下载、轮询、保存失败不能重新发起付费生图。
async function generateImageWithRetry(aiService, request, { interrupted, onRetry } = {}) {
  for (let attempt = 1; ; attempt++) {
    request.signal?.throwIfAborted();
    if (interrupted?.()) throw new Error('生图任务已中断');
    try {
      return await aiService.generateImage(attempt === 1 ? request : {
        ...request, logTitle: `${request.logTitle}-重试${attempt - 1}`,
      });
    } catch (error) {
      if (attempt >= AI_REQUEST_MAX_ATTEMPTS || error?.retryable !== true ||
          (error.status && !isRetryableHttpStatus(error.status)) ||
          request.signal?.aborted || interrupted?.()) throw error;
      const waitMs = Math.max(getAiRetryDelayMs(attempt), Number(error.retryAfterMs) || 0);
      // 过长的限流窗口交由用户稍后手动重试，不能缩短服务端指定的等待时间。
      if (waitMs > 60000) throw error;
      const reason = error.status ? `HTTP ${error.status}` : error.name === 'TimeoutError' ? '请求超时' : '网络暂时不可用';
      onRetry?.(`AI 配图因 ${reason} 失败，将在 ${waitMs / 1000} 秒后重试（${attempt}/${AI_REQUEST_MAX_ATTEMPTS - 1}）`);
      // 正文任务仅设暂停和停止标志。退避期间也要及时响应，避免再次扣费。
      for (let remaining = waitMs; remaining > 0; remaining -= 250) {
        if (interrupted?.()) throw error;
        await delay(Math.min(remaining, 250), undefined, { signal: request.signal });
      }
    }
  }
}

module.exports = { generateImageWithRetry };
