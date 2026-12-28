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
  return Packer.toBuffer(
    new Document({
      sections: [
        { children: [new Paragraph('第一标段 第2包'), table, new Paragraph('{{投标总价}} {{投标总价（大写）}} {{最高限价}}')] },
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
  await until('document.querySelectorAll(".business-bid-fields input").length===5');
  await checkToolsLayout('modern', '.business-bid-heading');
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
  await until('document.querySelector(".business-field-review").innerText.includes("下一待填（4）")');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(focused(1));
  await click(nextField);
  await until(focused(2));
  await evaluate('document.querySelectorAll(".business-bid-fields input")[4].focus()');
  await click(nextField);
  await until(focused(1));
  assert.equal(await evaluate('document.querySelector(".business-bid-fields input").value'), '2.00', '待办切换时丢失了正在填写的金额');
  console.log('启象商务原表行定位、输入法保护、回车与按钮循环跳过已填项、保留当前输入通过');
  await closeTools();
  await send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 680, deviceScaleFactor: 1.75, mobile: false });
  await openSettings('classic', 'dark');
  await openQuote();
  await switchQuoteTab('商务模板');
  await until('document.querySelector(".business-bid-fields input")?.value==="2.00"');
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
      const value=label.includes('单价')?'0.8':label.includes('大写')?'贰元整':label.includes('限价')?'5.00':'2.00';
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
  await closeTools();
  console.log('商务模板的只读数量、单价联动、分包比较与重开恢复通过');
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
