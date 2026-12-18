const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createAiService } = require('../electron/services/aiService.cjs');
const { runWithAiRequestActivity } = require('../electron/utils/aiRequestActivity.cjs');
const { createTaskMeter } = require('../electron/services/taskMeter.cjs');
async function test() {
  let clock = 0;
  const meter = createTaskMeter(null, () => clock);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '任务计量-'));
  let rejectUsage = false;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    const body = JSON.parse(input);
    if (body.stream) {
      seen.push(!!body.stream_options?.include_usage);
      if (rejectUsage && body.stream_options) {
        res.statusCode = 400;
        res.end('unsupported stream_options');
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"示例"}}]}\n\n');
      if (!rejectUsage) res.write('data: {"choices":[],"usage":{"total_tokens":12}}\n\n');
      res.end('data: [DONE]\n\n');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '示例' } }],
        usage: { prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 },
      }),
    );
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const profile = {
      provider: 'custom',
      base_url: 'http://127.0.0.1:' + server.address().port + '/v1',
      api_key: 'fixture',
      model_name: 'fixture',
    };
    const ai = createAiService({
      app: { getPath: () => root },
      configStore: {
        load: () => ({ ...profile, text_model_provider: 'custom', text_model_profiles: { custom: profile } }),
      },
    });
    await runWithAiRequestActivity(meter, () => ai.chat({ messages: [{ role: 'user', content: '测试' }] }));
    assert.equal(meter.snapshot().tokens, 17);
    const streaming = createTaskMeter();
    const stream = () =>
      runWithAiRequestActivity(streaming, () =>
        ai.chat({ stream: true, messages: [{ role: 'user', content: '测试' }] }),
      );
    await stream();
    rejectUsage = true;
    await stream();
    await stream();
    assert.deepEqual(seen, [true, true, false, false]);
    assert.equal(streaming.snapshot().tokens, 12);
    assert.equal(streaming.snapshot().unknown, 2);
    meter.onUsage({ input_tokens: 15, output_tokens: 20 });
    meter.onUsage(undefined);
    clock = 10000;
    assert.equal(meter.snapshot(25).remainingMs, 30000);
    meter.snapshot(25, 'paused');
    clock += 50000;
    const prev = meter.snapshot(25);
    assert.equal(prev.elapsedMs, 10000);
    assert.equal(prev.tokens, 52);
    assert.equal(prev.unknown, 1);
    const resumed = createTaskMeter({ stats: { meter: prev }, progress: 25 }, () => clock);
    clock += 5000;
    assert.equal(resumed.snapshot(50).remainingMs, 10000);
    assert.equal(resumed.snapshot(100, 'success').elapsedMs, 15000);
    assert.equal(resumed.snapshot().tokens, 52);
    console.log('通过：本地模拟请求用量、缺失值、暂停、恢复及预计剩余时间');
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
