'use strict';

const fs = require('node:fs');
const path = require('node:path');

const sources = new Set(['dark', 'light', 'system']);
const cachePath = app => path.join(app.getPath('userData'), 'window-theme.txt');

// 创建窗口时页面还无法读取 localStorage。这里只缓存上次原生窗口的颜色来源，
// 页面就绪后仍以当前界面模式和主题偏好为准。
function readWindowTheme(app, logger) {
  try {
    const source = fs.readFileSync(cachePath(app), 'utf8');
    if (sources.has(source)) return source;
  } catch (error) {
    if (error.code !== 'ENOENT') logger.warning('window-theme-read-failed', { code: error.code });
  }
  return 'dark'; // 默认界面为启象
}

function setWindowTheme(app, nativeTheme, source, logger) {
  if (process.platform !== 'win32' || !sources.has(source)) return false;
  if (nativeTheme.themeSource !== source) {
    nativeTheme.themeSource = source;
    logger.info('window-theme-changed', { source, dark: nativeTheme.shouldUseDarkColors });
    try {
      fs.writeFileSync(cachePath(app), source, 'utf8');
    } catch (error) {
      logger.warning('window-theme-save-failed', { code: error.code });
    }
  }
  return nativeTheme.shouldUseDarkColors;
}

module.exports = { readWindowTheme, setWindowTheme };
