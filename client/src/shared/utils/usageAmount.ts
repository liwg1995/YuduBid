// 旧记录只有累计值。缺失来源不能按 0 次命中处理，也不使用估算值填充。
export function usageAmount(value = 0, reported = 0, requests = 0) {
  if (!reported && !value) return '未知';
  const amount = value.toLocaleString('zh-CN');
  return !reported || reported < requests ? '≥ ' + amount : amount;
}
