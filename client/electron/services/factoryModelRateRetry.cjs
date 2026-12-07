const { setTimeout: delay } = require('node:timers/promises');
function transientModelRateLimit(error) { return /rpm exhausted|tpm exhausted|inference exceeds tpm\/rpm limit/i.test(error?.message || String(error)); }
async function factoryModelChat({ aiService, payload, onWait = () => {}, wait = delay }) {
  for (let retry = 0; ; retry++) {
    if (payload.signal?.aborted) throw Error('编码执行已停止。');
    try { return await aiService.chat(payload); }
    catch (error) {
      if (payload.signal?.aborted) throw Error('编码执行已停止。');
      if (!transientModelRateLimit(error) || retry >= 2) throw error;
      onWait({ action: 'rate-limit-wait', retry: retry + 1, waitSeconds: 65, success: false });
      try { await wait(65000, undefined, { signal: payload.signal }); } catch { throw Error('编码执行已停止。'); }
    }
  }
}
module.exports = { factoryModelChat, transientModelRateLimit };
