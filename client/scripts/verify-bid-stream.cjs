'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createAiService } = require('../electron/services/aiService.cjs');
const { runWithAiRequestActivity } = require('../electron/utils/aiRequestActivity.cjs');

// 只连接测试进程自己创建的服务，覆盖两种协议的真实分块和取消。
async function verify() {
  let requests = 0;
  const server = http.createServer(async (req, res) => {
    requests++;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { model, stream } = JSON.parse(raw);
    const responses = req.url.endsWith('/responses');
    if (!stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '普通请求' } }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = data => res.write('data: ' + JSON.stringify(data) + '\n\n');
    const text = delta => send(responses ? { type: 'response.output_text.delta', delta }
      : { choices: [{ delta: { content: delta } }] });
    res.write(': heartbeat\n\n');
    if (model === 'idle') text('未完成');
    let count = 0;
    const interval = setInterval(() => {
      if (++count > 40) return res.end('data: [DONE]\n\n');
      if (model !== 'slow') {
        res.write(': keep-alive\n\n');
        send(responses ? { type: 'ping' } : { choices: [{ delta: {} }] });
      } else if (count < 8) {
        if (count === 1) send(responses ? { type: 'response.reasoning_summary_text.delta', delta: '分析' }
          : { choices: [{ delta: { reasoning_content: '分析' } }] });
        else text('文');
      } else {
        if (responses) send({ type: 'response.completed', response: { status: 'completed', output: [] } });
        res.end('data: [DONE]\n\n');
      }
    }, 50);
    res.once('close', () => clearInterval(interval));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const config = {
      text_model_provider: 'custom', base_url: 'http://127.0.0.1:' + server.address().port + '/v1',
      api_key: 'local-test', model_name: 'test', text_model_profiles: { custom: {} },
    };
    const service = createAiService({ app: {}, configStore: { load: () => config } });
    const call = (model, options = {}, method = 'chat') => {
      config.model_name = model;
      return runWithAiRequestActivity({ bidTask: true }, () => service[method]({
        messages: [{ role: 'user', content: '测试' }], max_request_attempts: 1, max_retries: 0,
        stream: true, first_response_timeout_ms: 300, timeout_ms: 200, ...options,
      }));
    };
    for (const protocol of ['chat', 'responses']) {
      config.text_model_profiles.custom.api_protocol = protocol;
      await assert.rejects(call('heartbeat', {}, 'collectJsonResponse'), /首包超时/);
      await assert.rejects(call('idle'), /输出中断/);
      assert.equal(await call('slow'), '文'.repeat(6));
      const controller = new AbortController();
      const before = requests;
      const pending = call('cancel', { signal: controller.signal });
      setTimeout(() => controller.abort(), 90);
      await assert.rejects(pending, { name: 'AbortError' });
      assert.equal(requests, before + 1);
    }
    config.text_model_profiles.custom.api_protocol = 'chat';
    assert.equal(await call('normal', { stream: false }), '普通请求');
    console.log('Chat 和 Responses 首包超时、心跳、断流、持续输出、取消及普通请求通过');
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
