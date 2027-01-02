const stageEvidence = require('./factoryStageEvidence.cjs');
const { factorySourceFingerprintSync } = require('./factorySourceFingerprint.cjs');
const { progressRun } = require('./factoryProgressSnapshot.cjs');
const { createFactoryCodingModelConfig } = require('./factoryCodingModelConfig.cjs');
const { executors, executorInfo, executorArgs, executorResult } = require('./factoryCodingExecutors.cjs');
const { runFactoryModelCoding } = require('./factoryModelCoding.cjs');
const { createFactoryCodingDelivery } = require('./factoryCodingDelivery.cjs');
const { codingDiagnostic } = require('./factoryCodingDiagnostics.cjs');
const { assertCliMcp,cliMcpCapability,cliMcpFlags } = require('./factoryCliMcpPolicy.cjs');
const { factoryCodingPrompt } = require('./factoryCodingPrompt.cjs');
const liveFiles = require('./factoryLiveFileChanges.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ignored = new Set(['.git', 'node_modules', '.npm-cache', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.env', '.ssh', '.aws']);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const limit = 256 * 1024;
function createFactoryProjects({ app, dialog, codingExecutable, codingArguments, aiService, modelStoreOptions }) {
  const autoVersions=require('./factoryAutoVersions.cjs').createFactoryAutoVersions({app});
  function version(project,label){const info=autoVersions.snapshot(project,label);if(info){project.autoVersion=info;save(project);}return info;}
  function bindRunVersion(project,run,phase){const info=version(project,'开发'+(phase==='before'?'前':run.status==='passed'?'完成':'中断')+' · '+run.id.slice(0,8));if(info?.enabled&&info.commit)run[phase==='before'?'versionBefore':'versionAfter']=info.commit;else run.versionError=info?.error||'此工作区未启用自动版本。';const index=project.runs.findIndex(item=>item.id===run.id);if(index>=0){project.runs[index]=run;save(project);}}

  const store = path.join(app.getPath('userData'), 'workspace', 'factory-projects');
  const history = require('./factoryRunHistoryStore.cjs').createFactoryRunHistoryStore(path.join(store, 'run-history'));
  const usage=require('./factoryUsage.cjs').createFactoryUsage({app});
  const active = new Map();
  const activeDeliveries = new Set();
  const detections = new Map();
  const sopOwners = new Map();
  const roleAssets = require('./factoryRoleAssets.cjs').createFactoryRoleAssets({app,dialog,safeStorage:modelStoreOptions?.safeStorage});
  const cliMcp = require('./factoryCliMcp.cjs').createFactoryCliMcp({ app, assets: roleAssets });
  const codingModel = createFactoryCodingModelConfig({ app, aiService, storageOptions: modelStoreOptions });
  function location(id) { if (!uuid.test(String(id))) throw Error('项目编号无效。'); return path.join(store, id + '.json'); }
  const listeners=new Set();
  function subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);}
  function save(project, changedRun) {
    fs.mkdirSync(store, { recursive: true });
    const target = location(project.id); const temporary = target + '.tmp';
    const stored = { ...project, runs: project.runs.map(run => history.detach(project.id, run)) };
    fs.writeFileSync(temporary, JSON.stringify(stored), 'utf8'); fs.renameSync(temporary, target);
    project.runs = project.runs.map((run, index) => history.afterSave(project.id, run, stored.runs[index]));
    const stamp=changedRun?progressVersion(project.id):undefined;
    for(const listener of listeners)try{listener(project,changedRun);}catch(error){console.warn('[factory-project-progress]',error.message);}
    return stamp;
  }
  function read(id) {
    const project = JSON.parse(fs.readFileSync(location(id), 'utf8'));
    project.runs.forEach(run => history.attach(id, run));
    let changed = false;
    for (const run of project.runs) if (['running', 'stopping'].includes(run.status) && !active.has(run.id)) {
      run.status = 'interrupted'; run.finishedAt = now(); run.error = '上次执行中断，请核对项目状态后重新运行。'; changed = true;
    }
    if (project.delivery?.status === 'running' && !activeDeliveries.has(project.delivery.id)) { project.delivery.status = 'interrupted'; project.delivery.error = '上次开发流程已中断，请核对代码后重新开始。'; changed = true; }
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
      const target = fileOf(project, project.scriptDirectory ? project.scriptDirectory + '/package.json' : 'package.json');
      if (fs.statSync(target).size > limit) return { scripts: [] };
      const raw = fs.readFileSync(target, 'utf8');
      const pkg = JSON.parse(raw);
      return { scriptFile:(project.scriptDirectory?project.scriptDirectory+'/':'')+'package.json',scriptDirectory:project.scriptDirectory||'.',packageHash: hash(raw), scripts: Object.entries(pkg.scripts || {}).filter(([name, command]) => /^[a-z\d:_-]+$/i.test(name) && typeof command === 'string').map(([name, command]) => ({ name, command })) };
    } catch { return { scripts: [],scriptFile:(project.scriptDirectory?project.scriptDirectory+'/':'')+'package.json',scriptDirectory:project.scriptDirectory||'.' }; }
  }
  function get(id) { const project = read(id); rootOf(project);if(project.requirementPrepared&&!project.autoVersion&&!project.runs.some(run=>['running','stopping'].includes(run.status)))version(project,'已有工作区 · 首次版本基线'); return { ...project, sopOwner: sopOwners.get(id), ...packageInfo(project) }; }
  const progressProjects = new Map();
  function progressVersion(id) {
    const stat = fs.statSync(location(id), { bigint: true });
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
  }
  function getProgress(id) {
    const version = progressVersion(id);
    let cached = progressProjects.get(id);
    if (cached?.version !== version) {
      const project = get(id);
      cached = { version: progressVersion(id), project: { ...project, runs: project.runs.map(progressRun) } };
      if (progressProjects.size >= 16) progressProjects.delete(progressProjects.keys().next().value);
      progressProjects.set(id, cached);
    }
    rootOf(cached.project);
    return { ...cached.project, sopOwner: sopOwners.get(id), ...packageInfo({ ...cached.project, scriptDirectory: cached.project.scriptDirectory === '.' ? '' : cached.project.scriptDirectory }), runs: cached.project.runs.slice() };
  }
  function list() {
    if (!fs.existsSync(store)) return [];
    return fs.readdirSync(store).filter((name) => uuid.test(name.replace(/\.json$/, '')) && name.endsWith('.json')).map((name) => { const project = read(name.slice(0, -5)); return { id: project.id, name: project.name, root: project.root, managedWorkspace: Boolean(project.requirementPrepared) }; });
  }
  function register(root) {
    root = fs.realpathSync(root);
    const existing = list().find((item) => item.root === root);
    if (existing) return get(existing.id);
    const project = { id: randomUUID(), name: path.basename(root), root, createdAt: now(), runs: [] };
    save(project); return get(project.id);
  }
  function createRequirementWorkspace(requirementId) {
    if (!uuid.test(requirementId)) throw Error('需求编号无效。');
    const root = path.join(app.getPath('userData'), 'workspace', 'factory-code', requirementId);
    fs.mkdirSync(root, { recursive: true }); return register(root);
  }
  async function open() {
    const result = await dialog.showOpenDialog({ title: '打开本地开发项目', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return register(result.filePaths[0]);
  }
  function directoryEntries(entries, directory) {
    const items = entries.filter((item) => !ignored.has(item.name) && !item.name.startsWith('.env.') && !/\.(?:pem|key|p12|pfx)$/i.test(item.name) && !item.isSymbolicLink()).map((item) => ({ name: item.name, path: [directory, item.name].filter(Boolean).join('/'), directory: item.isDirectory() })).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    return { items: items.slice(0, 500), truncated: items.length > 500 };
  }
  function files({ id, directory = '' }) {
    return directoryEntries(fs.readdirSync(fileOf(read(id), directory), { withFileTypes: true }), directory);
  }
  async function workspaceDirectory(project, directory = '') {
    const entries = await fs.promises.readdir(fileOf(project, directory), { withFileTypes: true });
    return directoryEntries(entries, directory);
  }
  function readFile({ id, file }) {
    return readProjectFile(read(id), file);
  }
  function readProjectFile(project, file) {
    const target = fileOf(project, file);
    const stat = fs.statSync(target);
    if (stat.isDirectory()) throw Error('这是目录，请使用 list 列出文件后，再 read 具体文件。');
    if (!stat.isFile() || stat.size > limit) throw Error('仅支持查看 256 KB 以内的文本文件。');
    const buffer = fs.readFileSync(target);
    const content = buffer.toString('utf8');
    if (buffer.includes(0) || !Buffer.from(content, 'utf8').equals(buffer)) throw Error('仅支持 UTF-8 文本文件。');
    return { file, content, hash: hash(buffer) };
  }
  // Document browsing does not need source fingerprints, Git diffs or run payloads.
  function documentWorkspace(id) {
    const project=read(id),root=rootOf(project),files=[];let directories=0;
    const allowed=require('./factoryDocumentQuality.cjs').isDeliverablePath;
    function visit(directory='',depth=0){if(++directories>300||depth>8||files.length>=300)return;for(const item of fs.readdirSync(fileOf(project,directory),{withFileTypes:true})){
      const relative=[directory,item.name].filter(Boolean).join('/');
      if(ignored.has(item.name)||item.isSymbolicLink()||!allowed(relative))continue;
      if(item.isDirectory())visit(relative,depth+1);else if(/\.(md|markdown|docx)$/i.test(item.name))files.push(relative);
      if(files.length>=300)break;
    }}visit();
    return {project:{root,runs:project.runs.map(({status})=>({status}))},files,readFile:file=>{
      const target=fileOf(project,file),stat=fs.statSync(target);if(!stat.isFile()||stat.size>limit)throw Error('仅支持查看 256 KB 以内的文本文件。');
      const buffer=fs.readFileSync(target),content=buffer.toString('utf8');if(buffer.includes(0)||!Buffer.from(content,'utf8').equals(buffer))throw Error('仅支持 UTF-8 文本文件。');return {file,content,hash:hash(buffer)};
    }};
  }
  function writeFile({ id, file, content, expectedHash }) {
    const project = read(id);
    if (sopOwners.has(id)) throw Error('该项目属于需求标准流程运行，请先停止流程再手动修改。');
    if (['running', 'waiting'].includes(project.delivery?.status)) throw Error('请先停止开发流程再手动保存代码。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('请先停止当前项目命令再保存代码。');
    if (typeof content !== 'string') throw Error('write 需要提供字符串 content（完整文件内容）和 expectedHash（新文件为 null）。');
              if (Buffer.byteLength(content, 'utf8') > limit || content.includes('\0')) throw Error('文件内容无效或超过 256 KB。');
    const old = readFile({ id, file });
    if (old.hash !== expectedHash) throw Error('文件已被外部修改，请重新打开并核对后再保存。');
    version(project,'手动编辑前');fs.writeFileSync(fileOf(project, file), content, 'utf8');version(project,'手动保存 · '+file);
    return readFile({ id, file });
  }
  async function git({ id, baselineRunId, runId }) {
    const project = read(id); const cwd = rootOf(project);
    if (runId) {
      const run = project.runs.find(item => item.id === runId);
      const first = baselineRunId ? project.runs.find(item => item.id === baselineRunId) : run;
      if (!run || !first) throw Error('此工作区没有所选执行记录。');
      const turn = await autoVersions.turn(project, {
        ...run,
        versionBefore: first.versionBefore,
        versionError: first.versionError || run.versionError,
      });
      return { available: turn.available, turn };
    }
    const options = { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15000, windowsHide: true };
    try {
      const top = await execute('git', ['rev-parse', '--show-toplevel'], options);
      if (fs.realpathSync(top.stdout.trim()) !== cwd) return { available: false, reason: '请选择 Git 仓库根目录查看改动。' };
      const status = await execute('git', ['status', '--short', '--untracked-files=normal'], options);
      const diff = await execute('git', ['diff', '--no-ext-diff', '--no-textconv', '--', '.'], options);
      const staged = await execute('git', ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--', '.'], options);
      let changeStats;
      if (baselineRunId) {
        const run = project.runs.find(item => item.id === baselineRunId);
        if (/^([a-f\d]{40}|[a-f\d]{64})$/i.test(run?.versionBefore || '')) {
          try {
            const stats = await execute('git', ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', run.versionBefore, '--', '.'], options);
            const files = stats.stdout.split('\0').filter(Boolean).map(entry => {
              const [, added, removed, file] = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry) || [];
              return file ? { path: file, added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) } : undefined;
            }).filter(Boolean);
            const untracked = await execute('git', ['ls-files', '--others', '--exclude-standard', '-z'], options);
            for (const file of untracked.stdout.split('\0').filter(Boolean)) {
              if (file.split('/').some(part => ignored.has(part) || part.startsWith('.env')) || /\.(pem|key|p12|pfx)$/i.test(file)) continue;
              try {
                const absolute = fileOf(project, file), stat = await fs.promises.lstat(absolute);
                if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) continue;
                const buffer = await fs.promises.readFile(absolute);
                const binary = buffer.includes(0), text = binary ? '' : buffer.toString('utf8');
                files.push({ path: file, added: binary ? null : text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0, removed: binary ? null : 0 });
              } catch { /* A file may be moved or replaced while the task is writing. */ }
            }
            changeStats = { baselineRunId, files };
          } catch { console.info('[factory-workflow-diff]', { projectId: id, baselineRunId, status: 'unavailable' }); }
        }
      }
      const versions = await autoVersions.history(project);
      const lastVersionDiff = await autoVersions.lastDiff(project, versions);
      return { available: true, changeStats, status: status.stdout, diff: diff.stdout, staged: staged.stdout, versions, lastVersionDiff, autoVersion: project.autoVersion };
    } catch (error) { const detail=String(error.stderr||error.message||error);console.info('[factory-git-status]',JSON.stringify({projectId:id,code:error.code,notRepository:/not a git repository/i.test(detail)}));return { available:false,reason:error.code==='ENOENT'?'当前环境未找到 Git 程序。安装 Git 并重启客户端后可查看版本差异；代码编辑和测试仍可使用。':/not a git repository/i.test(detail)?'此目录尚未初始化为 Git 仓库。代码编辑和测试仍可使用；如需版本差异，请在该项目目录执行 git init，或打开已有 Git 仓库。':'暂时无法读取 Git 状态，请检查目录访问权限后刷新。' }; }
  }
  function stopProcess(child) {
    child?.mcpControl?.abort();
    if (child?.controller) { child.controller.abort(); return; }
    if (!child?.pid) return;
    // Script nodes have no CLI session to preserve. Kill the group immediately,
    // including subprocesses that ignore SIGTERM after their parent exits.
    if (child.factoryRun?.kind === 'script' && process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } return; }
    if (process.platform === 'win32') { const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); killer.on('error', () => child.kill()); }
    else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
  }
  function start({ id, script, packageHash, deliveryId, parentRunId, permissions, sopOwner, timeoutMs, kind }) {
    if(permissions!==undefined)require('./factoryConversationPermissions.cjs').assertWritable(permissions);
    const project = read(id); const info = packageInfo(project);
    if (sopOwners.has(id) && sopOwner!==sopOwners.get(id) && (!parentRunId || active.get(parentRunId)?.factoryRun?.sopOwner !== sopOwners.get(id))) throw Error('该项目正在运行需求标准流程。');
    if (['running', 'waiting'].includes(project.delivery?.status) && project.delivery.id !== deliveryId) throw Error('请先结束当前开发流程。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status) && run.id !== parentRunId)) throw Error('该项目已有命令正在执行。');
    const selected = info.scripts.find((item) => item.name === script);
    if (!selected || info.packageHash !== packageHash) throw Error('项目脚本已变化，请刷新并重新确认。');
    const run = { id: randomUUID(), permissions, deliveryId, parentRunId, sopOwner, kind, script, command: selected.command, status: 'running', startedAt: now(), output: '', truncated: false };
    return launch(project, run, process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd run ' + script] : ['run', script], undefined, {timeoutMs});
  }
  function environment() {
    return require('./factoryExecutionEnvironment.cjs').factoryExecutionEnvironment();
  }
  function codingCommand(model, review = false, executor = 'codex', extraArgs = [], permissions) {
    let schema;
    if (review && process.platform !== 'win32') {
      fs.mkdirSync(store, { recursive: true }); schema = path.join(store, 'review-schema.json');
      fs.writeFileSync(schema, JSON.stringify({ type: 'object', properties: { decision: { type: 'string', enum: ['approve', 'changes', 'blocked'] }, issues: { type: 'array', items: { type: 'string' } } }, required: ['decision', 'issues'], additionalProperties: false }), 'utf8');
    }
    const detected = detections.get(executor);
    if (!detected || Date.now() - detected.time > 10 * 60 * 1000) throw Error('请先检测所选CLI，检测通过后才能执行（检测10分钟内有效）。');
    if (codingExecutable) return { command: codingExecutable, args: [...(codingArguments || []), ...(model ? ['--model', model] : []), ...(review ? ['--read-only'] : []), ...extraArgs] };
    const stat = fs.statSync(detected.path);
    if (stat.mtimeMs !== detected.mtime || stat.size !== detected.size) throw Error('CLI安装已变化，请重新检测。');
    const args=executorArgs(executor, { model, review, permissions, schema: executor === 'codex' ? schema : undefined });
    if(executor==='codex')args.splice(args.length-1,0,...extraArgs);else args.push(...extraArgs);
    return cliCommand(detected.path,args);
  }
  function cliCommand(executable, args) {
    if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable)) {
      if (/["%&|<>^!]/.test(executable)) throw Error('CLI路径包含当前无法处理的字符，请调整安装路径。');
      return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', '""' + executable + '" ' + args.map((arg) => /[\s]/.test(arg) ? '"' + arg + '"' : arg).join(' ') + '"'] };
    }
    return { command: executable, args };
  }
  async function codingStatus(executor = 'codex') {
    const info = executorInfo(executor); detections.delete(executor);
    try {
      let executable = codingExecutable;
      if (!executable) {
        const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
        for (const folder of environment().PATH.split(path.delimiter)) {
          for (const extension of extensions) {
            const candidate = path.join(folder, info.command + extension);
            try { fs.accessSync(candidate, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK); if (fs.statSync(candidate).isFile()) { executable = fs.realpathSync(candidate); break; } } catch { /* 继续查找PATH */ }
          }
          if (executable) break;
        }
      }
      if (!executable) throw Error('not-found');
      const invoke = async (args) => { const cmd = cliCommand(executable, codingExecutable ? [...(codingArguments || []), ...args] : args); return execute(cmd.command, cmd.args, { env: environment(), encoding: 'utf8', timeout: 10000, maxBuffer: 100000, windowsHide: true }); };
      const version = await invoke(['--version']);
      if (!version.stdout.trim()) throw Error('empty-version');
      if (!codingExecutable) { const help = await invoke(info.help); if (info.flags.some((flag) => !help.stdout.includes(flag))) return { executor, available: false, version: version.stdout.trim().slice(0, 300), installUrl: info.installUrl, reason: info.name + '存在，但当前版本缺少所需非交互参数，请升级后重试。' }; }
      let mcp={available:false,reason:'无法读取角色MCP参数，请重新检测。'};
      try {
        const help=codingExecutable?(cliMcpFlags[executor]||[]).join(' '):(await invoke(info.help)).stdout;
        mcp=cliMcpCapability(executor,help,codingExecutable?'2.0.25':version.stdout);
        if(executor==='codex'&&!codingExecutable&&!(await invoke(['mcp','list','--help'])).stdout.includes('--json'))mcp={available:false,reason:'当前Codex缺少MCP目录检测参数，请升级。'};
      }catch{/* 普通CLI可用性与MCP能力分开显示 */}
      const stat = fs.statSync(executable); detections.set(executor, { path: executable, time: Date.now(), mtime: stat.mtimeMs, size: stat.size,mcp });
      return { executor, available: true, version: version.stdout.trim().slice(0, 300), path: executable, installUrl: info.installUrl, checkedAt: now(),mcp };
    } catch { return { executor, available: false, installUrl: info.installUrl, reason: '未检测到可用的' + info.name + '。请按官方说明安装，并确认CLI在桌面应用的PATH中，然后重新检测。' }; }
  }
  function startCoding({ permissions,id, request, model, review = false, reviewScope, deliveryId, codingModelSelection, mcpBindings = [], skillBindings = [], optionalSkillIds = [], documentStage, requireSkillApplication = false, injectedSkills = [], extraArtifactPaths = [], completionTask,questionAnswers=[],resumeCheckpoint,artifactPath,pilotPath, requiredScripts=[], deferredScripts=[], allowScripts = false, optionalScripts = false, artifactOnly = false, sopDevelopment = false, sopOwner, executor = codingExecutable ? 'codex' : 'model' }) {
    if(permissions!==undefined){require('./factoryConversationPermissions.cjs').permissionMode(permissions);if(!review)require('./factoryConversationPermissions.cjs').assertWritable(permissions);}
    const project = read(id);
    if (sopOwners.has(id) && sopOwners.get(id) !== sopOwner) throw Error('该项目正在运行需求标准流程。');
    if (['running', 'waiting'].includes(project.delivery?.status) && project.delivery.id !== deliveryId) throw Error('请先结束当前开发流程。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('该项目已有命令正在执行。');
    if (typeof request !== 'string' || !request.trim() || request.length > (sopOwner ? 64000 : 12000)) throw Error(sopOwner ? 'SOP节点输入超过64000字，请缩小需求或角色指令。' : '请填写 12000 字以内的开发任务。');
    if (model !== undefined && (typeof model !== 'string' || (model && !/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model)))) throw Error('模型标识格式无效。');
    if (executor !== 'model' && !executors.some((item) => item.id === executor)) throw Error('编码执行方式无效。');
    roleAssets.verify({mcpBindings,skills:skillBindings});assertCliMcp({executor,bindings:mcpBindings});
    const run = { id: randomUUID(), permissions, executor, mcpBindings, skillBindings, optionalSkillIds, documentStage, requireSkillApplication, boundSkills:skillBindings.map(({id,name,revision})=>({id,name,revision})), injectedSkills, extraArtifactPaths, completionTask,questionAnswers,resumeCheckpoint,sopOwner, artifactPath,pilotPath, allowScripts, optionalScripts, artifactOnly, sopDevelopment, model: model || undefined, review, deliveryId, kind: 'coding', script: review ? 'Codex 代码评审' : 'Codex 开发任务', command: review ? 'codex exec · read-only' : 'codex exec · workspace-write', request: request.trim(), status: 'running', startedAt: now(), output: '', truncated: false };
    if (executor === 'model') { const route = codingModel.resolve(codingModelSelection); run.codingModel = route.metadata; return launchModel(project, run, route.service, requiredScripts, deferredScripts, reviewScope); }
    run.script=executorInfo(executor).name+'开发任务';run.command=executorInfo(executor).command+' · 非交互执行';
    bindRunVersion(project,run,'before');
    if(mcpBindings.length){if(review||!sopOwner||(!sopDevelopment&&artifactPath!=='implementation.md'))throw Error('仅标准流程开发实现角色可通过CLI调用MCP。');if(!detections.get(executor)?.mcp?.available)throw Error('当前CLI版本尚未通过角色MCP参数检测，请重新检测或升级。');return launchCliMcp(project,run);}
    const command = codingCommand(model, review, executor, [], permissions);
    run.script = executorInfo(executor).name + (review ? '代码评审' : '开发任务'); run.command = executorInfo(executor).command + ' · 非交互执行';
    return launch(project, run, command.command, command.args, review ? run.request : factoryCodingPrompt(run.request));
  }
  const artifactTools=require('./factoryArtifactIndex.cjs');
  const planTools=require('./factoryTaskPlan.cjs');
  const artifacts=id=>artifactTools.createFactoryArtifactIndex({app,projectId:id,root:rootOf(read(id))});
  function launchModel(project, run, selectedAiService, requiredScripts, deferredScripts, reviewScope) {
    const id = project.id;
    const phase = run.sopOwner && ({
      'requirement.md':'需求规格', 'design.md':'软件设计', 'test-cases.md':'测试用例设计',
      'development-plan.md':'开发计划', 'implementation.md':'开发实现', 'review.md':'独立评审',
      'test-report.md':'测试验证', 'delivery.md':'交付汇总',
    })[run.artifactPath];
    run.script = phase ? '文本模型 · '+phase : run.review ? '文本模型代码评审' : '文本模型开发任务'; run.command = '已配置文本模型 · 受控文件工具'; delete run.model;
    const controller = new AbortController(); const mcp=roleAssets.session(run.mcpBindings,controller.signal,{projectId:id,runId:run.id,readOnly:run.review,projectName:project.name,requestLabel:run.request.split('\n')[0].slice(0,120)});const execution = { controller, factoryRun: run };
    const resultStore=require('./factoryToolResults.cjs').createToolResults({app,runId:run.id});
    active.set(run.id, execution);
    project.runs.push(run);
    let stamp;
    try{stamp=save(project,run);}catch(error){active.delete(run.id);mcp.close();throw error;}
    let persistTimer;
    let versionInfo;
    function persist() {
      clearTimeout(persistTimer);persistTimer=undefined;
      // Child checks or another workspace operation can update the same file.
      if(progressVersion(id)!==stamp)project=read(id);
      const index=project.runs.findIndex(item=>item.id===run.id);
      if(index<0)return;
      project.runs[index]=run;
      if(versionInfo)project.autoVersion=versionInfo;
      stamp=save(project,run);
    }
    function schedulePersist(){
      if(persistTimer)return;
      persistTimer=setTimeout(()=>{try{persist();}catch(error){console.warn('[factory-model-checkpoint]',{projectId:id,runId:run.id,error:error.code||error.name});}},650);
      persistTimer.unref();
    }
    async function captureVersion(phase){
      const label='开发'+(phase==='before'?'前':run.status==='passed'?'完成':'中断')+' · '+run.id.slice(0,8);
      versionInfo=await autoVersions.snapshotAsync(project,label);
      if(versionInfo?.enabled&&versionInfo.commit)run[phase==='before'?'versionBefore':'versionAfter']=versionInfo.commit;
      else run.versionError=versionInfo?.error||'此工作区未启用自动版本。';
    }
    const sourceHash=()=>factorySourceFingerprintSync(fileOf(project,project.scriptDirectory||''));
    function checkEvidence(){try{const hash=sourceHash();return (run.taskChecks||[]).filter(item=>item.sourceHashBefore===hash&&item.sourceHashAfter===hash);}catch{return [];}}
    let fileChanges=[];
    function recordWrite(file,before,after){
      (run.writtenFiles||=[]).push(file);
      const relative=path.relative(project.root,path.resolve(project.root,file)).split(path.sep).join('/');
      const change=liveFiles.textChange(relative,before,after);
      if(change)fileChanges.push(change);
    }
    async function watchOperation(operation){
      const root=rootOf(project);
      const before=await liveFiles.snapshot(root);
      let result;
      try{result=await operation();}
      finally{if(before)fileChanges=liveFiles.snapshotChanges(before,await liveFiles.snapshot(root));}
      const mutations=fileChanges.filter(change=>!/\.(log|tmp|bak)$/i.test(change.file)).map(change=>({path:change.file,hash:change.after===undefined?'deleted':hash(change.after)}));
      return result.status==='passed'&&mutations.length?{...result,mutations}:result;
    }
    let recoveryStarted;
    function onStep(step){
      if(step.action==='recovery-analysis'&&step.phase==='started')recoveryStarted=Date.now();
      if(recoveryStarted&&step.phase==='completed'&&(step.action==='recovery-analysis'||step.action==='commentary'&&step.content?.startsWith('已在原任务权限内调整'))){
        const stats=run.recoveryStats ||= {repairs:0,waitSeconds:0};
        stats.analysisMs=(stats.analysisMs||0)+Date.now()-recoveryStarted;
        recoveryStarted=undefined;
      }
      if(step.phase==='completed'&&step.action==='commentary'&&step.content?.startsWith('已在原任务权限内调整')){
        (run.recoveryStats ||= {repairs:0,waitSeconds:0}).repairs++;
      }
      if(step.action==='rate-limit-wait'){
        (run.recoveryStats ||= {repairs:0,waitSeconds:0}).waitSeconds+=step.waitSeconds||0;
      }
      if(step.action==='skill'&&step.phase==='completed'&&step.success&&step.skillId&&step.skillLoadMode!=='reuse'){
        const loaded=run.loadedSkills ||= [];
        if(!loaded.some(item=>item.id===step.skillId&&item.revision===step.skillRevision))loaded.push({id:step.skillId,name:step.skillName,revision:step.skillRevision,mode:step.skillLoadMode,included:step.skillIncluded});
      }
      if(step.phase==='completed'&&step.success&&step.readPaths?.length){
        for(const file of step.readPaths){
          const match=/^(?:\.\/)?\.factory-skills\/([a-f\d-]+)-v(\d+)\/(.+)$/i.exec(file);
          if(!match)continue;
          const skill=run.loadedSkills?.find(item=>item.id===match[1]&&item.revision===Number(match[2]));
          if(!skill)continue;
          const files=skill.readFiles ||= [];
          if(files.length<32&&!files.includes(match[3]))files.push(match[3]);
        }
      }
      if(step.action==='skill-usage'&&step.skillId&&step.skillName&&step.content){
        const usage=run.skillUsage ||= [];
        const previous=usage.find(item=>item.id===step.skillId&&item.revision===step.skillRevision);
        const record={id:step.skillId,name:step.skillName,revision:step.skillRevision,purpose:step.content,evidence:step.skillEvidence};
        if(!previous)usage.push(record);
        else if(['read','read_many'].includes(previous.evidence?.action)&&step.skillEvidence?.action==='write')Object.assign(previous,record);
      }
      const event={...step,at:now()};
      if(step.phase==='completed'&&['write','command','run'].includes(step.action)&&fileChanges.length){
        event.fileChanges=fileChanges;
        fileChanges=[];
      }
      (run.events||=[]).push(event);run.events=run.events.slice(-1000);
      if(event.fileChanges){
        let bytes=0;
        for(let index=run.events.length-1;index>=0;index--){
          const item=run.events[index];
          if(!item.fileChanges)continue;
          bytes+=item.fileChanges.reduce((sum,change)=>sum+Buffer.byteLength(change.before||'','utf8')+Buffer.byteLength(change.after||'','utf8'),0);
          if(bytes>768*1024)delete item.fileChanges;
        }
      }
      run.output += (step.action === 'rate-limit-wait' ? '模型频率受限，'+step.waitSeconds+'秒后重试（'+step.retry+'/2），可随时停止。' : JSON.stringify(step)) + '\n';
      if(run.output.length>limit){run.output=run.output.slice(-limit);run.truncated=true;}
      if(event.fileChanges||(step.phase==='completed'&&step.success&&step.action==='write'))persist();
      else schedulePersist();
    }
    const reportPath=run.sopOwner&&run.optionalScripts ? run.artifactPath : undefined;
    function deferredCheck(operation) {
      const script=require('./factoryDevelopmentBatches.cjs').deferredScriptForOperation(operation,deferredScripts);
      if(script)return {script,status:'deferred',deferredCheck:true,output:'全项目检查 '+script+' 已安排在交付前。本批请执行适用的局部检查或构建。'};
    }
    function readReport(){
      if(!reportPath)return;
      try{return readProjectFile(project,reportPath);}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    let previousReportText;
    function validateReport(){
      const expected=[reportPath],audits=[],limitations=[];
      const checks=new Map(read(id).runs.filter(item=>run.scriptRuns?.includes(item.id)).map(item=>[item.script,item.status]));
      const issues=requiredScripts.filter(script=>checks.get(script)!=='passed').map(script=>'请使用 run 工具执行脚本 '+script+'，取得独立通过结果后再结束。');
      try{
        const report=readReport();
        if (report && run.sopDevelopment) {
          const claimed = stageEvidence.newScriptClaims(report.content, previousReportText);
          if (claimed.length) {
            const commands = checkEvidence().map(item => item.command.trim());
            for (const script of claimed) {
              if (checks.get(script)==='passed' || commands.includes('npm run '+script) ||
                  script==='test' && commands.some(command=>['npm test','npm t'].includes(command))) continue;
              issues.push('报告中写明 '+script+' 已通过，但本轮没有对应的成功记录。请运行本批允许的脚本后核对结果。尚未运行、已延期或属于后续批次的检查请标为未执行。');
            }
          }
        }
        if(report?.content.trim().length>=4&&run.writtenFiles?.includes(reportPath))return {passed:!issues.length,expected,artifacts:[{file:report.file,hash:report.hash}],audits,issues,limitations};
      }catch(error){return {passed:false,expected,artifacts:[],audits,issues:['无法核对本轮报告：'+error.message],limitations};}
      return {passed:false,expected,artifacts:[],audits,issues:[...issues,'请实际保存本轮报告 '+reportPath+'，并在结束前核对文件。'],limitations};
    }
    function newTarget(relative, { directory: targetIsDirectory = false } = {}) {
      if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\') || relative.includes('\0')) throw Error('新路径无效。');
      const pieces = relative.split('/'); const name = pieces.pop();
      if (!name || name.includes(':') || ignored.has(name) || name.startsWith('.env') || /\.(pem|key|p12|pfx)$/i.test(name) || ['.', '..'].includes(name)) throw Error('新路径无效。');
      // Validate the entire parent path before creating anything, then check each existing segment.
      const parents = (targetIsDirectory ? [...pieces, name] : pieces).filter(part => part && part !== '.');
      if (parents.some(part => part === '..' || part.includes(':') || ignored.has(part) || part.startsWith('.env') || /\.(pem|key|p12|pfx)$/i.test(part))) throw Error('此路径不在可写入范围内。');
      let directory = rootOf(project); const createdDirectories = [];
      for (let index = 0; index < parents.length; index++) {
        directory = path.join(directory, parents[index]);
        let stat;
        try { stat = fs.lstatSync(directory); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          try { fs.mkdirSync(directory); createdDirectories.push(parents.slice(0, index + 1).join('/')); }
          catch (createError) { if (createError.code !== 'EEXIST') throw createError; }
          stat = fs.lstatSync(directory);
        }
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('父路径必须是工作区内的普通目录。');
      }
      if (createdDirectories.length) console.info('[factory-model-create-parents]', { projectId: id, path: relative, createdDirectories });
      if (targetIsDirectory) return { created: relative, alreadyExists: createdDirectories.length === 0 };
      return path.join(fileOf(project, pieces.join('/')), name);
    }
    const validateArtifacts = run.completionTask?()=>{const task=run.completionTask;
            const indexed=artifacts(id).list({contextKey:task.artifactContextKey,skillKey:task.artifactSkillKey}).items;task.reusableArtifacts=task.forceRegenerate?[]:indexed.filter(item=>item.status==='current').map(({file,hash})=>({file,hash}));
            task.staleArtifacts=indexed.filter(item=>item.status!=='current').map(({file,hash})=>({file,hash}));
            const receipt=require('./factoryConversationTask.cjs').assessDocuments(task,rootOf(project));
            const checks=checkEvidence();task.checks=checks;
            task.plan=planTools.reconcile(planTools.refresh(task.plan,rootOf(project)),receipt,{finished:true,checks});
            const remaining=planTools.pending(task.plan);if(remaining.length){receipt.passed=false;receipt.issues.push(...remaining.map(item=>'任务未完成：'+item.title+(item.reason?'（'+item.reason+'）':'')));}
            run.deliveryValidation=receipt;schedulePersist();return receipt;}:reportPath?validateReport:run.sopOwner&&run.artifactPath&&!run.pilotPath?()=>{
              const required=[run.artifactPath,...(run.extraArtifactPaths||[])];
              const issues=required.filter(file=>{
                if(!run.writtenFiles?.includes(file))return true;
                try{return readProjectFile(project,file).content.trim().length<4;}catch{return true;}
              }).map(file=>'本轮尚未保存完整的阶段文档：'+file+'。请立即用 write 写入实际内容，已有文件先用 read 获取 hash。');
              if(!issues.length && run.artifactPath==='development-plan.md' && run.artifactOnly){
                try{require('./factoryDevelopmentBatches.cjs').parsePlan(readProjectFile(project,run.artifactPath).content);}
                catch(error){issues.push(error.message+' 请更正 development-plan.md 后再结束。');}
              }
              return {passed:issues.length===0,issues};
            }:undefined;
    async function validateCompletion({decision,readPaths} = {}) {
      const receipt = await validateArtifacts?.() || { issues: [] };
      if (run.documentStage && !receipt.issues.length) {
        const issues=require('./factoryLifecycleDocuments.cjs').validate(run,file=>readProjectFile(project,file).content);
        receipt.issues.push(...issues);
      }
      if (run.sopOwner && run.artifactPath && run.review && ['approve','changes'].includes(decision)) {
        receipt.issues.push(...stageEvidence.reviewIssues(reviewScope, readPaths));
        if (decision === 'approve' && !receipt.issues.length && stageEvidence.rejectsApproval(readProjectFile(project,run.artifactPath).content)) {
          receipt.issues.push('评审报告写明拒绝、阻塞或要求修改，与批准结论不符。请根据实际问题给出一致的评审决定。');
        }
      }
      if (run.allowScripts && !run.optionalScripts) {
        let current;
        if(run.sopOwner||requiredScripts.length)try{current=sourceHash();}catch(error){
          receipt.issues.push('无法核对当前源码版本：'+error.message);
        }
        const checked = read(id).runs.filter(item => run.scriptRuns?.includes(item.id));
        const last = new Map(checked.map(item => [item.script, item]));
        const failed = [...last.values()].filter(item => item.status !== 'passed').map(item => item.script);
        if (!last.size) receipt.issues.push('先选择 package.json 中适用的脚本，用 run 执行真实检查。');
        if (failed.length) receipt.issues.push('核对失败回执，修正本任务范围内的问题，再用 run 重跑未通过的脚本：'+failed.join('、'));
        if(run.sopOwner && last.size && !failed.length) {
          const valid=stageEvidence.currentChecks(checked,current);
          if(!valid.length||requiredScripts.some(script=>last.has(script)&&!valid.some(item=>item.script===script))) {
            receipt.issues.push('请针对当前源码运行真实用例。仅构建、静态检查、空测试或旧版本的结果不能作为测试通过依据。');
          }
        }
        const missing=requiredScripts.filter(script=>{
          const result=last.get(script);
          return !current||result?.status!=='passed'||result.sourceHashBefore!==current||result.sourceHashAfter!==current;
        });
        if(missing.length)receipt.issues.push('交付前必须对当前源码执行并通过全项目检查：'+missing.join('、'));
      }
      return { ...receipt, passed: receipt.passed !== false && receipt.issues.length === 0 };
    }
    execution.promise = (async () => {
      try {
        if (run.sopDevelopment && reportPath) previousReportText = readReport()?.content;
        await captureVersion('before');
        schedulePersist();
        const stageHints = [];
        for (const file of [run.artifactPath, ...(run.extraArtifactPaths || [])].filter(Boolean)) {
          try {
            fileOf(project, file);
            if(run.review && run.sopOwner && file===run.artifactPath){
              // 复评不必为了获得版本号先读旧结论。保存时仍须对比本轮开始时的版本。
              stageHints.push({path:file,reviewHash:readProjectFile(project,file).hash,
                action:'旧评审仅供存档。直接检查当前源码和测试，独立撰写完整新报告。write 传 expectedHash:"@review" 即可，无需先读旧版。'});
            }else stageHints.push({ path:file, action:'已有，先 read，再用 expectedHash:"@read" 修订' });
          } catch (error) {
            if (error.code === 'ENOENT') stageHints.push({ path:file, action:'新建，write 时传 expectedHash:null' });
          }
        }
        run.result = await runFactoryModelCoding({ aiService: {contextLimits:()=>selectedAiService.contextLimits?.()||{},chat:request=>selectedAiService.chat({...request,factoryContext:{projectId:id,runId:run.id},responseMetaCallback:meta=>{
          if(typeof meta?.model==='string' && meta.model.trim())run.codingModel={ ...run.codingModel, modelName:meta.model.trim().slice(0,200) };
          if(!meta?.usage)return;
          const {normalizeUsage,reportedCachedTokens}=require('./usageStatsStore.cjs');
          const usage=normalizeUsage(meta.usage);
          const totals=run.modelUsage ||= {requests:0,promptTokens:0,cachedTokens:0,cacheReportedRequests:0};
          totals.requests++;totals.promptTokens+=usage.prompt_tokens;totals.cachedTokens+=usage.cached_tokens;
          totals.completionTokens=(totals.completionTokens||0)+usage.completion_tokens;
          totals.totalTokens=(totals.totalTokens||0)+usage.total_tokens;
          if(reportedCachedTokens(meta.usage)!==undefined)totals.cacheReportedRequests++;
        }})}, request: run.request, review: run.review, automaticRoutine: true, phase, artifactPath: run.artifactPath, artifactOnly:run.artifactOnly, extraArtifactPaths:run.extraArtifactPaths, allowScripts: run.allowScripts, allowCommands:run.allowScripts&&!run.review&&!run.artifactOnly, fullAccess:run.permissions==='full'&&!run.review&&!run.artifactOnly, mcpCatalog: mcp.catalog,skillCatalog:(run.skillBindings||[]).map(({id,name,revision,description,builtin})=>({id,name,revision,description,defaultRole:builtin?.key,
          preload:Boolean(run.requireSkillApplication||builtin&&(run.sopDevelopment||run.completionTask||run.pilotPath||run.artifactPath==='design.md'))||undefined,
          requiresApplication:Boolean(run.requireSkillApplication)||undefined,
          optional:run.optionalSkillIds?.includes(id)||undefined})),checkpoint:run.resumeCheckpoint,taskPlan:planTools.summarize(run.completionTask?.plan),artifactImpact:run.completionTask?planTools.impact(run.completionTask.artifactImpact):undefined,questionAnswers:run.questionAnswers,validateCompletion:validateArtifacts||run.allowScripts&&!run.optionalScripts?validateCompletion:undefined,onCheckpoint:checkpoint=>{run.executionCheckpoint=checkpoint;schedulePersist();},signal: controller.signal,
          onStep, stageHints,
          tools: {
            ...((run.allowScripts||run.permissions==='full')&&!run.review&&!run.artifactOnly?{command:async input=>{
              const deferred=deferredCheck(input);if(deferred)return deferred;
              const check=require('./factoryExecutionRecovery.cjs').isVerificationFailure({action:'command',command:input.command})||Boolean(run.completionTask)&&/test|pytest|tsc|build|generate_docs|audit/i.test(input.command||'');
              let before, previousReport;
              if(check)try{before=sourceHash();}catch{}
              try{previousReport=readReport()?.hash||null;}catch{}
              const tools=require('./factoryFullAccessTools.cjs').createFullAccessTools({root:rootOf(project),signal:controller.signal,...(run.permissions==='full'?{}:{sandbox:{home:path.join(store,'command-runtime',run.id,'home'),temporary:path.join(store,'command-runtime',run.id,'tmp')}})});
              const result=await watchOperation(()=>tools.command(input));
              let after;if(check)try{after=sourceHash();}catch{}
              if(result.status==='passed'&&reportPath&&previousReport!==undefined){
                try{
                  const report=readReport();
                  if(report&&report.hash!==previousReport){
                    (run.writtenFiles||=[]).push(reportPath);
                    console.info('[factory-sop-command-report]',{runId:run.id,path:reportPath});
                  }
                }catch(error){console.warn('[factory-sop-command-report]',{runId:run.id,code:error.code});}
              }
              if(result.status==='passed'&&check){(run.taskChecks||=[]).push({command:input.command.slice(0,400),runId:result.runId||run.id,sourceHashBefore:before,sourceHashAfter:after});persist();}
              return check?{...result,sourceHashBefore:before,sourceHashAfter:after}:result;
            }}:{}),
            taskUpdate:input=>{if(run.review||!run.completionTask?.plan)throw Error('当前没有可更新的任务清单。');if(input.evidencePaths!==undefined&&(!Array.isArray(input.evidencePaths)||input.evidencePaths.length>12))throw Error('最多提供12项文件依据。');const evidence=(input.evidencePaths||[]).map(file=>({file,hash:artifactTools.hash(rootOf(project),file)}));run.completionTask.plan=planTools.update(run.completionTask.plan,{...input,evidence});persist();return planTools.summarize(run.completionTask.plan);},
            artifactRegister:input=>{if(run.review||!run.completionTask)throw Error('当前不能登记交付文档。');const record=artifacts(id).register({file:input.path,dependencies:input.dependencies,contextKey:run.completionTask.artifactContextKey,skillKey:run.completionTask.artifactSkillKey,runId:run.id});const task=run.completionTask;task.reusableArtifacts=artifacts(id).list({contextKey:task.artifactContextKey,skillKey:task.artifactSkillKey}).items.filter(item=>item.status==='current').map(({file,hash})=>({file,hash}));task.plan=planTools.reconcile(task.plan,require('./factoryConversationTask.cjs').assessDocuments(task,rootOf(project)),{checks:checkEvidence()});persist();return {file:record.file,hash:record.hash,dependencies:record.dependencies.map(item=>item.file),plan:planTools.summarize(task.plan)};},
            mcp: input => mcp.call(input),
            skill:({id,revision})=>{
              const skill=run.skillBindings?.find(item=>item.id===id&&item.revision===revision);
              if(!skill)throw Error('此版本技能未绑定到本轮。');
              const lifecycle=require('./factoryLifecycleDocuments.cjs');
              if(lifecycle.applies(run.documentStage)&&lifecycle.isLifecycleSkill(skill)){
                return {id,name:skill.name,revision,...lifecycle.load(skill,run.documentStage,roleAssets)};
              }
              const result={id,name:skill.name,revision,content:roleAssets.instructions([skill])};
              // 后端入口要求先阅读这一份短规范。只使用本轮内置版本的快照，不按显示名匹配用户技能。
              const file='references/upstream-skill.md';
              if(skill.builtin?.key==='backend-development'&&skill.files?.some(item=>item.path===file)){
                const spec=roleAssets.skillFile({id,revision,file});
                if(spec.format!=='text'||!spec.content?.trim())throw Error('后端技能规范不可用，请检查技能版本。');
                result.content+='\n已随技能提供完整 '+file+'，可直接使用，无需另行加载。\n'+spec.content;
                result.included=[file];
              }
              return result;
            },
            storeResult:resultStore.save,readResult:resultStore.read,
            run: async (script) => watchOperation(async()=>{
              if (controller.signal.aborted || !run.allowScripts) throw Error('当前节点不允许运行项目脚本。');
              const deferred=deferredCheck({script});if(deferred)return deferred;
              const current = get(id);
              if(!current.scripts.some(item=>item.name===script))throw Error('请在 run 的 script 字段填写 package.json 中的脚本名。可用脚本：'+current.scripts.map(item=>item.name).join('、'));
              let hash;
              try{hash=sourceHash();}catch{}
              const previous=current.runs.findLast(item=>item.parentRunId===run.id&&item.script===script);
              const reusable=/^(?:test|e2e|lint|typecheck|check)(?:[.:-]|$)/i.test(script)&&hash&&previous?.sourceHashBefore===hash&&previous.sourceHashAfter===hash&&
                ['passed','failed'].includes(previous.status)&&Number.isInteger(previous.exitCode)&&!previous.error;
              let result=previous;
              if(!reusable){
                const childId = start({ id, script, permissions:run.permissions, packageHash:current.packageHash, parentRunId:run.id, timeoutMs:120000 });
                (run.scriptRuns ||= []).push(childId); persist();
                result=await waitRun(id,childId);
                if(result.status==='passed'){(run.taskChecks||=[]).push({command:result.command,runId:childId,sourceHashBefore:result.sourceHashBefore,sourceHashAfter:result.sourceHashAfter});persist();}
              }
              return { runId:result.id,command:result.command,script,status:result.status,exitCode:result.exitCode,output:result.output.slice(-12000),
                sourceHashBefore:result.sourceHashBefore,sourceHashAfter:result.sourceHashAfter,
                failureOutput:result.status==='failed'?require('./factoryExecutionRecovery.cjs').failureExcerpt(result.output):undefined,error:result.error,
                reused:Boolean(reusable),notice:reusable?'源码与上次检查一致，已复用真实回执。先处理失败点，再运行检查。':undefined };
            }),
            mkdir: (relative) => { if (controller.signal.aborted || run.review || run.artifactOnly || run.pilotPath) throw Error('当前节点不能创建源码目录。'); return newTarget(relative, { directory: true }); },
            list: (directory) => directoryEntries(fs.readdirSync(fileOf(project,directory),{withFileTypes:true}),directory), read: (file) => readProjectFile(project,file),
            write: ({ path: relative, content, expectedHash }) => {
              if (controller.signal.aborted || run.pilotPath&&relative!==run.pilotPath || ((run.review || run.artifactOnly) && relative !== run.artifactPath && !run.extraArtifactPaths?.includes(relative))) throw Error(run.artifactOnly||run.review ? '本阶段只允许保存 '+[run.artifactPath,...(run.extraArtifactPaths||[])].filter(Boolean).join('、')+'。请核对以上文档，停止尝试写入源码。' : '当前不能写入该文件。');
              if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > limit || content.includes('\0')) throw Error('文件内容无效或超过256KB。');
              let target, before;
              if (expectedHash === null) {
                target = newTarget(relative);
                fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
              } else {
                const old = readProjectFile(project,relative); if (old.hash !== expectedHash) throw Error('文件已变化，请重新读取后修订。');
                before=old.content;
                target = fileOf(project, relative); fs.writeFileSync(target, content, 'utf8');
              }
              const result=readProjectFile(project,relative);
              recordWrite(relative,before,result.content);
              return result;
            },
            ...(run.permissions==='full'&&!run.review&&!run.artifactOnly?((({command,...tools})=>tools)(require('./factoryFullAccessTools.cjs').createFullAccessTools({root:rootOf(project),signal:controller.signal,onWrite:recordWrite}))):{}),
          },
        });
        run.status = controller.signal.aborted ? 'stopped' : 'passed';
      } catch (error) {
        if (!controller.signal.aborted && !['FACTORY_QUESTION','FACTORY_CONTEXT_BUDGET','FACTORY_ROUTINE_BLOCKED'].includes(error.code) && !require('../utils/factoryExecutionError.cjs').factoryModelBlocked(error)) {
          try {
            const automaticRoutine=true;
            const recovery=require('./factoryExecutionRecovery.cjs');
            const wait=await recovery.proposeRecovery({aiService:selectedAiService,request:run.request,error,events:run.events,
              signal:controller.signal,questionAnswers:run.questionAnswers,previousFailure:run.executionCheckpoint?.lastFailure,automaticRoutine});
            error=recovery.blockedRecovery(wait,require('./factoryExecutionPolicy.cjs').executionPolicy(run.questionAnswers),automaticRoutine);
          }
          catch (cancelled) { error = cancelled; }
        }
        run.status=controller.signal.aborted?'stopped':error.code==='FACTORY_QUESTION'?'waiting':'failed';if(error.code==='FACTORY_QUESTION'&&!controller.signal.aborted)run.question=error.question;else run.error=error.message||String(error);if(error.recovery){run.recovery=error.recovery;run.executionCheckpoint={...run.executionCheckpoint,recovery:error.recovery};}if(error.validation)run.deliveryValidation=error.validation;if(error.code)run.failureCode=error.code;}
      finally {
        mcp.close();clearTimeout(persistTimer);persistTimer=undefined;
        try{await captureVersion('after');}
        finally{
          if(controller.signal.aborted)run.status='stopped';
          run.finishedAt=now();
          try{persist();}finally{active.delete(run.id);}
        }
      }
    })();
    return run.id;
  }
  function launchCliMcp(project,run) {
    const controller=new AbortController();const handle={controller,factoryRun:run};
    project.runs.push(run);active.set(run.id,handle);save(project);
    handle.promise=(async()=>{let prepared;try{
      prepared=await cliMcp.prepare({id:run.id,executor:run.executor,bindings:run.mcpBindings,context:{projectId:project.id,runId:run.id,projectName:project.name,requestLabel:run.request.split('\n')[0].slice(0,120)},signal:controller.signal,environment:environment(),workspace:rootOf(project),onCall:step=>{(run.mcpCalls||=[]).push({...step,at:now()});const latest=read(project.id);latest.runs[latest.runs.findIndex(item=>item.id===run.id)]=run;save(latest);}});
      if(controller.signal.aborted)throw Error('开发任务已停止。');
      const command=codingCommand(run.model,false,run.executor,prepared.args,run.permissions);
      if(!codingExecutable&&run.executor==='codex'){
        const probe=cliCommand(detections.get('codex').path,['mcp','list','--json']);
        const result=await execute(probe.command,probe.args,{cwd:rootOf(project),env:prepared.env,signal:controller.signal,encoding:'utf8',timeout:10000,maxBuffer:100000,windowsHide:true});
        const servers=JSON.parse(result.stdout);if(!Array.isArray(servers)||servers.length!==1||servers[0].name!=='factory_role')throw Error('项目配置包含角色之外的MCP，请移除项目MCP配置后重试。');
      }
      if(controller.signal.aborted)throw Error('开发任务已停止。');
      launch(project,run,command.command,command.args,factoryCodingPrompt(run.request),{...prepared,controller,alreadySaved:true});
      await waitRun(project.id,run.id);
    }catch(error){prepared?.cleanup();run.status=controller.signal.aborted?'stopped':'failed';run.error=prepared?prepared.redact(error.message):error.message;run.finishedAt=now();const latest=read(project.id);latest.runs[latest.runs.findIndex(item=>item.id===run.id)]=run;save(latest);bindRunVersion(read(project.id),run,'after');active.delete(run.id);}})();
    return run.id;
  }
  function launch(project, run, command, args, input, options={}) {
    const id = project.id;
    if(!options.alreadySaved){project.runs.push(run); save(project);}
    const env = options.env || environment();
    let child;
    const recordEvidence = run.kind !== 'coding' && !run.script.startsWith('开发预览');
    if(recordEvidence)try{run.sourceHashBefore=factorySourceFingerprintSync(fileOf(project,project.scriptDirectory||''));}catch(error){run.evidenceError=error.message;console.info('[factory-script-evidence]',{projectId:id,phase:'before',code:'unavailable'});}
    try { if(run.permissions==='workspace'){const base=path.join(app.getPath('userData'),'workspace','factory-script-runtime',run.id),home=options.env?.HOME||path.join(base,'home'),temporary=path.join(base,'tmp');fs.mkdirSync(home,{recursive:true});fs.mkdirSync(temporary,{recursive:true});
      if(run.kind==='coding'&&!options.env){
        if(run.executor==='codex'){const cliHome=path.join(home,'.codex');fs.mkdirSync(cliHome,{recursive:true});for(const name of ['auth.json','config.toml']){const source=path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),name);if(fs.existsSync(source)&&fs.lstatSync(source).isFile()&&!fs.lstatSync(source).isSymbolicLink())fs.writeFileSync(path.join(cliHome,name),fs.readFileSync(source,'utf8'),{encoding:'utf8',mode:0o600});}env.CODEX_HOME=cliHome;}
        else require('./factoryConversationAdapters.cjs').prepareProfile(run.executor,home,env,[]);
      }
      const wrapped=require('./factoryNativeSandbox.cjs').nativeSandboxCommand({home,temporary,workspace:rootOf(project),writable:true,executable:command,args});command=wrapped.command;args=wrapped.args;env.HOME=home;env.TMPDIR=temporary;env.TEMP=temporary;env.TMP=temporary;run.isolation=wrapped.kind;}child = spawn(command, args, { cwd: options.cwd || (run.kind === 'coding' ? rootOf(project) : fileOf(project, project.scriptDirectory || '')), env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (error) { options.cleanup?.();run.status = 'failed'; run.error = options.redact?options.redact(error.message):error.message; run.finishedAt = now(); const latest=read(id);const index=latest.runs.findIndex(item=>item.id===run.id);if(index>=0)latest.runs[index]=run;save(latest);active.delete(run.id);return run.id; }
    active.set(run.id, child);
    let lastSave = 0; let finished = false;
    const timeout = options.timeoutMs ? setTimeout(() => { run.timedOut = true; run.error = '脚本执行超时（' + options.timeoutMs / 1000 + '秒）。'; stopProcess(child); }, options.timeoutMs) : undefined;
    timeout?.unref();
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    function append(chunk) {
      options.onOutput?.(chunk);
      run.output += options.redactChunk?options.redactChunk(chunk):chunk;
      if (run.output.length > limit) { run.output = run.output.slice(-limit); run.truncated = true; }
      if (Date.now() - lastSave > 1000) { lastSave = Date.now(); persist(); }
    }
    function persist() {
      const latest = read(id); const index = latest.runs.findIndex((item) => item.id === run.id);
      if (index >= 0) latest.runs[index] = run; save(latest);
    }
    function finish(code, error) {
      if (finished) return; finished = true;clearTimeout(timeout);if(run.timedOut)error=run.error;run.output+=options.flush?.()||'';if(run.mcpCalls?.length)run.output+='\n'+run.mcpCalls.map(step=>JSON.stringify(step)).join('\n')+'\n';if(options.cleanup?.()===false)error='CLI临时配置清理失败，请重启客户端后检查。';
      run.status = run.status === 'stopping' ? 'stopped' : !error && code === 0 ? 'passed' : 'failed';
      if(run.kind==='script'&&error?.includes('ENOENT'))error='脚本运行器未安装或不在PATH中，请安装 '+(run.scriptConfig?.runner||'npm')+' 后重试。';
      run.exitCode = code; run.finishedAt = now(); if (error) run.error = options.redact?options.redact(error):error;
      if (run.kind === 'coding') {
        const parsed = executorResult(run.executor || 'codex', run.output);
        if (parsed.result) run.result = parsed.result;
        if (run.status === 'passed' && (!parsed.result || typeof parsed.result !== 'string')) { run.status = 'failed'; run.error = '所选CLI未返回可识别的最终结果，请核对版本及输出协议。'; }
        if (parsed.error) { run.status = run.status === 'stopped' ? 'stopped' : 'failed'; run.error = parsed.error; }
        try{usage.record({id:run.id,executor:run.executor,model:run.model,status:run.status,...usage.cliUsage(run.executor,run.output),context:{projectId:id,runId:run.id},label:run.script});}catch(error){console.error('[factory-usage]',error.message);}
        if (run.status === 'failed') run.diagnostic = codingDiagnostic(run.output, run.error);
        if (run.error?.includes('ENOENT')) run.error = '无法启动所选CLI，请重新检测安装与PATH。';
      }
      if(recordEvidence)try{run.sourceHashAfter=factorySourceFingerprintSync(fileOf(project,project.scriptDirectory||''));}catch(error){run.evidenceError=error.message;console.info('[factory-script-evidence]',{projectId:id,phase:'after',code:'unavailable'});}
      persist();if(run.kind==='coding')bindRunVersion(read(id),run,'after'); active.delete(run.id);
    }
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', (error) => finish(null, error.message));
    child.on('close', (code, signal) => finish(code, signal ? '进程信号：' + signal : undefined));
    // 活跃记录持有同一个 run，停止时同步状态，避免后续日志覆盖停止请求。
    child.factoryRun = run;child.mcpControl=options.controller;
    child.stdin.on('error', () => { /* 进程退出时可能关闭输入，由close/error保存状态 */ });
    child.stdin.end(input || '');
    return run.id;
  }
  function stop({ id, runId }) {
    const project = read(id); const run = project.runs.find((item) => item.id === runId); const child = active.get(runId);
    if (!run || !child || !['running', 'stopping'].includes(run.status)) throw Error('该命令已经结束。');
    for (const sub of project.runs.filter((item) => item.parentRunId === runId && ['running', 'stopping'].includes(item.status))) stop({ id, runId: sub.id });
    child.factoryRun.status = 'stopping'; run.status = 'stopping'; save(project); stopProcess(child);
    if (!child.controller && process.platform !== 'win32') { const timer = setTimeout(() => { if (active.has(runId)) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已退出 */ } } }, 3000); timer.unref(); }
  }
  require('./factoryShutdown.cjs').onFactoryShutdown(app, () => { for (const child of active.values()) stopProcess(child); });
  async function waitRun(id, runId) {
    const child = active.get(runId);
    if (child?.promise) { await child.promise; return read(id).runs.find((run) => run.id === runId); }
    if (child?.controller && !child.once) { while(active.has(runId)) await new Promise(resolve=>setTimeout(resolve,20)); }
    else if (child) await new Promise((resolve) => { child.once('close', resolve); child.once('error', resolve); });
    return read(id).runs.find((run) => run.id === runId);
  }
  function startSopScript({ id, owner, node }) {
    const project = read(id);
    if (sopOwners.get(id) !== owner || project.runs.some(run => ['running', 'stopping'].includes(run.status))) throw Error('工作区未取得当前需求的执行权。');
    const { prepareScript } = require('./factorySopScript.cjs');
    const prepared = prepareScript(node.script, relative => fileOf(project, relative));
    const run = { id: randomUUID(), sopOwner: owner, kind: 'script', script: node.name, command: node.script.runner + ' ' + (node.script.mode==='inline'?'SOP内嵌脚本':node.script.file), scriptConfig: structuredClone(node.script), scriptHash: prepared.scriptHash, status: 'running', startedAt: now(), output: '', truncated: false };
    return launch(project, run, prepared.command, prepared.args, undefined, { cwd: prepared.cwd, env: { ...Object.fromEntries(Object.entries(environment()).filter(([key])=>/^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_.*|SystemRoot|WINDIR|ComSpec|PATHEXT|CI|NO_COLOR|FORCE_COLOR)$/i.test(key))), ...prepared.env }, timeoutMs: node.script.timeoutSeconds * 1000 });
  }
  function startExternal({ id, owner, controller, request }) {
    const project = read(id);
    if (sopOwners.get(id) !== owner || project.runs.some(run => ['running', 'stopping'].includes(run.status))) throw Error('工作区未取得当前需求的执行权。');
    const run = { id: randomUUID(), sopOwner: owner, executor: 'codex', isolation: 'docker', kind: 'coding', script: 'Docker SOP节点', command: 'Docker · Codex', request, truncated: false, status: 'running', startedAt: now(), output: '' };
    bindRunVersion(project,run,'before');active.set(run.id, { controller, factoryRun: run }); project.runs.push(run); save(project); return run.id;
  }
  function finishExternal({ id, runId, result, error, scriptEvidence = [] }) {
    const handle = active.get(runId); if (!handle?.controller) throw Error('外部执行记录不存在。');
    const project = read(id); const run = project.runs.find(item => item.id === runId);
    Object.assign(run, { status: handle.controller.signal.aborted ? 'stopped' : error ? 'failed' : 'passed', result, error, scriptEvidence, output: result || error || '', finishedAt: now() });
    save(project);bindRunVersion(read(id),run,'after'); active.delete(runId); return run;
  }
  const delivery = createFactoryCodingDelivery({ read, save, activeDeliveries, startCoding, startScript: start, waitRun, stopRun: stop, rootOf, ignored, packageInfo, captureModel: codingModel.capture });
  let parallel;
  async function runTaskChecks({id,owner,permissions,request,signal}){
    if(sopOwners.get(id)!==owner)throw Error('当前对话没有工作区执行权。');const scripts=[...(/运行测试|执行测试/.test(request)?['test']:[]),...(/构建|编译/.test(request)?['build']:[])];if(!scripts.length&&/执行验证/.test(request)){const current=get(id);scripts.push(current.scripts.some(item=>item.name==='test')?'test':'build');}const evidence=[];
    for(const script of scripts){if(signal?.aborted)throw Error('项目检查已停止。');const current=get(id);if(!current.scripts.some(item=>item.name===script))throw Error('项目没有可执行的'+script+'脚本，请补充检查方式后继续。');const runId=start({id,script,packageHash:current.packageHash,sopOwner:owner,permissions});const stopRun=()=>stop({id,runId});signal?.addEventListener('abort',stopRun,{once:true});try{const result=await waitRun(id,runId);if(result.status!=='passed')throw Error(result.error||'项目检查未通过。');const hash=factorySourceFingerprintSync(path.join(rootOf(read(id)),current.scriptDirectory||'source'));if(!result.sourceHashBefore||result.sourceHashBefore!==hash||result.sourceHashAfter!==hash)throw Error('检查期间源码变化，请重新核对检查结果。');evidence.push({command:result.command,runId,sourceHashBefore:hash,sourceHashAfter:hash});}finally{signal?.removeEventListener('abort',stopRun);}}
    return evidence;
  }
  const service = { usage, roleAssets, cliMcp, sop: {runTaskChecks,
    readRunArtifact: ({id,run,file})=>autoVersions.readTurnFile(read(id),run,file),
    createParallelWorkspace: () => { const project=createRequirementWorkspace(randomUUID());const stored=read(project.id);stored.requirementPrepared=true;stored.scriptDirectory='source';save(stored);return get(project.id); },
    runParallelAuxiliary: (input) => { parallel ||= require('./factorySopParallel.cjs').createFactorySopParallel({ app, projects: service }); return parallel.run(input); },
    stopParallelAuxiliary: (id) => { if (!parallel) throw Error('没有运行中的并行组。'); parallel.stop(id); },
    writeArtifact: ({id,owner,file,content})=>{
      const project=read(id);if(sopOwners.get(id)!==owner||!/^[a-z][a-z0-9_-]{0,79}\.md$/i.test(file)||typeof content!=='string'||Buffer.byteLength(content,'utf8')>limit)throw Error('子流程交接产物或工作区执行权无效。');
      const target=path.join(rootOf(project),file);if(fs.lstatSync(target,{throwIfNoEntry:false}))fileOf(project,file);const temp=target+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,content,{encoding:'utf8',flag:'wx'});fs.renameSync(temp,target);}finally{fs.rmSync(temp,{force:true});}
    },
    writeScriptReport: ({ id, owner, node, runId }) => {
      const project=read(id),run=project.runs.find(item=>item.id===runId),relative=node.artifactOutputs?.[0]?.path;
      if(sopOwners.get(id)!==owner||run?.sopOwner!==owner||run.status!=='passed'||run.kind!=='script'||!/^[a-z][a-z0-9_-]{0,79}\.md$/i.test(relative))throw Error('脚本执行报告状态无效。');
      const target=path.join(rootOf(project),relative);
      if(fs.existsSync(target)||fs.lstatSync(target,{throwIfNoEntry:false}))fileOf(project,relative);
      const temporary=target+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temporary,require('./factorySopScript.cjs').scriptReport(node,run),{encoding:'utf8',flag:'wx'});fs.renameSync(temporary,target);}finally{fs.rmSync(temporary,{force:true});}
    },
    transferPreviewOwner: ({id,expected,owner})=>{const project=read(id);if(sopOwners.get(id)!==expected||project.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('工作区尚未暂停或正在运行其他任务。');sopOwners.set(id,owner);},
    startPreviewCommand: ({id,owner,directory,action,script,preset,port,token,backendPort,previewDatabase,onOutput})=>{
      const project=read(id);
      if(sopOwners.get(id)!==owner||project.runs.some(run=>['running','stopping'].includes(run.status)&&run.sopOwner!==owner))throw Error('工作区正在执行其他任务。');
      const cwd=fileOf(project,directory==='.'?'':directory),info=packageInfo({...project,scriptDirectory:directory==='.'?'':directory});
      if(!['install','build','serve'].includes(action)||!fs.statSync(cwd).isDirectory())throw Error('预览命令无效。');
      if(action!=='install'&&(!/^[a-z\d:_-]+$/i.test(script)||!info.scripts.some(item=>item.name===script)))throw Error('预览脚本不存在，请检查项目的 package.json。');
      const args=action==='install'?[fs.existsSync(path.join(cwd,'package-lock.json'))?'ci':'install','--no-audit','--no-fund']:['run',script];
      if(action==='serve'&&preset==='next')args.push('--','--hostname','127.0.0.1','--port',String(port));
      const env={...Object.fromEntries(Object.entries(environment()).filter(([key])=>/^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_.*|SystemRoot|WINDIR|ComSpec|PATHEXT|CI|NO_COLOR|FORCE_COLOR)$/i.test(key))),NEXT_TELEMETRY_DISABLED:'1'};
      const runtime=path.join(app.getPath('userData'),'workspace','factory-preview-runtime');
      if(action==='serve'){
        fs.mkdirSync(runtime,{recursive:true});
        for(const name of ['factoryPreviewListenHook.cjs','factoryPreviewViteRunner.cjs']){
          const content=fs.readFileSync(path.join(__dirname,name),'utf8'),target=path.join(runtime,name);
          if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==content){const temporary=target+'.'+randomUUID()+'.tmp';fs.writeFileSync(temporary,content,'utf8');fs.renameSync(temporary,target);}
        }
        Object.assign(env,{PORT:String(port),HOST:'127.0.0.1',FACTORY_PREVIEW_PORT:String(port),FACTORY_PREVIEW_TOKEN:token,NODE_OPTIONS:'--require '+JSON.stringify(path.join(runtime,'factoryPreviewListenHook.cjs').replace(/\\/g,'/'))});
        if(previewDatabase)env.DB_PATH=previewDatabase;
      }
      if(backendPort)Object.assign(env,{BACKEND_PORT:String(backendPort),FACTORY_PREVIEW_BACKEND:'http://127.0.0.1:'+backendPort});
      if(action==='serve'&&preset==='vite')env.FACTORY_PREVIEW_MODE=info.scripts.find(item=>item.name===script)?.command.match(/--mode(?:=|\s+)["']?([\w-]+)/)?.[1]||'development';
      const run={id:randomUUID(),sopOwner:owner,kind:'script',script:'开发预览 · '+action+' · '+directory,command:action==='serve'&&preset==='vite'?'Vite 本地预览':'npm '+args.join(' '),status:'running',startedAt:now(),output:'',truncated:false};
      if(action==='serve'&&preset==='vite')return launch(project,run,'node',[path.join(runtime,'factoryPreviewViteRunner.cjs')],undefined,{cwd,env,onOutput});
      return launch(project,run,process.platform==='win32'?(process.env.ComSpec||'cmd.exe'):'npm',process.platform==='win32'?['/d','/s','/c','npm.cmd '+args.join(' ')]:args,undefined,{cwd,env,onOutput,timeoutMs:action==='serve'?undefined:10*60*1000});
    },
    startDevelopment: ({id,owner,config,port,token,onOutput})=>{
      const project=read(id),info=packageInfo(project);if(sopOwners.get(id)!==owner||project.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('工作区正在执行其他任务。');
      if(!info.scripts.some(item=>item.name===config.script))throw Error('package.json没有所选启动脚本：'+config.script);
      const extra=config.preset==='vite'?['--host','127.0.0.1','--port',String(port),'--strictPort']:config.preset==='next'?['--hostname','127.0.0.1','--port',String(port)]:[];
      const args=['run',config.script,...(extra.length?['--',...extra]:[])];const run={id:randomUUID(),sopOwner:owner,kind:'script',script:'开发预览 · '+config.script,command:'npm run '+config.script,status:'running',startedAt:now(),output:'',truncated:false};
      const env={...Object.fromEntries(Object.entries(environment()).filter(([key])=>/^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_.*|SystemRoot|WINDIR|ComSpec|PATHEXT|CI|NO_COLOR|FORCE_COLOR)$/i.test(key))),PORT:String(port),HOST:'127.0.0.1',NEXT_TELEMETRY_DISABLED:'1'};
      if(token){const directory=path.join(app.getPath('userData'),'workspace','factory-preview-runtime');fs.mkdirSync(directory,{recursive:true});const target=path.join(directory,'factoryPreviewListenHook.cjs');if(!fs.existsSync(target))fs.writeFileSync(target,fs.readFileSync(path.join(__dirname,'factoryPreviewListenHook.cjs'),'utf8'),'utf8');Object.assign(env,{FACTORY_PREVIEW_PORT:String(port),FACTORY_PREVIEW_TOKEN:token,NODE_OPTIONS:'--require '+JSON.stringify(target.replace(/\\/g,'/'))});}
      return launch(project,run,process.platform==='win32'?(process.env.ComSpec||'cmd.exe'):'npm',process.platform==='win32'?['/d','/s','/c','npm.cmd '+args.join(' ')]:args,undefined,{env,onOutput});
    },
    startBuildBaseline: ({id,owner,packageHash}) => {
      if(sopOwners.get(id)!==owner)throw Error('工作区未取得当前需求的执行权。');
      // Use the standard SOP project-script runner on platforms without the macOS sandbox.
      const permissions=process.platform==='darwin'?'workspace':undefined;
      return start({id,sopOwner:owner,script:'build',packageHash,permissions,timeoutMs:120000});
    },
    startRevisionCheck: ({id,owner,script,packageHash}) => {
      if(sopOwners.get(id)!==owner)throw Error('工作区未取得当前需求的执行权。');
      return start({id,sopOwner:owner,script,packageHash,permissions:process.platform==='darwin'?'workspace':undefined,timeoutMs:120000,kind:'script'});
    },
    startScript: startSopScript, startExternal, finishExternal, startCoding, waitRun, createWorkspace: createRequirementWorkspace,
    importSnapshot: ({stage,project})=>{
      const parent=path.join(app.getPath('userData'),'workspace','factory-code');fs.mkdirSync(parent,{recursive:true});const target=path.join(parent,randomUUID());fs.mkdirSync(path.join(stage,'source'),{recursive:true});fs.renameSync(stage,target);const restored=register(target),value=read(restored.id);value.requirementPrepared=true;value.scriptDirectory=project.scriptDirectory||'source';value.runs=project.runs||[];value.name=project.name+' · 检查点副本';save(value);return get(value.id);
    },
    prepare: async (requirementId, sourceProjectId) => {
      const target = createRequirementWorkspace(requirementId); const stored = read(target.id);
      if (!stored.requirementPrepared) {
        const sourceDir = path.join(target.root, 'source');
        if (sourceProjectId) {
          const sourceProject = read(sourceProjectId); const sourceRoot = rootOf(sourceProject);
          const nested = path.relative(sourceRoot, sourceDir);
          if (!nested || (!nested.startsWith('..') && !path.isAbsolute(nested)) || ignored.has(path.basename(sourceRoot))) throw Error('不能把归档目录或工作区的上级目录作为导入源码。');
          try {
            const options = { cwd: sourceRoot, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true };
            const top = (await execute('git', ['rev-parse', '--show-toplevel'], options)).stdout.trim();
            if (fs.realpathSync(top) === sourceRoot) stored.sourceRepository = { head: (await execute('git', ['rev-parse', 'HEAD'], options)).stdout.trim(), clean: !(await execute('git', ['status', '--porcelain', '--untracked-files=normal'], options)).stdout.trim() };
          } catch { /* 普通源码目录仍可在本地运行，仓库交付另行验证基线。 */ }
          await require('./factorySourceFingerprint.cjs').factorySourceFingerprint(sourceRoot);
          await fs.promises.cp(sourceRoot, sourceDir, { recursive: true, filter: (file) => { const name = path.basename(file); return !ignored.has(name) && !name.startsWith('.env.') && !/\.(pem|key|p12|pfx)$/i.test(name); } });
        } else fs.mkdirSync(sourceDir, { recursive: true });
        stored.scriptDirectory = 'source'; stored.requirementPrepared = true; save(stored);
      }
      return get(target.id);
    },
    acquire: (id, owner) => { const project = read(id); if ((sopOwners.has(id) && sopOwners.get(id) !== owner) || project.runs.some((run) => ['running', 'stopping'].includes(run.status)) || ['running', 'waiting'].includes(project.delivery?.status)) throw Error('工作区正被其他运行使用。'); sopOwners.set(id, owner); },
    release: (id, owner) => { if (sopOwners.get(id) === owner) sopOwners.delete(id); },
  }, artifacts,subscribe, codingModel, list, get, getProgress, open, files, workspaceDirectory, workspaceSourceRoot:project=>fileOf(project,project.scriptDirectory||''), readFile, documentWorkspace, documentLocation:id=>rootOf(read(id)), writeFile, git, start: ({ id, script, packageHash }) => start({ id, script, packageHash }), stop, codingStatus, executors: () => executors.map(({ id, name, installUrl }) => ({ id, name, installUrl })), startCoding: ({ id, request, model, executor }) => startCoding({ id, request, model, executor }), delivery };
  service.checkpoints=require('./factoryCheckpoints.cjs').createFactoryCheckpoints({app,projects:service});
  return service;
}
module.exports = { createFactoryProjects };
