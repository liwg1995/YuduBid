// 文件名、表单预览和 Word 输出使用同一替换规则。项目标识和原件不做改写。
// 相同字串也可能跨越普通词语的边界，例如“交易”后接“标的”。
export const legacyName = /(?<![交贸简容轻])易标|(?:openbidkit[_-])?yibiao/gi;
export const neutralName = '投标工具';
export function neutralText(value) {
  return String(value ?? '').replace(legacyName, neutralName);
}
