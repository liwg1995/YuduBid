const { createHash } = require('node:crypto');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const { figureSource } = require('../../src/shared/utils/figureDocument.mjs');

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

module.exports = { consistencyVersion, consistencyTrace };
