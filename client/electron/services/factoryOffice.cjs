// Native Office never receives the original path. Each call owns only its private copy.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const wordFolder = 'OpenBidKit-Word-PDF';
const powershell = () => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function run(executable, args, {signal, variables, timeout = 150000, killOnCancel = false} = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = {...variables};
    for (const key of ['SystemRoot','WINDIR','HOME','USERPROFILE','LOCALAPPDATA','TEMP','TMP','TMPDIR','LANG','APPDATA','ProgramFiles','USER','LOGNAME','COMSPEC','Path','PATH']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const child = spawn(executable, args, {windowsHide:true, env, stdio:['ignore','pipe','pipe']});
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    // Allow Office to close its own read-only document on cancellation. Never kill a user's Office process.
    const cancel = () => { if (killOnCancel) child.kill(); };
    signal?.addEventListener('abort', cancel, {once:true});
    child.stdout.setEncoding('utf8').on('data', data => { stdout = (stdout + data).slice(-8192); });
    child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-2048); });
    child.on('error',reject);
    child.on('close', code => {
      signal?.removeEventListener('abort',cancel);
      clearTimeout(timer);
      if (signal?.aborted) return reject(signal.reason);
      if (timedOut) return reject(Error('本机文档导出超时，请检查 Office 权限弹窗或关闭阻塞的对话框后重试。'));
      if (code !== 0) return reject(Object.assign(Error(stderr.trim() || '无法导出 PDF'), {exitCode:code}));
      resolve(stdout.trim());
    });
  });
}

async function macOffice(engine) {
  const names = engine === 'word' ? ['Microsoft Word'] : ['wpsoffice', 'WPS Office'];
  const binary = engine === 'word' ? 'Microsoft Word' : 'wpscli';
  for (const root of ['/Applications',path.join(os.homedir(),'Applications')]) {
    for (const name of names) {
      const app = path.join(root,name+'.app','Contents');
      const executable = path.join(app,'MacOS',binary);
      try {
        await fs.access(executable,fs.constants.X_OK);
        return {app,executable};
      } catch { /* The next supported installation may be present. */ }
    }
  }
}

async function availableEngines() {
  if (process.platform === 'darwin') {
    const engines = [];
    if (await macOffice('word')) engines.push('word');
    if (await macOffice('wps')) engines.push('wps');
    return engines;
  }
  if (process.platform === 'win32') {
    const found = await windowsBridge('detect', {}, undefined, 12000);
    return ['word','wps'].filter(engine => found.split(/\s+/).includes(engine));
  }
  return [];
}

async function renderMacWord(docx, pdf, signal) {
  // A bundled script can live inside app.asar. Only fixed application code is passed to osascript.
  const script = await fs.readFile(path.join(__dirname,'factoryOfficeWord.applescript'),'utf8');
  let result;
  try {
    result = await run('/usr/bin/osascript',['-e',script,docx,pdf],{signal});
  } catch (error) {
    signal?.throwIfAborted();
    if (error.message.includes('-1743')) throw Error('请在系统设置的「隐私与安全性 → 自动化」中允许本应用控制 Microsoft Word。');
    throw Error('Word 导出失败。请在 Word 中允许访问「下载」中的 ' + wordFolder + ' 文件夹，并关闭阻塞的对话框后重试。' + error.message.slice(-220));
  }
  const [version, count] = result.split('\t');
  if (!version || !Number.isInteger(Number(count)) || Number(count) < 1) throw Error('Word 未能确认实际分页。');
  return {version,pages:Number(count)};
}

async function renderMacWps(docx, pdf, signal) {
  const office = await macOffice('wps');
  if (!office) throw Error('请安装包含 wpscli 的 WPS 桌面版。');
  const version = await run('/usr/bin/plutil',['-extract','CFBundleShortVersionString','raw','-o','-',office.app+'/Info.plist'],{signal, timeout:5000});
  try {
    await run(office.executable,['word2pdf',docx,'--output',pdf,'--image-quality','high','--timeout','120','--json'],{signal,killOnCancel:true});
  } catch (error) {
    signal?.throwIfAborted();
    const why = {
      3:'转换超时，请检查 WPS 状态。',
      100:'此版本的 WPS 要求先登录才能导出 PDF。',
      101:'当前 WPS 账号没有 PDF 转换权限，请检查会员权益或改用 Word。',
      204:'请允许 WPS 读取「下载」文件夹中的转换副本。',
      207:'待转换文档超过 WPS 的大小限制。',
      212:'请允许 WPS 向「下载」文件夹写入 PDF。'
    }[error.exitCode];
    throw Error(why || 'WPS 导出 PDF 失败，请确认已安装支持 word2pdf 的 WPS 命令行工具。' + (error.exitCode ? '错误码 ' + error.exitCode : error.message.slice(-120)));
  }
  return {version};
}

// Windows implementation uses a fixed PowerShell program. Paths are passed only as data.
async function windowsBridge(engine, variables, signal, timeout) {
  const script = await fs.readFile(path.join(__dirname,'factoryOfficeWindows.ps1'),'utf8');
  return run(powershell(),['-NoProfile','-NonInteractive','-Command',script],{
    signal, timeout, variables:{...variables,FACTORY_OFFICE_ENGINE:engine}
  });
}

async function renderWindows(engine, docx, pdf, signal) {
  const raw = await windowsBridge(engine,{FACTORY_OFFICE_DOCX:docx,FACTORY_OFFICE_PDF:pdf},signal);
  let info;
  try { info = JSON.parse(raw); } catch { throw Error('无法读取 Office 导出结果，请检查本机 Office 的 COM 支持。'); }
  if (!info?.version) throw Error('无法识别 Office 的版本。');
  return info;
}

async function staging(persistent, mac) {
  const root = mac ? path.join(os.homedir(),'Downloads') : os.tmpdir();
  try {
    if (!persistent) return await fs.mkdtemp(path.join(root,'OpenBidKit-PDF-'));
    // Word remembers a folder grant. A new parent per document would prompt again.
    const folder = path.join(root,wordFolder);
    await fs.mkdir(folder,{recursive:true,mode:0o700});
    if (!(await fs.lstat(folder)).isDirectory()) throw Error('Word 专用临时目录不可用。');
    return folder;
  } catch (error) {
    if (mac && ['EACCES','EPERM'].includes(error.code)) throw Error('请在系统设置中允许应用访问「下载」文件夹，以便创建 Office 复核副本。');
    throw error;
  }
}

async function renderPdf({engine,input,output,signal}) {
  signal?.throwIfAborted();
  if (!['word','wps'].includes(engine)) throw Error('请选择 Word 或 WPS。');
  if (!path.isAbsolute(input) || !path.isAbsolute(output) || !/\.docx$/i.test(input) || !/\.pdf$/i.test(output)) {
    throw Error('文档与 PDF 路径不正确。');
  }
  if (!(await fs.lstat(input)).isFile()) throw Error('请选择本轮生成的 Word 文件。');
  try {
    await fs.lstat(output);
    throw Error('目标 PDF 已存在，请使用新路径。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const mac = process.platform === 'darwin';
  if (!mac && process.platform !== 'win32') throw Error('当前系统无法使用本机 Word 或 WPS 导出。');
  const persistent = mac && engine === 'word';
  const folder = await staging(persistent,mac);
  const stem = path.join(folder,'review-' + randomUUID());
  const docx = stem + '.docx', pdf = stem + '.pdf';
  try {
    signal?.throwIfAborted();
    await fs.copyFile(input,docx,fs.constants.COPYFILE_EXCL);
    const result = mac
      ? await (engine === 'word' ? renderMacWord : renderMacWps)(docx,pdf,signal)
      : await renderWindows(engine,docx,pdf,signal);
    signal?.throwIfAborted();
    if (!(await fs.lstat(pdf)).isFile()) throw Error('未生成可用的 PDF。');
    const file = await fs.open(pdf,'r');
    try {
      const header = Buffer.alloc(5);
      await file.read(header,0,5,0);
      if (header.toString() !== '%PDF-') throw Error('文档引擎生成的文件不是有效的 PDF。');
    } finally { await file.close(); }
    signal?.throwIfAborted();
    await fs.copyFile(pdf,output,fs.constants.COPYFILE_EXCL);
    return {engine,...result};
  } finally {
    if (persistent) await Promise.all([pdf,docx].map(p=>fs.rm(p,{force:true})));
    else await fs.rm(folder,{recursive:true,force:true,maxRetries:3});
  }
}

module.exports = {availableEngines,renderPdf};
