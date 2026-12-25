const fs = require('node:fs/promises');
const path = require('node:path');

// electron-builder 在 afterPack 之后写入四段式 ProductVersion。关闭内置签名时，
// afterSign 位于资源写入之后、SignPath 签名及 NSIS/ZIP 打包之前。
module.exports = async function normalizeWindowsProductVersion({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'win32') return;
  if (packager.platformSpecificBuildOptions.signExecutable !== false) {
    throw new Error('仅允许在 Windows 主程序签名前统一产品版本');
  }

  const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
  const { productFilename, version } = packager.appInfo;
  const file = path.join(appOutDir, productFilename + '.exe');
  // resedit 默认拒绝已签名的 PE 文件。仅调整字符串，保留 Windows 固定数字版本。
  const exe = NtExecutable.from(await fs.readFile(file));
  const resources = NtExecutableResource.from(exe);
  const entries = Resource.VersionInfo.fromEntries(resources.entries);
  if (!entries.length) throw new Error('Windows 主程序缺少版本信息');
  for (const entry of entries) {
    const languages = entry.getAllLanguagesForStringValues();
    if (!languages.length) throw new Error('Windows 主程序缺少版本字符串');
    for (const language of languages) {
      entry.setStringValues(language, { ProductVersion: version });
    }
    entry.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);
  await fs.writeFile(file, Buffer.from(exe.generate()));
  console.log('Windows 主程序 ProductVersion 已与 NSIS 统一为', version);
};
