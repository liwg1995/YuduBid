const { ipcMain } = require('electron');

function registerTechnicalPlanIpc({ technicalPlanStore, taskService }) {
  ipcMain.handle('technical-plan:visio-icons', (_event, request) => technicalPlanStore.visioIcons(request));
  ipcMain.handle('technical-plan:industry-schedules', (_event, request) => taskService.industrySchedules(request));
  ipcMain.handle('technical-plan:content-revision', (_event, request) => taskService.contentRevision(request));
  ipcMain.handle('technical-plan:snapshots', (_event, payload) => technicalPlanStore.projectSnapshots(payload));
  ipcMain.handle('technical-plan:list-projects', (_event, workflowKind) => technicalPlanStore.listProjects(workflowKind));
  ipcMain.handle('technical-plan:create-project', (_event, payload) => technicalPlanStore.createProject(payload));
  ipcMain.handle('technical-plan:rename-project', (_event, payload) => technicalPlanStore.renameProject(payload));
  ipcMain.handle('technical-plan:delete-project', (_event, payload) => technicalPlanStore.deleteProject(payload));
  ipcMain.handle('technical-plan:switch-project', (_event, payload) => technicalPlanStore.switchProject(payload));
  ipcMain.handle('technical-plan:load-state', (_event, workflowKind) => technicalPlanStore.loadTechnicalPlan(workflowKind));
  ipcMain.handle('technical-plan:import-tender-document', (_event, workflowKind) => technicalPlanStore.importTenderDocument(workflowKind));
  ipcMain.handle('technical-plan:tender-files', (_event, payload) => technicalPlanStore.manageTenderFiles(payload));
  ipcMain.handle('technical-plan:tender-requirements', (_event, payload) => technicalPlanStore.reviewTenderRequirements(payload));
  ipcMain.handle('technical-plan:remove-original-plan', (_event, payload) => technicalPlanStore.removeOriginalPlan(payload));
  ipcMain.handle('technical-plan:read-plan-expansion-preview', (_event, payload) => technicalPlanStore.readPlanExpansionPreview(payload));
  ipcMain.handle('technical-plan:manage-plan-expansion', (_event, payload) => technicalPlanStore.managePlanExpansion(payload));
  ipcMain.handle('technical-plan:save-plan-expansion-chapter', (_event, payload) => technicalPlanStore.savePlanExpansionChapter(payload));
  ipcMain.handle('technical-plan:prepare-plan-expansion', (_event, payload) => technicalPlanStore.preparePlanExpansion(payload));
  ipcMain.handle('technical-plan:import-original-plan-document', (_event, workflowKind) => technicalPlanStore.importOriginalPlanDocument(workflowKind));
  ipcMain.handle('technical-plan:import-generated-original-plan', () => technicalPlanStore.importGeneratedOriginalPlan());
  ipcMain.handle('technical-plan:read-tender-markdown', (_event, workflowKind) => technicalPlanStore.readTenderMarkdown(workflowKind));
  ipcMain.handle('technical-plan:save-selected-bid-section', (_event, payload) => technicalPlanStore.saveSelectedBidSection(payload));
  ipcMain.handle('technical-plan:read-original-plan-markdown', (_event, workflowKind) => technicalPlanStore.readOriginalPlanMarkdown(workflowKind));
  ipcMain.handle('technical-plan:update-step', (_event, payload) => technicalPlanStore.updateStep(payload));
  ipcMain.handle('technical-plan:switch-workflow-kind', (_event, workflowKind) => technicalPlanStore.switchWorkflowKind(workflowKind));
  ipcMain.handle('technical-plan:save-outline-config', (_event, payload) => technicalPlanStore.saveOutlineConfig(payload));
  ipcMain.handle('technical-plan:save-outline', (_event, outlineData) => technicalPlanStore.saveOutline(outlineData));
  ipcMain.handle('technical-plan:save-technical-volume', (_event, payload) => technicalPlanStore.saveTechnicalVolume(payload));
  ipcMain.handle('technical-plan:save-global-facts', (_event, globalFacts) => technicalPlanStore.saveGlobalFacts(globalFacts));
  ipcMain.handle('technical-plan:save-content-generation-options', (_event, options) => technicalPlanStore.saveContentGenerationOptions(options));
  ipcMain.handle('technical-plan:save-business-draft', (_event, payload) => technicalPlanStore.saveBusinessDraft(payload));
  ipcMain.handle('technical-plan:figure-action', (_event,payload)=>technicalPlanStore.figureAction(payload));
  ipcMain.handle('technical-plan:save-chapter-content', (_event, payload) => {
    if ((payload?.fillEmptyChapters || payload?.leaveOverviewBlank) && taskService?.peekActiveTasks().some((task) => task.group === 'technical-plan')) {
      throw new Error('请等待技术方案后台任务结束后再修改正文');
    }
    return technicalPlanStore.saveChapterContent(payload);
  });
  ipcMain.handle('technical-plan:clear', async (_event, workflowKind) => {
    await taskService?.prepareTechnicalPlanReset(workflowKind);
    return technicalPlanStore.clearTechnicalPlan(workflowKind);
  });
}

module.exports = {
  registerTechnicalPlanIpc,
};
