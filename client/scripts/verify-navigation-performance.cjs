// cd client && npm run build && npm run verify:navigation-performance
// 在临时工作区遍历两个外观的真实菜单。耗时仅用于同机比较，断言验证页面可用及路由覆盖。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '切页检查-');
const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
const client = path.resolve(__dirname, '..');
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{scheme: 'yibiao-asset', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

async function walk(appearance, passes) {
  const modern = appearance === 'modern';
  const all = selector => [...document.querySelectorAll(selector)];
  const one = selector => document.querySelector(selector);
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  const root = one(modern ? '.modern-content' : '.content-shell');
  const tasks = [];
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
  observer.observe({entryTypes: ['longtask']});
  async function until(ready, name) {
    const begin = performance.now();
    while (!ready()) {
      await frame();
      if (performance.now() - begin > 5000) throw Error('未完成切换 ' + name);
    }
  }
  const report = [];
  async function visit(node, group, label, pass, isCurrent = () => node.matches('.is-active')) {
    await until(() => !node.disabled, label);
    node.scrollIntoView({block:'nearest', behavior:'instant'});
    await frame();
    const start = performance.now();
    node.click();
    let last = start, current = 0, content = 0, maxGap = 0, scroll;
    while (last - start < 4500) {
      const now = await frame();
      maxGap = Math.max(maxGap, now - last);
      last = now;
      if (!current && isCurrent()) current = now - start;
      if (current && !content && root.textContent.trim() && !root.querySelector('.section-loading-state')) content = now - start;
      if (content && scroll === undefined && now - start >= content + 60) {
        const candidates = [root, ...root.querySelectorAll('main,section,article,div,ul,aside')];
        scroll = candidates.find(el => el.clientHeight > 80 && el.scrollHeight > el.clientHeight + 4 &&
          /auto|scroll/.test(getComputedStyle(el).overflowY)) || null;
        scroll?.scrollBy({top: 250, behavior: 'instant'});
      }
      if (content && now - start >= Math.max(content + 130, 250)) break;
    }
    if (!content || root.querySelector('.yb-workspace-load-error')) throw Error('菜单切换失败 ' + group + '/' + label);
    if (scroll) scroll.scrollTo({top: 0, behavior: 'instant'});
    const blocks = tasks.filter(t => t.startTime >= start - 1).map(t => Math.round(t.duration));
    report.push({appearance,pass,group,label,current: Math.round(current),content: Math.round(content),maxGap: Math.round(maxGap),blocks,scrolled: Boolean(scroll)});
    console.log('切换',appearance,pass,group,label,Math.round(current),Math.round(content),Math.round(maxGap),blocks.join(',') || '-',scroll ? '滚动' : '-');
  }
  const rail = modern ? '.modern-rail-items button' : '.sidebar-nav .nav-group';
  for (let pass = 1; pass <= passes; pass++) {
    for (let i=1; i < all(rail).length; i++) {
      const group = all(rail)[i];
      const button = modern ? group : group.querySelector('.nav-group-trigger');
      const name = modern ? button.ariaLabel : button.innerText.replace(/\s/g,'') || button.getAttribute('data-module-id') || String(i);
      if (modern || group.classList.contains('is-folded')) button.click();
      await frame();
      const menus = () => modern ? all('.modern-navigation nav button') : [...group.querySelectorAll('[data-section-id]')];
      await until(() => menus().length > 0 && (!modern || button.classList.contains('is-active')), name);
      for (let j=0; j<menus().length; j++) {
        const item = menus()[j];
        const label = item.ariaLabel || item.querySelector('span').textContent;
        await visit(item,name,label,pass,()=>menus()[j]?.classList.contains('is-active'));
        if (name === '论文导师') {
          await until(() => one('.tt-stages')?.ariaLabel === label, label);
          for (const task of all('.tt-stage')) {
            await visit(task, '论文任务', task.textContent, pass, () => task.matches('[aria-current="page"]'));
          }
        }
      }
    }
    await visit(one(modern ? '.modern-rail-settings' : '.settings-trigger'),'设置','入口',pass);
    const tabs = modern ? '.modern-settings-index nav button' : '.settings-tab-shell [role=tab]';
    await until(() => one(tabs), '设置');
    for (const item of all(tabs)) {
      if (!item.classList.contains('is-active')) await visit(item,'设置',item.textContent.trim(),pass);
    }
    await visit(one(modern ? '.modern-rail-items button' : '[data-section-id=home]'),'工作台','首页',pass);
  }
  observer.disconnect();
  return report;
}

// 模拟有长篇成果的工作区，避免只测试空状态。记录数据本身不写入客户端配置。
async function prepareDrafts() {
  const doc = (title, count) => Array.from({length:count}, (_, i) => [
    '## ' + title + ' 第 ' + (i+1) + ' 节', '',
    '园区现场调研记录。按楼栋核查采集范围，并将异常读数、网关数量和交付方式逐项与运维人员核对。'.repeat(3), '',
    '| 位置 | 编号 | 设备 | 核验方 | 状态 |','|---|---|---|---|---|',
    ...Array.from({length:9},(_,j) => '| '+ i +' 区 | '+ j +' | 网关<br/>分项采集 | 运维人员 | 待验证 |'),
    ...(i === 16 ? ['', '```mermaid','flowchart LR','  A[表计] --> B[网关] --> C[能耗分析]','```'] : []),
    '', '### 核验方法', '', '按楼栋整理采集数据，保留问题记录。'.repeat(3), '',
  ].join('\n')).join('\n');
  const { grantApplication, presalesWorkbench } = window.yibiao;
  await grantApplication.createProject({ projectName:'长稿切换检查' });
  for (const [panel, count] of [['diagnosis',8],['topic-policy',12],['proposal',100],['review-defense',16]]) {
    await grantApplication.saveWorkspace({panel, input:{taskText:'核对调研记录', materialText:doc('参考材料', panel === 'review-defense' ? 100 : 12)}});
    const text = doc(panel, count);
    await grantApplication.saveOutput({panel, output:panel === 'review-defense' ? '```markdown\n'+text+'\n```' : text});
  }
  await presalesWorkbench.createProject({ projectName:'售前切换检查' });
  await presalesWorkbench.saveManualMaterial({ title:'分项采集',meetingNotes:doc('调研材料', 8) });
  for (const name of ['Analysis','Research','Architecture','Diagram','Presentation']) {
    await presalesWorkbench['save'+name+'Result']({ markdown:doc(name,80) });
  }
}

async function checkDrafts(kind) {
  const grant = kind === 'grant';
  const nav = grant ? '.ga-steps button' : '.modern-presales-flow nav button';
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  const one = s => document.querySelector(s);
  async function until(test, label) {
    const start = performance.now();
    while (!test()) {
      if (await frame() - start > 12000) throw Error('等待超时 ' + label);
    }
  }
  await until(() => one(nav),nav);
  const visit = async (button, reader, count) => {
    const text = button.title || button.ariaLabel || button.textContent;
    const previous = one(reader);
    const start = performance.now();
    let last = start, first = 0, gap = 0;
    button.click();
    while (last - start < 12000) {
      const now = await frame();
      gap = Math.max(gap, now-last);
      last = now;
      const panel = one(reader);
      if (!panel || panel === previous || !panel.querySelector('h2,table')) continue;
      if (!first) {
        first = now - start;
        if (count >= 80 && panel.querySelectorAll('table').length >= count) throw Error('首帧整篇排版 ' + text);
      }
      if (panel.querySelector('[aria-busy=true]')) continue;
      const tables = panel.querySelectorAll('table').length;
      if (tables < count) throw Error(text + ' 表格缺失 ' + tables);
      if (panel.querySelector('pre code.language-markdown')) throw Error('未解析整稿围栏 ' + text);
      console.log('长稿',kind,text,Math.round(first),Math.round(now-start),Math.round(gap),tables);
      return panel;
    }
    throw Error('长稿预览超时 ' + text);
  };
  const steps = grant ? [1,2,3,4,1,3,4] : [1,2,3,4,5,6,7,1,3,6];
  for (const n of steps) {
    const button = document.querySelectorAll(nav)[n-1];
    if (button.matches('.is-active, [aria-current=step]')) continue;
    if (!grant && n === 1) {
      const start = performance.now();
      button.click();
      await until(() => one('.ps-body.is-project'), '项目概况');
      console.log('长稿',kind,'项目概况',Math.round(performance.now() - start));
      continue;
    }
    const reader = grant ? '.ga-reader' : n === 2 ? '.ps-materials article' : '.ps-reader';
    const panel = await visit(button,reader,grant ? [8,12,100,16][n-1] : n === 2 ? 8 : 80);
    if (!panel.querySelector('td br')) throw Error('表格换行丢失 ' + button.textContent);
    if (grant && n === 3 || !grant && n === 6) {
      const chart = panel.querySelector('.mermaid-preview-card');
      if (!chart || chart.querySelector('img')) throw Error('离屏图表提前渲染或丢失');
      chart.scrollIntoView({block:'center',behavior:'instant'});
      await until(() => chart.querySelector('img')?.naturalWidth > 0, '图表滚动预览');
    }
  }
  // 故意在上一份长稿排完前离开，验证上一页的分批任务不会回填到当前页。
  const rapid = grant ? [3, 4, 1, 2, 3, 4] : [3, 4, 5, 6, 7, 6];
  let previous = await frame(), maxGap = 0;
  for (let round = 0; round < 3; round++) {
    for (const n of rapid) {
      const next = document.querySelectorAll(nav)[n-1];
      if (!next || next.disabled) throw Error('快速切换时阶段按钮不可用 ' + n);
      next.click();
      const started = previous;
      do {
        const now = await frame();
        maxGap = Math.max(maxGap, now-previous);
        previous = now;
      } while (previous - started < 45);
    }
  }
  const reader = grant ? '.ga-reader' : '.ps-reader';
  const lastSection = grant ? 'review-defense 第 16 节' : 'Diagram 第 80 节';
  await until(() => one(reader)?.textContent.includes(lastSection) && !one(reader).querySelector('[aria-busy=true]'), lastSection);
  if (one(reader).querySelectorAll('table').length !== (grant ? 16 : 80)) throw Error('快速切换后表格数量异常 ' + kind);
  console.log('长稿',kind,'连续切换次数 / 最大帧间隔',rapid.length * 3,Math.round(maxGap));
  if (grant) {
    one('.ga-editor-bar .ga-tool').click();
    await until(() => one('.ga-toggle'),'参考材料按钮');
    const material = await visit(one('.ga-toggle'),'.ga-material-reader',100);
    const style = selector => getComputedStyle(material.querySelector(selector));
    if (parseFloat(style('h2').fontSize) <= parseFloat(style('h3').fontSize) || !parseFloat(style('h3').marginTop)) {
      throw Error('参考材料的正文标题被弹窗样式覆盖');
    }
    one('.ga-material .app-dialog-close').click();
    await until(() => !one('.ga-material'),'关闭材料窗口');
  } else {
    await visit(one('.ps-package'),'.presales-package-preview-body',400);
    one('.presales-package-preview-head button').click();
    await until(() => !one('.presales-package-preview-body'),'关闭项目包预览');
  }
}

async function prepareTable() {
  const rows = Array.from({length:700}, (_, i) => '| 设备 '+(i+1)+' | 核查编号 | 分区采集 | 运维人员 | 待确认 |');
  rows[0] = '| 设备 1 | **首行<br/>补充** | 分区采集 | 运维人员 | <br id="unsafe"> |';
  const output = ['# 核查表', '', '[核对说明][notes]', '',
    '| 设备 | 内容 | 要求 | 责任人 | 状态 |','|---|---|---|---|---|', ...rows,
    '', '## 补充说明', '', '[notes]: #details'].join('\n');
  await window.yibiao.grantApplication.saveOutput({ panel:'diagnosis', output });
}

async function checkTable() {
  const start = performance.now();
  let first = 0, gap = 0, last = start;
  while (last-start < 12000) {
    const now = await new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
    gap = Math.max(gap,now-last);
    last = now;
    const reader = document.querySelector('.ga-reader');
    if (!reader?.querySelector('tbody tr')) continue;
    const rows = reader.querySelectorAll('tbody tr');
    if (!first) first = rows.length;
    if (reader.querySelector('[aria-busy=true]')) continue;
    if (first >= 700 || rows.length !== 700 || reader.querySelectorAll('table').length !== 1 ||
        rows[699].cells[0].textContent !== '设备 700' || reader.querySelector('a')?.getAttribute('href') !== '#details') {
      throw Error('长表格未按行显示、顺序错误或跨段链接丢失');
    }
    if (!rows[0].cells[1].querySelector('strong br') || rows[0].cells[4].querySelector('br')) {
      throw Error('单元格应支持纯换行并拒绝带属性的 HTML');
    }
    console.log('长稿 单表 首批行数 / 总行数 / 最大帧间隔',first,rows.length,Math.round(gap));
    return;
  }
  throw Error('长表格没有完成排版');
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, cb) => cb({cancel:true}));
  const win = new BrowserWindow({show: false, width: 1512, height: 882, useContentSize: true,
    webPreferences: {preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true}});
  const errors = [];
  win.webContents.on('console-message', ({level,message}) => {
    if (/^(切换|长稿) /.test(message)) console.log(message);
    if (message.includes('[markdown-preview]') || (level==='error' && !message.includes('Content Security Policy'))) errors.push(message.slice(0,180));
  });
  require('../electron/ipc/index.cjs').registerIpcHandlers({app,mainWindow:win});
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = s => win.webContents.executeJavaScript(s);
  const index = path.join(client, 'dist/index.html');
  const waitForPage = selector => js(`new Promise((resolve,reject) => {
    const selector = ${JSON.stringify(selector)};
    const timeout = setTimeout(() => { clearInterval(timer); reject(Error('页面未打开 ' + selector)); }, 9000);
    const timer = setInterval(() => {
      if (document.querySelector(selector)) { clearTimeout(timeout); clearInterval(timer); resolve(true); }
    }, 50);
  })`);
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  await js(`(${prepareDrafts.toString()})()`);
  await js(`(async () => {
    await window.yibiao.patentGeneration.createProject({name:'专利页面检查', caseName:'验证', topic:'样例', applicationType:'invention'});
    await window.yibiao.credentialLibrary.createCompany({companyName:'测试企业'});
    await window.yibiao.technicalPlan.createProject({projectName:'方案样例', workflowKind:'technical-plan'});
  })()`);
  for(const mode of ['modern','classic']) {
    await js(`localStorage.setItem('yudubid-ui-appearance', '${mode}')`);
    await win.loadFile(index);
    await waitForPage(mode === 'modern' ? '.modern-home' : '.sidebar-nav');
    const results = await js(`(${walk.toString()})('${mode}',2)`);
    const visited = pass => results.filter(item => item.pass === pass).map(item => item.group + '/' + item.label);
    assert.equal(new Set(visited(1).filter(id => id.startsWith('论文导师/'))).size, 4);
    assert.equal(new Set(visited(1).filter(id => id.startsWith('论文任务/'))).size, 10);
    assert.ok(new Set(visited(1)).size >= (mode === 'modern' ? 61 : 55), '菜单覆盖减少');
    assert.deepEqual(visited(1), visited(2), '两轮菜单不一致');
    console.log('核验',mode,results.length,'次，滚动',results.filter(r=>r.scrolled).length,'次，最慢页面',results.sort((a,b)=>b.content-a.content).slice(0,6).map(r=>r.label+' '+r.content+'ms').join('，'));
  }
  await js("localStorage.setItem('yudubid-ui-appearance','modern')");
  for (const [kind, section] of [['grant','grant-diagnosis'], ['presales','presales-workbench']]) {
    await win.loadFile(index,{query:{section}});
    await js(`(${checkDrafts.toString()})('${kind}')`);
  }
  await js(`(${prepareTable.toString()})()`);
  await win.loadFile(index, {query:{section:'grant-diagnosis'}});
  await js(`(${checkTable.toString()})()`);
  for (const [section, selector] of [
    ['patent-projects', '.modern-patent-projects'],
    ['factory-resources', '.factory-resources-page'],
    ['factory-workspace', '.factory-project-page'],
    ['factory-documents', '.factory-document-page'],
  ]) {
    await win.loadFile(index, { query: { section } });
    await waitForPage(selector);
  }
  console.log('专利项目、软件工厂资源与配置、运行工作区及历史文档任务均可直接打开');
  assert.deepEqual(errors,[]);
}
run().then(()=>app.exit(0),error=>{console.error(error); app.exit(1);});
