const { createHash } = require('node:crypto');
const { contentChapters, skipsOverview, isBookProtected } = require('../../src/shared/utils/planChapters.mjs');
const { chapterClaims, checkConsistencyClaims } = require('./bidConsistency.cjs');
const { figureSource, reviewProse } = require('../../src/shared/utils/figureDocument.mjs');

// 只留未能自动修复的线索。正文、标段或事实更新后不得沿用旧证据。
function consistencyVersion(state) {
  return createHash('sha256').update(JSON.stringify([
    state.tenderFile?.contentHash, state.selectedBidSectionId, state.techRequirements,
    ...(state.tenderFile?.writing ? [state.tenderFile.writing.id] : []),
    state.globalFacts, state.contentGenerationOptions?.bidderMaterials,
    ['projectInfo', 'partAInfo', 'deliveryAndServiceRequirements'].map(key => {
      const task = state.bidAnalysisTasks?.[key];
      return task?.status === 'success' ? task.content : '';
    }),
    // 审计在自动配图之前运行，后续插入的图片和逐线表不改变被审正文。
    contentChapters(state.outlineData?.outline).map(item => [item.id, item.title, figureSource(item.content || '')]),
  ])).digest('hex');
}

function consistencyTrace(state, targets, failedGroups, unresolved) {
  const findings = [];
  const current = new Map(contentChapters(state.outlineData?.outline).map(item => [item.id, item.content]));
  for (const { context, conflicts } of unresolved) {
    for (const conflict of conflicts) {
      const quote = String(conflict.evidence || '').trim();
      findings.push({
        id: context.item.id,
        fact: String(conflict.fact_title || '').slice(0, 120),
        reason: String(conflict.reason || '').slice(0, 500),
        quote: quote && current.get(context.item.id)?.includes(quote) ? quote.slice(0, 240) : '',
      });
    }
  }
  return { version: consistencyVersion(state), targets, failedGroups, findings };
}

// 缓存单位是一个章节。模型只判断本节与公共依据是否冲突，跨节比较始终用当前各节的引文。
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reviewVersion = 2;
// 本地指标提取规则独立升级，旧项目只重算本地证据，不触发模型重审。
const claimVersion = 1;

function reviewBasis(state) {
  const options = state.contentGenerationOptions || {};
  return hash([
    reviewVersion, state.workflowKind, state.tenderFile?.contentHash, state.selectedBidSectionId,
    state.tenderFile?.writing?.id, state.tenderFile?.writing?.lot, state.techRequirements,
    options.bidGenerationScope || 'technical', options.missingFactPolicy || 'infer',
    options.bidderCompanyId, options.bidderMaterials, state.globalFactsTask?.status,
    (state.globalFacts || []).map(({ id, title, content }) => [id, title, content]),
    ['projectInfo', 'partAInfo', 'deliveryAndServiceRequirements'].map(key => {
      const task = state.bidAnalysisTasks?.[key];
      return task?.status === 'success' ? task.content : '';
    }),
  ]);
}

function reviewRows(state, model) {
  const old = state.consistencyTask?.stats?.consistency;
  const basis = reviewBasis(state);
  const sameBasis = old?.version === reviewVersion && old.basis === basis;
  const sameModel = !model || old?.model === model;
  const previous = new Map((old?.rows || []).map(row => [row.id, row]));
  const rows = [];
  const contexts = new Map();
  const claims = new Map();
  let extracted = 0;
  function visit(items, parents) {
    for (const item of items || []) {
      const content = reviewProse(item.content || '');
      if (content && !isBookProtected(item) && !skipsOverview(item, state.contentGenerationOptions?.overviewOverrides)) {
        const stamp = hash([[...parents, item].map(node => [node.id, node.chapterKey, node.title]), content]);
        const last = previous.get(item.id);
        const same = sameBasis && last?.stamp === stamp;
        const valid = same && sameModel;
        const reusable = same && old.claimVersion === claimVersion && Array.isArray(last.claims)
          && last.claims.every(claim => item.content.includes(claim.quote));
        const facts = reusable ? last.claims : chapterClaims(content).filter(claim => item.content.includes(claim.quote));
        if (!reusable) extracted++;
        claims.set(item.id, facts);
        const row = {
          id: item.id, stamp,
          status: valid ? last.status : last ? 'stale' : 'pending',
          // 异常长的参数清单只在内存中比较，避免将整份正文复制进任务统计。
          ...(facts.length <= 100 && { claims: facts }),
        };
        if (valid && last.findings?.length && last.findings.every(finding => item.content.includes(finding.quote))) {
          row.findings = last.findings;
        } else if (row.status === 'conflict') row.status = 'unverified';
        rows.push(row);
        contexts.set(item.id, { item, parentChapters: parents, content, row });
      }
      visit(item.children, [...parents, item]);
    }
  }
  visit(state.outlineData?.outline, []);
  return { trace: { version: reviewVersion, claimVersion, basis, model: model || old?.model, rows }, contexts, claims, extracted };
}

function crossChapterDifferences(state, index) {
  const differences = [];
  const chapters = new Map([...index.contexts].map(([id, {item}]) => [id, item]));
  checkConsistencyClaims({ ...state, globalFacts:[] }, chapters, (_category, _level, title, _advice, places) => {
    const ids = [...new Set(places.map(place => place.id))];
    if (ids.length > 1) differences.push({ title, ids });
  }, undefined, index.claims);
  return differences;
}

module.exports = { consistencyVersion, consistencyTrace, reviewRows, crossChapterDifferences };
