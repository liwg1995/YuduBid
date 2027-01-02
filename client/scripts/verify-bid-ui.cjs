// node scripts/verify-generation-safety-desktop.cjs --bid-ui
// 由桌面验证入口创建临时用户目录。使用真实页面、IPC 和 SQLite，使用本地测试样本。
const assert = require('node:assert/strict');

module.exports = async function verifyBidUi({ send, evaluate, until, origin, delay }) {
  const resize = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(300);
  };
  const click = async (selector, text = '') => {
    const target = `[...document.querySelectorAll('${selector}')].find(el=>el.clientWidth && !el.disabled &&
      (!'${text}' || el.innerText.trim().replace(/^＋\\s*/,'')==='${text}'))`;
    await until('!!' + target);
    await evaluate(target + '.click()');
    await delay(320);
  };
  const escape = async () => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await delay(240);
    await until('!document.querySelector("[role=dialog],[role=alertdialog]")');
  };
  const input = (selector, value) => evaluate(`(() => {
    const el=document.querySelector('${selector}');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${value}');
    el.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const visible = async selector => {
    const issues = await evaluate(`[...document.querySelectorAll('${selector}')].filter(el=>el.offsetWidth).filter(el=>{
      const b=el.getBoundingClientRect();
      return b.right>innerWidth+1 || b.bottom>innerHeight+1 || b.top<0 || b.left<0 ||
        !el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
    }).map(el=>{
      const b=el.getBoundingClientRect();
      return [el.innerText.slice(0,26),b.x,b.y,document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.className].join(' ');
    })`);
    assert.deepEqual(issues, [], selector + ' 有控件越界或被遮挡 ' + issues.join('、'));
  };
  await evaluate(`(async()=>{
    for(const title of ['江南项目','北方项目']) await window.yibiao.bidOpportunity.save({
      title,noticeType:'招标公告',content:title+'信息化建设工程招标公告',sourceKind:'manual',sourceName:'手工录入'
    });
  })()`);

  for (const mode of ['classic', 'modern']) {
    const open = async (page, ready) => {
      const key = mode + '-' + page;
      await evaluate(`localStorage.setItem('yudubid-modern-welcome-v2','seen');
        localStorage.setItem('yudubid-ui-appearance','${mode}');
        localStorage.setItem('yudubid-ui-theme','${mode === 'classic' ? 'classic' : 'dark'}')`);
      await send('Page.navigate', { url: origin + '/?section=' + page + '&test=' + key });
      await until(`location.search.includes('${key}') && !!document.querySelector('${ready}')`);
      await delay(360);
      console.log('检查', key);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), true, key);
    };
    await resize(960, 620);
    for (const page of ['technical-plan', 'existing-plan-expansion']) {
      await open(page, '.technical-project-hero,.modern-project-workspace');
      if (page === 'technical-plan' && mode === 'modern') {
        await resize(760, 600);
        await until('!!document.querySelector(".modern-technical-list .ant-table-content")');
        assert.equal(await evaluate(`(() => {
          const table=document.querySelector('.modern-technical-list .ant-table-content');
          return [table, ...table.querySelectorAll('td')].every(el=>el.scrollWidth<=el.clientWidth+1);
        })()`), true, '小窗项目列表横向溢出');
        await click('.modern-technical-list button', '更多');
        await click('[role=menuitem]', '重命名');
        await visible('.yp-rename input, .yp-rename button');
        await click('.yp-rename button', '取消');
        await resize(960, 620);
      }
      const form = '.yb-project-create-dialog';
      const nameField = form + ' input[name=projectName]';
      const readNames = () => evaluate(`window.yibiao.technicalPlan.listProjects('${page}').then(s=>s.projects.map(p=>p.name))`);
      const before = await readNames();
      await click('button', '新建项目');
      await until(`document.activeElement===document.querySelector('${nameField}')`);
      await visible(form + ' button');
      await input(nameField, '   ');
      await until(`document.querySelectorAll('${form} .app-dialog-actions button:disabled').length===2`);
      await escape();
      assert.deepEqual(await readNames(), before, '取消新建不应写入项目');
      const name = mode + '-' + page + '-仅创建';
      await click('button', '新建项目');
      await input(nameField, name);
      await click(form + ' button', '仅创建');
      await until(`!document.querySelector('${form}') && document.querySelector('.technical-project-list,.modern-technical-list')?.innerText.includes('${name}')`);
      const after = await readNames();
      assert.equal(after.length, before.length + 1);
      assert.ok(after.includes(name));
    }
    await open('duplicate-check', '.duplicate-check-page,.modern-duplicate-page');
    await until('document.body.innerText.includes("添加招标文件")');
    await until('document.querySelectorAll(".duplicate-upload-content button.yb-bid-file-target:enabled").length === 2');
    if (mode === 'modern') {
      await resize(1366, 820);
      await click('.modern-duplicate-guide summary');
      await until('!!document.querySelector(".modern-duplicate-guide details[open]")');
      await click('.modern-duplicate-guide summary');
      await resize(960, 620);
    }
    await open('blind-check', '.blind-check-page.is-upload');
    if (mode === 'modern') {
      assert.equal(await evaluate(`(() => {
        const target = document.querySelector('.blind-modern-dropzone');
        const rect = target.getBoundingClientRect();
        return !!document.elementFromPoint(rect.left + 20, rect.top + 20)?.closest('button');
      })()`), true, '暗标虚线区域应可以选择文件');
    }
    await open('rejection-check', '.rejection-check-page,.modern-rejection-page');
    if (mode === 'modern') await until('document.querySelectorAll(".modern-rejection-sources button.yb-bid-file-target:enabled").length === 2');
    await open('credential-library', '[data-create-company]');
    assert.equal(await evaluate('document.querySelectorAll("[data-create-company]").length'), 1);
    await click('[data-create-company]');
    await until('!!document.querySelector(".credential-company-create-fields input")');
    await visible('[role=dialog] button');
    await escape();

    await open('knowledge-base', '.knowledge-library-content');
    for (const [index, expected] of [[1, '创建文档资料库'], [2, '新建图片文件夹'], [1, '创建文档资料库']]) {
      await click('button', '创建知识库');
      await click('.knowledge-type-options button:nth-child(' + index + ')');
      await until(`[...document.querySelectorAll('[role=dialog]')].some(el=>el.innerText.includes('${expected}'))`);
      await escape();
    }

    await open('bid-template-management', '.template-management-page');
    await click('button', '新建模板');
    const templateName = 'input[aria-label="模板名称"]';
    await until(`!!document.querySelector('${templateName}')`);
    await input(templateName, '取消重置后应保留');
    await visible('.export-template-page .floating-toolbar button,.export-template-page .modern-docked-actions button');
    await click('button', '重置默认');
    await until('document.body.innerText.includes("重置模板样式？")');
    await escape();
    assert.equal(await evaluate(`document.querySelector('${templateName}').value`), '取消重置后应保留');

    await open('bid-opportunity', '.opportunity-overview-lead');
    assert.equal(await evaluate('Array.from(document.querySelectorAll("button")).filter(b=>b.innerText==="扫描机会").length'), 1);
    await click('button', '机会详情');
    await click('button', '录入机会');
    await until('!!document.querySelector(".opportunity-form-grid input[type=date]")');
    assert(await evaluate(`(() => {
      const form = document.querySelector('.opportunity-form-grid');
      const inputs = [...form.querySelectorAll('input,select')];
      const height = inputs[0].offsetHeight;
      return height >= 32 && height <= 40 && inputs.every(el =>
        el.offsetHeight === height && el.getBoundingClientRect().right <= innerWidth);
    })()`), mode + ' 日期、编号、预算与下拉框保持同高');
    await escape();
    await until('document.querySelectorAll(".opportunity-list-item").length===2');
    await click('button', '批量处理');
    const filter = async title => {
      await input('.opportunity-compact-filters input', title);
      await until(`document.querySelectorAll('.opportunity-row-check').length===1 &&
        document.querySelector('.opportunity-detail-head h3')?.innerText==='${title}'`);
    };
    await filter('江南项目');
    await click('.opportunity-row-check input');
    await filter('北方项目');
    assert.equal(await evaluate('document.querySelector(".opportunity-batch-bar span").innerText'), '已选 0 条');
    assert.equal(await evaluate('document.querySelector(".opportunity-batch-bar input").checked'), false);
    await visible('.opportunity-batch-bar :is(button,select,input),.opportunity-tools-trigger');
    await click('.opportunity-batch-bar input');
    await input('[aria-label="批量负责人"]', mode);
    await click('.opportunity-batch-bar button');
    await click('.opportunity-confirm-dialog button', '确认更新');
    await until(`window.yibiao.bidOpportunity.getSnapshot({}).then(s=>s.opportunities.some(x=>x.title==='北方项目'&&x.owner==='${mode}'))`);
    assert.equal(await evaluate("window.yibiao.bidOpportunity.getSnapshot({}).then(s=>s.opportunities.some(x=>x.title==='江南项目'&&!!x.owner))"), false);
    assert.equal(await evaluate(`(() => {
      const panel=document.querySelector('.opportunity-detail-panel');
      panel.scrollTop=panel.scrollHeight;
      return panel.scrollTop>0 && panel.querySelector('.opportunity-detail-tabs').getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom;
    })()`), true);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await visible('.opportunity-tools-trigger');
    await click('.opportunity-tools-trigger');
    await click('.opportunity-tools-popover button', '新建监控');
    await until('!!document.querySelector(".monitor-dialog")');
    assert.equal(await evaluate(`(() => {
      const dialog=document.querySelector('.monitor-dialog'), form=dialog.querySelector('.opportunity-form-grid');
      const top=dialog.querySelector('.opportunity-dialog-head').getBoundingClientRect().top;
      form.scrollTop=form.scrollHeight;
      return parseFloat(getComputedStyle(dialog).animationDuration)<0.001 && form.scrollTop>0 &&
        top===dialog.querySelector('.opportunity-dialog-head').getBoundingClientRect().top;
    })()`), true);
    await visible('.monitor-dialog .opportunity-dialog-actions button');
    await escape();
    // 状态变化只刷新机会信息。保存期间切换筛选时，迟到的回执不能抢回旧列表。
    const actionField = '.opportunity-decision-fields input[placeholder]';
    const draft = mode + '待核验';
    await click('.opportunity-detail-tabs button', '投标决策');
    await input(actionField, draft);
    await click('.opportunity-detail-actions button', mode === 'classic' ? '跟进' : '待判断');
    await until('!!document.querySelector(".opportunity-save-decision:not(:disabled)")');
    assert.equal(await evaluate(`document.querySelector('${actionField}').value`), draft, '更新状态覆盖了决策草稿');
    await evaluate('document.querySelector(".opportunity-save-decision").click()');
    await filter('江南项目');
    await until('!!document.querySelector(".opportunity-save-decision:not(:disabled)")');
    assert.equal(await evaluate('document.querySelector(".opportunity-detail-head h3").innerText'), '江南项目');
    assert.equal(await evaluate('document.querySelector(".opportunity-list-item strong").innerText'), '江南项目');
    assert.equal(await evaluate(`document.querySelector('${actionField}').value`), '', '其他机会不应带入本次草稿');
    const actions = await evaluate('window.yibiao.bidOpportunity.getSnapshot({}).then(s=>Object.fromEntries(s.opportunities.map(x=>[x.title,x.nextAction])))');
    assert.deepEqual(actions, { 北方项目: draft, 江南项目: '' });
    await send('Emulation.setEmulatedMedia', { features: [] });
    await resize(1440, 900);
    await visible('.opportunity-batch-bar :is(button,select,input),.opportunity-tools-trigger');
    console.log('通过', mode, '招投标入口、创建与重置弹窗、跨筛选批量更新、决策草稿与延迟回执、滚动和减少动态效果');
  }

  // 复用本地图片，验证正文长表分批排版、资信多图和扩写原稿的预览交互。
  await resize(760, 600);
  await evaluate(`(async()=>{
    const dep = name => import(performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/deps/' + name)).name);
    const {default:React} = await dep('react.js');
    const {default:ReactDOM} = await dep('react-dom_client.js');
    const {default:Providers} = await import('/src/app/providers/AppProviders.tsx');
    const {default:Markdown} = await import('/src/shared/ui/MarkdownPreview.tsx');
    const {bidDocumentComponents} = await import('/src/shared/ui/bidDocumentComponents.tsx');
    const {default:Images} = await import('/src/features/credential-library/components/CredentialImageField.tsx');
    const {default:Original} = await import('/src/features/technical-plan/components/ExpansionOriginalPreview.tsx');
    const images = ['light', 'dark'].map(id => ({id, name: id+'.png', url: '/src/assets/qixiang-'+id+'.png'}));
    const target = document.createElement('div');
    document.getElementById('root').hidden = true;
    document.body.appendChild(target);
    const h = React.createElement;
    target.className = 'technical-workbench';
    target.style.cssText = 'height:100vh;overflow:auto;padding:16px';
    const rows = '| 序号 | 响应内容 |\\n|---|---|\\n' + '| 1 | 条款说明 |\\n'.repeat(110);
    ReactDOM.createRoot(target).render(h(Providers, null,
      h(Images, {title:'企业资质', images, onRemove:()=>{}, onFiles:()=>{}}),
      h(Original, {blocks:[{type:'paragraph',parts:[{type:'image',src:images[0].url,alt:'架构示意图'}]}]}),
      h('div', {className:'markdown-viewer'}, h(Markdown, {components:bidDocumentComponents}, '![标书插图]('+images[1].url+')\\n\\n'+rows))));
  })()`);
  const key = key => send('Input.dispatchKeyEvent', { type: 'keyDown', key });
  const ready = () => until('document.querySelector(".figure-lightbox img")?.clientWidth > 0');
  await until('document.querySelectorAll(".bid-document-table tbody tr").length===110');
  await evaluate('document.querySelector(".credential-image-preview").focus()');
  await click('.credential-image-preview');
  await ready();
  await visible('.figure-lightbox button');
  await key('+');
  await until('document.querySelector(".figure-lightbox-scale")?.textContent==="150%"');
  await key('ArrowRight');
  await until('document.querySelector(".figure-lightbox h2")?.innerText==="dark.png" && document.querySelector(".figure-lightbox-scale")?.textContent==="100%"');
  await key('ArrowLeft');
  await until('document.querySelector(".figure-lightbox h2")?.innerText==="light.png" && document.querySelector(".figure-lightbox-scale")?.textContent==="100%"');
  for (const [label, sign, times, expected] of [['放大', '+', 7, '400%'], ['缩小', '-', 2, '50%']]) {
    await evaluate(`document.querySelector('.figure-lightbox button[aria-label="${label}"]').focus()`);
    for (let step = 0; step < times; step++) await key(sign);
    await until(`document.querySelector('.figure-lightbox-scale')?.textContent==='${expected}'`);
    await key('0');
    await until('document.querySelector(".figure-lightbox-scale")?.textContent==="100%"');
  }
  await escape();
  await until('document.activeElement?.classList.contains("credential-image-preview")');
  for (const selector of ['.expansion-original-image', '.markdown-clickable-image']) {
    await click(selector);
    await ready();
    await evaluate('document.querySelector(".figure-lightbox img").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
    await until('document.querySelector(".figure-lightbox-scale")?.textContent==="200%"');
    await key('0');
    await until('document.querySelector(".figure-lightbox-scale")?.textContent==="100%"');
    await escape();
  }
  console.log('通过 标书长表、原稿和正文图片放大、资信图片切换、快捷键与焦点返回');

  // 方案生成的第七步与独立扩写加载不同的页面样式，分别验证，防止共用控件被父级布局拉高。
  await resize(1290, 880);
  await evaluate(`(async()=>{
    const dep = name => import(performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname.endsWith('/deps/' + name)).name);
    const {default:React} = await dep('react.js');
    const {default:ReactDOM} = await dep('react-dom_client.js');
    const {default:Providers} = await import('/src/app/providers/AppProviders.tsx');
    const {default:Workspace} = await import('/src/features/technical-plan/components/ExpansionWorkspace.tsx');
    const {default:Picker} = await import('/src/features/technical-plan/components/ExpandChapterPicker.tsx');
    const {default:Settings} = await import('/src/features/technical-plan/components/ExpansionSettings.tsx');
    await import('/src/features/technical-plan/pages/modernExpand.css');
    const target = document.createElement('div');
    target.className = 'technical-workbench modern-expand-page';
    target.style.cssText = 'position:fixed;inset:0;height:100vh';
    document.body.appendChild(target);
    const h = React.createElement;
    const items = [{id:'1',title:'技术方案', children:[{id:'1.1',title:'概述'},{id:'1.2',title:'方案设计'}]}];
    const generatedIds = new Set(['1','1.1','1.2']);
    function Fixture() {
      const [selectedIds,onChange]=React.useState(new Set(['1']));
      const [matches,onMatches]=React.useState();
      return h(Workspace,{selected:selectedIds.size,total:3,words:30,actions:matches?.join(','),
        chapters:h(Picker,{items,generatedIds,selectedIds,onChange,onMatches,disabled:false})},
        h(Settings,{options:{tableRequirement:'heavy'},fixedOutline:true,disabled:false}));
    }
    ReactDOM.createRoot(target).render(h(Providers,null,h(Fixture)));
  })()`);
  const select = '.modern-expand-settings select[aria-label=补充表格]';
  await until(`!!document.querySelector('${select}')`);
  assert(await evaluate(`(() => {
    const el = document.querySelector('${select}');
    const box = el.getBoundingClientRect(), arrow = el.parentElement.querySelector('svg').getBoundingClientRect();
    return box.height >= 28 && box.height <= 40 && arrow.top >= box.top && arrow.bottom <= box.bottom &&
      document.querySelector('.expansion-selection-head').offsetHeight <= 52;
  })()`), '方案生成扩写控件高度和箭头位置');
  await until('!!document.querySelector(".expand-chapter-tree .ant-tree-checkbox-indeterminate")');
  await click('.expand-chapter-tree .ant-tree-checkbox-indeterminate');
  await until('document.querySelector(".expand-range-count").innerText==="3 / 3"');
  await input('.expand-chapter-search input', '概述');
  await until('document.querySelector(".modern-expand-select-tools").innerText==="1.1"');
  await resize(660,640);
  await click('.modern-expand-choices .expand-panel-switch');
  await until('document.activeElement.matches(".modern-expand-settings .expand-panel-switch")');
  assert(await evaluate(`document.querySelector('${select}').offsetWidth>0 && !document.querySelector('.modern-expand-choices').offsetWidth`));
  await click('.modern-expand-settings .expand-panel-switch');
  await until('document.activeElement.matches(".modern-expand-choices .expand-panel-switch")');
  assert(await evaluate('document.querySelector(".expand-chapter-search input").value==="概述" && document.querySelector(".expand-range-count").innerText==="3 / 3"'));
  console.log('通过 方案生成扩写范围、搜索、半选、下拉框、标题高度与窄窗面板切换');
};
