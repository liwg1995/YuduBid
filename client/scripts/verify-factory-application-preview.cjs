const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryStaticPreview } = require('../electron/services/factoryStaticPreview.cjs');
const { createFactoryApplicationPreview } = require('../electron/services/factoryApplicationPreview.cjs');
const { availablePort } = require('../electron/services/factoryPreviewRuntime.cjs');
const { factorySourceFingerprint } = require('../electron/services/factorySourceFingerprint.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '预览准备 中文路径 '));
  const quit = [], app = { getPath: () => root, once: (_, fn) => quit.push(fn) };
  const projects = createFactoryProjects({ app }), previews = createFactoryStaticPreview({ app });
  let opened, external;
  const occupied = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('其他程序，禁止关闭'); });
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  const occupiedPort = occupied.address().port;
  let allocations = 0;
  const service = createFactoryApplicationPreview({ app, projects, previews, startupMs: 2000,
    applicationAddress: () => external, openExternal: async url => { opened = url; },
    allocatePort: async () => ++allocations === 1 ? occupiedPort : availablePort(),
  });
  let project;
  async function wait(expected) {
    for (let i = 0; i < 400; i++) {
      const value = service.state({ id: project.id });
      if (expected.includes(value.status)) return value;
      await delay(30);
    }
    throw Error('等待预览状态超时：' + JSON.stringify(service.state({ id: project.id })));
  }
  try {
    project = await projects.sop.prepare(randomUUID());
    const source = path.join(project.root, 'source');
    function pkg(value) { fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify(value), 'utf8'); }
    pkg({ scripts: { dev: 'node server.cjs', build: 'node build.cjs' } });
    fs.writeFileSync(path.join(source, 'server.cjs'), "require('node:http').createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<h1>托管页面 '+req.url+'</h1>')}).listen(Number(process.env.PORT),process.env.HOST)", 'utf8');
    fs.writeFileSync(path.join(source, 'build.cjs'), "require('node:fs').mkdirSync('dist',{recursive:true});require('node:fs').writeFileSync('dist/index.html','<h1>构建后的页面</h1>','utf8')", 'utf8');
    const stages = [];
    const unsubscribe = service.subscribe(value => stages.push(value.stage));
    assert.equal(service.start({ id: project.id }).status, 'preparing');
    assert.equal(service.start({ id: project.id }).status, 'preparing', '重复准备复用同一会话');
    let ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready', JSON.stringify(ready));
    assert.equal(ready.mode, 'application');
    assert.equal(allocations, 2, '确认真实端口冲突后换端口重试');
    assert(stages.some(stage => stage.includes('端口冲突')));
    assert.notEqual(ready.ports[0], occupiedPort);
    assert.equal(await (await fetch('http://127.0.0.1:' + occupiedPort)).text(), '其他程序，禁止关闭');
    await service.open({ id: project.id, route: '/grade-director/summary' });
    assert.match(await (await fetch(opened)).text(), /托管页面 \/grade-director\/summary/);
    assert.equal(service.start({ id: project.id }).url, ready.url, '就绪后复用服务');
    await assert.rejects(service.open({ id: project.id, route: '//example.com' }), /路由/);
    await service.stop({ id: project.id });
    assert.equal(service.state({ id: project.id }).status, 'stopped');
    assert(!projects.get(project.id).sopOwner);
    await assert.rejects(fetch(opened));
    assert.equal((await fetch('http://127.0.0.1:' + occupiedPort)).status, 200, '停止预览不影响占用端口的其他程序');

    // 零依赖单服务。真实 SQLite 读写不能改写已有数据库、源码版本或下一次预览的数据。
    fs.mkdirSync(path.join(source, 'src'));
    fs.writeFileSync(path.join(source, 'src/db.js'), "module.exports = require('node:sqlite').DatabaseSync;", 'utf8');
    fs.writeFileSync(path.join(source, 'start.js'), `
      const Database = require('./src/db');
      const db = new Database(process.env.DB_PATH || 'daily.sqlite');
      db.exec('CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY)');
      let healthy = true;
      require('node:http').createServer((req, res) => {
        if(req.url === '/health') {
          db.prepare('SELECT 1').get();
          res.statusCode = healthy ? 200 : 503;
          return res.end('health');
        }
        if(req.method === 'POST' && req.url === '/unhealthy') healthy = false;
        if(req.method === 'POST' && req.url === '/tickets') db.exec('INSERT INTO tickets DEFAULT VALUES');
        res.end(String(db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n));
      }).listen(Number(process.env.PORT), '127.0.0.1');
    `, 'utf8');
    pkg({ scripts: { start: 'node start.js' } });
    const daily = new (require('node:sqlite').DatabaseSync)(path.join(source, 'daily.sqlite'));
    daily.exec('CREATE TABLE tickets(id INTEGER PRIMARY KEY); INSERT INTO tickets DEFAULT VALUES');
    daily.close();
    const original = await factorySourceFingerprint(source);
    const temporaryDatabases = () => fs.readdirSync(path.join(root, 'workspace/factory-preview-sessions')).filter(name => name.startsWith('sqlite-'));
    for (let i = 0; i < 2; i++) {
      service.start({ id: project.id });
      ready = await wait(['ready', 'failed']);
      assert.equal(ready.status, 'ready', JSON.stringify(ready));
      assert.match(ready.note, /临时数据库/);
      assert.equal(temporaryDatabases().length, 1);
      assert.equal(await (await fetch(ready.url + '/tickets')).text(), '0');
      assert.equal(await (await fetch(ready.url + '/tickets', { method: 'POST' })).text(), '1');
      assert.equal((await service.inspect({ id: project.id })).outdated, false);
      await service.open({ id: project.id });
      await fetch(ready.url + '/unhealthy', { method: 'POST' });
      await assert.rejects(service.open({ id: project.id }), /健康检查.*503/);
      await service.stop({ id: project.id });
      await assert.rejects(fetch(ready.url + '/health'));
      assert.equal(temporaryDatabases().length, 0);
      assert.equal(await factorySourceFingerprint(source), original);
      assert(!projects.get(project.id).sopOwner);
    }
    assert(!fs.existsSync(path.join(source, 'package-lock.json')));
    assert(!stages.some(stage => stage.includes('安装项目依赖')));
    // 明确配置的数据库保持原项目行为。
    fs.writeFileSync(path.join(source, '.env'), 'DB_PATH=daily.sqlite\n', 'utf8');
    pkg({ scripts: { start: 'node --env-file=.env start.js' } });
    service.start({ id: project.id });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready');
    assert.equal(await (await fetch(ready.url + '/tickets')).text(), '1');
    assert.equal(temporaryDatabases().length, 0);
    await service.stop({ id: project.id });
    fs.unlinkSync(path.join(source, '.env'));
    pkg({ scripts: { start: 'node start.js' } });
    const originalServer = fs.readFileSync(path.join(source, 'start.js'), 'utf8');
    fs.writeFileSync(path.join(source, 'start.js'), originalServer.replace('let healthy = true;', 'let healthy = false;'), 'utf8');
    service.start({ id: project.id });
    const unhealthy = await wait(['failed', 'ready']);
    assert.equal(unhealthy.status, 'failed', '首页可打开但健康检查失败时不能标记就绪');
    assert.match(unhealthy.error, /健康检查.*503/);
    assert.equal(temporaryDatabases().length, 0);
    assert(!projects.get(project.id).sopOwner);
    pkg({ scripts: { dev: 'node server.cjs', build: 'node build.cjs' } });

    // Missing build output is built in Main, then served without a caller-supplied port.
    service.start({ id: project.id, mode: 'static' });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready', JSON.stringify(ready));
    assert.equal(ready.mode, 'static');
    assert(stages.some(stage => stage.includes('正在构建项目')));
    await service.open({ id: project.id, route: '/scores' });
    const welcome = await fetch(opened, { redirect: 'manual' });
    assert.equal(welcome.headers.get('location'), '/scores');
    const response = await fetch(new URL('/scores', opened), { headers: { cookie: welcome.headers.get('set-cookie').split(';')[0], accept: 'text/html' } });
    assert.match(await response.text(), /构建后的页面/);
    await service.stop({ id: project.id });

    // A dependency supplied locally exercises installation without accessing a model or registry.
    fs.mkdirSync(path.join(source, 'fixture'), { recursive: true });
    fs.writeFileSync(path.join(source, 'fixture/package.json'), JSON.stringify({ name: 'preview-local-fixture', version: '1.0.0', main: 'index.cjs' }), 'utf8');
    fs.writeFileSync(path.join(source, 'fixture/index.cjs'), 'module.exports=42;', 'utf8');
    pkg({ dependencies: { 'preview-local-fixture': 'file:./fixture' }, scripts: { dev: 'node server.cjs' } });
    service.start({ id: project.id });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready', JSON.stringify(ready));
    assert(stages.some(stage => stage.includes('正在安装项目依赖')));
    assert.equal(ready.sourceHash, await factorySourceFingerprint(source));
    await service.stop({ id: project.id });

    // Launch failures clean up all runs and release the workspace.
    pkg({ scripts: { dev: 'node -e "console.error(\'真实启动失败\');process.exit(7)"' } });
    service.start({ id: project.id });
    const failed = await wait(['failed']);
    assert(failed.logs.includes('真实启动失败'));
    assert(!projects.get(project.id).sopOwner);
    assert(!projects.get(project.id).runs.some(run => ['running', 'stopping'].includes(run.status)));
    pkg({ scripts: { dev: 'node -e "setInterval(()=>{},100)"' } });
    service.start({ id: project.id });
    await delay(150);
    await service.stop({ id: project.id });
    assert.equal(service.state({ id: project.id }).status, 'stopped');
    assert(!projects.get(project.id).sopOwner);

    // Explicitly connected applications remain outside our process lifecycle.
    external = 'http://127.0.0.1:' + occupiedPort;
    service.start({ id: project.id });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.mode, 'external');
    await service.stop({ id: project.id });
    assert.equal((await fetch(external)).status, 200);
    external = undefined;

    // Use the installed Vite with a real, separately launched backend and an obsolete proxy port.
    const frontend = path.join(source, 'frontend'), backend = path.join(source, 'backend');
    fs.mkdirSync(frontend); fs.mkdirSync(backend);
    fs.writeFileSync(path.join(frontend, 'package.json'), JSON.stringify({ type: 'module', scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '*' } }), 'utf8');
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(frontend, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(path.join(frontend, 'index.html'), '<html><h1>前后端联动页面</h1><script type="module" src="/main.js"></script></html>', 'utf8');
    fs.writeFileSync(path.join(frontend, 'main.js'), "fetch('/api/scores').then(r=>r.json()).then(data=>document.body.dataset.score=data.score)", 'utf8');
    const originalConfig = "export default { server: { proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true } } } };";
    fs.writeFileSync(path.join(frontend, 'vite.config.mjs'), originalConfig, 'utf8');
    fs.writeFileSync(path.join(backend, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.cjs' } }), 'utf8');
    fs.writeFileSync(path.join(backend, 'server.cjs'), "require('node:http').createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url!=='/api/scores')res.statusCode=404;res.end(JSON.stringify({score:98}))}).listen(Number(process.env.PORT),process.env.HOST)", 'utf8');
    service.start({ id: project.id });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready', JSON.stringify(ready));
    assert.equal(ready.ports.length, 2);
    assert.notEqual(ready.ports[0], ready.ports[1]);
    await service.open({ id: project.id, route: '/grade-director/summary' });
    assert.match(await (await fetch(opened)).text(), /前后端联动页面/);
    assert.deepEqual(await (await fetch(new URL('/api/scores', opened))).json(), { score: 98 }, '前端代理自动连接本轮后端端口');
    assert.equal(fs.readFileSync(path.join(frontend, 'vite.config.mjs'), 'utf8'), originalConfig, '端口联动不修改项目源码配置');
    fs.appendFileSync(path.join(frontend, 'main.js'), '\n// 源码在预览期间更新', 'utf8');
    assert.equal((await service.inspect({ id: project.id })).outdated, true, '检测外部源码更新，提示更新预览');
    const ports = ready.ports.slice();
    await service.stop({ id: project.id });
    for (const port of ports) await assert.rejects(fetch('http://127.0.0.1:' + port));

    // Personal review can temporarily lend its workspace lock and receive it back after preview.
    projects.workbench = { preparation: service };
    require('../electron/services/factoryRequirements.cjs').createFactoryRequirements({ app, projects, staticPreviews: previews });
    const owner = randomUUID(), taskDirectory = path.join(root, 'workspace/factory-requirements');
    fs.mkdirSync(taskDirectory, { recursive: true });
    const taskFile = path.join(taskDirectory, owner + '.json');
    fs.writeFileSync(taskFile, JSON.stringify({ id: owner, projectId: project.id, status: 'waiting' }), 'utf8');
    projects.sop.acquire(project.id, owner);
    service.start({ id: project.id, mode: 'static' });
    ready = await wait(['ready', 'failed']);
    assert.equal(ready.status, 'ready', JSON.stringify(ready));
    assert.notEqual(projects.get(project.id).sopOwner, owner);
    await service.stop({ id: project.id });
    assert.equal(projects.get(project.id).sopOwner, owner, '停止后还原待复核流程的锁');
    projects.sop.release(project.id, owner);
    const other = randomUUID();
    projects.sop.acquire(project.id, other);
    assert.throws(() => service.start({ id: project.id }), /工作区正在执行其他任务/);
    assert.equal(projects.get(project.id).sopOwner, other);
    projects.sop.release(project.id, other);

    const saved = path.join(root, 'workspace/factory-preview-sessions', project.id + '.json');
    fs.writeFileSync(saved, JSON.stringify({ projectId: project.id, status: 'ready', stage: '服务就绪' }), 'utf8');
    assert.equal(service.state({ id: project.id }).status, 'interrupted', '重启后不能沿用失效地址');
    unsubscribe();
    console.log('预览准备通过：后台状态、零依赖 SQLite 隔离及清理、健康检查、构建、依赖安装、中文路径、真实端口冲突重试、前后端动态端口与Vite代理联动、路由、会话复用、取消、失败清理、外部服务保留和重启恢复。');
  } finally {
    if (project) await service.stop({ id: project.id });
    for (const fn of quit) fn();
    previews.close(); occupied.closeAllConnections();
    await new Promise(resolve => occupied.close(resolve));
    await delay(100);
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
