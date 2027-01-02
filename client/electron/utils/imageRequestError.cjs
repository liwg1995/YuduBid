const { isRetryableAiRequestError, isRetryableHttpStatus } = require('./aiRetry.cjs');

const stages = { generate: '生图请求', result: '读取生图结果', poll: '查询生图进度', download: '图片下载', save: '保存图片' };

function imageRequestError(error, stage, signal, apiKey) {
  if (error?.stage && stages[error.stage]) return error;
  if (signal?.aborted && signal.reason?.name === 'TimeoutError') error = signal.reason;
  else if (signal?.aborted || error?.name === 'AbortError') {
    return Object.assign(new Error('生图任务已取消'), { name: 'AbortError', stage, retryable: false });
  }
  const status = Number(error?.status || error?.statusCode) || undefined;
  const timedOut = error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT';
  const temporary = status ? isRetryableHttpStatus(status) && error.aiRequestRetryable !== false : isRetryableAiRequestError(error);
  const raw = String(error?.message || '');
  // 不在任务日志、弹窗或持久化错误中携带网关页面、密钥、签名链接和本地写盘路径。
  let detail = apiKey ? raw.replaceAll(apiKey, '***') : raw;
  detail = detail.replace(/https?:\/\/\S+/gi, '[地址已隐藏]')
    .replace(/(?:bearer\s+|(?:api[_-]?key|token|signature|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?)[^\s"',;]+/gi, '***')
    .replace(/\bsk-[\w-]+/gi, '***').replace(/\s+/g, ' ').trim().slice(0, 180);
  if (error instanceof SyntaxError || error?.code === 'AI_GATEWAY_HTML' || /<html|<!doctype/i.test(detail)) detail = '服务未返回有效的接口数据';
  if (stage === 'save' && error?.code) detail = '请检查本地磁盘空间和写入权限';
  if (timedOut) detail = '等待响应超时，请检查网络或稍后再试';
  const advice = stage === 'result' ? '服务已受理请求，请先确认生成结果，避免重复计费'
    : stage === 'download' && [401, 403, 404].includes(status) ? '请检查图片地址是否过期或受限'
    : status === 401 ? '请检查生图 API Key'
    : status === 403 ? '请检查模型访问权限'
    : status === 404 ? '请核对服务地址、接口路径和模型名称'
    : status === 429 ? (temporary ? '请求受限，请降低并发或稍后再试' : '请核对模型额度和套餐')
    : status >= 500 ? '服务暂时不可用，请稍后再试' : '';
  const title = stages[stage] + '失败' + (status ? '（HTTP ' + status + '）' : '');
  const message = [title, advice, detail].filter(Boolean).join('，');
  return Object.assign(new Error(message), {
    stage, status, retryAfterMs: error?.retryAfterMs, code: error?.code,
    name: timedOut ? 'TimeoutError' : 'Error',
    // 下游重试会重新提交生图，只允许生成阶段的临时故障触发。
    retryable: stage === 'generate' && temporary,
  });
}

module.exports = { imageRequestError };
