const { factorySourceFingerprintSync } = require('./factorySourceFingerprint.cjs');
const { createFactoryCodingModelConfig } = require('./factoryCodingModelConfig.cjs');
const { executors, executorInfo, executorArgs, executorResult } = require('./factoryCodingExecutors.cjs');
const { runFactoryModelCoding } = require('./factoryModelCoding.cjs');
const { createFactoryCodingDelivery } = require('./factoryCodingDelivery.cjs');
const { codingDiagnostic } = require('./factoryCodingDiagnostics.cjs');
const { assertCliMcp,cliMcpCapability,cliMcpFlags } = require('./factoryCliMcpPolicy.cjs');
const { factoryCodingPrompt } = require('./factoryCodingPrompt.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ignored = new Set(['.git', 'node_modules', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.env', '.ssh', '.aws']);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const limit = 256 * 1024;
function createFactoryProjects({ app, dialog, codingExecutable, codingArguments, aiService, modelStoreOptions }) {
  const autoVersions=require('./factoryAutoVersions.cjs').createFactoryAutoVersions({app});
  function version(project,label){const info=autoVersions.snapshot(project,label);if(info){project.autoVersion=info;save(project);}return info;}
  function bindRunVersion(project,run,phase){const info=version(project,'开发'+(phase==='before'?'前':run.status==='passed'?'完成':'中断')+' · '+run.id.slice(0,8));if(info?.enabled&&info.commit)run[phase==='before'?'versionBefore':'versionAfter']=info.commit;else run.versionError=info?.error||'此工作区未启用自动版本。';const index=project.runs.findIndex(item=>item.id===run.id);if(index>=0){project.runs[index]=run;save(project);}}

  const store = path.join(app.getPath('userData'), 'workspace', 'factory-projects');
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
  function save(project) {
    fs.mkdirSync(store, { recursive: true });
    const target = location(project.id); const temporary = target + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(project, null, 2), 'utf8'); fs.renameSync(temporary, target);
    for(const listener of listeners)try{listener(project);}catch(error){console.warn('[factory-project-progress]',error.message);}
  }
  function read(id) {
    const project = JSON.parse(fs.readFileSync(location(id), 'utf8'));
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
  function get(id) { const project = read(id); rootOf(project);if(project.requirementPrepared&&!project.autoVersion?.enabled&&!project.runs.some(run=>['running','stopping'].includes(run.status)))version(project,'已有工作区 · 首次版本基线'); return { ...project, sopOwner: sopOwners.get(id), ...packageInfo(project) }; }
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
    if (sopOwners.has(id)) throw Error('该项目属于需求标准流程运行，请先停止流程再手动修改。');
    if (['running', 'waiting'].includes(project.delivery?.status)) throw Error('请先停止开发流程再手动保存代码。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('请先停止当前项目命令再保存代码。');
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > limit || content.includes('\0')) throw Error('文件内容无效或超过 256 KB。');
    const old = readFile({ id, file });
    if (old.hash !== expectedHash) throw Error('文件已被外部修改，请重新打开并核对后再保存。');
    version(project,'手动编辑前');fs.writeFileSync(fileOf(project, file), content, 'utf8');version(project,'手动保存 · '+file);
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
      return { available: true, status: status.stdout, diff: diff.stdout, staged: staged.stdout,versions:autoVersions.history(project),lastVersionDiff:autoVersions.lastDiff(project),autoVersion:project.autoVersion };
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
  function start({ id, script, packageHash, deliveryId, parentRunId, permissions, sopOwner }) {
    if(permissions!==undefined)require('./factoryConversationPermissions.cjs').assertWritable(permissions);
    const project = read(id); const info = packageInfo(project);
    if (sopOwners.has(id) && sopOwner!==sopOwners.get(id) && (!parentRunId || active.get(parentRunId)?.factoryRun?.sopOwner !== sopOwners.get(id))) throw Error('该项目正在运行需求标准流程。');
    if (['running', 'waiting'].includes(project.delivery?.status) && project.delivery.id !== deliveryId) throw Error('请先结束当前开发流程。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status) && run.id !== parentRunId)) throw Error('该项目已有命令正在执行。');
    const selected = info.scripts.find((item) => item.name === script);
    if (!selected || info.packageHash !== packageHash) throw Error('项目脚本已变化，请刷新并重新确认。');
    const run = { id: randomUUID(), permissions, deliveryId, parentRunId, script, command: selected.command, status: 'running', startedAt: now(), output: '', truncated: false };
    return launch(project, run, process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd run ' + script] : ['run', script]);
  }
  function environment() {
    return { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1', PATH: [process.env.PATH, ...(process.platform === 'win32' ? [process.env.APPDATA && path.join(process.env.APPDATA, 'npm'), path.join(os.homedir(), '.local', 'bin')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.bun', 'bin'), path.join(os.homedir(), '.opencode', 'bin')])].filter(Boolean).join(path.delimiter) };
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
  function startCoding({ permissions,id, request, model, review = false, deliveryId, codingModelSelection, mcpBindings = [], skillBindings = [], completionTask,questionAnswers=[],resumeCheckpoint,artifactPath, allowScripts = false, optionalScripts = false, artifactOnly = false, sopDevelopment = false, sopOwner, executor = codingExecutable ? 'codex' : 'model' }) {
    if(permissions!==undefined){require('./factoryConversationPermissions.cjs').permissionMode(permissions);if(!review)require('./factoryConversationPermissions.cjs').assertWritable(permissions);}
    const project = read(id);
    if (sopOwners.has(id) && sopOwners.get(id) !== sopOwner) throw Error('该项目正在运行需求标准流程。');
    if (['running', 'waiting'].includes(project.delivery?.status) && project.delivery.id !== deliveryId) throw Error('请先结束当前开发流程。');
    if (project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('该项目已有命令正在执行。');
    if (typeof request !== 'string' || !request.trim() || request.length > (sopOwner ? 64000 : 12000)) throw Error(sopOwner ? 'SOP节点输入超过64000字，请缩小需求或角色指令。' : '请填写 12000 字以内的开发任务。');
    if (model !== undefined && (typeof model !== 'string' || (model && !/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model)))) throw Error('模型标识格式无效。');
    if (executor !== 'model' && !executors.some((item) => item.id === executor)) throw Error('编码执行方式无效。');
    roleAssets.verify({mcpBindings,skills:skillBindings});assertCliMcp({executor,bindings:mcpBindings});
    const run = { id: randomUUID(), permissions, executor, mcpBindings, skillBindings, completionTask,questionAnswers,resumeCheckpoint,sopOwner, artifactPath, allowScripts, optionalScripts, artifactOnly, model: model || undefined, review, deliveryId, kind: 'coding', script: review ? 'Codex 代码评审' : 'Codex 开发任务', command: review ? 'codex exec · read-only' : 'codex exec · workspace-write', request: request.trim(), status: 'running', startedAt: now(), output: '', truncated: false };
    if (executor === 'model') { const route = codingModel.resolve(codingModelSelection); run.codingModel = route.metadata; return launchModel(project, run, route.service); }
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
  function launchModel(project, run, selectedAiService) {
    const id = project.id;
    run.script = run.review ? '文本模型代码评审' : '文本模型开发任务'; run.command = '已配置文本模型 · 受控文件工具'; delete run.model;
    project.runs.push(run); save(project);
    const controller = new AbortController(); const mcp=roleAssets.session(run.mcpBindings,controller.signal,{projectId:id,runId:run.id,readOnly:run.review,projectName:project.name,requestLabel:run.request.split('\n')[0].slice(0,120)});const execution = { controller, factoryRun: run };
    const resultStore=require('./factoryToolResults.cjs').createToolResults({app,runId:run.id});
    active.set(run.id, execution);
    function persist() { const latest = read(id); const index = latest.runs.findIndex((item) => item.id === run.id); latest.runs[index] = run; save(latest); }
    const sourceHash=()=>factorySourceFingerprintSync(path.join(rootOf(project),project.scriptDirectory||'source'));
    function checkEvidence(){try{const hash=sourceHash();return (run.taskChecks||[]).filter(item=>item.sourceHashBefore===hash&&item.sourceHashAfter===hash);}catch{return [];}}
    function newTarget(relative) {
      if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\') || relative.includes('\0')) throw Error('新路径无效。');
      const pieces = relative.split('/'); const name = pieces.pop();
      if (!name || ignored.has(name) || name.startsWith('.env') || /\.(pem|key|p12|pfx)$/i.test(name) || ['.', '..'].includes(name)) throw Error('新路径无效。');
      return path.join(fileOf(read(id), pieces.join('/')), name);
    }
    execution.promise = (async () => {
      try {
        bindRunVersion(read(id),run,'before');
        run.result = await runFactoryModelCoding({ aiService: {contextLimits:()=>selectedAiService.contextLimits?.()||{},chat:request=>selectedAiService.chat({...request,factoryContext:{projectId:id,runId:run.id}})}, request: run.request, review: run.review, artifactPath: run.artifactPath, allowScripts: run.allowScripts, allowCommands:run.allowScripts&&!run.review&&!run.artifactOnly, fullAccess:run.permissions==='full'&&!run.review&&!run.artifactOnly, mcpCatalog: mcp.catalog,skillCatalog:(run.skillBindings||[]).map(({id,name,revision,description})=>({id,name,revision,description})),checkpoint:run.resumeCheckpoint,taskPlan:planTools.summarize(run.completionTask?.plan),artifactImpact:run.completionTask?planTools.impact(run.completionTask.artifactImpact):undefined,questionAnswers:run.questionAnswers,validateCompletion:run.completionTask?()=>{const task=run.completionTask;
            const indexed=artifacts(id).list({contextKey:task.artifactContextKey,skillKey:task.artifactSkillKey}).items;task.reusableArtifacts=task.forceRegenerate?[]:indexed.filter(item=>item.status==='current').map(({file,hash})=>({file,hash}));
            task.staleArtifacts=indexed.filter(item=>item.status!=='current').map(({file,hash})=>({file,hash}));
            const receipt=require('./factoryConversationTask.cjs').assessDocuments(task,rootOf(project));
            const checks=checkEvidence();task.checks=checks;
            task.plan=planTools.reconcile(planTools.refresh(task.plan,rootOf(project)),receipt,{finished:true,checks});
            const remaining=planTools.pending(task.plan);if(remaining.length){receipt.passed=false;receipt.issues.push(...remaining.map(item=>'任务未完成：'+item.title+(item.reason?'（'+item.reason+'）':'')));}
            run.deliveryValidation=receipt;persist();return receipt;}:undefined,onCheckpoint:checkpoint=>{run.executionCheckpoint=checkpoint;persist();},signal: controller.signal,
          onStep: (step) => { (run.events||=[]).push({...step,at:now()});run.events=run.events.slice(-1000);run.output += (step.action === 'rate-limit-wait' ? '模型频率受限，'+step.waitSeconds+'秒后重试（'+step.retry+'/2），可随时停止。' : JSON.stringify(step)) + '\n'; persist(); },
          tools: {
            ...((run.allowScripts||run.permissions==='full')&&!run.review&&!run.artifactOnly?{command:async input=>{const check=Boolean(run.completionTask)&&/test|pytest|tsc|build|generate_docs|audit/i.test(input.command||'');let before;if(check)try{before=sourceHash();}catch{}const result=await require('./factoryFullAccessTools.cjs').createFullAccessTools({root:rootOf(project),signal:controller.signal,...(run.permissions==='full'?{}:{sandbox:{home:path.join(store,'command-runtime',run.id,'home'),temporary:path.join(store,'command-runtime',run.id,'tmp')}})}).command(input);if(result.status==='passed'&&check){let after;try{after=sourceHash();}catch{}(run.taskChecks||=[]).push({command:input.command.slice(0,400),runId:result.runId||run.id,sourceHashBefore:before,sourceHashAfter:after});persist();}return result;}}:{}),
            taskUpdate:input=>{if(run.review||!run.completionTask?.plan)throw Error('当前没有可更新的任务清单。');if(input.evidencePaths!==undefined&&(!Array.isArray(input.evidencePaths)||input.evidencePaths.length>12))throw Error('最多提供12项文件依据。');const evidence=(input.evidencePaths||[]).map(file=>({file,hash:artifactTools.hash(rootOf(project),file)}));run.completionTask.plan=planTools.update(run.completionTask.plan,{...input,evidence});persist();return planTools.summarize(run.completionTask.plan);},
            artifactRegister:input=>{if(run.review||!run.completionTask)throw Error('当前不能登记交付文档。');const record=artifacts(id).register({file:input.path,dependencies:input.dependencies,contextKey:run.completionTask.artifactContextKey,skillKey:run.completionTask.artifactSkillKey,runId:run.id});const task=run.completionTask;task.reusableArtifacts=artifacts(id).list({contextKey:task.artifactContextKey,skillKey:task.artifactSkillKey}).items.filter(item=>item.status==='current').map(({file,hash})=>({file,hash}));task.plan=planTools.reconcile(task.plan,require('./factoryConversationTask.cjs').assessDocuments(task,rootOf(project)),{checks:checkEvidence()});persist();return {file:record.file,hash:record.hash,dependencies:record.dependencies.map(item=>item.file),plan:planTools.summarize(task.plan)};},
            mcp: input => mcp.call(input),
            skill:({id,revision})=>{const skill=run.skillBindings?.find(item=>item.id===id&&item.revision===revision);if(!skill)throw Error('此版本技能未绑定到本轮。');return {id,name:skill.name,revision,content:roleAssets.instructions([skill])};},
            storeResult:resultStore.save,readResult:resultStore.read,
            run: async (script) => {
              if (controller.signal.aborted || !run.allowScripts) throw Error('当前节点不允许运行项目脚本。');
              const current = get(id); const childId = start({ id, script, permissions:run.permissions, packageHash: current.packageHash, parentRunId: run.id });
              (run.scriptRuns ||= []).push(childId); persist();
              const result = await waitRun(id, childId);
              if(result.status==='passed'){(run.taskChecks||=[]).push({command:result.command,runId:childId,sourceHashBefore:result.sourceHashBefore,sourceHashAfter:result.sourceHashAfter});persist();}
              return { runId:childId,command:result.command,script, status: result.status, exitCode: result.exitCode, output: result.output.slice(-12000), error: result.error };
            },
            mkdir: (relative) => { if (controller.signal.aborted || run.review || run.artifactOnly) throw Error('当前节点不能创建源码目录。'); fs.mkdirSync(newTarget(relative)); return { created: relative }; },
            list: (directory) => files({ id, directory }), read: (file) => readFile({ id, file }),
            write: ({ path: relative, content, expectedHash }) => {
              if (controller.signal.aborted || ((run.review || run.artifactOnly) && relative !== run.artifactPath)) throw Error('当前不能写入该文件。');
              if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > limit || content.includes('\0')) throw Error('文件内容无效或超过256KB。');
              let target;
              if (expectedHash === null) {
                target = newTarget(relative);
                fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
              } else {
                const old = readFile({ id, file: relative }); if (old.hash !== expectedHash) throw Error('文件已变化，请重新读取后修订。');
                target = fileOf(read(id), relative); fs.writeFileSync(target, content, 'utf8');
              }
              (run.writtenFiles ||= []).push(relative);
              return readFile({ id, file: relative });
            },
            ...(run.permissions==='full'&&!run.review&&!run.artifactOnly?((({command,...tools})=>tools)(require('./factoryFullAccessTools.cjs').createFullAccessTools({root:rootOf(project),signal:controller.signal,onWrite:file=>{(run.writtenFiles ||= []).push(file);}}))):{}),
          },
        });
        if (run.allowScripts && !run.optionalScripts) { const checked = read(id).runs.filter((item) => run.scriptRuns?.includes(item.id)); const last = new Map(checked.map((item) => [item.script, item])); if (!checked.length || [...last.values()].some((item) => item.status !== 'passed')) throw Error('没有全部通过的真实项目脚本记录，测试节点不能判为完成。'); }
        run.status = controller.signal.aborted ? 'stopped' : 'passed';
      } catch (error) { run.status=controller.signal.aborted?'stopped':error.code==='FACTORY_QUESTION'?'waiting':'failed';if(error.code==='FACTORY_QUESTION'&&!controller.signal.aborted)run.question=error.question;else run.error=error.message||String(error);if(error.validation)run.deliveryValidation=error.validation;if(error.code)run.failureCode=error.code;}
      finally { mcp.close();run.finishedAt = now(); persist();bindRunVersion(read(id),run,'after'); active.delete(run.id); }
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
  app.once?.('before-quit', () => { for (const child of active.values()) stopProcess(child); });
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
    startDevelopment: ({id,owner,config,port})=>{
      const project=read(id),info=packageInfo(project);if(sopOwners.get(id)!==owner||project.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('工作区正在执行其他任务。');
      if(!info.scripts.some(item=>item.name===config.script))throw Error('package.json没有所选启动脚本：'+config.script);
      const extra=config.preset==='vite'?['--host','127.0.0.1','--port',String(port),'--strictPort']:config.preset==='next'?['--hostname','127.0.0.1','--port',String(port)]:[];
      const args=['run',config.script,...(extra.length?['--',...extra]:[])];const run={id:randomUUID(),sopOwner:owner,kind:'script',script:'开发预览 · '+config.script,command:'npm run '+config.script,status:'running',startedAt:now(),output:'',truncated:false};
      const env={...Object.fromEntries(Object.entries(environment()).filter(([key])=>/^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_.*|SystemRoot|WINDIR|ComSpec|PATHEXT|CI|NO_COLOR|FORCE_COLOR)$/i.test(key))),PORT:String(port),HOST:'127.0.0.1',NEXT_TELEMETRY_DISABLED:'1'};
      return launch(project,run,process.platform==='win32'?(process.env.ComSpec||'cmd.exe'):'npm',process.platform==='win32'?['/d','/s','/c','npm.cmd '+args.join(' ')]:args,undefined,{env});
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
  }, artifacts,subscribe, codingModel, list, get, open, files, readFile, writeFile, git, start: ({ id, script, packageHash }) => start({ id, script, packageHash }), stop, codingStatus, executors: () => executors.map(({ id, name, installUrl }) => ({ id, name, installUrl })), startCoding: ({ id, request, model, executor }) => startCoding({ id, request, model, executor }), delivery };
  service.checkpoints=require('./factoryCheckpoints.cjs').createFactoryCheckpoints({app,projects:service});
  return service;
}
module.exports = { createFactoryProjects };
