export interface FactoryDiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function factoryVersionDiff(before: string, after: string, codeFile = false) {
  function lines(content: string) {
    if (!content) return [];
    const normalized = content.replace(/\r\n?/g, '\n');
    return (codeFile ? normalized.replace(/\n$/, '') : normalized).split('\n');
  }
  const left = lines(before);
  const right = lines(after);
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (leftEnd > prefix && rightEnd > prefix && left[leftEnd - 1] === right[rightEnd - 1]) {
    leftEnd -= 1;
    rightEnd -= 1;
  }
  const rows: FactoryDiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) rows.push({ kind: 'same', text: left[i], oldLine: i + 1, newLine: i + 1 });
  const height = leftEnd - prefix;
  const width = rightEnd - prefix;
  // 大段重写使用整段对照，限制比较矩阵，避免长文档占用过多内存。
  const coarse = (height + 1) * (width + 1) > 2_000_000;
  if (coarse) {
    for (let i = prefix; i < leftEnd; i += 1) rows.push({ kind: 'removed', text: left[i], oldLine: i + 1 });
    for (let i = prefix; i < rightEnd; i += 1) rows.push({ kind: 'added', text: right[i], newLine: i + 1 });
  } else {
    const stride = width + 1;
    const lengths = new Uint32Array((height + 1) * stride);
    for (let i = height - 1; i >= 0; i -= 1) {
      for (let j = width - 1; j >= 0; j -= 1) {
        lengths[i * stride + j] = left[prefix + i] === right[prefix + j]
          ? 1 + lengths[(i + 1) * stride + j + 1]
          : Math.max(lengths[(i + 1) * stride + j], lengths[i * stride + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < height || j < width) {
      if (i < height && j < width && left[prefix + i] === right[prefix + j]) {
        rows.push({ kind: 'same', text: left[prefix + i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        i += 1;
        j += 1;
      } else if (i < height && (j === width || lengths[(i + 1) * stride + j] >= lengths[i * stride + j + 1])) {
        rows.push({ kind: 'removed', text: left[prefix + i], oldLine: prefix + i + 1 });
        i += 1;
      } else {
        rows.push({ kind: 'added', text: right[prefix + j], newLine: prefix + j + 1 });
        j += 1;
      }
    }
  }
  for (let i = leftEnd, j = rightEnd; i < left.length; i += 1, j += 1) {
    rows.push({ kind: 'same', text: left[i], oldLine: i + 1, newLine: j + 1 });
  }
  return { rows, coarse };
}
