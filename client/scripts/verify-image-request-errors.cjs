// 只使用临时目录和模拟响应，离线验证生图、下载、保存和开发者日志。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { getAiLogsDir, getGeneratedImagesDir } = require('../electron/utils/paths.cjs');
const { generateImageWithRetry } = require('../electron/services/imageGenerationRetry.cjs');

const key = 'fixture-model-secret';
const url = 'https://cdn.invalid/image.png?signature=fixture-download-secret';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const inline = () => Response.json({ data: [{ b64_json: png }] });
const remote = () => Response.json({ data: [{ url }] });
const config = {
  text_model_provider: 'custom', base_url: 'https://text.invalid/v1', model_name: 'demo', api_key: key,
  image_model: { provider: 'custom', base_url: 'https://image.invalid/v1', api_key: key, model_name: 'demo', status: 'available' },
};

const calls = [];
function respond(...responses) {
  calls.length = 0;
  global.fetch = async (target, options = {}) => {
    calls.push({ target, method: options.method || 'GET', body: options.body && JSON.parse(options.body) });
    const next = responses.shift();
    assert(next, '发生额外请求 ' + target);
    return typeof next === 'function' ? next(options) : next;
  };
}

function checkSafe(text) {
  assert.doesNotMatch(text, /fixture-[a-z]+-secret|cdn\.invalid|离线生图测试-|<html|<!doctype/i);
}

async function expectFailure(task, stage, status, retryable, message, extra = {}) {
  await assert.rejects(task, error => {
    assert.equal(error.stage, stage);
    assert.equal(error.status, status);
    assert.equal(error.retryable, retryable);
    assert.match(error.message, message);
    if (status) assert.match(error.message, new RegExp('HTTP ' + status));
    for (const [field, value] of Object.entries(extra)) assert.equal(error[field], value);
    checkSafe(error.message);
    return true;
  });
}

async function verifyService(service) {
  const generate = options => service.generateImage({ prompt: '离线配图', ...options });
  for (const [status, body, retryable, message] of [
    [401, { error: { message: '密钥无效 ' + key } }, false, /API Key/],
    [403, '<!doctype html><html>fixture-gateway-secret</html>', false, /权限/],
    [404, { error: '未知模型' }, false, /模型名称/],
    [429, '限流', true, /限流|请求受限/],
    [429, { message: 'insufficient_quota' }, false, /额度/],
    [429, { error: { code: 'insufficient_quota', message: 'Please check your billing details' } }, false, /额度/],
    [429, { error: { message: 'You exceeded your current quota' } }, false, /额度/],
    [429, { message: '账户余额不足' }, false, /额度/],
    [429, { error: { code: 'rate_limit_exceeded', message: 'Too many requests' } }, true, /请求受限/],
    [500, 'response_format not supported', true, /服务/],
    [503, '<html>fixture-gateway-secret</html>', true, /服务/],
    [400, '参数无效 Authorization: Bearer fixture-bearer-secret ' + url, false, /参数无效/],
  ]) {
    const headers = status === 429 ? { 'retry-after': '3' } : {};
    respond(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }));
    await expectFailure(generate(), 'generate', status, retryable, message, status === 429 ? { retryAfterMs: 3000 } : {});
    assert.equal(calls.length, 1);
  }
  respond(new Response('<html>fixture-gateway-secret</html>'));
  await expectFailure(generate(), 'generate', undefined, false, /接口数据|网页/);
  for (const [error, temporary] of [
    [{ code: 'insufficient_quota', message: 'Please check your plan' }, false],
    [{ message: 'Quota exceeded for quota metric GenerateRequestsPerMinute' }, true],
  ]) {
    respond(Response.json({ error }, { status: 429 }));
    await expectFailure(service.testImageModel({ image_model: { ...config.image_model, provider: 'google-ai-studio' } }),
      'generate', 429, temporary, temporary ? /请求受限/ : /额度/);
  }

  // 成功响应头已到，随后正文传输中断。上层不能再发起第二次可能扣费的 POST。
  const originalProvider = config.image_model.provider;
  try {
    for (const provider of ['custom', 'google-ai-studio', 'comfyui']) {
      config.image_model.provider = provider;
      const interrupted = new ReadableStream({
        start(controller) { controller.error(Object.assign(new Error('connection closed ' + key), { code: 'ECONNRESET' })); },
      });
      respond(new Response(interrupted, { status: 200 }));
      await expectFailure(generateImageWithRetry(service, { prompt: '成功后断流' }), 'result', undefined, false, /避免重复计费/);
      assert.deepEqual(calls.map(call => call.method), ['POST']);
    }
  } finally { config.image_model.provider = originalProvider; }

  // 仅在明确不接受 response_format 时允许去掉该字段再提交一次。
  for (const status of [400, 422]) {
    respond(new Response('unknown parameter: response_format', { status }), inline());
    const saved = await generate();
    assert.equal(saved.success, true);
    assert.equal(fs.readFileSync(saved.file_path).toString('base64'), png);
    const { response_format, ...rest } = calls[0].body;
    assert.equal(response_format, 'url');
    assert.deepEqual(calls[1].body, rest);
    assert.equal(calls.length, 2);
  }
  for (const provider of ['custom', 'google-ai-studio']) {
    respond(Response.json({ data: [], candidates: [] }));
    await expectFailure(service.testImageModel({ image_model: { ...config.image_model, provider } }),
      'generate', undefined, false, /未返回图片/);
  }
  respond(Response.json({ prompt_id: 'mock' }), new Response('offline', { status: 503 }));
  await expectFailure(service.testImageModel({ image_model: { ...config.image_model, provider: 'comfyui' } }),
    'poll', 503, false, /进度/);
  assert.deepEqual(calls.map(c => c.method), ['POST', 'GET']);

  // 不模拟时间流逝，直接等请求信号。兜底定时器避免 Node 因 timeout 信号不保持事件循环而提前退出。
  const pending = ({ signal }) => new Promise((_, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => reject(new Error('没有收到中止信号')), 2000);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
  const controller = new AbortController();
  respond(pending);
  const task = generate({ signal: controller.signal });
  controller.abort();
  await expectFailure(task, 'generate', undefined, false, /取消/, { name: 'AbortError' });
  respond(pending);
  await expectFailure(generate({ timeout_ms: 25 }), 'generate', undefined, true, /超时/, { name: 'TimeoutError' });
  respond(remote(), pending);
  await expectFailure(generate({ timeout_ms: 25 }), 'download', undefined, false, /超时/, { name: 'TimeoutError' });

  // 下载失败只能重试原图片地址，不能再次提交生图任务。
  respond(remote(), new Response('', { status: 429, headers: { 'retry-after': '90' } }));
  await expectFailure(generate(), 'download', 429, false, /下载/, { retryAfterMs: 90000 });
  assert.deepEqual(calls.map(c => c.method), ['POST', 'GET']);
  respond(remote(), ...Array.from({ length: 3 }, () => new Response('', { status: 502 })));
  await expectFailure(generate(), 'download', 502, false, /下载/);
  assert.deepEqual(calls.map(c => c.method), ['POST', 'GET', 'GET', 'GET']);
  assert(calls.slice(1).every(c => c.target === url));
}

async function eventually(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await wait(10);
  }
  assert.fail('未观察到预期的异步日志写入');
}

async function verifyLogs(service, app) {
  const logs = getAiLogsDir(app);
  config.developer_mode = true;
  respond(remote(), Response.json({ message: '拒绝访问 ' + key }, { status: 403 }));
  await expectFailure(service.generateImage({ prompt: '离线测试' }), 'download', 403, false, /过期|受限/);
  assert.deepEqual(calls.map(c => c.method), ['POST', 'GET']);
  await eventually(() => {
    if (!fs.existsSync(logs)) return false;
    const files = fs.readdirSync(logs);
    assert(files.length <= 1);
    if (!files.length) return false;
    const log = fs.readFileSync(path.join(logs, files[0]), 'utf8');
    checkSafe(log);
    return log.includes('image-error');
  });

  // 用文件占用日志目录，复现磁盘写入异常，验证模型成功结果仍可用。
  fs.rmSync(logs, { recursive: true });
  fs.writeFileSync(logs, '占位', 'utf8');
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    respond(Response.json({ choices: [{ message: { content: '文本正常' }, finish_reason: 'stop' }] }), inline());
    assert.equal(await service.chat({ messages: [{ role: 'user', content: '测试' }], max_request_attempts: 1 }), '文本正常');
    const result = await service.generateImage({ prompt: '图片正常' });
    assert.equal(fs.readFileSync(result.file_path).toString('base64'), png);
    await eventually(() => warnings.filter(text => text.includes('[ai-log]')).length >= 4);
    checkSafe(warnings.join('\n'));
  } finally {
    console.warn = warn;
  }
  config.developer_mode = false;
  const images = getGeneratedImagesDir(app);
  fs.rmSync(images, { recursive: true });
  fs.writeFileSync(images, '占位', 'utf8');
  respond(inline());
  await expectFailure(service.generateImage({ prompt: '保存失败' }), 'save', undefined, false, /磁盘|写入权限/);
}

async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), '离线生图测试-'));
  const app = { getPath: () => folder };
  const fetch = global.fetch;
  try {
    respond();
    // 仅验证服务，不加载 Electron 二进制或进行安装时下载。
    const electron = require.resolve('electron');
    require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {} };
    const { createAiService } = require('../electron/services/aiService.cjs');
    const service = createAiService({ app, configStore: { load: () => config } });
    await verifyService(service);
    await verifyLogs(service, app);
    console.log('离线生图验证通过，涵盖状态码、超时与取消、协议兼容、下载重试、密钥保护及日志写入异常。');
  } finally {
    global.fetch = fetch;
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
