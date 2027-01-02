const { ipcMain } = require('electron');

function registerThesisTutorIpc({ thesisTutorService }) {
  ipcMain.handle('thesis-tutor:load-state', () => thesisTutorService.loadState());
  ipcMain.handle('thesis-tutor:save-profile', (_event, profile) => thesisTutorService.saveProfile(profile));
  ipcMain.handle('thesis-tutor:save-chapters', (_event, payload) => thesisTutorService.saveChapters(payload));
  ipcMain.handle('thesis-tutor:save-references', (_event, payload) => thesisTutorService.saveReferences(payload));
  ipcMain.handle('thesis-tutor:preview-bibliography-import', (_event, payload) => thesisTutorService.previewBibliographyImport(payload));
  ipcMain.handle('thesis-tutor:commit-bibliography-import', (_event, payload) => thesisTutorService.commitBibliographyImport(payload));
  ipcMain.handle('thesis-tutor:lookup-doi', (_event, doi) => thesisTutorService.lookupDoi(doi));
  ipcMain.handle('thesis-tutor:save-feedback', (_event, payload) => thesisTutorService.saveFeedback(payload));
  ipcMain.handle('thesis-tutor:save-checks', (_event, payload) => thesisTutorService.saveChecks(payload));
  ipcMain.handle('thesis-tutor:save-history', (_event, payload) => thesisTutorService.saveHistory(payload));
  ipcMain.handle('thesis-tutor:save-profile-lock', (_event, payload) => thesisTutorService.saveProfileLock(payload));
  ipcMain.handle('thesis-tutor:generate', (_event, payload) => thesisTutorService.generate(payload));
  ipcMain.handle('thesis-tutor:save-edits', (event, edits) => thesisTutorService.saveEdits(edits, event.sender));
  ipcMain.handle('thesis-tutor:save-draft', (_event, payload) => thesisTutorService.saveDraft(payload));
  ipcMain.handle('thesis-tutor:import-source', (_event, preview) => thesisTutorService.importSource(preview));
  ipcMain.handle('thesis-tutor:export-workspace', () => thesisTutorService.exportWorkspace());
  ipcMain.handle('thesis-tutor:export-project-package', () => thesisTutorService.exportProjectPackage());
  ipcMain.handle('thesis-tutor:import-workspace', () => thesisTutorService.importWorkspace());
  ipcMain.handle('thesis-tutor:clear', () => thesisTutorService.clear());
  ipcMain.on('thesis-tutor:subscribe', (event, replay) => {
    try { thesisTutorService.subscribe(event.sender, replay); }
    catch (error) { console.warn('[thesis-tutor] 读取初始工作区失败', error.message); }
  });
  ipcMain.on('thesis-tutor:unsubscribe', event => thesisTutorService.unsubscribe(event.sender));
}

module.exports = {
  registerThesisTutorIpc,
};
