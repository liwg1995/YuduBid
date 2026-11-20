// 只比较任务内已验收来源快照中的编号，不将编号出现等同于设计/用例覆盖。
const { plainMarkdown } = require('./factoryDocumentProfiles.cjs');
function requirementIds(content) {
  return [...new Set((plainMarkdown(content).join("\n").match(/\b(?:REQ|FR|NFR|R)[-_]\d+\b/gi) || []).map((id) => id.toUpperCase()))].sort();
}
function inspectSourceTrace(materials, content, outputId) {
  const current = new Set(requirementIds(content));
  const sources = materials.filter((item) => item.source).map((item) => {
    const ids = requirementIds(item.content);
    return { title: item.name, taskId: item.source.taskId, outputId: item.source.outputId, kind: item.source.kind || 'design', ids, referenced: ids.filter((id) => current.has(id)), missing: ids.filter((id) => !current.has(id)) };
  });
  if (!sources.length) return undefined;
  const known = new Set(sources.flatMap((item) => item.ids));
  return { outputId, sources, currentOnly: [...current].filter((id) => !known.has(id)), scope: '仅核对 REQ/FR/NFR/R-数字格式的编号引用；编号出现不代表已实现设计或测试覆盖。依据为本任务保存的来源快照，不随来源任务变化。' };
}
function traceFindings(trace) {
  if (!trace) return [];
  const findings = [];
  trace.sources.forEach((source, index) => {
    if (!source.ids.length) findings.push({ id: 'source-ids-' + index, severity: 'warning', message: '来源「' + source.title + '」未识别到常见需求编号。', suggestion: '人工核对来源自定义编号与追踪表，不自动推断覆盖率。' });
    if (source.missing.length) findings.push({ id: 'source-missing-' + index, severity: 'warning', message: '来源「' + source.title + '」有 ' + source.missing.length + ' 个需求编号未在当前正文引用。', suggestion: '核对并补充映射，无法落实的需求明确标待确认或说明裁剪原因：' + source.missing.slice(0, 50).join('、') + (source.missing.length > 50 ? '等（完整清单见来源编号核对）' : '') + '。不得仅复制编号冒充覆盖。' });
  });
  if (trace.currentOnly.length) findings.push({ id: 'source-current-only', severity: 'warning', message: '当前正文存在来源快照未识别到的需求编号。', suggestion: '核实这些编号的依据，区分新增需求、设计假设与引用错误：' + trace.currentOnly.slice(0, 50).join('、') + '。' });
  return findings;
}
module.exports = { inspectSourceTrace, traceFindings };
