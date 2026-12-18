const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const { buildEntries, findStaticPreviewEntries } = require('./factoryStaticPreview.cjs');
const { availablePort, portConflict, bindingToken } = require('./factoryPreviewRuntime.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const running = status => ['preparing', 'ready', 'stopping'].includes(status);

function createFactoryApplicationPreview({ app, projects, previews, applicationAddress, openExternal,
  allocatePort = availablePort, startupMs = 120000, sessionMs = 30 * 60 * 1000 }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-preview-sessions');
  const active = new Map(), listeners = new Set();
  let closed = false, resolveContext = () => ({});
  function file(id) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw Error('工作区编号无效。');
    return path.join(root, id + '.json');
  }
  function save(session, change = {}) {
    Object.assign(session.value, change, { updatedAt: new Date().toISOString() });
    fs.mkdirSync(root, { recursive: true });
    const target = file(session.value.projectId);
    fs.writeFileSync(target + '.tmp', JSON.stringify(session.value), 'utf8');
    fs.renameSync(target + '.tmp', target);
    for (const listener of listeners) try { listener({ ...session.value }); } catch (error) { console.warn('[factory-preview-event]', error.message); }
  }
  function state({ id }) {
    projects.get(id);
    const session = active.get(id);
    let value;
    if (session) value = { ...session.value, logs: session.logs.slice(-24000) };
    else {
      try { value = JSON.parse(fs.readFileSync(file(id), 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return { projectId: id, status: 'idle', stage: '尚未准备预览' }; }
      if (running(value.status)) {
        const recovered = { value };
        save(recovered, { status: 'interrupted', stage: '上次预览已中断，请重新准备', url: undefined });
      }
    }
    return value;
  }
  function check(session) {
    if (closed || session.cancelled) throw Error('预览准备已取消。');
    if (session.serverExited) throw Error('预览服务已退出，请查看日志并重试。');
  }
  async function complete(session, project, change) {
    const sourceHash = await factorySourceFingerprint(projects.workspaceSourceRoot(project));
    check(session);
    save(session, { ...change, sourceHash });
  }
  function packageAt(project, directory) {
    try {
      const result = projects.readFile({ id: project.id, file: (directory === '.' ? '' : directory + '/') + 'package.json' });
      const pkg = JSON.parse(result.content), dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
      return { directory, pkg, dependencies, scripts: pkg.scripts || {} };
    } catch { return undefined; }
  }
  function detect(project, entry) {
    const base = project.scriptDirectory || (fs.existsSync(path.join(project.root, 'source/package.json')) ? 'source' : '.');
    const prefix = base === '.' ? '' : base + '/';
    const packages = [...new Set([base, 'source', prefix + 'frontend', prefix + 'backend', 'source/frontend', 'source/backend', 'frontend', 'backend'])]
      .map(directory => packageAt(project, directory)).filter(Boolean);
    const frontend = packages.find(item => item.dependencies.vite || item.dependencies.next);
    const primary = frontend || packages.find(item => item.scripts['start:dev'] || item.scripts.dev || item.scripts.start);
    const backend = frontend && packages.find(item => item !== frontend && /(?:^|\/)backend$/.test(item.directory) && (item.scripts['start:dev'] || item.scripts.dev || item.scripts.start));
    const candidates = [...new Set([entry, ...(frontend ? [frontend.directory + '/dist/index.html', frontend.directory + '/build/index.html'] : []), ...buildEntries, 'source/index.html', 'dist/index.html', 'index.html'].filter(Boolean))];
    return { packages, primary, backend, candidates };
  }
  async function command(session, pkg, action, extra = {}) {
    check(session);
    const runId = projects.sop.startPreviewCommand({ id: session.value.projectId, owner: session.owner,
      directory: pkg.directory, action, ...extra,
      onOutput: chunk => { session.logs = (session.logs + chunk).slice(-24000); extra.onOutput?.(chunk); },
    });
    session.runs.add(runId);
    save(session, { runIds: [...session.runs] });
    const finished = projects.sop.waitRun(session.value.projectId, runId).then(run => {
      if (run.error) session.logs = (session.logs + '\n' + run.error + '\n').slice(-24000);
      return run;
    });
    return { runId, finished };
  }
  async function install(session, project, pkg) {
    const dependencies = Object.keys(pkg.dependencies);
    if (!dependencies.length) return;
    // Workspaces and hoisted installs may provide dependencies from an ancestor.
    const directory = path.join(project.root, pkg.directory);
    const createRequire = require('node:module').createRequire;
    const local = createRequire(path.join(directory, 'package.json'));
    const missing = dependencies.some(name => { try { local.resolve(name + '/package.json'); return false; } catch { try { local.resolve(name); return false; } catch { return true; } } });
    if (!missing) return;
    save(session, { stage: '正在安装项目依赖 · ' + pkg.directory });
    const run = await command(session, pkg, 'install');
    const result = await run.finished;
    check(session);
    if (result.status !== 'passed') throw Error('项目依赖安装失败，请查看日志并检查 Node.js、npm 和网络。');
  }
  async function build(session, pkg) {
    if (!pkg?.scripts.build) return;
    save(session, { stage: '正在构建项目 · ' + pkg.directory });
    const run = await command(session, pkg, 'build', { script: 'build' });
    const result = await run.finished;
    check(session);
    if (result.status !== 'passed') throw Error('项目构建失败，请查看日志，修复后重试。');
  }
  async function startServer(session, pkg, backendPort) {
    const script = pkg.scripts['start:dev'] ? 'start:dev' : pkg.scripts.dev ? 'dev' : 'start';
    if (!pkg.scripts[script]) throw Error('没有找到可启动的项目脚本，可在高级设置中连接自行启动的服务。');
    if (script === 'start' && /(?:dist[\\/]|build[\\/]|next\s+start)/.test(pkg.scripts[script])) await build(session, pkg);
    // Preserve custom startup hooks instead of replacing shell pipelines with a bare Vite server.
    const simpleVite = /^(?:npx\s+)?vite(?:\s+--[^;&|<>`$\n]+)?$/.test(pkg.scripts[script]);
    const preset = pkg.dependencies.vite && simpleVite ? 'vite' : pkg.dependencies.next ? 'next' : 'generic';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      check(session);
      const port = await allocatePort(), token = bindingToken();
      check(session);
      let output = '', exited = false, result;
      save(session, { stage: (attempt ? '端口冲突，正在自动更换端口 · ' : '正在启动服务 · ') + pkg.directory });
      const run = await command(session, pkg, 'serve', { script, preset, port, token, backendPort,
        onOutput: chunk => { output = (output + chunk).slice(-24000); },
      });
      run.finished.then(value => { result = value; exited = true; });
      const deadline = Date.now() + startupMs;
      let ready = false;
      while (Date.now() < deadline && !exited && !session.cancelled && !closed) {
        if (portConflict(output)) break;
        // A successful HTTP request alone could belong to another process which won the port race.
        if (output.includes('FACTORY_PREVIEW_BOUND:' + token + ':' + port)) {
          try {
            const response = await fetch('http://127.0.0.1:' + port + '/', { redirect: 'manual', signal: AbortSignal.timeout(1000) });
            await response.body?.cancel();
            ready = response.status >= 200 && response.status < 500;
          } catch { /* Wait for the server which announced the binding. */ }
          if (ready) break;
        }
        await delay(100);
      }
      check(session);
      if (ready && !exited && !portConflict(output)) {
        session.servers.push({ port, runId: run.runId });
        run.finished.then(() => {
          if (!session.cancelled) {
            session.serverExited = true;
            if (session.value.status === 'ready') void fail(session, '预览服务已退出，请重新准备预览。');
          }
        });
        return port;
      }
      const timedOut = !exited && Date.now() >= deadline;
      check(session);
      try { projects.stop({ id: session.value.projectId, runId: run.runId }); } catch { /* Already exited. */ }
      result = await run.finished;
      if (portConflict(output + (result?.output || '') + (result?.error || '')) && attempt < 2) {
        console.info('[factory-preview-port-retry]', { projectId: session.value.projectId, directory: pkg.directory, attempt: attempt + 1 });
        continue;
      }
      throw Error(portConflict(output) ? '连续更换端口仍无法启动，请查看服务日志。' : timedOut ? '服务未在指定时间内就绪。请检查启动脚本是否使用 PORT 环境变量，并查看日志。' : '项目服务启动失败，请查看日志并检查运行配置。');
    }
  }
  async function release(session) {
    for (const runId of session.runs) try { projects.stop({ id: session.value.projectId, runId }); } catch { /* Only stop our own runs. */ }
    await Promise.all([...session.runs].map(runId => projects.sop.waitRun(session.value.projectId, runId)));
    if (session.snapshot) previews.remove(session.snapshot.id);
    clearTimeout(session.timer);
    if (session.locked) {
      projects.sop.release(session.value.projectId, session.owner);
      session.locked = false;
      if (session.context.resumeOwner && session.context.canResume?.()) projects.sop.acquire(session.value.projectId, session.context.resumeOwner);
    }
  }
  async function fail(session, message) {
    session.cancelled = true;
    save(session, { status: 'stopping', stage: '正在清理预览服务', error: message, url: undefined });
    await release(session);
    if (active.get(session.value.projectId) === session) active.delete(session.value.projectId);
    save(session, { status: 'failed', stage: '预览准备失败', logs: session.logs.slice(-24000) });
  }
  async function prepare(session, input) {
    try {
      const project = projects.get(input.id);
      const sourceHash = await factorySourceFingerprint(projects.workspaceSourceRoot(project));
      check(session);
      save(session, { sourceHash });
      const external = applicationAddress(input.id);
      if (external && input.mode !== 'static') {
        save(session, { stage: '正在检测已连接的本地服务' });
        try {
          const response = await fetch(external + '/', { redirect: 'manual', signal: AbortSignal.timeout(2200) });
          const ready = response.ok && response.headers.get('content-type')?.includes('text/html') ||
            response.status >= 300 && response.status < 400 && response.headers.has('location') && new URL(response.headers.get('location'), external).origin === external;
          await response.body?.cancel();
          check(session);
          if (ready) { save(session, { status: 'ready', stage: '已连接本地应用服务', mode: 'external', url: external, note: '服务由你自行管理；停止预览不会关闭该服务。' }); return; }
        } catch { check(session); }
        session.logs += '已保存的本地地址不可用，正在准备托管预览。\n';
      }
      const detected = detect(project, input.entry);
      const hasPage = detected.primary?.dependencies.vite || detected.primary?.dependencies.next || detected.primary?.pkg?.dependencies?.react || detected.primary?.pkg?.dependencies?.vue;
      const useStatic = input.mode === 'static' || !detected.primary ||
        !['start:dev', 'dev', 'start'].some(name => detected.primary.scripts[name]);
      if (!useStatic) {
        await install(session, project, detected.primary);
        let backendPort;
        if (detected.backend) {
          await install(session, project, detected.backend);
          backendPort = await startServer(session, detected.backend);
        }
        // Next dev and Vite serve source directly; a full build is only needed for static output.
        const port = await startServer(session, detected.primary, backendPort);
        check(session);
        await complete(session, project, { status: 'ready', stage: '预览服务已就绪', mode: 'application', url: 'http://127.0.0.1:' + port,
          ports: session.servers.map(server => server.port),
          note: detected.backend ? '前后端服务已启动；请实际核对登录、查询和保存。数据库等外部依赖仍需项目本身正确配置。' : hasPage ? '页面服务已启动；登录和数据操作取决于项目接口是否可用。' : '应用服务已启动，请核对页面、接口和运行配置。',
        });
      } else {
        let [entry] = await findStaticPreviewEntries(project.root, detected.candidates);
        const pkg = detected.primary || detected.packages.find(item => item.scripts.build);
        if (!entry || input.rebuild || pkg?.scripts.build) {
          if (pkg) { await install(session, project, pkg); await build(session, pkg); }
          [entry] = await findStaticPreviewEntries(project.root, detected.candidates);
        }
        if (!entry) throw Error('未找到页面构建产物或可执行的构建脚本，请完成页面开发后重试。');
        check(session);
        save(session, { stage: '正在启动页面预览' });
        session.snapshot = await previews.capture(project.root, { directory: path.posix.dirname(entry), entry: path.posix.basename(entry), spaFallback: path.posix.basename(entry) === 'index.html' }, true);
        const url = await previews.url(session.snapshot.id);
        check(session);
        await complete(session, project, { status: 'ready', stage: '页面预览已就绪', mode: 'static', url, entry,
          note: '仅查看页面样式；登录、查询和保存需要应用服务。',
        });
      }
    } catch (error) {
      if (!session.cancelled) await fail(session, error.message);
    }
  }
  function start(input) {
    const { id } = input;
    const project = projects.get(id);
    if (closed) throw Error('预览服务已关闭。');
    if (input.mode !== undefined && !['application', 'static'].includes(input.mode)) throw Error('预览方式无效。');
    const existing = active.get(id);
    if (existing) return state({ id });
    const context = resolveContext(id) || {}, owner = randomUUID();
    if (context.resumeOwner) projects.sop.transferPreviewOwner({ id, expected: context.resumeOwner, owner });
    else projects.sop.acquire(id, owner);
    const session = { owner, context, locked: true, cancelled: false, runs: new Set(), servers: [], logs: '',
      value: { projectId: id, status: 'preparing', stage: '正在检查预览环境', createdAt: new Date().toISOString() },
    };
    active.set(id, session);
    save(session);
    session.timer = setTimeout(() => void stop({ id }), sessionMs); session.timer.unref();
    session.pending = prepare(session, input);
    return state({ id: project.id });
  }
  async function stop({ id }) {
    const session = active.get(id);
    if (!session) return state({ id });
    if (session.stopping) return session.stopping;
    session.cancelled = true;
    save(session, { status: 'stopping', stage: '正在停止预览', url: undefined });
    session.stopping = (async () => {
      await release(session);
      await session.pending;
      // Capture can complete while cancellation is in progress.
      if (session.snapshot) previews.remove(session.snapshot.id);
      active.delete(id);
      save(session, { status: 'stopped', stage: '预览已停止', logs: session.logs.slice(-24000) });
      return { ...session.value };
    })();
    return session.stopping;
  }
  async function open({ id, route = '/' }) {
    if (typeof route !== 'string' || !/^\/(?!\/)[a-zA-Z0-9_./:-]{0,199}$/.test(route)) throw Error('应用预览路由无效。');
    const session = active.get(id);
    if (session?.value.status !== 'ready') throw Error('预览尚未就绪，请先准备预览。');
    check(session);
    if (session.snapshot) {
      // Token bootstrap establishes the isolated preview cookie at the selected SPA route.
      const url = new URL(session.value.url);
      if (session.snapshot.spaFallback) url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1) + route.slice(1);
      await openExternal(url.href);
    } else {
      const url = new URL(route, session.value.url);
      try {
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2200) });
        await response.body?.cancel();
        if (response.status >= 500) throw Error();
      } catch { throw Error('预览服务暂不可用，请查看日志或重新准备预览。'); }
      await openExternal(url.href);
    }
    return { mode: session.value.mode };
  }
  async function inspect(input) {
    const value = state(input), session = active.get(input.id);
    if (value.status !== 'ready' || !session) return value;
    if (!session.checking && (!session.checkedAt || Date.now() - session.checkedAt > 3000)) {
      session.checking = factorySourceFingerprint(projects.workspaceSourceRoot(projects.get(input.id)))
        .then(hash => { session.outdated = hash !== session.value.sourceHash; session.checkedAt = Date.now(); })
        .catch(() => { session.outdated = true; session.checkedAt = Date.now(); })
        .finally(() => { session.checking = undefined; });
    }
    await session.checking;
    return { ...state(input), outdated: session.outdated };
  }
  require('./factoryShutdown.cjs').onFactoryShutdown(app, () => { closed = true; for (const id of active.keys()) void stop({ id }); });
  return { start, state, inspect, stop, open, hasProject: id => active.has(id),
    setContextResolver: resolver => { resolveContext = resolver; },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
module.exports = { createFactoryApplicationPreview };
