// 仅在隔离的 Electron 用户目录运行，模型响应和缺失文档均为测试数据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

function seed(dir, workspace) {
  const app = { getPath: () => dir, once() {} };
  const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
  const store = require('../electron/services/technicalPlanStore.cjs').createTechnicalPlanStore({
    app,
    db: database.db,
  });
  const tasks = require('../electron/services/bidAnalysisTask.cjs').getBidAnalysisTasks('key');
  const requirements = process.argv[4] === '--tender-requirements';
  store.importTenderMarkdown({ fileName: '部署项目.md', markdown: requirements
    ? '# 第一标段\n交付期限：30日\n# 第二标段\n交付期限：60日' : '# 项目\n测试资料。' + (workspace ? '\n项目经理：王五。' : '') });
  if (requirements) store.saveSelectedBidSection(store.loadTechnicalPlan().bidSections[0].id);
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
  if (requirements) {
    store.updateTechnicalPlan({
      contentGenerationTask: undefined, contentGenerationRuntime: undefined,
      outlineData: { outline: [
        { id: '1', title: '实施方案', content: '人工实施终稿。' },
        ...Array.from({ length: 36 }, (_, i) => ({
          id: String(i + 2), title: '验收指标' + (i + 1), description: '测试记录及验收报告',
          ...(i === 0 && {content: '交付期限为30日。'}),
        })),
      ] },
    });
  }
  if (workspace) {
    const library = require('../electron/services/knowledgeBaseStore.cjs').createKnowledgeBaseStore({app, db:database.db});
    const folder = library.createFolder('演示资料');
    const doc = library.createDocument({id:'demo-book',folder_id:folder.id,status:'success',file_name:'星舟服务器产品手册（测试版）.md'});
    const markdown = library.resolvePath(doc.markdown_path);
    fs.mkdirSync(path.dirname(markdown),{recursive:true});
    fs.writeFileSync(markdown, '# 星舟产品手册\nZX-600 服务器内存 64 GB。\nZX-600 服务器响应时间 0.35 秒。','utf8');
    const row = (id, children) => ({ id, title: '实施计划 ' + id, description: '写明阶段和验收标准', children });
    const outline = Array.from({ length: 11 }, (_, i) => {
      const chapter = String(i + 1);
      const children = Array.from({ length: 6 }, (_, j) => {
        const id = chapter + '.' + (j + 1);
        return row(id, [1, 2, 3].map(k => row(id + '.' + k)));
      });
      const claims = ['项目经理：张三。系统采用集中式架构。工期为30天。', '**项目经理**：李四。系统采用分布式架构。工期为45天。'];
      const writing = [
        '项目组每周收集用户反馈意见，梳理系统运行过程中发现的问题，建立整改清单并跟踪问题处理进度，向项目负责人提交书面报告。\n\n我方承诺提供优质高效的技术支持服务，确保项目顺利实施。',
        '实施团队每周采集客户反馈意见，整理系统运转过程中识别的问题，构建整改清单并追踪问题处置进度，向项目负责人报送书面报告。\n\n我们将高度重视本项目，全力以赴，为项目建设保驾护航。',
      ];
      const evidence = i === 2 ? '我方持有星舟运维资质。\n\n我方承建了云帆档案平台项目。\n\n我方提供的 ZX-600 服务器内存为 128 GB。\n\n我方提供的 ZX-600 服务器响应时间为 350 毫秒。' : '';
      return { ...row(chapter, children), content: ['人工实施终稿。'.repeat(650),claims[i],writing[i],evidence].filter(Boolean).join('\n\n') };
    });
    if (process.argv[4]==='--convert') outline[0].content='设计、开发、验收分阶段核对成果。智慧园区技术架构由应用层、平台层和感知层组成。应用层提供运营驾驶舱、能耗分析、设备告警，平台层提供数据中台、消息总线、设备管理，感知层包含智能电表、摄像头、传感器。标准规范与安全保障贯穿各层。\n\n未选中的保密段落。';
    store.updateTechnicalPlan({
      step: 'content-edit', outlineData: { outline }, referenceKnowledgeDocumentIds: ['lost',doc.id],
      contentGenerationTask: { task_id: 'interrupted', type: 'content-generation', progress: 75, status: 'error', logs: [],
        stats: { meter: { reported: 3, requests:3, tokens:753715, elapsedMs:3540000, input:501000, inputReported:3,
          output:252715, outputReported:3, cached:8192, cacheReported:2, firstTextMs:2500, firstTextSamples:2, queueMs:900, queueSamples:3 } } },
    });
  }
  if (process.argv[4] === '--content-retry') {
    const outline = Array.from({ length:14 }, (_, i) => ({ id:String(i+1),
      title:i === 4 ? '网络通信及安全设备之间的连接关系和部署约束'.repeat(3) : '实施计划 ' + (i+1),
      content:'设计、开发和验收阶段分别核对成果。'.repeat(20) }));
    store.updateTechnicalPlan({
      step:'content-edit', outlineData:{outline}, referenceKnowledgeDocumentIds:[],
      contentGenerationOptions:{useSvgImages:true,svgMode:'mesh',imageQuantity:20,enableConsistencyAudit:true},
      contentGenerationTask:{task_id:'mixed',type:'content-generation',status:'error',progress:100,logs:[]},
      contentGenerationSections:Object.fromEntries(outline.map(({id}) => [id, id === '1' ? {status:'success'} :
        {status:'error',error:id === '2' ? '正文生成中断' : 'SVG 配图失败：拓扑连接缺少正文依据'}])),
    });
  }
  if (process.argv[4] === '--changed-content') {
    store.updateTechnicalPlan({
      step:'content-edit', contentGenerationTask:undefined, contentGenerationRuntime:undefined,
      referenceKnowledgeDocumentIds:[], contentGenerationSections:{},
      globalFacts:[{id:'f',title:'地点',content:'上海'}],
      outlineData:{outline:[
        {id:'1',title:'施工安排',content:'项目总工期为30天。'},
        {id:'2',title:'验收安排',content:'项目总工期为45天。'},
      ]},
    });
  }
  if (process.argv[4] === '--outline-planning') require('./verify-outline-planning-desktop.cjs').seed(store);
  if (process.argv[4] === '--bid-book') require('./verify-bid-book-desktop.cjs').seed(store);
  if (process.argv[4] === '--bid-finishing') require('./verify-bid-finishing-desktop.cjs').seed(store);
  if (process.argv[4] === '--schedule-totals') require('./verify-schedule-totals-desktop.cjs').seed(store);
  if (process.argv[4] === '--form-integrity') require('./verify-form-integrity-desktop.cjs').seed(store);
  database.close();
}

// 实际加载应用外框。仅挂载工作台会漏掉侧栏、项目栏和底部工具条对可用空间的影响。
async function verifyWorkspace({ send, evaluate, until, origin }) {
  const scope = '{workflowKind:"technical-plan",projectId:"default"}';
  async function open(mode, step, selector, theme = 'dark') {
    const key = mode + '-' + step;
    await evaluate(`(async () => {
      localStorage.setItem('yudubid-modern-welcome-v2', 'seen');
      localStorage.setItem('yudubid-ui-appearance', '${mode}');
      localStorage.setItem('${mode === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}', '${theme}');
      await window.yibiao.technicalPlan.updateStep({...${scope},step:'${step}'});
    })()`);
    await send('Page.navigate', { url: origin + '/?section=technical-plan&test=' + key });
    await until(`location.search.includes('${key}') && !!document.querySelector('.project-open-name,.yb-project-list-name button')`);
    await evaluate('document.querySelector(".project-open-name,.yb-project-list-name button").click()');
    await until(`!!document.querySelector('${selector}')`);
    await delay(400);
  }
  const click = async (selector, text) => {
    const target = text
      ? `[...document.querySelectorAll('${selector}')].find(b=>b.innerText.trim()==='${text}'&&!b.disabled)`
      : `document.querySelector('${selector}')`;
    await until('!!' + target);
    await evaluate(target + '.click()');
    await delay(150);
  };
  const scroll = async (selector) => {
    assert.equal(await evaluate(`(() => {
      const el=document.querySelector('${selector}');
      const box=el.getBoundingClientRect();
      const hit=document.elementFromPoint(box.left+box.width/2,box.bottom-8);
      el.scrollTop=el.scrollHeight;
      const ok=el.scrollTop>0 && el.clientHeight>90 && el.contains(hit) && /auto|scroll/.test(getComputedStyle(el).overflowY);
      el.scrollTop=0;
      return ok;
    })()`), true, selector + ' 滚动区被挤压或遮挡');
  };
  if (process.argv[2] === '--changed-content') {
    const preview = `window.yibiao.tasks.reviewChangedContent({...${scope},action:'preview'}).then(p=>p.count)`;
    const state = `window.yibiao.technicalPlan.loadState(${scope})`;
    const showPreview = async () => {
      await click('.plan-tools-trigger');
      await click('.plan-tools-menu strong','AI 复核变更章节');
      await until('!!document.querySelector(".app-action-dialog-card")');
    };
    for (const mode of ['classic','modern']) {
      const first = mode === 'classic';
      if (!first) await evaluate(`window.yibiao.technicalPlan.saveChapterContent({...${scope},nodeId:'2',content:'项目总工期为50天。'})`);
      await open(mode,'content-edit','.plan-tools-trigger');
      await showPreview();
      const detail = await evaluate('document.querySelector(".app-action-dialog-card").innerText');
      assert(detail.includes('沿用 ' + (first ? 0 : 1) + ' 节') && detail.includes('将 ' + (first ? 2 : 1) + ' 节正文'),detail);
      await click('.app-action-dialog-card button','取消');
      assert.equal(await evaluate(preview),first ? 2 : 1);
      await showPreview();
      await click('.app-action-dialog-card button','开始复核');
      await until(`${state}.then(p=>p.consistencyTask?.status==='success')`);
      assert.equal(await evaluate(preview),0);
      assert.equal(await evaluate(`${state}.then(p=>p.outlineData.outline[1].content)`),first ? '项目总工期为45天。' : '项目总工期为50天。');
      await click('.plan-tools-trigger');
      await click('.plan-tools-menu strong','综合质量报告');
      await click('.quality-sections button:nth-child(5)');
      await until('document.querySelector(".quality-dialog")?.innerText.includes("工期存在不同表述")');
      const report = await evaluate('document.querySelector(".quality-dialog").innerText');
      assert(report.includes('审计通过 2/2 节') && report.includes(first ? '45天' : '50天') && report.includes('30天'),report);
      console.log(mode + ' 复核预览、取消、只读复核和跨章对照通过');
    }
    return;
  }
  if (process.argv[2] === '--outline-planning') return require('./verify-outline-planning-desktop.cjs').verify({open,click,evaluate,until,send,scope});
  if (process.argv[2] === '--bid-book') return require('./verify-bid-book-desktop.cjs').verify({open,click,evaluate,until,send,scope});
  if (process.argv[2] === '--bid-finishing') return require('./verify-bid-finishing-desktop.cjs').verify({open,click,evaluate,until,send,scope});
  if (process.argv[2] === '--schedule-totals') return require('./verify-schedule-totals-desktop.cjs').verify({open,click,evaluate,until,send,scope});
  if (process.argv[2] === '--form-integrity') return require('./verify-form-integrity-desktop.cjs').verify({open,click,evaluate,until,send,scope});
  if (process.argv[2] === '--chapters') {
    const doubleClick = async selector => {
      const point = await evaluate(`(() => {
        const rect = document.querySelector('${selector}').getBoundingClientRect();
        return {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2};
      })()`);
      for (const clickCount of [1, 2]) {
        for (const type of ['mousePressed','mouseReleased']) {
          await send('Input.dispatchMouseEvent', { type, ...point, button:'left', clickCount });
        }
      }
      await delay(400);
    };
    const title = '.chapter-tree-title';
    const child = 'Array.from(document.querySelectorAll(".chapter-tree-number")).some(el=>el.textContent==="1.1")';
    await open('modern','content-edit',title);
    assert.equal(await evaluate(child),false);
    await doubleClick(title);
    await until(child);
    await doubleClick(title);
    await until('!' + child);
    await click('.ant-tree-switcher');
    await until(child);
    const nested = '.ant-tree-treenode:nth-child(2) .chapter-tree-title';
    const leaf = 'Array.from(document.querySelectorAll(".chapter-tree-number")).some(el=>el.textContent==="1.1.1")';
    await delay(400);
    await doubleClick(nested);
    await until(leaf);
    await doubleClick(nested);
    await until('!' + leaf);
    await click('.chapter-navigation-search input');
    await send('Input.insertText',{text:'1.1.1'});
    await until(child);
    await doubleClick(title);
    await until('!' + child);
    await doubleClick(title);
    await until(child);
    const classic = '.content-outline-item strong';
    await open('classic','content-edit',classic,'light');
    const classicChild = `!!document.querySelector('.content-outline-item strong[title^="1.1 "]')`;
    await doubleClick(classic);
    await until('!(' + classicChild + ')');
    await doubleClick(classic);
    await until(classicChild);
    console.log('章节标题双击、箭头、筛选结果、经典界面通过');
    return;
  }
  if (process.argv[2] === '--convert') {
    const read = 'window.yibiao.technicalPlan.loadState('+scope+').then(p=>p.outlineData.outline[0].content)';
    const enter = ()=>click('button','配图与版本');
    const selectFormat = async value=>{
      await evaluate(`(()=>{const el=document.querySelector('[aria-label=绘制格式]');el.value='${value}';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await delay(120);
    };
    const choose = async (name,kind)=>{
      await click('.figure-redraw-settings .figure-kind-trigger');
      await evaluate('document.querySelector(".figure-kind-dialog input").focus()');
      await send('Input.insertText',{text:name});
      await click('.figure-kind-results button[value='+kind+']');
    };
    const close = async action=>{
      await click('.bid-figure-dialog .app-dialog-actions button',action);
      await until('!document.querySelector(".bid-figure-dialog")');
    };
    await open('modern','content-edit','.modern-content-document');
    const text=await evaluate(read);
    await enter();
    await choose('卡片','cards');
    await click('.figure-editor-settings button','生成配图');
    await close('保存修改');
    const svg=await evaluate(read);
    assert(svg.includes('yibiao-illustration:svg') && svg.startsWith(text));
    for (const commit of [false,true]) {
      await enter();
      await selectFormat('visio');
      await choose('架构','architecture');
      if (!commit) {
        // 仅选第一段才会返回图稿，先用全文触发模型拒绝，检查旧图与正文。
        await click('.figure-editor-settings button','重绘为 Visio');
        await until('document.body.innerText.includes("绘图依据不符")');
        assert(await evaluate('document.querySelector(".figure-editor-preview img").src.includes("/figure-") && document.querySelector(".bid-figure-dialog .app-dialog-actions .primary-action").disabled'));
        assert.equal(await evaluate(read),svg);
      }
      await click('.figure-source-trigger');
      await click('.figure-source-dialog [aria-label="第 1 段"]');
      await click('.figure-source-dialog .app-dialog-actions .primary-action');
      if (!commit && process.env.TENDER_SHOTS) {
        const shot=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(process.env.TENDER_SHOTS,'switch-format.png'),Buffer.from(shot.data,'base64'));
      }
      await click('.figure-editor-settings button','重绘为 Visio');
      await until('document.querySelector(".figure-editor-preview img")?.src.includes("/visio-")');
      assert.equal(await evaluate(read),svg);
      assert(await evaluate('document.querySelector(".figure-editor-settings").scrollWidth<=document.querySelector(".figure-editor-settings").clientWidth+1'));
      await close(commit?'保存修改':'取消');
      if (!commit) assert.equal(await evaluate(read),svg);
    }
    const vs=await evaluate(read);
    assert(vs.startsWith(text) && vs.includes('yibiao-illustration:visio') && !vs.includes('yibiao-illustration:svg'));
    await open('classic','content-edit','.content-generation-actions');
    await enter();
    await selectFormat('svg');
    await choose('卡片','cards');
    await click('.figure-editor-settings button','重绘为 SVG');
    await close('保存修改');
    const back=await evaluate(read);
    assert(back.startsWith(text) && !back.includes('yibiao-illustration:visio') && back.includes('yibiao-illustration:svg'));
    console.log('通过 已有 SVG 与 Visio 双向重绘、指定段落、预览取消、保存重开与正文保留');
    return;
  }
  if (process.argv[2] === '--overview') {
    await open('modern','content-edit','.modern-content-document');
    const read = 'window.yibiao.technicalPlan.loadState('+scope+').then(p=>{' +
      'const x=p.outlineData.outline[0]; return {title:x.title,content:x.content||"",children:x.children,' +
      'skip:!!p.contentGenerationOptions?.overviewOverrides?.[x.chapterKey||x.id]?.skip}})';
    const before = await evaluate(read);
    assert(before.content.startsWith('人工实施终稿') && !before.skip && before.children.length===6);
    await click('button','重新生成此小节');
    const selector = '.content-section-rewrite [aria-label=本节写法]';
    await until('!!document.querySelector("'+selector+'")');
    await evaluate(`(() => {
      const field=document.querySelector('${selector}');
      field.value='skip';
      field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await until('document.querySelector(".content-section-rewrite").innerText.includes("本次不调用模型")');
    await click('.content-section-rewrite button','设为空');
    await click('.app-action-dialog-card button','取消');
    assert.deepEqual(await evaluate(read),before);
    await click('.content-section-rewrite button','设为空');
    await click('.app-action-dialog-card button','确认清空');
    await until('!document.querySelector(".content-section-rewrite")');
    assert.deepEqual(await evaluate(read),{...before,content:'',skip:true});
    await open('classic','content-edit','.content-generation-actions');
    await until('document.body.innerText.includes("本节仅保留标题")');
    assert.deepEqual(await evaluate(read),{...before,content:'',skip:true});
    await click('.content-reader-actions button','编辑');
    await until('!!document.querySelector(".content-reader-panel .markdown-editor-textarea")');
    await evaluate('document.querySelector(".content-reader-panel .markdown-editor-textarea").focus()');
    await send('Input.insertText',{text:'手动补写章首说明。'});
    await click('.content-reader-actions button','保存');
    await until('!document.querySelector(".content-reader-panel .markdown-editor-textarea")');
    assert.deepEqual(await evaluate(read),{...before,content:'手动补写章首说明。'});
    console.log('通过 单节为空取消、清空、下级目录保留、跨界面重开与手动补写');
    return;
  }
  if (process.argv[2] === '--content-retry') {
    for (const [mode, theme] of [['classic','classic'],['classic','aurora'],['classic','dark'],['modern','dark']]) {
      const action = mode === 'modern' ? '.modern-content-top-actions .modern-content-primary' : '.content-generation-actions .primary-action';
      await open(mode, 'content-edit', action, theme);
      for (const [width,height] of [[960,620],[1291,882]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:false });
        await delay(300);
        const shot = async suffix => {
          if (!process.env.TENDER_SHOTS) return;
          const {data} = await send('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(path.join(process.env.TENDER_SHOTS, [mode,theme,width,suffix].join('-')+'.png'),Buffer.from(data,'base64'));
        };
        assert.equal(await evaluate('document.documentElement.dataset.uiTheme'),theme);
        const accessible = async selector => assert(await evaluate(`(() => {
          const button=document.querySelector('${selector}'), box=button.getBoundingClientRect();
          return box.left>=0 && box.top>=0 && box.right<=innerWidth && box.bottom<=innerHeight
            && button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
            && button.scrollWidth<=button.clientWidth+1;
        })()`), selector + ' 被遮挡或截断');
        await shot('entry');
        await accessible(action);
        await click(action);
        await until('document.querySelectorAll(".content-retry-row").length===12');
        await delay(210);
        await shot('figures');
        await accessible('.content-retry-dialog .primary-action');
        await accessible('.content-retry-row .figure-kind-trigger');
        await scroll('.content-retry-list');
        assert(await evaluate('document.querySelector(".content-retry-row .figure-kind-trigger").textContent.includes("要点卡片图")'));
        await click('.content-retry-row .figure-kind-trigger');
        await click('.figure-kind-browser button[value="mindmap"]');
        await until('!document.querySelector(".figure-kind-browser")');
        await click('.content-retry-modes button','重试失败正文（1）');
        assert.equal(await evaluate('document.querySelectorAll(".content-retry-row").length'),1);
        await click('.content-retry-modes button','继续完整生成');
        assert(await evaluate('document.querySelector(".content-retry-dialog .app-dialog-card-head").innerText.includes("其他章节")'));
        await click('.content-retry-modes button','重试失败配图（12）');
        await click('.content-retry-list > label input');
        assert(await evaluate('document.querySelector(".content-retry-dialog .primary-action").disabled'));
        await click('.content-retry-row input');
        const submit = mode === 'modern' && width === 1291;
        await click('.content-retry-dialog .app-dialog-actions button',submit ? '确认补图（1 节）' : '取消');
        await until('!document.querySelector(".content-retry-dialog")');
        const read = `window.yibiao.technicalPlan.loadState(${scope})`;
        if (submit) {
          await until(read + '.then(s=>s.contentGenerationTask?.stats?.content?.retry_completed===1 && s.contentGenerationTask.status==="error")');
          const changed = await evaluate(read + '.then(s=>s.outlineData.outline.filter(i=>i.content.includes("yibiao-illustration:svg")).map(i=>i.id))');
          if (changed.length !== 1 || changed[0] !== '3') {
            console.error('单节配图重试未按预期写入', await evaluate(read + `.then(s=>({
              error:s.contentGenerationSections?.['3']?.error,
              stats:s.contentGenerationTask?.stats?.content,
              logs:s.contentGenerationTask?.logs?.slice(-6)
            }))`));
          }
          assert.deepEqual(changed,['3']);
        } else assert.equal(await evaluate(read + '.then(s=>s.contentGenerationTask.task_id)'),'mixed');
        console.log('通过 失败重试弹窗',mode,theme,width,submit ? '单节配图写入' : '取消未写入');
      }
    }
    return;
  }
  async function verifyOverviewSettings(mode, width) {
    if (mode === 'modern') await click('button','生成配置');
    else await click('button[aria-label=打开正文生成配置]');
    assert(await evaluate('!document.querySelector(".chapter-model-settings,[aria-label=本节正文模型]")'));
    await click('.overview-settings summary');
    const selector = '.overview-settings [aria-label=本节写法]';
    const set = value => evaluate(`(() => {
      const field=document.querySelector('${selector}');
      field.value='${value}';
      field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    assert.equal(await evaluate('document.querySelector("[aria-label=选择概述章节]").options.length'),77);
    assert.equal(await evaluate('document.querySelector(".overview-settings [aria-label=本节写法]").value'), width===1100 ? 'overview' : 'skip');
    if (width===1100) {
      await click('.overview-settings button','全部设为空');
      await until('document.querySelector(".overview-settings summary").innerText.includes("77 节为空")');
      await click('.overview-settings button','取消全部留空');
      await set('skip');
      const readOptions = 'window.yibiao.technicalPlan.loadState('+scope+').then(p=>JSON.stringify(p.contentGenerationOptions))';
      const before = await evaluate(readOptions);
      await click('.content-generation-config-card .content-regenerate-actions .primary-action');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("清空并生成")');
      await click('.app-action-dialog-card button','取消');
      await until('!document.querySelector(".app-action-dialog-card")');
      assert.equal(await evaluate(readOptions),before,mode+' 取消清空不应保存草稿设置');
      await evaluate('document.querySelector(".content-generation-config-list").scrollTop=0');
      await delay(200);
    }
    await until('document.querySelector(".overview-settings summary").innerText.includes("1 节为空") && !document.querySelector(".overview-settings input")');
    assert(await evaluate(`(() => {
      const card=document.querySelector('.content-generation-config-card');
      const fields=[...card.querySelectorAll('.overview-settings select,.overview-settings button,.content-regenerate-actions button')];
      return fields.length>=5 && card.scrollWidth<=card.clientWidth+1 && fields.every(el=>{
        const r=el.getBoundingClientRect();
        return r.width>40 && r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      });
    })()`),mode+' 概述设置或操作按钮被遮挡');
    if (process.env.TENDER_SHOTS && width===1100) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.TENDER_SHOTS,'overview-'+mode+'.png'), Buffer.from(data,'base64'));
    }
    await scroll('.content-generation-config-list');
    if (width===1512) await set('overview');
    await click('.content-generation-config-card button','保存配置');
    await until('!document.querySelector(".content-generation-config-card")');
  }
  async function verifyQuality(mode, compact = false) {
    await click('.plan-tools-trigger');
    await click('.plan-tools-menu strong', '综合质量报告');
    await click('.quality-sections button:nth-child(5)');
    await until('document.querySelectorAll(".quality-comparison .quality-place").length === 2');
    assert.equal(await evaluate('document.querySelector(".quality-reference").innerText.includes("部署项目.md")'), true);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".quality-value"), el=>el.innerText)'), ['王五','张三','李四']);
    const sizes = compact ? [[760, 600, 'dark']] : [[1512, 884, 'dark'], [760, 600, 'classic'], [1100, 720, 'aurora']];
    for (const [width, height, theme] of sizes) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
      await delay(300);
      if (process.env.TENDER_SHOTS && !compact) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(process.env.TENDER_SHOTS, `quality-${mode}-${width}.png`), Buffer.from(data, 'base64'));
      }
      const failures = await evaluate(`(() => {
        const dialog=document.querySelector('.quality-dialog'), r=dialog.getBoundingClientRect();
        const errors=[];
        const reader=document.querySelector('.modern-content-editor-body');
        if (reader && (reader.clientHeight<90 || reader.clientWidth<320)) errors.push('切换分栏后正文不可读');
        if (innerWidth <= 860) {
          const items=Array.from(document.querySelectorAll('.sidebar-nav .nav-item'), el=>el.getBoundingClientRect());
          if (items.some((rect,i)=>i && rect.left < items[i-1].right)) errors.push('窄窗导航图标重叠');
        }
        if (r.left<0 || r.right>innerWidth || r.top<0 || r.bottom>innerHeight) errors.push('弹窗越界');
        for (const el of dialog.querySelectorAll('.quality-workspace,.quality-detail,.quality-place,.quality-reference,.quality-filter')) {
          if (el.scrollWidth>el.clientWidth+1) errors.push(el.className+' 横向溢出');
        }
        for (const el of dialog.querySelectorAll('.app-dialog-actions button, .quality-sections button')) {
          const b=el.getBoundingClientRect();
          if (!el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))) errors.push(el.innerText+' 被遮挡');
        }
        return errors;
      })()`);
      assert.deepEqual(failures, [], mode + ' ' + width + ' ' + failures);
      if (width === 760) await scroll('.quality-detail');
    }
    await evaluate('document.querySelector(".quality-filter input").focus()');
    await send('Input.insertText', { text: '部署项目.md' });
    await until('document.querySelectorAll(".quality-items button").length === 1');
    const point = await evaluate(`(() => {
      const card=document.querySelectorAll(".quality-place")[${compact ? 0 : 1}];
      card.scrollIntoView({block:'nearest'});
      const box=card.getBoundingClientRect();
      const x=box.left+box.width/2, y=box.top+box.height/2;
      return card.contains(document.elementFromPoint(x,y)) && {x,y};
    })()`);
    assert(point, '章节跳转按钮不可点击');
    for (const type of ['mousePressed','mouseReleased']) {
      await send('Input.dispatchMouseEvent', {type, button:'left', clickCount:1, ...point});
    }
    await until('CSS.highlights.has("bid-quality") && !document.querySelector(".quality-dialog")');
    await delay(300);
    const target = await evaluate(`(() => {
      const range=Array.from(CSS.highlights.get("bid-quality"))[0];
      const box=range.getBoundingClientRect();
      const reader=document.querySelector('.modern-content-editor-body,.content-generation-output');
      const hit=document.elementFromPoint(box.left+box.width/2, box.top+box.height/2);
      return { text:range.toString(), top:box.top, bottom:box.bottom, visible:reader.contains(hit) };
    })()`);
    if (process.env.TENDER_SHOTS) {
      const {data}=await send('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(process.env.TENDER_SHOTS, 'jump-'+mode+(compact?'-compact':'')+'.png'),Buffer.from(data, 'base64'));
    }
    assert(target.text.includes(compact ? '张三' : '李四') && target.visible, mode + ' 核查正文跳转高亮 ' + JSON.stringify(target));
    await send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 884, deviceScaleFactor: 1, mobile: false });
    console.log('通过', mode, compact ? '窄窗返回原章' : '质量报告双向对照、来源筛选、小窗滚动和章节高亮');
  }
  for (const mode of ['modern', 'classic']) {
    const modern = mode === 'modern';
    const actionBar = modern ? '.modern-document-source .tender-files-actions' : '.analysis-import-card .analysis-actions';
    await open(mode, 'document-analysis', actionBar);
    for (const [width, height] of [[960,620], [1512,884]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await delay(300);
      const actions = await evaluate(`(() => {
        const buttons = [...document.querySelectorAll('${actionBar} button')];
        return buttons.map(button => {
          const r = button.getBoundingClientRect();
          return { name:button.innerText.trim(), top:r.top, visible:button.scrollWidth<=button.clientWidth+1 &&
            button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) };
        });
      })()`);
      assert.deepEqual(actions.map(b => b.name), ['替换文件','添加或管理文件']);
      assert(actions.every(b => b.visible && b.top === actions[0].top), mode+' '+width+' '+JSON.stringify(actions));
      if (process.env.TENDER_SHOTS) {
        const {data}=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(process.env.TENDER_SHOTS, 'import-'+mode+'-'+width+'.png'),Buffer.from(data,'base64'));
      }
    }
    await click(actionBar+' button', '添加或管理文件');
    await until('document.querySelector(".tender-files-preview")?.innerText.includes("测试资料")');
    await click('.tender-files-dialog button', '取消');
    await until('!document.querySelector(".tender-files-dialog")');
    console.log('通过', mode, '完整窗口导入栏、预览与管理弹窗');
    for (const [width, height] of [[1100,720], [1512,884]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      if (width === 1100) await open(mode, 'content-edit', '.plan-tools-trigger');
      await delay(350);
      const metrics = await evaluate(`['meter-tokens','meter-elapsed','meter-completed','meter-total','meter-words'].map(name => {
        const el = document.querySelector('.'+name);
        if (!el) return null;
        const value = getComputedStyle(el);
        const parent = getComputedStyle(el.parentElement);
        return { color:value.color, colorOnly:value.fontSize === parent.fontSize && value.fontWeight === parent.fontWeight };
      })`);
      const usage = await evaluate('document.querySelector(".bid-task-meter").title');
      assert(usage.includes('输入 501,000') && usage.includes('缓存命中 ≥ 8,192') && usage.includes('平均首段等待 1.25 秒'),usage);
      assert(usage.includes('平均本地排队 0.30 秒'),usage);
      assert(metrics.every(item => item?.colorOnly), mode+' 正文统计应保留原字号和字重 '+JSON.stringify(metrics));
      assert.equal(new Set(metrics.map(item => item.color)).size, metrics.length, mode+' 正文统计各项应分色显示');
      await scroll(modern ? '.modern-content-editor-body' : '.content-generation-output');
      if (!modern) await scroll('.content-outline-list');
      await verifyOverviewSettings(mode,width);
      await click('.plan-tools-trigger');
      await until('document.querySelectorAll(".plan-tools-menu button").length>=5');
      assert.equal(await evaluate(`(() => {
        const menu=document.querySelector('.plan-tools-menu');
        const r=menu.getBoundingClientRect();
        return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight && menu.innerText.includes('全文调整');
      })()`), true, '菜单超出窗口或缺少入口');
      await click('.plan-tools-trigger');
    }
    await verifyQuality(mode);
    await verifyQuality(mode, true);
    await require('./verify-quality-rewrite-desktop.cjs')({ send, evaluate, until, delay, click, scroll, mode, scope });
    await open(mode, 'outline-generation', '.outline-count-summary');
    const count = n => `document.querySelector(".outline-count-summary").innerText.includes('共 ${n} 节')`;
    const checkCounts = async (expected) => {
      const values = await evaluate(`Array.from(document.querySelectorAll('.outline-count-summary b,.outline-count-detail b'), el => {
        const number = getComputedStyle(el);
        const label = getComputedStyle(el.parentElement);
        return {
          value: Number(el.textContent),
          colorOnly: number.color !== label.color && number.fontSize === label.fontSize && number.fontWeight === label.fontWeight,
        };
      })`);
      assert.deepEqual(values.map(item => item.value), expected);
      assert(values.every(item => item.colorOnly), '节数仅用颜色强调，字号和字重应与说明文字一致');
    };
    await until(count(275));
    await checkCounts([275, 11, 6, 24]);
    await scroll(modern ? '.modern-outline-tree-body' : '.outline-tree-list');
    await click('[data-outline-id="1.2"]');
    await checkCounts([275, 11, 3, 3]);
    await click('.outline-detail-actions button,.modern-outline-detail-body button', '删除');
    await click('.app-action-dialog-card button', '删除目录项');
    await until(count(271));
    await checkCounts([271, 11, 5, 20]);
    await click('.outline-undo');
    await until(count(275));
    await checkCounts([275, 11, 3, 3]);
    assert.equal(await evaluate('!!document.querySelector(".outline-undo")'), false);
    assert.equal(await evaluate(`window.yibiao.technicalPlan.loadState(${scope}).then(p=>p.outlineData.outline[0].content.startsWith("人工实施终稿"))`), true);
    console.log('通过', mode, '完整窗口滚动、正文工具、275 节目录单步撤销及正文恢复');
  }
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
  if (process.argv[2] === '--bid-storage') require('./verify-bid-storage-desktop.cjs').seedFiles(root);
  const fixture = spawnSync(require('electron'), [__filename, '--seed', root, process.argv[2] || ''], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  assert.equal(fixture.status, 0);
  const finishing = process.argv[2]==='--bid-finishing';
  const sample = path.join(root, finishing ? '报价明细.docx' : '扩写技术要求.md');
  if (finishing) fs.writeFileSync(sample,await require('./verify-bid-finishing-desktop.cjs').template());
  else fs.writeFileSync(sample, '技术要求包含三个月交付。', 'utf8');
  const reviewRequirements = process.argv[2]==='--tender-requirements';
  if (reviewRequirements) fs.writeFileSync(sample, '# 第一标段\n交付期限：30日\n# 第二标段\n交付期限：60日', 'utf8');
  const filesTest = process.argv[2] === '--tender-files';
  const workbook = path.join(root, '拖入采购清单.xlsx');
  if (filesTest) {
    const xlsx = require('xlsx');
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['设备', '数量'], ['测试终端', 3]]), '设备清单');
    xlsx.writeFile(book, workbook);
  }
  const trace = path.join(root, 'tender-ipc.log');
  const nextPick = path.join(root, 'tender-picker.txt');
  const pendingFile = path.join(root, '待启用附件.md');
  if (reviewRequirements) fs.writeFileSync(pendingFile, '补充服务：提供驻场技术支持', 'utf8');
  const attachments = reviewRequirements ? require('./tenderRequirementDesktop.cjs').samples(root)
    : Array.from({length:12},(_,i)=>path.join(root, i ? `第${i}标段采购清单.md` : '技术规范书与信息系统建设服务项目实施及验收要求（修订版）.md'));
  if (filesTest) attachments.forEach((file,i)=>fs.writeFileSync(file,
    '# 交付与验收要求 '+i+'\n\n| 材料 | 要求 |\n| --- | --- |\n| 交付清单 | 逐项核对 |\n\n'+
    ('应按标段提供验收记录、测试报告及交付清单。\n\n').repeat(90),'utf8'));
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
          if (${process.argv[2] === '--bid-finishing'}) {
            let saveCount = 0;
            value.dialog.showSaveDialog = async () => ({canceled:false,filePath:require('node:path').join(${JSON.stringify(root)},'核对正文'+(++saveCount)+'.docx')});
          }
          if (${process.argv[2] === '--bid-storage'}) value.shell.trashItem = async file => {
            const path = require('node:path');
            if (path.dirname(file) !== ${JSON.stringify(root)}) throw Error('非隔离目录');
            require('node:fs').renameSync(file,path.join(path.dirname(file),'模拟回收站-'+path.basename(file)));
          };
          if (${filesTest || process.argv[2] === '--bid-ui'}) {
            const handle = value.ipcMain.handle.bind(value.ipcMain);
            value.ipcMain.handle = (channel, handler) => {
              if (${process.argv[2] === '--bid-ui'}) {
                if (channel !== 'bid-opportunity:update-decision-workflow') return handle(channel, handler);
                return handle(channel, async (...args) => {
                  const saved = await handler(...args);
                  await new Promise(resolve => setTimeout(resolve, 850));
                  return saved;
                });
              }
              if (channel !== 'technical-plan:tender-files') return handle(channel, handler);
              return handle(channel, async (event, payload) => {
                const log = status => require('node:fs').appendFileSync(${JSON.stringify(trace)}, payload.action + ' ' + status + '\\n', 'utf8');
                try {
                  const result = await handler(event, payload);
                  log('ok');
                  return result;
                } catch (error) {
                  log(error.message);
                  throw error;
                }
              });
            };
          }
          value.dialog.showOpenDialog = async options => {
            const multi = options?.properties?.includes('multiSelections');
            const fs = require('node:fs'), nextPick = ${JSON.stringify(nextPick)};
            if (${filesTest || reviewRequirements} && fs.existsSync(nextPick)) {
              if (!multi) throw Error('首次导入与追加都应启用多选');
              const choice = fs.readFileSync(nextPick, 'utf8');
              fs.unlinkSync(nextPick);
              if (choice === 'cancel') return { canceled: true, filePaths: [] };
              if (choice === 'pending') return { canceled: false, filePaths: [${JSON.stringify(pendingFile)}] };
              if (choice === 'single') return { canceled: false, filePaths: [${JSON.stringify(sample)}] };
            }
            return { canceled: false, filePaths: ${reviewRequirements || filesTest} && multi
              ? ${JSON.stringify(attachments)} : [${JSON.stringify(sample)}] };
          };
        }
        if (name.endsWith('/aiService.cjs') && value.createAiService) return {...value,createAiService:options=>({
          ...value.createAiService(options),
          withTextConfig(){return {chat:this.chat,collectJsonResponse:this.collectJsonResponse};},
          chat:async req=>req.logTitle.startsWith('招标解析')?'新解析内容':'新售后正文。',
          collectJsonResponse:async req=>{
            if(${process.argv[2] === '--changed-content'} && req.logTitle.startsWith('一致性审计-')) {
              await new Promise(resolve=>setTimeout(resolve,400));
              return req.normalizer({conflicts:[]});
            }
            if(${process.argv[2] === '--outline-planning'}) return require(${JSON.stringify(require.resolve('./verify-outline-planning-desktop.cjs'))}).respond(req);
            if(${process.argv[2] === '--bid-book'}) return require(${JSON.stringify(require.resolve('./verify-bid-book-desktop.cjs'))}).respond(req);
            if(${process.argv[2] === '--convert'} && req.logTitle==='Visio 配图') {
              const prompt=JSON.stringify(req.messages);
              if (!prompt.includes('感知层') || prompt.includes('未选中的保密段落')) throw Error('绘图依据不符');
              return ${JSON.stringify(require('../src/shared/utils/visioCatalog.mjs').visioExample('architecture'))};
            }
            if(${['--convert','--content-retry'].includes(process.argv[2])} && req.logTitle==='配图正文复核') {
              const review = req.normalizer({issues:[]});
              req.validator(review);
              return review;
            }
            if(${['--convert','--content-retry'].includes(process.argv[2])} && req.logTitle==='SVG 配图') return {
              title:'阶段成果',items:['设计','开发','验收'].map(label => ({label,detail:'核对成果'})),
            };
            if(req.logTitle==='移除附件正文复核'){
              const {changes,passages}=JSON.parse(req.messages[1].content);
              const clause=changes.find(c=>c.title==='交付期限');
              const quote='合同生效后45日内完成供货。';
              const part=passages.find(p=>p.text.includes(quote));
              if(!clause || !part) return {findings:[]};
              await new Promise(resolve=>setTimeout(resolve,1900));
              return {findings:[{passage:part.id,change:clause.id,quote,
                reason:'本句按补遗承诺在合同生效后 45 日内供货。',advice:'请核对主文件的 30 日要求和起算时间。'}]};
            }
            if(req.logTitle==='章节质量重写'){
              const {review,passages,instruction}=JSON.parse(req.messages[1].content);
              if(review.issues[0]?.writing?.kind==='near') {
                if(passages.length!==1||passages[0].chapter!=='1'||!passages[0].text.startsWith('项目组每周')) throw Error('复核段落不符');
                return {edits:[{id:1,before:'梳理系统运行过程中发现的问题',after:'梳理运行问题',reason:'精简与另一节重复的背景，保留清单与报告要求。'}]};
              }
              if(review.issues.length!==1||passages.some(p=>p.chapter!=='1')||!instruction.includes('按招标文件')) throw Error('复核范围不符');
              const p=passages.find(p=>p.text.includes('项目经理：张三'));
              return {edits:p?[{id:p.id,before:'项目经理：张三',after:'项目经理：王五',reason:'依据招标文件统一项目经理。'}]:[]};
            }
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
        // 睡眠恢复后调试连接可能已断开，不能让未完成的断言以退出码 0 结束。
        const cleanup = () => {
          clearTimeout(timer);
          socket.removeEventListener('message', listener);
          socket.removeEventListener('close', closed);
        };
        const closed = () => {
          cleanup();
          reject(Error('测试窗口连接中断，未完成 ' + method));
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(Error('等待测试窗口响应超时 ' + method));
        }, 45000);
        const listener = (event) => {
          const v = JSON.parse(event.data);
          if (v.id !== id) return;
          cleanup();
          if (v.error || v.result?.exceptionDetails) reject(Error(JSON.stringify(v)));
          else resolve(v.result);
        };
        if (socket.readyState !== WebSocket.OPEN) return closed();
        socket.addEventListener('message', listener);
        socket.addEventListener('close', closed);
        socket.send(JSON.stringify({ id, method, params }));
      });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evaluate = async (expression) =>
      (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const until = (predicate) => wait(() => evaluate(predicate), predicate);
    await until('Boolean(window.yibiao?.technicalPlan&&document.getElementById("root")?.children.length)');
    if (process.argv[2] === '--bid-ui') return await require('./verify-bid-ui.cjs')({ send, evaluate, until, origin, delay });
    if (process.argv[2] === '--bid-storage') return await require('./verify-bid-storage-desktop.cjs').verify({send,evaluate,until,origin,delay,root});
    if (process.argv[2] === '--compact-menu') return await require('./verify-compact-menu.cjs')({send,evaluate,until,origin,delay});
    if (['--workspace','--overview','--convert','--content-retry','--chapters','--bid-finishing','--bid-book','--form-integrity','--schedule-totals','--outline-planning','--changed-content'].includes(process.argv[2])) return await verifyWorkspace({ send, evaluate, until, origin });
    await evaluate(`(async()=>{
      const dep=name=>import(performance.getEntriesByType('resource').find(entry=>new URL(entry.name).pathname.endsWith('/deps/'+name)).name);
      const {default:React}=await dep('react.js');
      const {default:ReactDOM}=await dep('react-dom_client.js');
      const {Provider:Tooltip}=await dep('@radix-ui_react-tooltip.js');
      const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
      const {default:Home}=await import('/src/features/technical-plan/pages/TechnicalPlanHome.tsx');
      const {default:Expansion}=await import('/src/features/technical-plan/pages/PlanExpansionPage.tsx');
      const kind='existing-plan-expansion';
      const project=await window.yibiao.technicalPlan.createProject({workflowKind:kind,projectName:'技术要求保护'});
      const expansion={workflowKind:kind,projectId:project.project.id};
      window.expansionProject=expansion;
      await window.yibiao.technicalPlan.importTenderDocument(expansion);
      document.getElementById('root').style.display='none';
      const el=document.createElement('div');
      el.id='generation-smoke';
      el.style.cssText='display:block;height:100vh;box-sizing:border-box;padding:24px';
      document.body.append(el);
      const root=ReactDOM.createRoot(el);
      const h=React.createElement;
      const render=node=>root.render(${filesTest} ? h(React.StrictMode,null,node) : node);
      let request=0;
      window.gotoStep=(mode,viewId)=>{
        document.documentElement.dataset.uiAppearance=mode;
        localStorage.setItem('yudubid-ui-appearance',mode);
        el.className=mode==='modern'?'app-shell modern-shell':'app-shell';
        if(viewId==='expansion'){
          render(h(Providers,null,h(Tooltip,null,h(Expansion,{key:++request,...expansion,projectName:'技术要求保护',onBack:()=>{}}))));
          return;
        }
        render(h(Providers,null,h(Tooltip,null,h(Home,{key:++request,navigationTarget:{projectId:window.tenderTestId || 'default',workflowKind:'technical-plan',requestId:request,viewId}}))));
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
      if (reviewRequirements) {
        await require('./tenderRequirementDesktop.cjs').verify({open,dialog,click,evaluate,send,until,delay,
          pickPending: () => fs.writeFileSync(nextPick, 'pending', 'utf8')});
        return;
      }
      if (filesTest) {
        await require('./tenderFilesDesktop.cjs')({open,dialog,click,evaluate,send,until,delay,sample,workbook,attachments,
          pick: choice => fs.writeFileSync(nextPick, choice, 'utf8'),
          readTrace: () => fs.readFileSync(trace, 'utf8')});
        return;
      }
      for (const mode of ['modern', 'classic']) {
        const modern = mode === 'modern';
        await open(mode, 'document-analysis', modern ? '.modern-document-workspace' : '.analysis-import-card');
        await click('替换文件');
        await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("项目快照")');
        await dialog('取消');
        assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
        await open(mode, 'expansion', '.plan-expansion-import-panel');
        await click('更换技术要求文件');
        await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("已扩写正文会保留")');
        await dialog('取消');
        assert(await evaluate('document.querySelector(".plan-expansion-import-panel").innerText.includes("三个月交付")'));
        console.log('通过', mode, '生成和扩写替换前确认、取消保留已有成果');
      }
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
        await open(mode, 'outline-generation', '.outline-count-summary');
        await click('新增一级目录');
        await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("全部正文")');
        await dialog('取消');
        assert.equal(await evaluate('read().then(p=>p.outlineData.outline.length)'), 2);
        assert.equal(await evaluate('read().then(p=>p.globalFacts[0].content)'), '三个月');
        console.log('通过', mode, '修改目录前提示与取消');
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
    const exited = child.exitCode === null && child.signalCode === null ? once(child, 'close') : Promise.resolve();
    try {
      if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
    // Chromium 在退出时仍可能写回 Network Persistent State。待子进程关闭再清理隔离目录。
    await Promise.race([exited, delay(4000)]);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
}
if (process.argv[2] === '--seed') seed(process.argv[3], ['--workspace','--overview','--convert','--chapters'].includes(process.argv[4]));
else
  run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
