const path = require('node:path');
const { access } = require('node:fs/promises');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);

async function buildInstaller(context) {
  if (context?.electronPlatformName === 'darwin') {
    const dmg = context.targets.find(target => target.name === 'dmg');
    if (dmg) await require('./build-dmg-background.cjs').prepareDmg(context, dmg);
    return;
  }
  if (context && (context.electronPlatformName !== 'win32' ||
      !context.targets.some(target => target.name === 'nsis'))) return;
  if (context) {
    // Explorer 无法从 app.asar 中读取快捷方式图标。
    await access(path.join(context.appOutDir, 'resources', 'app.asar.unpacked', 'assets', 'icon.ico'));
  }
  const cwd = path.resolve(__dirname, '..');
  const out = path.join(cwd, 'release', 'orbit-host');
  const { stdout } = await execFile(process.env.YIBIAO_DOTNET || 'dotnet', [
    'build', 'installer-assets/orbit/host/Orbit.csproj', '-c', 'Release', '-o', out,
  ], { cwd, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } });
  console.log(stdout.trim());
  for (const file of ['Orbit.exe', 'Orbit.exe.config', 'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.Wpf.dll', 'runtimes/win-x64/native/WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt']) {
    await access(path.join(out, file));
  }
}
module.exports = buildInstaller;
if (require.main === module) buildInstaller().catch(error => {
  console.error(error.stdout || error.message);
  process.exitCode = 1;
});
