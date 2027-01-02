const assert = require('node:assert/strict');
const markdown = `# 招标要求
技术卷采用暗标，图表必须黑白灰度。商务卷必须署名。
报价请按每项单价与数量相乘，四舍五入保留两位小数。最高限价为 100 元。`;
function seed(store) {
  const tasks = require('../electron/services/bidAnalysisTask.cjs').getBidAnalysisTasks('key');
  store.updateTechnicalPlan({ contentGenerationTask: undefined, contentGenerationRuntime: undefined });
  store.importTenderMarkdown({ fileName: '核对要求.md', markdown });
  store.updateTechnicalPlan({
    step: 'content-edit',
    referenceKnowledgeDocumentIds: [],
    outlineData: {
      project_name: '验收样例',
      outline: [
        { id: '1', title: '商务卷', section_purpose: 'business', content: '投标人：测试示例有限公司' },
        {
          id: '2',
          title: '技术卷',
          section_purpose: 'technical',
          content: '项目由施工小组实施。\n\n|甲|乙|\n|---|---|\n|1|2|3|\n\n'
            + '<table><tr><td rowspan="2" onclick="void 0">分组</td><td>组员甲</td></tr><tr><td>组员乙</td></tr></table>',
        },
        { id: '3', title: '签章页', section_purpose: 'technical', content: '投标人：测试示例有限公司' },
      ],
    },
    globalFacts: [{ id: 'f', title: '交付', content: '保留事实' }],
    contentGenerationTask: undefined,
    contentGenerationRuntime: undefined,
    bidAnalysisTasks: Object.fromEntries(
      tasks.map(({ id, label }) => [id, { id, label, status: 'success', content: '招标资料' }]),
    ),
    contentGenerationOptions: {
      bidGenerationScope: 'complete',
      imageQuantity: 0,
      useSvgImages: false,
      useMermaidImages: false,
      useAiImages: false,
      useHtmlImages: false,
      useTechnicalDiagrams: false,
      enableConsistencyAudit: false,
      contentConcurrency: 1,
    },
  });
}
async function template() {
  const { Document, Paragraph, Table, TableRow, TableCell, Packer } = require('docx');
  const table = new Table({
    rows: [
      ['品名', '数量', '单价（元）', '合价（元）'],
      ['甲', '2.5', '', ''],
    ].map((row) => new TableRow({ children: row.map((value) => new TableCell({ children: [new Paragraph(value)] })) })),
  });
  const equipment = new Table({
    rows: [['序号', '设备名称', '型号', '数量'], ['1', '', '', '']].map(row =>
      new TableRow({ children: row.map(value => new TableCell({ children: [new Paragraph(value)] })) })),
  });
  const staff = new Table({
    rows: [['序号', '姓名', '岗位', '职称'], ['1', '', '', '']].map(row =>
      new TableRow({ children: row.map(value => new TableCell({ children: [new Paragraph(value)] })) })),
  });
  const projects = new Table({
    rows: [['项目名称', '合同金额'], ['{{项目名称}}', '{{合同金额}}']].map(row =>
      new TableRow({ children: row.map(value => new TableCell({ children: [new Paragraph(value)] })) })),
  });
  return Packer.toBuffer(
    new Document({
      sections: [
        { children: [new Paragraph('第一标段 第2包'), table, new Paragraph('{{投标总价}} {{投标总价（大写）}} {{最高限价}}'),
          equipment, staff, new Paragraph('投标人：{{企业名称}}'), projects] },
      ],
    }),
  );
}

async function verify({ open, click, evaluate, until, send, scope }) {
  const tools = '.bid-tools-dialog',
    quote = tools + ' .bid-quote';
  async function openSettings(mode, theme) {
    await open(mode, 'generation-settings', '.bid-blind-hint', theme);
    for (const title of ['核对暗标要求', '报价与商务模板']) {
      await until(`[...document.querySelectorAll('.bid-blind-hint button')].some(b =>
        b.innerText.trim()==='${title}' && b.getClientRects().length && !b.disabled)`);
    }
  }
  async function openEditor(mode, theme) {
    await open(mode, 'content-edit', '.plan-tools-trigger', theme);
    assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b =>
      ['暗标与报价','核对暗标要求','报价与商务模板'].includes(b.textContent.trim()))`), false, mode + ' 正文页仍含核对入口');
  }
  const closeTools = async () => {
    await click(tools + ' .detail-help-close');
    await until('!document.querySelector(".bid-tools-dialog") && !!document.querySelector(".bid-blind-hint")');
  };
  const visible = selector => `!!document.querySelector('${selector}')?.getClientRects().length`;
  async function openQuote() {
    await click('.bid-blind-hint button', '报价与商务模板');
    await until(visible(quote));
    assert.equal(await evaluate(visible(tools + ' .bid-rule')), false, '报价入口不应先显示暗标确认');
  }
  async function switchQuoteTab(title) {
    await click(tools + ' button', title);
    await until(visible(title === '商务模板' ? tools + ' .business-bid-heading' : quote));
  }
  async function checkToolsLayout(mode, selector, blind = false) {
    const dimensions = await evaluate(`(() => {
      const dialog = document.querySelector('${tools}');
      const content = dialog.querySelector('${selector}');
      const scroller = [...dialog.querySelectorAll('.bid-tools-scroll')].find(node => node.getClientRects().length);
      const box = dialog.getBoundingClientRect();
      const children = [content];
      if (${blind}) children.push(...[...dialog.querySelectorAll('footer > *')].filter(node => node.getClientRects().length));
      const boxes = children.map(node => node.getBoundingClientRect());
      return {
        fits: box.left >= -1 && box.right <= innerWidth+1 && box.top >= -1 && box.bottom <= innerHeight+1 &&
          dialog.scrollWidth <= dialog.clientWidth+2 && scroller.clientHeight >= 160 &&
          scroller.scrollWidth <= scroller.clientWidth+2,
        left: Math.min(...boxes.map(rect => rect.left-box.left)),
        right: Math.min(...boxes.map(rect => box.right-rect.right)),
        footer: !${blind} || (children.length > 1 && boxes.slice(1).every(rect => rect.bottom <= box.bottom+1)),
      };
    })()`);
    assert(dimensions.fits && dimensions.footer, mode + ' 核对窗口内容或底栏溢出 ' + JSON.stringify(dimensions));
    assert(dimensions.left >= 16 && dimensions.right >= 16,
      mode + ' 核对窗口左右留白不足 ' + JSON.stringify(dimensions));
  }
  const startExport = async () => {
    await click('button', '导出 Word');
    await click('button', '继续导出');
  };
  async function input(label, value) {
    await evaluate(`(() => {
      const field=document.querySelector('${quote} input[aria-label="${label}"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'${value}');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
  }
  for (const [mode, theme] of [
    ['classic', 'dark'],
    ['modern', 'light'],
  ]) {
    const first = mode === 'classic';
    const deviceScaleFactor = process.platform === 'win32' ? 1.75 : 1;
    await send('Emulation.setDeviceMetricsOverride', {
      width: first ? 1100 : 1280,
      height: 720,
      deviceScaleFactor,
      mobile: false,
    });
    await openSettings(mode, theme);
    assert.equal(await evaluate('document.documentElement.dataset.uiAppearance'), mode);
    assert.equal(await evaluate('document.documentElement.dataset.uiTheme'), theme);
    assert.equal(await evaluate('window.devicePixelRatio'), deviceScaleFactor);
    const hint = await evaluate('document.querySelector(".bid-blind-hint").innerText');
    assert(hint.includes(first ? '找到 2 条' : '已核对暗标要求'), hint);
    await click('.bid-blind-hint button', '核对暗标要求');
    await until(visible(tools + ' .bid-rule'));
    assert.equal(await evaluate(visible(quote)), false, '暗标入口不应显示报价复算');
    await checkToolsLayout(mode, '.bid-rule', true);
    assert.equal(await evaluate(`document.querySelectorAll('${tools} input:checked').length`), 2);
    if (first) {
      await click(tools + ' button', '确认暗标范围');
      await until('document.querySelector(".bid-tools-dialog").innerText.includes("当前适用 1 节")');
    }
    await closeTools();
    await openQuote();
    if (first) {
      await click(quote + ' button', '添加核对分项');
      for (const [field, value] of Object.entries({
        数量1: '0.125',
        单价1: '8.04',
        申报金额1: '1.01',
        申报总价: '1.02',
        最高限价: '1.00',
      }))
        await input(field, value);
    }
    const message = await evaluate('document.querySelector(".bid-quote-result").innerText');
    assert(message.includes('多0.01 元') && message.includes('超过最高限价'), message);
    await checkToolsLayout(mode, '.bid-quote');
    await closeTools();
    await openEditor(mode, theme);
    await startExport();
    await until('document.querySelector(".bid-output-issues")?.innerText.includes("表头为 2 列")');
    assert.equal(await evaluate('document.querySelectorAll(".bid-output-issues section").length'), 1);
    await click('.bid-output-issues button');
    await until(
      '[...document.querySelectorAll(".content-outline-item.is-active,.ant-tree-node-selected")].some(el=>el.innerText.includes("技术卷"))',
    );
    await until('[...document.querySelectorAll(".markdown-viewer table")].some(table=>table.innerText.includes("组员乙"))');
    assert.equal(await evaluate(`(() => {
      const table=[...document.querySelectorAll('.markdown-viewer table')].find(el=>el.innerText.includes('组员乙'));
      const [first,second]=table.rows;
      const x=cell=>cell.getBoundingClientRect().left;
      return first.cells[0].rowSpan===2 && !first.cells[0].hasAttribute('onclick') &&
        x(first.cells[0])<x(second.cells[0]) && Math.abs(x(first.cells[1])-x(second.cells[0]))<1;
    })()`), true, mode + ' 跨行表格预览列错位');
    console.log(mode + ' 暗标范围、报价保存恢复和表格问题跳转通过');
  }
  await openSettings('modern', 'light');
  await openQuote();
  await switchQuoteTab('商务模板');
  await click(tools + ' button', '选择 Word 模板');
  await until('document.querySelectorAll(".business-bid-fields input").length===8');
  await checkToolsLayout('modern', '.business-bid-heading');
  const companyA = await evaluate(`(async () => {
    const library = window.yibiao.credentialLibrary;
    const { companyId } = await library.createCompany({ companyName: '园区建设示例企业' });
    await library.saveEmployee(companyId, { record: { name: '张明', position: '项目经理', professionalTitle: '工程师' } });
    return companyId;
  })()`);
  const currentCompany = 'document.querySelector(".business-bid-credentials select")?.value';
  const filledCompany = 'document.querySelectorAll(".business-bid-fields input")[3]?.value';
  const companyButton = '.business-bid-credentials button';
  const confirmButton = '.app-action-dialog-actions button';
  const changeCompany = id => evaluate(`(() => {
    const field = document.querySelector('.business-bid-credentials select');
    field.value = ${JSON.stringify(id)};
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click(companyButton, '从资信库选择企业');
  await until(currentCompany + '===' + JSON.stringify(companyA));
  await click(companyButton, '填入空白字段');
  await until(filledCompany + '==="园区建设示例企业"');
  const companyB = await evaluate('window.yibiao.credentialLibrary.createCompany({companyName:"第二示例企业"}).then(record=>record.companyId)');
  await click(companyButton, '刷新资信库企业');
  await changeCompany(companyB);
  await until('document.querySelector(".app-action-dialog-description")?.innerText.includes("已填文字会保留")');
  await click(confirmButton, '取消');
  assert.equal(await evaluate(currentCompany), companyA);
  await click(companyButton, '选择资信附件');
  await click('.business-bid-attachments input');
  await until('document.querySelector(".business-bid-footer").innerText.includes("已选 1 项附件")');
  await changeCompany(companyB);
  await click(confirmButton, '继续切换');
  assert.equal(await evaluate(currentCompany), companyB);
  assert.equal(await evaluate(filledCompany), '园区建设示例企业');
  assert(await evaluate('document.querySelector(".business-bid-footer").innerText.includes("已选 0 项附件")'));
  await changeCompany(companyA);
  await click(confirmButton, '继续切换');
  console.log('切换企业时普通字段触发确认，取消保留原企业，确认后保留文字并清空附件通过');
  await click('.business-table-entry button', '批量填写');
  await until(visible('.business-table-grid input'));
  const editorVisible = `(() => {
    const field = document.querySelector('.business-table-grid input');
    const box = field.getBoundingClientRect();
    const actions = document.querySelector('.business-table-dialog .app-dialog-actions').getBoundingClientRect();
    return document.elementFromPoint(box.left + 10, box.top + 10) === field && actions.bottom <= innerHeight;
  })()`;
  await until(editorVisible);
  await evaluate(String.raw`(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '设备名称\t型号\t数量\r\n发电机\tA1\t2\r\n测距仪\tB2\t4');
    document.querySelector('.business-table-grid input').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await until('document.querySelector(".business-table-dialog").innerText.includes("新增 1 行")');
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  await until(`(() => {
    const button = document.querySelector('.app-action-dialog-actions button');
    if (!button || button.innerText !== '继续编辑') return false;
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.left + box.width/2, box.top + box.height/2));
  })()`);
  await click(confirmButton, '继续编辑');
  await until(editorVisible);
  assert.equal(await evaluate('document.querySelector(".business-table-grid input").value'), '发电机');
  if (process.env.BID_TABLE_SCREENSHOTS) {
    await evaluate('document.activeElement.blur()');
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    require('node:fs').writeFileSync(require('node:path').join(process.env.BID_TABLE_SCREENSHOTS, 'business-table.png'), Buffer.from(data, 'base64'));
  }
  await click('.business-table-dialog button', '应用清单');
  await until('document.querySelector(".business-table-list").innerText.includes("新增 1 行")');
  await click('.business-table-entry button', '批量填写');
  await click('.business-table-dialog button', '从资信库选取人员');
  await click('.business-table-options input');
  await click('.business-table-dialog button', '加入清单（1）');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".business-table-grid input")].map(input=>input.value)'),
    ['张明', '项目经理', '工程师']);
  await click('.business-table-dialog button', '应用清单');
  await until('document.querySelectorAll(".business-table-list .business-table-entry button").length===5');
  assert(await evaluate('document.querySelector(".business-bid-footer").innerText.includes("已选 0 项附件")'));
  console.log('资信人员按列回填，附件选择保持独立通过');
  const focused = index => `document.activeElement===document.querySelectorAll(".business-bid-fields input")[${index}]`;
  const nextField = tools + ' .business-field-review button:first-of-type';
  await click(nextField);
  await until(focused(0));
  assert(await evaluate('document.querySelector(".business-bid-fields").innerText.includes("表 1 · 第 2 行")'), '原表行定位缺失');
  await evaluate(`(() => {
    const field=document.activeElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'2.00');
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',isComposing:true}));
  })()`);
  assert(await evaluate(focused(0)), '输入法选字时不应跳走');
  await until('document.querySelector(".business-field-review").innerText.includes("下一待填（6）")');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(focused(1));
  await click(nextField);
  await until(focused(2));
  await evaluate('document.querySelectorAll(".business-bid-fields input")[7].focus()');
  await click(nextField);
  await until(focused(1));
  assert.equal(await evaluate('document.querySelector(".business-bid-fields input").value'), '2.00', '待办切换时丢失了正在填写的金额');
  console.log('启象商务原表行定位、输入法保护、回车与按钮循环跳过已填项、保留当前输入通过');
  // 单个事件循环内发起真实 IPC、撤回修改并关闭。微任务让 React 提交输入，但不提前接收 IPC 响应。
  await until('document.querySelector(".business-bid-session-status").innerText.includes("已保存到当前项目")');
  const reverted = await evaluate(`(async () => {
    const field = document.querySelector('.business-bid-fields input');
    field.focus();
    async function edit(value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    }
    await edit('77.25');
    document.querySelector('.business-bid-session-status button').click();
    await Promise.resolve();
    const saving = document.querySelector('.business-bid-session-status').innerText.includes('正在保存');
    const editable = !field.matches(':disabled') && document.activeElement === field;
    await edit('2.00');
    document.querySelector('.bid-tools-dialog .detail-help-close').click();
    return { saving, editable, value: field.value };
  })()`);
  assert.deepEqual(reverted, { saving: true, editable: true, value: '2.00' });
  await until('!document.querySelector(".bid-tools-dialog")');
  await send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 680, deviceScaleFactor: 1.75, mobile: false });
  await openSettings('classic', 'dark');
  await openQuote();
  await switchQuoteTab('商务模板');
  await until('document.querySelector(".business-bid-fields input")?.value==="2.00"');
  await click('.business-table-entry button', '修改清单');
  await until(editorVisible);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".business-table-grid input")].map(input=>input.value)'),
    ['发电机', 'A1', '2', '测距仪', 'B2', '4'], '商务清单恢复失败');
  await click('.business-table-dialog button', '添加一行');
  await click('.business-table-dialog .app-dialog-close');
  await click(confirmButton, '放弃修改');
  await until('!document.querySelector(".business-table-dialog")');
  await click('.business-table-entry button', '修改清单');
  await until(editorVisible);
  assert.equal(await evaluate('document.querySelectorAll(".business-table-grid tbody tr").length'), 2);
  await click('.business-table-dialog button', '取消');
  console.log('在途保存时可继续编辑，撤回后立即关闭和重开恢复通过。清单 Esc 保留、放弃修改、窄窗回填通过');
  await click(nextField);
  await until(focused(1));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(focused(2));
  await until(`(() => {
    const box=document.activeElement.getBoundingClientRect();
    const dialog=document.querySelector('.bid-tools-dialog');
    return dialog.scrollWidth<=dialog.clientWidth+1 &&
      document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===document.activeElement;
  })()`);
  console.log('守矩暗黑窄窗切换后已填金额保留，下一待填、回车和焦点可见通过');
  await switchQuoteTab('报价复算');
  await evaluate(`(() => {
    const scope=document.querySelector('.bid-quote select[aria-label="报价分组"]');
    scope.value='第一标段 / 第2包';
    scope.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const selectedGroup = `document.querySelector('.bid-quote select[aria-label="报价分组"]').value`;
  assert.equal(await evaluate(selectedGroup), '第一标段 / 第2包');
  await switchQuoteTab('商务模板');
  assert.equal(await evaluate('document.querySelector(".business-bid-fields input").value'), '2.00');
  await evaluate(`(() => {
    for(const field of document.querySelectorAll('.business-bid-fields label')) {
      const label=field.innerText,input=field.querySelector('input');
      if (label.includes('企业名称')) continue;
      const value=label.includes('项目名称')?'往期项目':label.includes('合同金额')?'9876':label.includes('单价')?'0.8':label.includes('大写')?'贰元整':label.includes('限价')?'5.00':'2.00';
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
  })()`);
  await switchQuoteTab('报价复算');
  assert.equal(await evaluate(selectedGroup), '第一标段 / 第2包', '切换商务模板后丢失了报价分组');
  await until('document.querySelector(".bid-quote-result")?.innerText.includes("未超限")');
  await closeTools();
  await openQuote();
  await until('document.querySelector(".bid-quote-result")?.innerText.includes("2.00 元")');
  assert.equal(await evaluate('document.querySelectorAll(".bid-quote-table input").length'), 0);
  assert(!await evaluate('document.querySelector(".bid-quote-table").innerText.includes("9876")'), '往期项目合同金额误入本次报价');
  await switchQuoteTab('商务模板');
  await click(companyButton, '选择资信附件');
  await click('.business-bid-attachments input');
  await closeTools();
  console.log('商务模板的只读数量、单价联动、分包比较、历史合同金额隔离与重开恢复通过');
  for (const id of [companyA, companyB]) await evaluate('window.yibiao.credentialLibrary.deleteCompany(' + JSON.stringify(id) + ')');
  await openQuote();
  await switchQuoteTab('商务模板');
  await until(visible('.business-bid-missing-company'));
  assert(await evaluate('document.querySelector(".business-bid-footer").innerText.includes("已选 1 项附件")'));
  await click(companyButton, '解除企业关联');
  await click(confirmButton, '确认解除');
  await until('!document.querySelector(".business-bid-missing-company")');
  assert.equal(await evaluate(filledCompany), '园区建设示例企业');
  assert(await evaluate('document.querySelector(".business-table-list").innerText.includes("新增 1 行")'));
  assert(await evaluate('document.querySelector(".business-bid-footer").innerText.includes("已选 0 项附件")'));
  await click('.business-bid-footer button', '导出商务标 Word');
  await until('[...document.querySelectorAll(".app-toast-description")].some(el=>el.innerText.includes("商务标已导出"))');
  await closeTools();
  console.log('原企业已删除且资信库为空时，解除失效关联，保留文字和明细后可继续导出通过');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await evaluate(`window.yibiao.technicalPlan.saveChapterContent({...${scope},nodeId:'2',content:'项目由施工小组实施。'})`);
  await openEditor('modern', 'dark');
  await startExport();
  await until('document.querySelector(".bid-page-ranges")?.innerText.includes("共 3 节")');
  await click('.bid-page-ranges summary');
  await click('.bid-page-ranges button:nth-of-type(2)');
  await until('document.querySelector(".ant-tree-node-selected")?.innerText.includes("技术卷")');
  console.log('实际 Word 导出、排版预检和页码定位通过');
  const firstExport = await evaluate(`window.yibiao.export.reviewBidDocument({projectId:"default",action:"last-export"})`);
  assert.equal(firstExport.audit.renderer, '内置分页预检');
  await evaluate(`window.yibiao.technicalPlan.saveChapterContent({...${scope},nodeId:'2',content:'修订后的技术卷，核对设备交接记录。'})`);
  for (const [mode, theme] of [['classic','aurora'],['modern','dark']]) {
    await send('Emulation.setDeviceMetricsOverride',{width:1040,height:680,deviceScaleFactor:1.75,mobile:false});
    await openEditor(mode, theme);
    await click('button','导出 Word');
    await until(`(() => {
      const button=document.querySelector('.bid-last-export button');
      if (!button) return false;
      const box=button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)) &&
        button.parentElement.scrollWidth<=button.parentElement.clientWidth+1;
    })()`);
    await click('.bid-last-export button','按上次排版复验');
    await until('document.querySelector(".bid-layout-comparison")?.innerText.includes("上次")');
    assert(await evaluate('document.querySelector(".bid-layout-comparison").innerText.includes("本次")'));
    await click('.export-progress-card button','知道了');
    await until('!document.querySelector(".export-progress-card")');
    console.log(mode,theme,'同配置另存与前后问题数量比较通过');
  }
}
module.exports = { seed, verify, template };
