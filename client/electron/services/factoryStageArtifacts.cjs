const { isDeliverablePath } = require('./factoryDocumentQuality.cjs');

function confirmedArtifactIds(task) {
  const ids = new Set((task.reviews || []).filter(review => review.decision === 'approve').flatMap(review => review.artifactIds || []));
  const runIds = new Set((task.developmentPlan?.batches || []).filter(batch => batch.status === 'completed' && batch.runId).map(batch => batch.runId));
  for (const artifact of task.artifacts || []) {
    if (runIds.has(artifact.runId)) ids.add(artifact.id);
  }
  for (const id of task.invalidatedArtifactIds || []) ids.delete(id);
  return ids;
}

function confirmedStageArtifacts(task, nodes) {
  const ids = confirmedArtifactIds(task);
  const byPath = new Map();
  for (const artifact of task.artifacts || []) {
    if (!ids.has(artifact.id) || !/\.(md|markdown)$/i.test(artifact.path) || !isDeliverablePath(artifact.path)) continue;
    byPath.set(artifact.path, {
      id: artifact.id,
      nodeId: artifact.nodeId,
      path: artifact.path,
      stage: nodes.find(node => node.id === artifact.nodeId)?.name || '阶段产物',
    });
  }
  const stageOrder = new Map(nodes.map((node, index) => [node.id, index]));
  return [...byPath.values()].sort((first, second) =>
    (stageOrder.get(first.nodeId) ?? nodes.length) - (stageOrder.get(second.nodeId) ?? nodes.length));
}

function confirmedDevelopmentBatches(task) {
  const plan = task.developmentPlan;
  return (plan?.batches || []).filter(batch => batch.status === 'completed').map(batch => ({
    id: batch.id,
    modules: batch.moduleIds.map(id => plan.modules.find(module => module.id === id)?.name || id),
    automatic:batch.decision==='verified'||undefined,
    confirmedAt: batch.reviewedAt || batch.finishedAt,
  }));
}

module.exports = { confirmedArtifactIds, confirmedStageArtifacts, confirmedDevelopmentBatches };
