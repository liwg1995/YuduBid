const { markAiRequestError } = require('./aiRetry.cjs');

function isGatewayPage(text) {
  return /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(text);
}

function gatewayFailure(status) {
  const advice = status === 429 ? '请求受限，请稍后重试'
    : status >= 500 ? '网关暂时不可用，请稍后重试'
    : '请检查模型 API 地址、代理和访问权限';
  const error = new Error(`模型服务返回了网页（HTTP ${status}），${advice}。`);
  error.code = 'AI_GATEWAY_HTML';
  return markAiRequestError(error, { status, retryable: true });
}

function parseModelResponse(raw, status = 200) {
  if (isGatewayPage(raw)) throw gatewayFailure(status);
  return JSON.parse(raw);
}

module.exports = { isGatewayPage, gatewayFailure, parseModelResponse };
