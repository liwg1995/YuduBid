const { factoryCodingPrompt } = require('./factoryCodingPrompt.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ignored = new Set(['.git', 'node_modules', 'dist', 'build', 'release', 'archive', '.env', '.ssh', '.aws']);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const limit = 256 * 1024;
function createFactoryProjects({ app, dialog, codingExecutable, codingArguments }) {
  const store = path.join(app.getPath('userData'), 'workspace', 'factory-projects');
  const active = new Map();
  function location(id) { if (!uuid.test(String(id))) throw Error('项目编号无效。'); return path.join(store, id + '.json'); }
  function save(project) {
    fs.mkdirSync(store, { recursive: true });
    const target = location(project.id); const temporary = target + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(project, null, 2), 'utf8'); fs.renameSync(temporary, target);
  }
  function read(id) {
    const project = JSON.parse(fs.readFileSync(location(id), 'utf8'));
    let changed = false;
    for (const run of project.runs) if (['running', 'stopping'].includes(run.status) && !active.has(run.id)) {
      run.status = 'interrupted'; run.finishedAt = now(); run.error = '上次执行中断，请核对项目状态后重新运行。'; changed = true;
    }
    if (changed) save(project);
    return project;
  }
  function rootOf(project) {
    const root = fs.realpathSync(project.root);
    if (root !== project.root || !fs.statSync(root).isDirectory()) throw Error('项目目录已变化，请重新打开。');
    return root;
  }
  function fileOf(project, relative = '') {
    if (typeof relative !== 'string' || relative.includes('\0') || path.isAbsolute(relative) || relative.includes('\\')) throw Error('项目内路径无效。');
    const parts = relative.split('/').filter(Boolean);
    if (parts.some((part) => part === '..' || ignored.has(part) || part.startsWith('.env.') || /\.(?:pem|key|p12|pfx)$/i.test(part))) throw Error('此路径不在可浏览范围内。');
    let file = rootOf(project);
    for (const part of parts) { file = path.join(file, part); if (fs.lstatSync(file).isSymbolicLink()) throw Error('暂不访问符号链接。'); }
    return file;
  }
  function packageInfo(project) {
    try {
      const target = fileOf(project, 'package.json');
      if (fs.statSync(target).size > limit) return { scripts: [] };
      const raw = fs.readFileSync(target, 'utf8');
      const pkg = JSON.parse(raw);
      return { packageHash: hash(raw), scripts: Object.entries(pkg.scripts || {}).filter(([name, command]) => /^[a-z\d:_-]+$/i.test(name) && typeof command === 'string').map(([name, command]) => ({ name, command })) };
    } catch { return { scripts: [] }; }
  }
  function get(id) { const project = read(id); rootOf(project); return { ...project, ...packageInfo(project) }; }
  function list() {
    if (!fs.existsSync(store)) return [];
    return fs.readdirSync(store).filter((name) => uuid.test(name.replace(/\.json$/, '')) && name.endsWith('.json')).map((name) => { const project = read(name.slice(0, -5)); return { id: project.id, name: project.name, root: project.root }; });
  }
  async function open() {
    const result = await dialog.showOpenDialog({ title: '打开本地开发项目', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const root = fs.realpathSync(result.filePaths[0]);
    const existing = list().find((item) => item.root === root);
    if (existing) return get(existing.id);
    const project = { id: randomUUID(), name: path.basename(root), root, createdAt: now(), runs: [] };
    save(project); return get(project.id);
  }
  function files({ id, directory = '' }) {
    const project = read(id); const folder = fileOf(project, directory);
    const entries = fs.readdirSync(folder, { withFileTypes: true });
    const items = entries.filter((item) => !ignored.has(item.name) && !item.name.startsWith('.env.') && !/\.(?:pem|key|p12|pfx)$/i.test(item.name) && !item.isSymbolicLink()).map((item) => ({ name: item.name, path: [directory, item.name].filter(Boolean).join('/'), directory: item.isDirectory() })).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    return { items: items.slice(0, 500), truncated: items.length > 500 };
  }
  function readFile({ id, file }) {
    const target = fileOf(read(id), file);
    if (!fs.statSync(target).isFile() || fs.statSync(target).size > limit) throw Error('仅支持查看 256 KB 以内的文本文件。');
    const buffer = fs.readFileSync(target);
    const content = buffer.toString('utf8');
    if (buffer.includes(0) || !Buffer.from(content, 'utf8').equals(buffer)) throw Error('仅支持 UTF-8 文本文件。');
    return { file, content, hash: hash(buffer) };
  }
  function writeFile({ id, file, content, expectedHash }) {
    const project = read(id);
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('请先停止当前项目命令再保存代码。');
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > limit || content.includes('\0')) throw Error('文件内容无效或超过 256 KB。');
    const old = readFile({ id, file });
    if (old.hash !== expectedHash) throw Error('文件已被外部修改，请重新打开并核对后再保存。');
    fs.writeFileSync(fileOf(project, file), content, 'utf8');
    return readFile({ id, file });
  }
  async function git({ id }) {
    const project = read(id); const cwd = rootOf(project);
    const options = { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15000, windowsHide: true };
    try {
      const top = await execute('git', ['rev-parse', '--show-toplevel'], options);
      if (fs.realpathSync(top.stdout.trim()) !== cwd) return { available: false, reason: '请选择 Git 仓库根目录查看改动。' };
      const status = await execute('git', ['status', '--short', '--untracked-files=normal'], options);
      const diff = await execute('git', ['diff', '--no-ext-diff', '--no-textconv', '--', '.'], options);
      const staged = await execute('git', ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--', '.'], options);
      return { available: true, status: status.stdout, diff: diff.stdout, staged: staged.stdout };
    } catch (error) { return { available: false, reason: '无法读取 Git 状态：' + (error.message || String(error)).slice(0, 500) }; }
  }
  function stopProcess(child) {
    if (!child?.pid) return;
    if (process.platform === 'win32') { const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); killer.on('error', () => child.kill()); }
    else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
  }
  function start({ id, script, packageHash }) {
    const project = read(id); const info = packageInfo(project);
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('该项目已有命令正在执行。');
    const selected = info.scripts.find((item) => item.name === script);
    if (!selected || info.packageHash !== packageHash) throw Error('项目脚本已变化，请刷新并重新确认。');
    const run = { id: randomUUID(), script, command: selected.command, status: 'running', startedAt: now(), output: '', truncated: false };
    return launch(project, run, process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd run ' + script] : ['run', script]);
  }
  function environment() {
    return { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1', PATH: [process.env.PATH, ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])].filter(Boolean).join(path.delimiter) };
  }
  function codingCommand() {
    if (codingExecutable) return { command: codingExecutable, args: codingArguments || [] };
    const args = ['exec', '--sandbox', 'workspace-write', '--json', '--skip-git-repo-check', '-'];
    return process.platform === 'win32' ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', 'codex.cmd ' + args.join(' ')] } : { command: 'codex', args };
  }
  async function codingStatus() {
    try {
      const command = codingCommand();
      const args = codingExecutable ? [...(codingArguments || []), '--version'] : process.platform === 'win32' ? ['/d', '/s', '/c', 'codex.cmd --version'] : ['--version'];
      const result = await execute(command.command, args, { env: environment(), encoding: 'utf8', timeout: 10000, maxBuffer: 16000, windowsHide: true });
      return { available: true, version: result.stdout.trim() };
    } catch { return { available: false, reason: '未找到可运行的 Codex CLI。请先在本机安装并完成登录，确保桌面应用能访问 codex 命令。' }; }
  }
  function startCoding({ id, request }) {
    const project = read(id);
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('该项目已有命令正在执行。');
    if (typeof request !== 'string' || !request.trim() || request.length > 12000) throw Error('请填写 12000 字以内的开发任务。');
    const run = { id: randomUUID(), kind: 'coding', script: 'Codex 开发任务', command: 'codex exec · workspace-write', request: request.trim(), status: 'running', startedAt: now(), output: '', truncated: false };
    const command = codingCommand();
    return launch(project, run, command.command, command.args, factoryCodingPrompt(run.request));
  }
  function launch(project, run, command, args, input) {
    const id = project.id;
    project.runs.push(run); save(project);
    const env = environment();
    let child;
    try { child = spawn(command, args, { cwd: rootOf(project), env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (error) { run.status = 'failed'; run.error = error.message; run.finishedAt = now(); save(project); return run.id; }
    active.set(run.id, child);
    let lastSave = 0; let finished = false;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    function append(chunk) {
      run.output += chunk;
      if (run.output.length > limit) { run.output = run.output.slice(-limit); run.truncated = true; }
      if (Date.now() - lastSave > 1000) { lastSave = Date.now(); persist(); }
    }
    function persist() {
      const latest = read(id); const index = latest.runs.findIndex((item) => item.id === run.id);
      if (index >= 0) latest.runs[index] = run; save(latest);
    }
    function finish(code, error) {
      if (finished) return; finished = true;
      run.status = run.status === 'stopping' ? 'stopped' : !error && code === 0 ? 'passed' : 'failed';
      run.exitCode = code; run.finishedAt = now(); if (error) run.error = error;
      if (run.kind === 'coding') {
        for (const line of run.output.split(/\r?\n/)) {
          try {
            const event = JSON.parse(line);
            if (event.type === 'item.completed' && event.item?.type === 'agent_message') run.result = event.item.text;
            if (event.type === 'turn.failed') { run.status = run.status === 'stopped' ? 'stopped' : 'failed'; run.error = event.error?.message || '编码执行器报告失败。'; }
          } catch { /* stderr和被截断的JSON行只作日志保留 */ }
        }
        if (run.error?.includes('ENOENT')) run.error = '无法启动 Codex CLI，请检查本机安装与 PATH。';
      }
      persist(); active.delete(run.id);
    }
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', (error) => finish(null, error.message));
    child.on('close', (code, signal) => finish(code, signal ? '进程信号：' + signal : undefined));
    // 活跃记录持有同一个 run，停止时同步状态，避免后续日志覆盖停止请求。
    child.factoryRun = run;
    child.stdin.on('error', () => { /* 进程退出时可能关闭输入，由close/error保存状态 */ });
    child.stdin.end(input || '');
    return run.id;
  }
  function stop({ id, runId }) {
    const project = read(id); const run = project.runs.find((item) => item.id === runId); const child = active.get(runId);
    if (!run || !child || !['running', 'stopping'].includes(run.status)) throw Error('该命令已经结束。');
    child.factoryRun.status = 'stopping'; run.status = 'stopping'; save(project); stopProcess(child);
    if (process.platform !== 'win32') { const timer = setTimeout(() => { if (active.has(runId)) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已退出 */ } } }, 3000); timer.unref(); }
  }
  app.once?.('before-quit', () => { for (const child of active.values()) stopProcess(child); });
  return { list, get, open, files, readFile, writeFile, git, start, stop, codingStatus, startCoding };
}
module.exports = { createFactoryProjects };
