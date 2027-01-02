const { setTimeout: delay } = require('node:timers/promises');
function transientModelRateLimit(error) {
  const message = error?.message || String(error);
  if (/insufficient[_ -](quota|balance|credits)|billing|quota exceeded|exceeded your current quota|免费用户|free users|余额不足|额度(?:不足|已用尽|已耗尽)|forbidden/i.test(message)) return false;
  if ([401,403].includes(error?.status) || error?.retryAfterMs > 120000) return false;
  return /rpm exhausted|tpm exhausted|inference exceeds tpm\/rpm limit|too many requests/i.test(message) ||
    (error?.status === 429 && error.retryAfterMs > 0);
}
async function factoryModelChat({ aiService, payload, onWait = () => {}, onResume = () => {}, wait = delay }) {
  for (let retry = 0; ; retry++) {
    if (payload.signal?.aborted) throw Error('编码执行已停止。');
    try { return await aiService.chat(payload); }
    catch (error) {
      if (payload.signal?.aborted) throw Error('编码执行已停止。');
      if (!transientModelRateLimit(error) || retry >= 2) throw error;
      const waitSeconds = error?.retryAfterMs > 0 ? Math.ceil(error.retryAfterMs / 1000) : 65;
      onWait({ action: 'rate-limit-wait', retry: retry + 1, waitSeconds, success: false });
      try { await wait(waitSeconds * 1000, undefined, { signal: payload.signal }); } catch { throw Error('编码执行已停止。'); }
      if (!payload.signal?.aborted) onResume();
    }
  }
}
module.exports = { factoryModelChat, transientModelRateLimit };
