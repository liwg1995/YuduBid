const { ipcMain } = require('electron');

function registerFactoryIpc(service) {
  ipcMain.handle('factory:list', () => service.list());
  ipcMain.handle('factory:get', (_event, id) => service.get(id));
  ipcMain.handle('factory:list-templates', () => service.listTemplates());
  ipcMain.handle('factory:list-template-versions', (_event, id) => service.listTemplateVersions(id));
  ipcMain.handle('factory:publish-template', (_event, payload) => service.publishTemplate(payload));
  ipcMain.handle('factory:copy-template', (_event, payload) => service.copyTemplate(payload));
  ipcMain.handle('factory:load-template-draft', (_event, target) => service.loadTemplateDraft(target));
  ipcMain.handle('factory:save-template-draft', (_event, payload) => service.saveTemplateDraft(payload));
  ipcMain.handle('factory:discard-template-draft', (_event, payload) => service.discardTemplateDraft(payload));
  ipcMain.handle('factory:list-template-drafts', () => service.listTemplateDrafts());
  ipcMain.handle('factory:update-task', (_event, payload) => service.updateTask(payload));
  ipcMain.handle('factory:copy-task', (_event, id) => service.copyTask(id));
  ipcMain.handle('factory:list-task-drafts', () => service.taskDrafts.list());
  ipcMain.handle('factory:load-task-draft', (_event, id) => service.taskDrafts.load(id));
  ipcMain.handle('factory:save-task-draft', (_event, payload) => service.taskDrafts.save(payload));
  ipcMain.handle('factory:discard-task-draft', (_event, payload) => service.taskDrafts.discard(payload));
  ipcMain.handle('factory:create', (_event, payload) => service.create(payload));
  ipcMain.handle('factory:get-material', (_event, payload) => service.getMaterial(payload));
  ipcMain.handle('factory:remove-material', (_event, payload) => service.removeMaterial(payload));
  ipcMain.handle('factory:import', (_event, id) => service.importMaterial(id));
  ipcMain.handle('factory:pause', (_event, id) => service.pause(id));
  ipcMain.handle('factory:start', (_event, id) => service.start(id));
  ipcMain.handle('factory:save-review-draft', (_event, payload) => service.saveReviewDraft(payload));
  ipcMain.handle('factory:review', (_event, payload) => service.review(payload));
  ipcMain.handle('factory:start-trace', (_event, id) => service.startTrace(id));
  ipcMain.handle('factory:save-case-result', (_event, payload) => service.execution.saveResult(payload));
  ipcMain.handle('factory:attach-case-evidence', (_event, payload) => service.execution.attachEvidence(payload));
  ipcMain.handle('factory:reveal-case-evidence', (_event, payload) => service.execution.revealEvidence(payload));
  ipcMain.handle('factory:create-execution-report', (_event, id) => service.reports.create(id));
  ipcMain.handle('factory:get-execution-report', (_event, payload) => service.reports.get(payload));
  ipcMain.handle('factory:export-execution-report', (_event, payload) => service.reports.exportWord(payload));
  ipcMain.handle('factory:verify-bundle', (_event, expected) => service.verifyBundle(expected));
  ipcMain.handle('factory:export-bundle', (_event, payload) => service.reports.exportBundle(payload));
  ipcMain.handle('factory:export-trace', (_event, payload) => service.reports.exportTrace(payload));
  ipcMain.handle('factory:export', (_event, id) => service.exportWord(id));
}

module.exports = { registerFactoryIpc };
