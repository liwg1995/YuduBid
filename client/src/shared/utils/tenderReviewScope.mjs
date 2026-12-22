// 只用片段长度计算批次。界面无需读取正文，主进程按同一边界组装请求。
export function batchEnds(sizes, budget = 6000, limit = 36) {
  const ends = [];
  let start = 0, length = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (i > start && (i - start >= limit || length + sizes[i] > budget)) {
      ends.push(i);
      start = i;
      length = 0;
    }
    length += sizes[i];
  }
  if (sizes.length) ends.push(sizes.length);
  return ends;
}

export function reviewScope(plan, scope) {
  const custom = scope?.mode === 'custom';
  if (!['all', 'related', 'custom'].includes(scope?.mode) ||
      (custom ? !Array.isArray(scope.ids) || scope.ids.length > plan.options.length : scope.ids !== undefined))
    throw Error('复核范围无效，请重新选择。');
  const selected = custom && new Set(scope.ids);
  const rows = plan.options.filter(row => selected ? selected.has(row.id) : scope.mode === 'all' || row.related);
  if (custom && rows.length !== scope.ids.length) throw Error('指定章节无效，请重新选择复核范围。');
  const ends = batchEnds(rows.flatMap(row => row.sizes));
  return {
    ids: rows.map(row => row.id), ends, chapters: rows.length,
    batches: plan.ruleBatches * ends.length, includesOriginal: rows.some(row => row.includesOriginal),
  };
}
