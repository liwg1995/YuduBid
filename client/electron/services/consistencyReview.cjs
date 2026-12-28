const { randomUUID, createHash } = require('node:crypto');
const { reviewRows, crossChapterDifferences } = require('./bidConsistencyTrace.cjs');
const { textInputTokenLimit } = require('../utils/normalizeChatMessages.cjs');
const { countReadableWords } = require('../utils/wordCount.cjs');
const { BIDDER_FACT_GROUP_ID, assertCurrentMaterials, bidScope, scopedAi } = require('./bidScopeWorkflow.cjs');
const { planWritingAi } = require('./planWritingAi.cjs');
const {
  formatChapterPath, formatConsistencyAuditGroupContent, buildConsistencyAuditMessages, buildConsistencyAuditRepairMessages,
} = require('../../src/shared/prompts/consistencyReview.cjs');
const AUDIT_WORD_LIMIT = 300000;
const singleLine = text => String(text || '').replace(/\s+/g, ' ').trim();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// 手动与自动复核共用同一份材料清单。只接受来自清单的标题，不从材料正文猜测字段名。
function reviewSources(state) {
  const options = state.contentGenerationOptions || {};
  const scope = bidScope(options);
  const globalFacts = (state.globalFacts || []).filter(group => group.id !== BIDDER_FACT_GROUP_ID ||
    (scope !== 'technical' && options.bidderCompanyId));
  const bidderFacts = globalFacts.find(group => group.id === BIDDER_FACT_GROUP_ID);
  const titles = new Set();
  function format(title, value) {
    const content = String(value || '').trim();
    if (!title || !content) return '';
    titles.add(title);
    return `## ${title}\n${content}`;
  }
  // scopedAi 已在公共消息中提供选定企业的快照。保留事实标题用于审计定位，不重复发送明细。
  const globalFactsText = globalFacts.map((group, index) => {
    const value = group === bidderFacts && group.content?.trim() ? '见前文选定的投标企业资料。' : group.content;
    return format(singleLine(group.title || `全局事实${index + 1}`), value);
  }).filter(Boolean).join('\n\n');
  const bidAnalysisFactsText = [
    ['projectInfo', '项目信息'], ['partAInfo', '甲方信息'], ['deliveryAndServiceRequirements', '交货和服务要求'],
  ].map(([id, title]) => {
    const task = state.bidAnalysisTasks?.[id];
    return task?.status === 'success' ? format(title, task.content) : '';
  }).filter(Boolean).join('\n\n');
  return { scope, globalFacts, bidderFacts, titles, globalFactsText, bidAnalysisFactsText };
}

function normalizeConsistencyAuditResponse(value, allowedSectionIds) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  const rawConflicts = Array.isArray(source)
    ? source
    : Array.isArray(source.conflicts)
      ? source.conflicts
      : Array.isArray(source.items)
        ? source.items
        : null;
  if (!rawConflicts) throw new Error('一致性审计结果缺少 conflicts 数组');
  const allowed = allowedSectionIds instanceof Set ? allowedSectionIds : new Set(allowedSectionIds || []);
  const issues = [];
  const conflicts = [];

  rawConflicts.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`conflicts[${index}] 必须是对象`);
      return;
    }
    const sectionId = singleLine(item.section_id || item.sectionId || item.id || item.chapter_id || item.chapterId);
    if (!sectionId || !allowed.has(sectionId)) {
      issues.push(`conflicts[${index}].section_id 无效：${sectionId || '空'}`);
      return;
    }
    conflicts.push({
      section_id: sectionId,
      fact_title: singleLine(item.fact_title || item.factTitle || item.fact || item.title),
      evidence: String(item.evidence || item.quote || item.source || '').trim(),
      reason: String(item.reason || item.description || item.issue || '').trim(),
      severity: singleLine(item.severity || 'medium') || 'medium',
    });
  });

  if (issues.length) {
    throw new Error(`审计结果格式无效：${issues.join('；')}`);
  }
  return { conflicts };
}

function validateConsistencyAuditResponse(value) {
  if (!value || !Array.isArray(value.conflicts)) {
    throw new Error('一致性审计结果缺少 conflicts 数组');
  }
}

// 只有核对完整且没有遗留问题的章节可以跳过模型。局部重写时其余章节只提供本地比对线索。
function prepareReview(state, ai, scope, sources = reviewSources(state)) {
  const limits = ai.contextLimits?.() || {};
  const profile = limits.modelKey || ai.reviewProfile?.()?.key || 'default';
  // 与 aiService 的纯文字预估一致。空组包含规则、全局事实及解析结果，再按每节实际输入累加。
  const inputTokens = textInputTokenLimit(limits.contextTokens, limits.outputTokens);
  const overhead = buildConsistencyAuditMessages({ group:{items:[]}, ...sources })
    .reduce((sum, message) => sum + message.content.length, ai.scopeCharacters || 0);
  const available = inputTokens * 2 - overhead;
  const index = reviewRows(state, hash(profile));
  const groups = [];
  const eligible = [];
  const reused = [];
  const oversized = [];
  let group;
  for (const context of index.contexts.values()) {
    const { id } = context.item;
    if (scope && !scope.has(id)) continue;
    const section = state.contentGenerationSections?.[id];
    if (section && section.status !== 'success') continue;
    eligible.push(id);
    if (context.row.status === 'passed') {
      reused.push(id);
      continue;
    }
    // 编号清单每项带四个格式字符。各节之间有两个换行，单节超限不截断、不标为通过。
    const length = formatConsistencyAuditGroupContent({ items:[context] }).length + JSON.stringify(id).length + 4;
    if (length > available) {
      context.row.status = 'oversized';
      delete context.row.findings;
      oversized.push(id);
      continue;
    }
    const words = countReadableWords(context.content);
    if (!group || group.words + words > AUDIT_WORD_LIMIT || group.characters + 2 + length > available) {
      group = { index: groups.length + 1, items: [], words: 0, characters: 0 };
      groups.push(group);
    }
    group.characters += (group.items.length ? 2 : 0) + length;
    group.words += words;
    group.items.push(context);
  }
  for (const batch of groups) batch.total = groups.length;
  const sourceStamp = hash([index.trace.basis, index.trace.model, eligible, index.trace.rows.map(row => row.stamp)]);
  const stamp = hash([sourceStamp, available, index.trace.rows.map(row => row.status)]);
  const count = eligible.length - reused.length - oversized.length;
  return { ...index, groups, stamp, sourceStamp, reused, eligible, oversized, count };
}

async function reviewGroup(ai, group, facts, signal) {
  const ids = new Set(group.items.map(({item}) => item.id));
  let result;
  try {
    result = await ai.collectJsonResponse({
      messages: buildConsistencyAuditMessages({ group, ...facts }),
      temperature: 0.1, signal,
      logTitle: `一致性审计-${group.index}-${group.total}`,
      progressLabel: '全文一致性审计',
      failureMessage: '模型返回的一致性审计结果格式无效',
      normalizer: value => normalizeConsistencyAuditResponse(value, ids),
      validator: validateConsistencyAuditResponse,
      repairMessagesBuilder: context => buildConsistencyAuditRepairMessages(context, ids),
      max_retries: 1,
    });
    validateConsistencyAuditResponse(result);
    result = normalizeConsistencyAuditResponse(result, ids);
  } catch (error) {
    if (signal?.aborted) throw error;
    for (const {row} of group.items) {
      row.status = 'failed';
      delete row.findings;
    }
    return { failed:true, conflicts:[], unverified:0 };
  }
  if (signal?.aborted) throw Error('一致性复核已停止');
  const conflicts = [];
  let unverified = 0;
  for (const context of group.items) {
    const { row, content } = context;
    const entries = result.conflicts.filter(entry => entry.section_id === row.id);
    delete row.findings;
    if (!entries.length) {
      row.status = 'passed';
    } else if (entries.some(entry => !entry.evidence || !entry.reason || !facts.titles.has(entry.fact_title) ||
        !content.includes(entry.evidence) || !context.item.content.includes(entry.evidence) ||
        context.item.content.indexOf(entry.evidence) !== context.item.content.lastIndexOf(entry.evidence))) {
      row.status = 'unverified';
      unverified++;
    } else {
      row.status = 'conflict';
      row.findings = entries.map(entry => ({
        quote: entry.evidence.slice(0,240), fact: entry.fact_title.slice(0,120), reason: entry.reason.slice(0,500),
      }));
      conflicts.push({context, conflicts:entries});
    }
  }
  return { failed:false, conflicts, unverified };
}

function reviewSummary(state, index) {
  const differences = crossChapterDifferences(state, index);
  const counts = {};
  for (const {status} of index.trace.rows) counts[status] = (counts[status] || 0) + 1;
  const logs = [
    `一致性复核通过 ${counts.passed || 0} 节，已局部修复 ${counts.repaired || 0} 节，冲突待核对 ${counts.conflict || 0} 节，失败 ${counts.failed || 0} 节，证据未核验 ${counts.unverified || 0} 节，已过期 ${counts.stale || 0} 节，超出上下文 ${counts.oversized || 0} 节，未送审 ${counts.pending || 0} 节。`,
    ...differences.slice(0, 5).map(({ title, ids }) => `跨章核对 · ${title}，涉及章节 ${ids.slice(0,8).join('、')}。请在综合质量报告核对原句。`),
  ];
  return { logs, differences: differences.length, counts };
}

function reviewFailure(index) {
  const count = index.trace.rows.filter(row => ['failed','oversized'].includes(row.status)).length;
  if (count) return `${count} 节未能完成审计。已保留其余结果，请在综合质量报告中查看原因。`;
}

// 自动审计和手动复核共用项目中的一条任务记录。普通正文进度、补图和全文调整不会覆盖它。
function saveGenerationReview(store, index, logs, complete = false) {
  const now = new Date().toISOString();
  const error = complete ? reviewFailure(index) : undefined;
  index.taskId ||= randomUUID();
  index.started ||= now;
  return store.updateTechnicalPlan({ consistencyTask:{
    task_id:index.taskId, type:'consistency-review', started_at:index.started, updated_at:now,
    status:!complete ? 'stopped' : error ? 'error' : 'success', error, progress:complete ? 100 : 0,
    logs, stats:{ consistency:index.trace, automatic:true },
  } });
}

// 精简或排版可能在审计之后改稿。只刷新本地事实，保留已通过且内容未变的记录。
function reconcileGenerationReview(store) {
  const state = store.loadTechnicalPlan();
  const task = state.consistencyTask;
  const old = task?.stats?.consistency;
  if (!old || !task.stats.automatic) return;
  const index = reviewRows(state);
  if (old.basis === index.trace.basis && old.rows.length === index.trace.rows.length &&
      old.rows.every((row, i) => row.stamp === index.trace.rows[i].stamp)) return;
  const summary = reviewSummary(state, index);
  summary.logs.unshift('审计后正文发生变化，已在综合质量报告更新待复核范围。');
  saveGenerationReview(store, { ...index, taskId: task.task_id, started: task.started_at }, summary.logs, true);
  return summary;
}

function manualReviewPlan(state, aiService, configStore, projectId) {
  if (state.workflowKind === 'existing-plan-expansion') throw Error('仅支持方案生成项目。');
  if (state.contentGenerationTask?.status === 'paused') throw Error('请先继续或结束暂停中的正文任务。');
  const options = state.contentGenerationOptions || {};
  const facts = reviewSources(state);
  const { scope, bidderFacts, globalFactsText } = facts;
  if (scope !== 'technical') assertCurrentMaterials(options);
  if (!globalFactsText || state.globalFactsTask?.status !== 'success' || (scope !== 'technical' && options.bidderCompanyId && !bidderFacts) ||
      (state.globalFactsTask.stats?.globalFactsPolicy && state.globalFactsTask.stats.globalFactsPolicy !== (options.missingFactPolicy || 'infer'))) {
    throw Error('请先核对并保存当前全局事实。');
  }
  const ai = scopedAi(planWritingAi(aiService, configStore), scope, bidderFacts, { bidderFirst:true });
  const index = prepareReview(state, ai, undefined, facts);
  const { count, groups, eligible, reused, stamp } = index;
  const preview = { count, oversized:index.oversized.length, groups:groups.length, eligible:eligible.length, reused:reused.length, stamp:hash([projectId, stamp]) };
  return { index, ai, preview, facts };
}

// 只读任务。手动修改和全文调整后允许用户复核，绝不调用正文生成、修复、配图或版式阶段。
async function runManualReview({workspaceStore, updateTask, taskControl, previousState}, plan) {
  const { index, ai, facts } = plan;
  const logs = [`复用 ${index.reused.length} 节，准备复核 ${index.count} 节。`];
  let current = previousState;
  function publish(status, progress, error) {
    updateTask({ status, progress, error, logs:[...logs], stats:{ consistency:structuredClone(index.trace) } }, current);
  }
  publish('running', 0);
  for (const group of index.groups) {
    if (taskControl.isStopRequested()) throw Error('一致性复核已停止');
    const result = await reviewGroup(ai, group, facts, taskControl.signal);
    if (taskControl.isStopRequested()) throw Error('一致性复核已停止');
    current = workspaceStore.loadTechnicalPlan();
    // 任务会逐组改变审核状态，回包时只比较实际输入及送审资格。
    if (prepareReview(current, ai).sourceStamp !== index.sourceStamp) throw Error('项目依据或正文已变化，请重新核对变更章节。');
    logs.push(`第 ${group.index}/${group.total} 组${result.failed ? '复核失败' : '已完成'}。`);
    publish('running', Math.round(95 * group.index / group.total));
  }
  const summary = reviewSummary(current, index);
  logs.push(...summary.logs);
  const error = reviewFailure(index);
  publish(error ? 'error' : 'success', 100, error);
}

module.exports = {
  formatChapterPath, reviewSources, AUDIT_WORD_LIMIT,
  prepareReview, reviewGroup, reviewSummary, saveGenerationReview, reconcileGenerationReview, manualReviewPlan, runManualReview,
};
