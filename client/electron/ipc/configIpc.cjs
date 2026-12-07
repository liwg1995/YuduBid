const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, shell } = require('electron');

function registerConfigIpc({ configStore, aiService, onConfigSaved }) {
  ipcMain.handle('config:load', () => configStore.load());
  ipcMain.handle('config:save', (_event, config) => {
    const result = configStore.save(config);
    if (result?.success) onConfigSaved?.(config);
    return result;
  });
  ipcMain.handle('config:record-model-connection-result', (event, input) => {
    const result = configStore.recordModelConnectionResult(input);
    if (result && !event.sender.isDestroyed()) event.sender.send('config:model-connection-result', result);
    return result;
  });
  ipcMain.handle('config:test-text-model', (_event, config, request) => aiService.withTextConfig(config).chat(request));
  ipcMain.handle('config:list-models', (_event, config) => aiService.listModels(config));
  ipcMain.handle('config:get-model-capabilities', (_event, config) => aiService.getModelCapabilities(config));
  ipcMain.handle('config:get-model-info', (_event, modelName) => aiService.getModelInfo(modelName));
  ipcMain.handle('config:open-config-folder', async () => {
    const configFolder = path.dirname(configStore.getConfigFilePath());
    fs.mkdirSync(configFolder, { recursive: true });
    const errorMessage = await shell.openPath(configFolder);

    if (errorMessage) {
      throw new Error(`打开配置文件夹失败：${errorMessage}`);
    }

    return { success: true, path: configFolder };
  });
}

module.exports = {
  registerConfigIpc,
};
