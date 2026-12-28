const path = require('node:path');

const iconNames = new Set(['main', 'qixiang', 'shouju', 'shouju-classic', 'shouju-aurora', 'shouju-dark']);
const assets = path.resolve(__dirname, '../../assets');
const cache = new Map();

function getIconPath(name, platform = process.platform) {
  if (!iconNames.has(name)) return null;
  if (platform === 'darwin') return path.join(assets, 'dock', `${name}.png`);
  if (platform === 'win32') {
    return name === 'main' ? path.join(assets, 'icon.ico') : path.join(assets, 'icons/win', `${name}.ico`);
  }
  return path.join(assets, 'icon_256.png');
}

function setAppIcon(window, name) {
  const file = getIconPath(name);
  if (!file || !window || window.isDestroyed()) return false;
  try {
    const { app, nativeImage } = require('electron');
    let image = cache.get(file);
    if (!image) {
      image = nativeImage.createFromPath(file);
      if (image.isEmpty()) throw new Error('图标读取失败');
      cache.set(file, image);
    }
    if (process.platform === 'darwin') app.dock.setIcon(image);
    else window.setIcon(image);
    return true;
  } catch (error) {
    console.warn('[app-icon] 无法应用图标', name, error.message);
    return name !== 'main' && setAppIcon(window, 'main');
  }
}

module.exports = { getIconPath, setAppIcon };
