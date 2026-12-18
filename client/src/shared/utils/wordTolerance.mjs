// 只用于正文生成后的篇幅检查，不改变原始目标或用户主动扩写的字数。
export function wordTolerance(minimum = 0, maximum = 0) {
  return { lower: minimum - Math.floor(minimum / 10), upper: maximum + Math.floor(maximum / 10) };
}
