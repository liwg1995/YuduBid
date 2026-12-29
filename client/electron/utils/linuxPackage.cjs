'use strict';

// GitCode 同步节点也要使用包名清单，此模块不依赖 Electron 或客户端 npm 包。
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { normalizeVersion } = require('../../src/shared/utils/releaseChannel.mjs');

const packages = {
  deb: { x64: 'linux-amd64.deb', arm64: 'linux-arm64.deb' },
  rpm: { x64: 'linux-x86_64.rpm', arm64: 'linux-aarch64.rpm' },
};
const linuxPackageSuffixes = Object.values(packages).flatMap(Object.values);

// electron-builder 会在安装包中写入该标记。即使同时安装了两套包管理器，
// 升级也必须沿用原格式。开发环境、独立目录或损坏的安装不能猜测格式。
function getLinuxPackageType() {
  if (!process.resourcesPath) return '';
  try {
    const type = readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim();
    return Object.hasOwn(packages, type) ? type : '';
  } catch {
    return '';
  }
}

function isLinuxPackageName(name, version, arch = process.arch, packageType = getLinuxPackageType()) {
  if (!Object.hasOwn(packages, packageType) || !Object.hasOwn(packages[packageType], arch)) return false;
  const normalized = normalizeVersion(version);
  return Boolean(normalized) && name === 'YuDuBid-' + normalized + '-' + packages[packageType][arch];
}

// 和官方仓库地址检查配合使用，拒绝 latest、其他标签和同目录下的其他文件。
function isLinuxPackageUrl(url, name, version) {
  const normalized = normalizeVersion(version);
  return [normalized, 'v' + normalized, 'V' + normalized].some(tag =>
    url.endsWith('/' + encodeURIComponent(tag) + '/' + encodeURIComponent(name)));
}

module.exports = { linuxPackageSuffixes, getLinuxPackageType, isLinuxPackageName, isLinuxPackageUrl };
