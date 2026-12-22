const { ipcMain } = require('electron');

function registerTemplateIpc({ templateStore }) {
  ipcMain.handle('bid-templates:set-default', (_event, id) => templateStore.setDefault(id));
  ipcMain.handle('bid-templates:list', () => templateStore.list());
  ipcMain.handle('bid-templates:get', (_event, templateId) => templateStore.get(templateId));
  ipcMain.handle('bid-templates:create', (_event, config) => templateStore.create(config));
  ipcMain.handle('bid-templates:duplicate', (_event, templateId, includeSource) => templateStore.duplicate(templateId, includeSource));
  ipcMain.handle('bid-templates:update', (_event, templateId, config) => templateStore.update(templateId, config));
  ipcMain.handle('bid-templates:delete', (_event, templateId) => templateStore.remove(templateId));
  ipcMain.handle('bid-templates:select-cover-logo', () => templateStore.selectCoverLogo());
  ipcMain.handle('bid-templates:get-cover-logo-preview', (_event, filePath) => templateStore.getCoverLogoPreview(filePath));
  ipcMain.handle('bid-templates:export', (_event, templateId, includeSource) => templateStore.exportTemplate(templateId, includeSource));
  ipcMain.handle('bid-templates:import', () => templateStore.importTemplate());
  ipcMain.handle('bid-templates:import-word', () => templateStore.importWordTemplate());
}

module.exports = { registerTemplateIpc };
