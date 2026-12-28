const { ipcMain } = require('electron');

function registerTaskIpc({ taskService }) {
  ipcMain.handle('tasks:start-bid-section-extraction', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startBidSectionExtraction(payload);
  });
  ipcMain.handle('tasks:start-bid-analysis', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startBidAnalysis(payload);
  });
  ipcMain.handle('tasks:pause-bid-analysis', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.pauseBidAnalysis(payload);
  });
  ipcMain.handle('tasks:resume-bid-analysis', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.resumeBidAnalysis(payload);
  });
  ipcMain.handle('tasks:stop-bid-analysis', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.stopBidAnalysis(payload);
  });
  ipcMain.handle('tasks:answer-outline-question', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.answerOutlineQuestion(payload);
  });
  ipcMain.handle('tasks:start-outline-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startOutlineGeneration(payload);
  });
  ipcMain.handle('tasks:pause-outline-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.pauseOutlineGeneration(payload);
  });
  ipcMain.handle('tasks:resume-outline-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.resumeOutlineGeneration(payload);
  });
  ipcMain.handle('tasks:stop-outline-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.stopOutlineGeneration(payload);
  });
  ipcMain.handle('tasks:start-global-facts-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startGlobalFactsGeneration(payload);
  });
  ipcMain.handle('tasks:review-changed-content', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.reviewChangedContent(payload);
  });
  ipcMain.handle('tasks:original-plan-materials', (_event, payload) => taskService.originalPlanMaterials(payload));
  ipcMain.handle('tasks:preview-plan-expansion', (_event, payload) => taskService.previewPlanExpansion(payload));
  ipcMain.handle('tasks:suggest-expansion-direction', (_event, payload) => taskService.suggestExpansionDirection(payload));
  ipcMain.handle('tasks:start-content-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startContentGeneration(payload);
  });
  ipcMain.handle('tasks:retry-content-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.retryContentGeneration(payload);
  });
  ipcMain.handle('tasks:pause-content-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.pauseContentGeneration(payload);
  });
  ipcMain.handle('tasks:stop-content-generation', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.stopContentGeneration(payload);
  });
  ipcMain.handle('tasks:start-rejection-items-extraction', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startRejectionItemsExtraction(payload);
  });
  ipcMain.handle('tasks:start-rejection-check', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startRejectionCheck(payload);
  });
  ipcMain.handle('tasks:control-rejection-check', (_event, taskId, action) => taskService.controlRejectionCheck(taskId, action));
  ipcMain.handle('tasks:stop-duplicate-analysis', (_event, taskId) => taskService.stopDuplicateAnalysis(taskId));
  ipcMain.handle('tasks:start-duplicate-analysis', (event, payload) => {
    taskService.subscribe(event.sender);
    return taskService.startDuplicateAnalysis(payload);
  });
  ipcMain.handle('tasks:get-active', (event) => {
    taskService.subscribe(event.sender);
    return taskService.getActiveTasks();
  });
  ipcMain.on('tasks:subscribe', (event) => {
    taskService.subscribe(event.sender);
  });
}

module.exports = { registerTaskIpc };
