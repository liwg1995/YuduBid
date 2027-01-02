'use strict';

// 本地与发布构建均逐架构准备文档引擎和两套画布原生依赖。交叉构建用临时目录，
// 保留开发环境的宿主模块，以便生成 DMG 背景和继续启动客户端。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const client = path.resolve(__dirname, '..');
const builder = require.resolve('electron-builder/cli.js');
const electron = require('electron/package.json').version;
const run = (program, args, cwd = client) => execFileSync(program, args, { cwd, stdio: 'inherit' });

function prepareCrossBuild(root, target) {
  for (const file of ['package.json', 'package-lock.json', 'vendor/safe-image-size', 'vendor/temp-cleanup']) {
    fs.cpSync(path.join(client, file), path.join(root, file), { recursive: true });
  }
  run('npm', ['ci', '--cpu=' + target, '--omit=dev', '--include=optional', '--ignore-scripts', '--prefer-offline', '--no-fund', '--no-audit'], root);
  // Mermaid 在渲染端构建时使用，独立导出脚本还要随 extraResources 复制到安装包。
  for (const file of ['dist', 'assets', 'electron', 'src/shared', 'node_modules/mermaid/dist/mermaid.min.js',
    'vendor/openxmlhelper/osx-' + target]) {
    fs.cpSync(path.join(client, file), path.join(root, file), { recursive: true });
  }
}

function pack(arch, args) {
  run(process.execPath, ['scripts/build-blind-helper.cjs', 'osx-' + arch]);
  if (arch === process.arch) run(process.execPath, ['scripts/verify-openxml-documents.cjs']);
  const staging = arch !== process.arch ? fs.mkdtempSync(path.join(os.tmpdir(), 'bid-mac-')) : null;
  try {
    if (staging) prepareCrossBuild(staging, arch);
    const root = staging || client;
    for (const dir of ['node_modules', 'node_modules/pdf-parse/node_modules']) {
      const binary = path.join(root, dir, '@napi-rs', 'canvas-darwin-' + arch, 'skia.darwin-' + arch + '.node');
      run('lipo', [binary, '-verify_arch', arch === 'x64' ? 'x86_64' : 'arm64']);
    }
    const options = staging ? [
      '-c.electronVersion=' + electron, '-c.npmRebuild=false',
      '-c.directories.output=' + path.join(client, 'release'),
      '-c.afterPack=' + path.join(client, 'scripts/build-orbit-installer.cjs'),
      '-c.afterSign=' + path.join(client, 'scripts/normalize-windows-product-version.cjs'),
    ] : [];
    // 指定目标类型，否则 package.json 中 DMG 的双架构列表会覆盖单次构建的架构。
    run(process.execPath, [builder, '--mac', args.includes('--dir') ? 'dir' : 'dmg', '--' + arch, ...options,
      ...args.filter(arg => arg !== '--dir')], root);
  } finally {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
  }
}

if (process.platform !== 'darwin') throw new Error('请在 macOS 上构建 DMG。');
const argv = process.argv.slice(2);
const platforms = [process.arch, process.arch === 'x64' ? 'arm64' : 'x64'];
const selected = platforms.filter(arch => argv.includes('--' + arch));
for (const arch of selected.length ? selected : platforms) {
  pack(arch, argv.filter(arg => arg !== '--arm64' && arg !== '--x64'));
}
