const { ipcMain } = require('electron');
const { requireReportProjectId } = require('../services/feasibilityReportFigures.cjs');

function registerFeasibilityReportIpc({ feasibilityReportStore, feasibilityReportTaskService }) {
  // 后台任务仍可经 Store 写入自己的进度。仅拦截界面中会改变同项目稿件的操作。
  const whenIdle = (payload) => {
    const id = requireReportProjectId(payload);
    if (feasibilityReportTaskService.hasActiveTask(id)) throw new Error('此可研项目正在执行后台任务，请等待任务结束后再修改');
    return payload;
  };
  ipcMain.handle('feasibility-report:list-projects', () => feasibilityReportStore.listProjects());
  ipcMain.handle('feasibility-report:create-project', (_event, payload) => feasibilityReportStore.createProject(payload));
  ipcMain.handle('feasibility-report:rename-project', (_event, payload) => feasibilityReportStore.renameProject(whenIdle(payload)));
  ipcMain.handle('feasibility-report:delete-project', (_event, payload) => feasibilityReportStore.deleteProject(whenIdle(payload)));
  ipcMain.handle('feasibility-report:switch-project', (_event, payload) => feasibilityReportStore.switchProject(payload));
  ipcMain.handle('feasibility-report:load-state', (_event, payload) => feasibilityReportStore.loadState(payload));
  ipcMain.handle('feasibility-report:update-step', (_event, payload) => feasibilityReportStore.updateStep(payload));
  ipcMain.handle('feasibility-report:save-project-info', (_event, payload) => feasibilityReportStore.saveProjectInfo(whenIdle(payload)));
  ipcMain.handle('feasibility-report:import-sources', (_event, payload) => feasibilityReportStore.importSources(whenIdle(payload)));
  ipcMain.handle('feasibility-report:read-source-markdown', (_event, payload) => feasibilityReportStore.readSourceMarkdown(payload));
  ipcMain.handle('feasibility-report:remove-source', (_event, payload) => feasibilityReportStore.removeSource(whenIdle(payload)));
  ipcMain.handle('feasibility-report:save-analysis', (_event, payload) => feasibilityReportStore.saveAnalysis(whenIdle(payload)));
  ipcMain.handle('feasibility-report:save-outline-config', (_event, payload) => feasibilityReportStore.saveOutlineConfig(whenIdle(payload)));
  ipcMain.handle('feasibility-report:save-outline', (_event, payload) => feasibilityReportStore.saveOutline(whenIdle(payload)));
  ipcMain.handle('feasibility-report:save-key-parameters', (_event, payload) => feasibilityReportStore.saveKeyParameters(whenIdle(payload)));
  ipcMain.handle('feasibility-report:figure-action', (_event, payload) => feasibilityReportStore.figureAction(payload));
  ipcMain.handle('feasibility-report:save-chapter-content', (_event, payload) => feasibilityReportStore.saveChapterContent(whenIdle(payload)));
  ipcMain.handle('feasibility-report:save-content-generation-options', (_event, payload) => feasibilityReportStore.saveContentGenerationOptions(payload));
  ipcMain.handle('feasibility-report:clear', (_event, payload) => feasibilityReportStore.clearProject(whenIdle(payload)));
  ipcMain.handle('feasibility-report:start-analysis', (_event, payload) => feasibilityReportTaskService.startAnalysis(payload));
  ipcMain.handle('feasibility-report:start-outline', (_event, payload) => feasibilityReportTaskService.startOutline(payload));
  ipcMain.handle('feasibility-report:start-outline-adjustment', (_event, payload) => feasibilityReportTaskService.startOutlineAdjustment(payload));
  ipcMain.handle('feasibility-report:start-parameters', (_event, payload) => feasibilityReportTaskService.startParameters(payload));
  ipcMain.handle('feasibility-report:start-content', (_event, payload) => feasibilityReportTaskService.startContent(payload));
  ipcMain.handle('feasibility-report:pause-content', (_event, payload) => feasibilityReportTaskService.pauseContent(payload));
  ipcMain.handle('feasibility-report:start-human-writing', (_event, payload) => feasibilityReportTaskService.startHumanWriting(payload));
  ipcMain.handle('feasibility-report:get-active-tasks', (_event, payload) => feasibilityReportTaskService.getActiveTasks(payload));
  ipcMain.on('feasibility-report:subscribe-tasks', (event) => feasibilityReportTaskService.subscribe(event.sender));
}

module.exports = { registerFeasibilityReportIpc };
