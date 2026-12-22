const { ipcMain } = require('electron');

function registerStorageIpc({ storageSpaceService }) {
  ipcMain.handle('storage:preview-bid-files', () => storageSpaceService.previewBidFiles());
  ipcMain.handle('storage:trash-bid-files', (_event, request) => storageSpaceService.trashBidFiles(request));
  ipcMain.handle('storage:get-usage', () => storageSpaceService.getUsage());
  ipcMain.handle('storage:clean', (_event, groupId) => storageSpaceService.clean(groupId));
}

module.exports = {
  registerStorageIpc,
};
