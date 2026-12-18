// 发布任务只检出代码，未安装客户端依赖。两端共用这条渠道判断规则。
export function normalizeVersion(value) {
  return String(value ?? '').trim().replace(/^v/i, '');
}

export function isPrerelease(release) {
  // 构建元数据可以含连字符，不能据此把正式版本当成测试版。
  const core = normalizeVersion(release?.tag_name).split('+', 1)[0];
  return core.includes('-') || release?.prerelease === true || release?.release_status === 'pre';
}
