const { createHash } = require('node:crypto');
const { inspectBookForms, bookFormVersion } = require('./bidFormIntegrity.cjs');
const { coverageFingerprint, getCurrentCoverageReport } = require('./scoringCoverage.cjs');
const { consistencyVersion, reviewRows } = require('./bidConsistencyTrace.cjs');
const { checkConsistencyClaims, readConsistencyBasis } = require('./bidConsistency.cjs');
const { auditFigures } = require('./bidFigureAudit.cjs');
const { countMermaidBlocks } = require('./exportService.cjs');
const { contentChapters, skipsOverview, isBookProtected, bookModeLabels } = require('../../src/shared/utils/planChapters.mjs');
const { expansionText } = require('../../src/shared/utils/expansionText.mjs');
const { writingIssues } = require('./bidWriting.cjs');
const { checkEvidence } = require('./bidEvidence.cjs');
const { figureBlocks } = require('../../src/shared/utils/figureDocument.mjs');
const { materialWarning } = require('../../src/shared/utils/bidderMaterials.mjs');

const changed = '项目内容或核查结果已变化，请刷新综合质量报告后重试。';
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const nameOf = state => state.outlineData?.project_name || state.outlineData?.projectName || '技术方案';
const scopeOf = state => state.tenderFile?.writing?.title || (state.selectedBidSectionId
  ? state.bidSections?.find(section => section.id === state.selectedBidSectionId)?.title || state.selectedBidSectionId
  : '');
const priority = { important: 0, review: 1, pending: 2 };
const reviewStatus = { missing: '尚未检查', stale: '结果已过期', partial: '检查未完成', invalid: '结果不可用' };
const location = (chapter, quote = '') => ({
  id: chapter.id, title: chapter.title || chapter.id, quote: quote.trim().slice(0, 240),
});

function inputVersion(state, reportVersion = 3) {
  return hash([
    ...(reportVersion >= 3 ? [state.contentGenerationOptions?.bidGenerationScope, state.referenceKnowledgeDocumentIds, state.referenceKnowledgeNames] : []),
    ...Object.entries(state.contentGenerationOptions?.overviewOverrides || {}).filter(([,rule])=>rule?.skip).map(([id])=>id),
    nameOf(state), scopeOf(state), coverageFingerprint(state), consistencyVersion(state), state.contentGenerationOptions?.bidderCompanyId,
    state.contentGenerationOptions?.missingFactPolicy, state.globalFactsTask?.status, state.globalFactsTask?.stats?.globalFactsPolicy,
    state.contentGenerationTask?.stats?.content,
    ...(state.consistencyTask?.stats?.consistency ? [state.consistencyTask.stats.consistency] : []),
    state.bidAnalysisTasks?.scoringCoverage?.content,
    state.bidAnalysisTasks?.deviationReview?.content, state.bidAnalysisTasks?.scoringCoverage?.status,
    state.bidAnalysisTasks?.deviationReview?.status,
    Object.entries(state.contentGenerationSections || {}).map(([id, s]) => [id, s.status, s.error]),
  ]);
}

function reviewSection(state, chapters, key, title, add) {
  const category = key === 'scoringCoverage' ? 'scoring' : 'deviation';
  const unavailable = status => {
    add(category, 'pending', reviewStatus[status], title + '尚无可用的完整结果。请打开专项检查，核对当前标段和保存的正文。');
    return { category, title, status, summary: reviewStatus[status] };
  };
  let report;
  try {
    report = getCurrentCoverageReport(state, undefined, key);
  } catch {
    return unavailable('invalid');
  }
  const task = state.bidAnalysisTasks?.[key];
  if (report.status === 'missing' && task && ['error', 'stopped', 'paused'].includes(task.status)) return unavailable('partial');
  if (report.status !== 'current') return unavailable(report.status);
  const { rows, total } = report;
  if (!total || !rows.every(row => row && typeof row.title === 'string' && Array.isArray(row.evidence)
    && Array.isArray(row.notes) && ['已找到响应', '疑似偏离', '响应不足', '疑似遗漏', '待核验'].includes(row.label))) {
    return unavailable('invalid');
  }
  let matched = 0;
  for (const row of rows) {
    const places = [];
    for (const item of row.evidence) {
      const chapter = chapters.get(item?.id);
      if (chapter && typeof item.quote === 'string' && item.quote.trim() && chapter.content?.includes(item.quote)) {
        places.push(location(chapter, item.quote));
      }
    }
    const invalid = places.length !== row.evidence.length ||
      (row.label === '已找到响应' && (!places.length || typeof row.source !== 'string' || !row.source.trim()));
    if (!invalid && row.label === '已找到响应') {
      matched++;
      continue;
    }
    const label = invalid ? '待核验' : row.label;
    const detail = invalid ? '部分证据无法在当前正文中定位，请重新检查。'
      : row.notes.join('。') || '请对照招标原文，核对正文是否已明确响应。';
    add(category, label === '待核验' ? 'review' : 'important', label + ' · ' + row.title,
      detail, places, typeof row.source === 'string' ? row.source : '');
  }
  return { category, title, status: 'current', matched, total, summary: '找到响应 ' + matched + ' / ' + total };
}

async function checkBody(state, chapters, add, issues, legacy, forms) {
  let populated = 0, skipped = 0;
  for (const chapter of chapters.values()) {
    const status = state.contentGenerationSections?.[chapter.id];
    const hasContent = !!chapter.content?.trim();
    if (forms?.handledIds.has(chapter.id)) {
      // 表单单列核查，不重复报正文空白，也不把条件选填项误判为必填。
      skipped++;
      continue;
    }
    if (!hasContent && isBookProtected(chapter) && chapter.book.mode !== 'group') {
      add('body', 'important', bookModeLabels[chapter.book.mode] + '待核对', '请核对原表和附件，补齐所需材料。', [location(chapter)], chapter.book.citation);
      continue;
    }
    if (!hasContent && (chapter.book?.mode === 'group' || skipsOverview(chapter, state.contentGenerationOptions?.overviewOverrides))) {
      skipped++;
      continue;
    }
    if (hasContent) populated++;
    if (status?.status === 'error') {
      add('body', 'important', '小节生成失败', status.error || '请核对已有正文并重试生成。', [location(chapter)]);
    } else if (!hasContent && !chapter.children?.length) {
      add('body', 'important', '小节正文为空', '请补写内容，或确认该小节是否保留。', [location(chapter)]);
    }
  }
  if (!chapters.size) add('body', 'pending', '暂无目录', '生成目录并保存正文后重新检查。');
  for (const issue of await writingIssues(chapters, legacy)) issues.push(issue);
  return { category: 'body', title: legacy ? '正文完整性' : '正文质量', summary: '有正文 ' + populated + ' / ' + (chapters.size - skipped) };
}

function checkFacts(state, chapters, add, forms) {
  const facts = state.globalFacts || [];
  const options = state.contentGenerationOptions || {};
  const policy = state.globalFactsTask?.stats?.globalFactsPolicy;
  const pending = /【待填写】|【待补充】|\[待填写\]/;
  if (!facts.length || state.globalFactsTask?.status !== 'success' || (policy && policy !== (options.missingFactPolicy || 'infer'))) {
    add('facts', 'pending', '全局事实待确认', '全局事实未就绪或处理方式已变更，请核对事实设定。', [], '', 'global-facts');
  }
  for (const fact of facts) {
    const text = fact.content || '';
    if (!text.trim() || pending.test(text)) {
      add('facts', 'important', '全局事实待补齐 · ' + fact.title, '请核对招标文件并补齐该组事实。',
        [], text.split('\n').find(line => pending.test(line)) || '', 'global-facts');
    }
  }
  for (const item of options.bidderMaterials || []) {
    const issue = item.companyId !== options.bidderCompanyId ? '与投标企业不一致' : materialWarning(item);
    if (issue) add('facts', 'important', '资信资料' + issue, '请在生成设置中核实「' + item.title + '」。', [], '', 'settings');
  }
  for (const chapter of chapters.values()) {
    if (forms?.handledIds.has(chapter.id)) continue;
    const text = expansionText(chapter.content);
    if (!pending.test(text)) continue;
    const quotes = text.split(/\n|(?<=[。；！？])/).filter(line => pending.test(line));
    const places = [...new Set(quotes)].map(line => location(chapter, line.slice(Math.max(0, line.search(pending) - 80))));
    add('facts', 'important', '正文仍有待填项', '请用已确认的事实替换占位文字。', places);
  }
  return { category: 'facts', title: '事实与资信', summary: facts.length + ' 组事实 · ' + (options.bidderMaterials?.length || 0) + ' 份资料' };
}

// 行号始终从当前 Markdown 计算。重复出现的短句列出多个位置，不默认为第一次出现。
function evidencePosition(content, quote) {
  if (!content || !quote) return '';
  const positions = [];
  let cursor = 0, line = 1;
  while (cursor < content.length) {
    const at = content.indexOf(quote, cursor);
    if (at < 0) break;
    if (positions.length === 3) return positions.join('、') + '等多处';
    line += content.slice(cursor, at).split('\n').length - 1;
    const start = content.lastIndexOf('\n', at - 1) + 1;
    const end = content.indexOf('\n', at);
    const row = content.slice(start, end < 0 ? undefined : end);
    const label = `第 ${line} 行`;
    const pipes = [...row.matchAll(/(?<!\\)\|/g)].map(match => match.index);
    if (pipes.length > 1 && /^\s*\|/.test(row) && !quote.includes('\n')) {
      const column = pipes.filter(index => index < at - start).length;
      positions.push(label + (column && !quote.includes('|') ? `第 ${column} 列` : '（表格）'));
    } else positions.push(label);
    cursor = at + quote.length;
    line += quote.split('\n').length - 1;
  }
  return positions.join('、');
}

function checkConsistency(state, chapters, add, basis) {
  const current = state.consistencyTask?.stats?.consistency ? reviewRows(state) : null;
  checkConsistencyClaims(state, chapters, add, basis, current?.claims);
  const stats = state.contentGenerationTask?.stats?.content;
  const trace = stats?.audit_trace;
  let summary = '本地比对 5 类信息';
  let findings = [];
  if (current) {
    const { rows } = current.trace;
    const pending = {
      failed: ['部分审计失败', '模型请求失败或结果格式不完整，可重新复核这些章节。'],
      oversized: ['超过模型上下文上限', '本节连同全局事实和关键解析结果过长，未发送或截断。请缩短输入或选择支持更长上下文的模型。'],
      unverified: ['审计证据未核验', '模型返回的引文或依据无法在本节确认，未执行自动修复。'],
      stale: ['审计记录已过期', '正文、章节路径或项目依据已变化，旧结论未参与本次报告。'],
      pending: ['尚未送审', '本节暂无可用的模型审计记录，本次只进行了本地核对。'],
    };
    for (const [status, [title, detail]] of Object.entries(pending)) {
      const places = rows.filter(row => row.status === status).map(row => location(chapters.get(row.id)));
      if (places.length) add('consistency','pending',title + ' · ' + places.length + ' 节',detail,places);
    }
    const passed = rows.filter(row => row.status === 'passed').length;
    const repaired = rows.filter(row => row.status === 'repaired').length;
    summary = `审计通过 ${passed}/${rows.length} 节` + (repaired ? ` · 已修复 ${repaired} 节` : '');
    findings = rows.flatMap(row => (row.findings || []).map(finding => ({ ...finding, id:row.id })));
  } else if (trace && trace.version === consistencyVersion(state) && Array.isArray(trace.findings)) {
    summary = '另有审计记录 ' + trace.targets + ' 节';
    if (trace.failedGroups) add('consistency', 'pending', '部分审计未完成', '生成时有 ' + trace.failedGroups + ' 组审计失败，请人工核验。');
    findings = trace.findings;
  } else if (trace || stats?.audit_group_total) {
    const info = trace ? '审计后正文或依据已变化，未沿用旧结论。' : '旧版审计仅有统计记录，无法核对具体证据。';
    add('consistency', 'pending', trace ? '审计记录已过期' : '缺少审计明细', info + ' 本次只展示本地比对结果。');
  }
  for (const finding of findings) {
    const chapter = chapters.get(finding.id);
    if (!chapter) continue;
    const quote = finding.quote && chapter.content?.includes(finding.quote) ? finding.quote : '';
    const facts = (state.globalFacts || []).filter(f => finding.fact && f.title === finding.fact && f.content?.trim());
    const references = facts.length === 1 && facts[0].content.length <= 500
      ? [{ kind: 'fact', title: facts[0].title, quote: facts[0].content }] : [];
    add('consistency', 'review', '审计待复核 · ' + (finding.fact || chapter.title),
      finding.reason || '请对照当前全局事实核对。', [location(chapter, quote)], '',
      facts.length ? 'global-facts' : undefined, references);
  }
  return { category: 'consistency', title: '一致性', summary };
}

async function buildQualityReport(state, audit = auditFigures, basis, { legacy = false, reportVersion = 3, readDocument, forms } = {}) {
  const outline = state.outlineData?.outline || [];
  const chapters = new Map(contentChapters(outline).map(item => [item.id, item]));
  const issues = [];
  const add = (category, level, title, detail, places = [], source = '', action, references) =>
    issues.push({ category, level, title, detail, places, source, action, references });
  const sections = [
    reviewSection(state, chapters, 'scoringCoverage', '评分覆盖', add),
    reviewSection(state, chapters, 'deviationReview', '要求偏离', add),
    await checkBody(state, chapters, add, issues, legacy, forms),
    checkFacts(state, chapters, add, forms),
    checkConsistency(state, chapters, add, basis),
  ];
  const includeEvidence = !legacy && reportVersion >= 3;
  if (includeEvidence) for (const issue of issues) {
    if (issue.category !== 'consistency') continue;
    for (const place of issue.places) {
      const position = evidencePosition(chapters.get(place.id)?.content, place.quote);
      if (position) place.position = position;
    }
  }
  const traced = includeEvidence ? await checkEvidence(state, chapters, issues, readDocument) : [];
  const claims = traced.length + issues.filter(issue => issue.evidence).length;
  if (claims) sections.find(s => s.category === 'facts').summary = '找到出处 ' + traced.length + ' / ' + claims;
  const count = [...chapters.values()].reduce((n, item) => n + figureBlocks(item.content || '').length, 0);
  let summary = count + ' 张本地图片';
  if (count) {
    try {
      const result = await audit(outline);
      for (const issue of result.issues) {
        const chapter = chapters.get(issue.nodeId);
        if (!chapter) continue;
        add('figures', /缺失|损坏|无法解码/.test(issue.reason) ? 'important' : 'review',
          '第 ' + (issue.index + 1) + ' 张图 · ' + (issue.alt || '未命名'), issue.reason,
          [{ ...location(chapter), imageIndex: issue.index }]);
      }
    } catch {
      summary = '检查未完成';
      add('figures', 'pending', '配图检查未完成', '读取本地配图时出错，请刷新重试或打开批量配图核查。');
    }
  }
  const mermaidCount = [...chapters.values()].reduce((n, item) => n + countMermaidBlocks(item.content), 0);
  if (mermaidCount) summary += ' · Mermaid ' + mermaidCount + ' 张（仅计数）';
  sections.push({ category: 'figures', title: '配图', summary, mermaidCount });
  if (forms) {
    const {summary,total,matched} = forms;
    sections.push({category:'forms', title:'整册表单', summary, total, matched});
    issues.push(...forms.issues);
  }
  issues.sort((a, b) => priority[a.level] - priority[b.level]);
  for (const section of sections) section.count = issues.filter(issue => issue.category === section.category).length;
  return { projectName: nameOf(state), bidSection: scopeOf(state), sections, issues, ...(forms && {formRecords:forms.records}), ...(includeEvidence && { traced }) };
}

function createQualityService(getStore, exporter, audit) {
  async function inspect(projectId, options) {
    const store = getStore(projectId);
    const state = store.loadTechnicalPlan();
    const reportVersion = options?.legacy ? 1 : options?.reportVersion;
    const version = inputVersion(state, reportVersion);
    const forms = (reportVersion ?? 3) >= 3 ? await inspectBookForms(store,state) : null;
    const result = await buildQualityReport(state, audit, readConsistencyBasis(store, state), {
      forms, reportVersion, legacy: reportVersion === 1, readDocument: id => store.readQualityDocument?.(id),
    });
    const latest = store.loadTechnicalPlan();
    if (getStore(projectId) !== store || inputVersion(latest, reportVersion) !== version ||
        (forms && bookFormVersion(store,latest) !== forms.version)) throw Error(changed);
    return { ...result, fingerprint: hash([projectId, version, result, ...(forms ? [forms.version] : [])]), checkedAt: new Date().toLocaleString('zh-CN', { hour12: false }) };
  }

  async function save({ projectId, fingerprint }) {
    const report = await inspect(projectId);
    if (fingerprint !== report.fingerprint) throw Error(changed);
    return exporter.exportWord({
      documentScope: 'bid', exportMode: 'basic', workflowKind: 'technical-plan', projectId,
      project_name: report.projectName, outline: [],
    }, undefined, undefined, {
      qualityReport: report,
      async beforeWrite(filePath) {
        const latest = await inspect(projectId);
        if (latest.fingerprint !== fingerprint) throw Error(changed);
        const store = getStore(projectId);
        require('./tenderResponseSource.cjs').protectOriginals(store, filePath, store.qualityDocumentPaths?.());
      },
    });
  }
  return { inspect, save };
}

module.exports = { buildQualityReport, createQualityService, qualityInputVersion: inputVersion };
