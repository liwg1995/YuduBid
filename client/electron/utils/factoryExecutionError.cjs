function factoryExecutionError(error) {
  const message = error?.message || String(error || '执行未完成');
  if (/rpm exhausted|tpm exhausted|inference exceeds tpm\/rpm limit|API rate limit|rate[_ -]?limit|too many requests|(?:HTTP|status(?: code)?)\s*[:=]?\s*429|免费.*(?:额度|限流)/i.test(message)) {
    return '模型服务已限流或达到请求配额。可稍后重试，或在“编程模型”中配置其他模型后重试当前阶段；已完成的前序产物仍会保留。';
  }
  if (/^Forbidden$|并行节点未全部通过.*Forbidden|(?:HTTP|status(?: code)?)\s*[:=]?\s*403/i.test(message)) return '模型服务拒绝访问。请核对服务地址、API Key和模型使用权限，再重试当前阶段。';
  if (/Insufficient Balance|insufficient_quota/i.test(message)) return '模型服务余额或可用额度不足。可更换已配置模型后重试当前阶段，已完成产物仍会保留。';
  return message;
}
function factoryModelBlocked(error) {return /rpm exhausted|tpm exhausted|inference exceeds tpm\/rpm limit|API rate limit|rate[_ -]?limit|too many requests|(?:HTTP|status(?: code)?)\s*[:=]?\s*(?:429|403)|^Forbidden$|并行节点未全部通过.*Forbidden|Insufficient Balance|insufficient_quota|模型服务(?:已限流|拒绝访问|余额)/i.test(error?.message||String(error||''));}
module.exports = { factoryExecutionError, factoryModelBlocked };
