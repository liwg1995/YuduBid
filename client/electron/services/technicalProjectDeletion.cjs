const fs = require('node:fs');
const path = require('node:path');
function deleteTechnicalProject({ app, workflowKind, projectId, registry, store, close }) {
  if (projectId === 'default' && workflowKind !== 'existing-plan-expansion') throw new Error('历史技术方案项目不能直接删除，可以进入后重置内容');
  if (!registry.projects.some(project => project.workflowKind === workflowKind && project.id === projectId)) return registry;
  const state = store.loadTechnicalPlan();
  const tasks = [state.bidAnalysisTask, state.outlineGenerationTask, state.globalFactsTask, state.contentGenerationTask, state.revisionTask, state.scheduleTask, ...Object.values(state.bidAnalysisTasks || {}), ...Object.values(state.contentGenerationSections || {})];
  if (tasks.some(task => ['running', 'pausing', 'stopping'].includes(task?.status))) throw new Error('此项目有任务正在运行，请先暂停或停止任务后再删除');
  if (projectId === 'default') { store.clearTechnicalPlan({ deleting:true }); store.deleteSnapshots?.(); }
  else {
    close();
    fs.rmSync(path.join(app.getPath('userData'), 'technical-plan-projects', workflowKind, projectId), { recursive: true, force: true });
  }
  const projects = registry.projects.filter(project => !(project.workflowKind === workflowKind && project.id === projectId));
  return { ...registry, projects, activeProjectIds: { ...registry.activeProjectIds, [workflowKind]: registry.activeProjectIds?.[workflowKind] === projectId ? projects.find(project => project.workflowKind === workflowKind)?.id : registry.activeProjectIds?.[workflowKind] } };
}
module.exports = { deleteTechnicalProject };
