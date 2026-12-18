// 仅在隔离的 Electron 用户目录运行，模型响应和缺失文档均为测试数据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

function seed(dir) {
  const app = { getPath: () => dir, once() {} };
  const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
  const store = require('../electron/services/technicalPlanStore.cjs').createTechnicalPlanStore({
    app,
    db: database.db,
  });
  const tasks = require('../electron/services/bidAnalysisTask.cjs').getBidAnalysisTasks('key');
  store.importTenderMarkdown({ fileName: '部署项目.md', markdown: '# 项目\n测试资料。' });
  store.updateTechnicalPlan({
    step: 'global-facts',
    outlineData: {
      outline: [
        { id: '1', title: '实施方案', content: '人工实施终稿。' },
        { id: '2', title: '售后服务' },
      ],
    },
    bidAnalysisTasks: Object.fromEntries(
      tasks.map(({ id, label }) => [id, { id, label, status: 'success', content: '原始资料' }]),
    ),
    contentGenerationOptions: {
      imageQuantity: 0,
      useAiImages: false,
      useSvgImages: false,
      enableConsistencyAudit: false,
    },
    globalFacts: [{ id: 'a', title: '工期', content: '三个月' }],
    globalFactsTask: { task_id: 'facts', type: 'global-facts-generation', progress: 100, status: 'success', logs: [] },
    contentGenerationSections: {
      1: { status: 'success', knowledgeRefs: [{ id: 'doc::k', document: '施工资料.docx', title: '施工方法' }] },
    },
    contentGenerationTask: { task_id: 'paused', type: 'content-generation', progress: 50, status: 'paused', logs: [] },
    contentGenerationRuntime: { phase: 'generating' },
    referenceKnowledgeDocumentIds: ['lost'],
  });
  database.close();
}

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '方案生成桌面-'));
  const client = path.resolve(__dirname, '..');
  const hook = path.join(root, 'local.cjs');
  const debug = net.createServer();
  debug.listen(0, '127.0.0.1');
  await once(debug, 'listening');
  const port = debug.address().port;
  await new Promise((resolve) => debug.close(resolve));
  const fixture = spawnSync(require('electron'), [__filename, '--seed', root], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  assert.equal(fixture.status, 0);
  fs.writeFileSync(
    hook,
    `
    if (process.type==='browser') {
      const M=require('node:module'),load=M._load;
      let configured=false;
      M._load=function(name,...args){
        const value=load.call(this,name,...args);
        if (name==='electron'&&!configured) {
          configured=true;
          value.app.commandLine.appendSwitch('remote-debugging-port','${port}');
        }
        if (name.endsWith('/aiService.cjs') && value.createAiService) return {...value,createAiService:options=>({
          ...value.createAiService(options),
          chat:async req=>req.logTitle.startsWith('招标解析')?'新解析内容':'新售后正文。',
          collectJsonResponse:async req=>{
            if(req.schemaName?.startsWith('BidAnalysis-')) {
              const task=require(${JSON.stringify(path.join(client, 'electron/services/bidAnalysisTask.cjs'))}).getBidAnalysisTaskById(req.schemaName.slice(12));
              return Object.fromEntries(task.fields.map(k=>[k,'没有提及']));
            }
            return req.normalizer ? req.normalizer({}) : {};
          },
        })};
        return value;
      };
      globalThis.fetch=async()=>new Response('',{status:503});
    }
  `,
    'utf8',
  );
  const origin = 'http://127.0.0.1:5173';
  const windows = process.platform === 'win32';
  const reuse = process.env.YIBIAO_REUSE_DEV_SERVER === '1';
  const child = spawn(
    reuse ? require('electron') : windows ? 'cmd.exe' : 'npm',
    reuse ? ['.'] : windows ? ['/d', '/s', '/c', 'npm.cmd run dev'] : ['run', 'dev'],
    {
      cwd: client,
      detached: !windows,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        YIBIAO_USER_DATA_DIR: root,
        ELECTRON_RENDERER_URL: origin,
        NODE_OPTIONS: '--require ' + JSON.stringify(hook.replaceAll('\\', '/')),
      },
    },
  );
  let logs = '',
    socket,
    seq = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (logs = (logs + chunk).slice(-4000)));
  const wait = async (check, label) => {
    for (let n = 0; n < 95; n++) {
      if (await check()) return;
      await delay(100);
    }
    throw Error('等待超时 ' + label + '\n' + logs);
  };
  try {
    let page;
    await wait(async () => {
      try {
        const pages = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
        page = pages.find((p) => p.type === 'page' && p.url.startsWith(origin + '/'));
        return page;
      } catch {
        return false;
      }
    }, '临时测试窗口');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket, 'open');
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        const listener = (event) => {
          const v = JSON.parse(event.data);
          if (v.id !== id) return;
          socket.removeEventListener('message', listener);
          if (v.error || v.result?.exceptionDetails) reject(Error(JSON.stringify(v)));
          else resolve(v.result);
        };
        socket.addEventListener('message', listener);
        socket.send(JSON.stringify({ id, method, params }));
      });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evaluate = async (expression) =>
      (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const until = (predicate) => wait(() => evaluate(predicate), predicate);
    await until('Boolean(window.yibiao?.technicalPlan&&document.getElementById("root")?.children.length)');
    await evaluate(`(async()=>{
      const dep=name=>import(performance.getEntriesByType('resource').find(entry=>new URL(entry.name).pathname.endsWith('/deps/'+name)).name);
      const {default:React}=await dep('react.js');
      const {default:ReactDOM}=await dep('react-dom_client.js');
      const {Provider:Tooltip}=await dep('@radix-ui_react-tooltip.js');
      const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
      const {default:Home}=await import('/src/features/technical-plan/pages/TechnicalPlanHome.tsx');
      document.getElementById('root').style.display='none';
      const el=document.createElement('div');
      el.id='generation-smoke';
      el.style.cssText='display:block;height:100vh;box-sizing:border-box;padding:24px';
      document.body.append(el);
      const root=ReactDOM.createRoot(el);
      const h=React.createElement;
      let request=0;
      window.gotoStep=(mode,viewId)=>{
        document.documentElement.dataset.uiAppearance=mode;
        localStorage.setItem('yudubid-ui-appearance',mode);
        el.className=mode==='modern'?'app-shell modern-shell':'app-shell';
        root.render(h(Providers,null,h(Tooltip,null,h(Home,{key:++request,navigationTarget:{projectId:'default',workflowKind:'technical-plan',requestId:request,viewId}}))));
      };
      window.read=()=>window.yibiao.technicalPlan.loadState({workflowKind:'technical-plan',projectId:'default'});
      window.findButton=(text,selector)=>Array.from(document.querySelectorAll(selector+' button')).find(b=>b.textContent.trim()===text&&b.offsetWidth&&!b.disabled);
    })()`);
    const open = async (mode, step, selector) => {
      await evaluate(`gotoStep('${mode}','${step}')`);
      await delay(250);
      await until(`!!document.querySelector('${selector}')`);
    };
    const click = async (label, selector = '#generation-smoke') => {
      const target = 'window.findButton(' + JSON.stringify(label) + ',' + JSON.stringify(selector) + ')';
      await until('!!' + target);
      await evaluate(target + '.click()');
      await delay(120);
    };
    const dialog = (label) => click(label, '.app-action-dialog-card');
    try {
      for (const mode of ['modern', 'classic']) {
        const modern = mode === 'modern';
        await open(mode, 'global-facts', modern ? '.modern-facts-add' : '.global-facts-list');
        for (const theme of ['classic', 'aurora', 'dark']) {
          await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
          await click(modern ? '＋ 新增事实大项' : '新增大项');
          assert.equal(await evaluate('document.querySelector(\'input[placeholder="例如，项目团队"]\').value'), '');
          assert.equal(await evaluate('read().then(p=>p.globalFacts.length)'), 1);
          await click('取消新增');
          assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
        }
        console.log('通过', mode, '三主题空白新增与取消');
        await open(mode, 'content-edit', modern ? '.modern-content-editor' : '.content-reader-head');
        if (modern) await click('章节详情 · 参考 1 条');
        else await evaluate('document.querySelector("details.chapter-inline-details").open=true');
        await until('document.getElementById("generation-smoke").innerText.includes("施工资料.docx")');
        await click('结束任务');
        await dialog(modern ? '取消' : '结束并保留正文');
      }
      await until('read().then(s=>s.contentGenerationTask.status==="stopped")');
      console.log('通过 两种布局查看资料、暂停后结束');
      for (const mode of ['modern', 'classic']) {
        const modern = mode === 'modern';
        await open(mode, 'bid-analysis', modern ? '.modern-bid-analysis-run' : '.bid-analysis-workspace');
        await click(modern ? '重新解析全部' : '重新解析');
        await dialog('开始重新解析');
        await until('!!findButton("应用新解析","#generation-smoke")');
        await click('应用新解析');
        await dialog('取消');
        await click('保留原稿');
        await dialog('放弃本次结果');
        assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
        console.log('通过', mode, '解析核对和保留原稿');
      }
      await open('modern', 'content-edit', '.modern-content-editor');
      await click('继续生成正文');
      await dialog('重新选择');
      await until('!!findButton("移除失效资料","#generation-smoke")');
      console.log('通过 缺失资料提醒与跳转');
      await click('写作策略');
      await evaluate(
        '(()=>{const field=document.querySelector("#generation-smoke input[value=placeholder]");field.focus();field.click()})()',
      );
      await delay(100);
      await evaluate('document.querySelector("#generation-smoke input[value=placeholder]").blur()');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("项目快照")');
      await dialog('取消');
      assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
      console.log('通过 失焦保存保护');
      await open('classic', 'content-edit', '.content-reader-head');
      await click('继续生成正文');
      await dialog('跳过并继续');
      await until('read().then(p=>p.outlineData.outline[1].content==="新售后正文。")');
      console.log('通过 确认后跳过失效资料');
    } catch (error) {
      console.error(await evaluate('document.body.innerText.slice(-800)'));
      throw error;
    }
  } finally {
    socket?.close();
    try {
      if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
    await delay(550);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
if (process.argv[2] === '--seed') seed(process.argv[3]);
else
  run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
