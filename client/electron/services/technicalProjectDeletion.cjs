const fs = require('node:fs');
const path = require('node:path');
function deleteTechnicalProject({ app, workflowKind, projectId, registry, store, close }) {
  if (!registry.projects.some(project => project.workflowKind === workflowKind && project.id === projectId)) return registry;
  const state = store.loadTechnicalPlan();
  const tasks = [state.bidSectionExtractionTask, state.bidAnalysisTask, state.outlineGenerationTask, state.globalFactsTask, state.contentGenerationTask, state.revisionTask, state.consistencyTask, state.scheduleTask, ...Object.values(state.bidAnalysisTasks || {}), ...Object.values(state.contentGenerationSections || {})];
  if (tasks.some(task => ['running', 'pausing', 'stopping'].includes(task?.status))) throw new Error('此项目有任务正在运行，请先暂停或停止任务后再删除');
  if (projectId === 'default') {
    // 历史方案与其他功能共享工作区，只清理方案自身的表、托管文件和快照。
    store.clearTechnicalPlan({ deleting: true });
    store.deleteSnapshots();
  } else {
    close();
    fs.rmSync(path.join(app.getPath('userData'), 'technical-plan-projects', workflowKind, projectId), { recursive: true, force: true });
  }
  const projects = registry.projects.filter(project => !(project.workflowKind === workflowKind && project.id === projectId));
  return { ...registry, projects, activeProjectIds: { ...registry.activeProjectIds, [workflowKind]: registry.activeProjectIds?.[workflowKind] === projectId ? projects.find(project => project.workflowKind === workflowKind)?.id : registry.activeProjectIds?.[workflowKind] } };
}
module.exports = { deleteTechnicalProject };
