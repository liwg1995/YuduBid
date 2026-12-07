function codingDiagnostic(output, error) {
  const text = [output, error].filter(Boolean).join('\n');
  if (/model_not_found|model.{0,80}not supported|unsupported model/i.test(text)) return { code: 'model-unavailable', message: '当前登录或服务不支持所选模型。', suggestion: '在本次任务中填写该账号可用的模型标识，或核对 CLI 的模型配置。不会自动更改全局配置。' };
  if (/401|unauthorized|authentication|not logged in|login required/i.test(text)) return { code: 'authentication', message: '编码执行器登录或凭据不可用。', suggestion: '在本机终端检查所选CLI登录状态，再重新执行。' };
  if (/request timed out|connection|reconnecting|network|stream disconnected/i.test(text)) return { code: 'connection', message: '编码执行器连接服务失败。', suggestion: '核对本机网络、代理和 CLI 配置；可以保留本次日志后重试。' };
  return undefined;
}
module.exports = { codingDiagnostic };
