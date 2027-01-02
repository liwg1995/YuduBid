const assert = require('node:assert/strict');
const { factoryModelChat } = require('../electron/services/factoryModelRateRetry.cjs');

async function verify() {
  const payload = { messages: [], signal: new AbortController().signal };
  for (const [error, delay] of [
    [Error('rpm exhausted'), 65000],
    [Error('Too many requests.'), 65000],
    [Object.assign(Error('限流'), { status: 429, retryAfterMs: 2150 }), 3000],
  ]) {
    let calls = 0;
    const events = [];
    const result = await factoryModelChat({
      aiService: { async chat() { if (++calls < 3) throw error; return 'OK'; } },
      payload,
      onWait: event => events.push([event.retry, event.waitSeconds]),
      onResume: () => events.push('resume'),
      wait: async ms => assert.equal(ms, delay),
    });
    assert.equal(result, 'OK');
    assert.equal(calls, 3);
    assert.deepEqual(events, [[1, delay / 1000], 'resume', [2, delay / 1000], 'resume']);
  }
  let calls = 0;
  await assert.rejects(factoryModelChat({
    aiService: { async chat() { calls++; throw Error('rpm exhausted'); } },
    payload, wait: async () => {},
  }), /rpm/);
  assert.equal(calls, 3);
  for (const error of [
    Error('Forbidden'), Error('Insufficient Balance'), Error('API rate limit for free users'),
    Error('Too many requests: insufficient_balance'),
    Object.assign(Error('Too many requests'), { status: 403 }),
    Object.assign(Error('Too many requests'), { retryAfterMs: 121000 }),
  ]) {
    calls = 0;
    await assert.rejects(factoryModelChat({
      aiService: { async chat() { calls++; throw error; } },
      payload, wait: async () => assert.fail('不应进入退避'),
    }), failure => failure === error);
    assert.equal(calls, 1);
  }
  const controller = new AbortController();
  await assert.rejects(factoryModelChat({
    aiService: { async chat() { throw Error('rpm exhausted'); } },
    payload: { ...payload, signal: controller.signal },
    wait: async (ms, value, options) => {
      controller.abort();
      assert(options.signal.aborted);
      throw Error('aborted');
    },
    onResume: () => assert.fail('取消后不应继续请求'),
  }), /已停止/);
  console.log('短时限流退避与取消通过，遵循服务端等待时间，最多重试两次，余额、权限和总配额错误不重试。');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
