const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

function samples(root) {
  const write = (name, text) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, text, 'utf8');
    return file;
  };
  const excel = require('xlsx');
  const book = excel.utils.book_new();
  const sheet = excel.utils.aoa_to_sheet([
    ['标段', '指标名称', '技术要求', '单位'],
    ['第一标段', '并发访问量', 800, '用户'],
    [null, '响应时间', '≤2', '秒'],
    ['第二标段', '存储容量', 64, 'TB'],
  ]);
  sheet['!merges'] = [excel.utils.decode_range('A2:A3')];
  excel.utils.book_append_sheet(book, sheet, '性能参数');
  return [
    write(
      '建设服务项目技术规范书与设备采购要求（修订送审稿）.md',
      '# 第一标段\n交付期限：30日\n质保期：3年\n应急预案：提供处置方案得4分\n★必须支持跨机房容灾\n# 第二标段\n交付期限：60日\n# 通用条款\n字体：宋体\n' +
        Array.from({ length: 90 }, (_, i) => '验收指标' + (i + 1) + '：须提供测试记录及验收报告').join('\n'),
    ),
    write('技术评分标准.md', '# 第一标段\n应急预案：提供处置方案得4分'),
    write('招标补遗.md', '# 第一标段补遗\n交付期限由30日调整为45日\n国产化适配：必须兼容国产系统'),
    write('售后服务条款.md', '# 第一标段\n质保期：5年\n长文验证：' + '应提供验收和服务记录。'.repeat(160)),
    write('设备清单.xlsx', excel.write(book, { bookType: 'xlsx', type: 'buffer' })),
  ];
}

async function verify({ open, dialog, click, evaluate, send, until, delay, pickPending }) {
  const card = '.requirements-dialog';
  const inDialog = (label) => click(label, card);
  const screenshot = async (name) => {
    if (!process.env.TENDER_SHOTS) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.TENDER_SHOTS, 'review-' + name + '.png'), Buffer.from(data, 'base64'));
  };
  const select = async (label, value) => {
    await evaluate(
      `(()=>{const field=document.querySelector('.requirements-dialog select[aria-label="${label}"]');field.value='${value}';field.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await delay(160);
  };
  const dimensions = (width, height) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const pointAt = async (selector, index = 0) => {
    const pos = await evaluate(`(()=>{
      const el=document.querySelectorAll('${selector}')[${index}];
      el.scrollIntoView({block:'center',behavior:'instant'});
      const rect=el.getBoundingClientRect();
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      return {x,y,ok:el.contains(document.elementFromPoint(x,y))};
    })()`);
    assert(pos.ok, selector + ' 被遮挡');
    return { x: pos.x, y: pos.y };
  };
  const search = async (text, selector = '.requirements-filters input') => {
    await evaluate(
      `(()=>{const e=document.querySelector('${selector}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  };
  const check = async (selector) => {
    await delay(175);
    await until(`!!document.querySelector('${selector}')`);
    const issues = await evaluate(`(()=>{
      const pane=document.querySelector('${selector}'), issues=[];
      for(const el of [pane,...pane.querySelectorAll('.requirements-panes,.requirements-filters,.requirements-reader,.requirements-list,.app-dialog-actions')]){
        if(el.scrollWidth>el.clientWidth+2)issues.push(el.className+' 溢出 '+(el.scrollWidth-el.clientWidth));
      }
      for(const el of pane.querySelectorAll('button,select,input')){
        if(!el.offsetWidth||el.closest('.requirements-list,.requirements-reader')||el.disabled)continue;
        if(el.closest('.tender-files-review'))el.scrollIntoView({block:'nearest',behavior:'instant'});
        const box=el.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
        if(!el.contains(hit))issues.push((el.innerText||el.ariaLabel)+' 被遮挡 '+hit?.className);
      }
      return issues;
    })()`);
    if (issues.length) await screenshot('error');
    assert.deepEqual(issues, [], selector + ' ' + issues.join(','));
  };
  const closed = () =>
    until(
      '!document.querySelector(".requirements-dialog,.app-action-dialog-card")&&getComputedStyle(document.body).pointerEvents!=="none"',
    );
  const ready = () => until('!!document.querySelector(".requirements-reader")');
  for (const step of ['document-analysis', 'expansion']) {
    const expansion = step === 'expansion';
    await evaluate(`(async()=>{
      const payload=${expansion ? 'window.expansionProject' : "{projectId:'default',workflowKind:'technical-plan'}"};
      const api=window.yibiao.technicalPlan.manageTenderFiles;
      if (payload.workflowKind === 'existing-plan-expansion') {
        const {bidSections} = await window.yibiao.technicalPlan.loadState(payload);
        await window.yibiao.technicalPlan.saveSelectedBidSection({...payload, sectionId:bidSections[0].id});
      }
      const {token}=await api({...payload,action:'begin'});
      const {files}=await api({...payload,token,action:'add'});
      await api({...payload,token,action:'apply',attributes:files});
    })()`);
    for (const mode of ['modern', 'classic']) {
      const host = expansion
        ? '.plan-expansion-import-panel'
        : mode === 'modern'
          ? '.modern-document-source'
          : '.analysis-import-card';
      await dimensions(1040, 720);
      await open(mode, step, host);
      await until('!!window.findButton("核对要求","#generation-smoke")');
      await check(host);
      await click('核对要求');
      await ready();
      assert(await evaluate('document.querySelector(".requirements-reader").innerText.includes("质保期")'));
      for (const [theme, w, h] of [
        ['classic', 1040, 720],
        ['aurora', 1280, 768],
        ['dark', 760, 600],
        ['dark', 960, 620],
      ]) {
        await dimensions(w, h);
        await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
        await check(card);
        await screenshot(step + '-' + mode + '-' + (w < 800 ? 'compact' : theme));
        assert(
          await evaluate(
            `(()=>{const list=document.querySelector('.requirements-list');list.scrollTop=list.scrollHeight;const ok=list.scrollTop>0;list.scrollTop=0;return ok;})()`,
          ),
        );
      }
      await inDialog('下一页');
      await until('document.querySelector(".requirements-index footer")?.innerText.includes("2 / 2")');
      await pointAt('.requirements-list button:last-child');
      await inDialog('上一页');
      await select('筛选状态', 'amended');
      assert(await evaluate('document.querySelector(".requirements-reader").innerText.includes("建议采用")'));
      await select('筛选状态', 'duplicate');
      await evaluate(`[...document.querySelectorAll('.requirements-list button')].find(b=>b.innerText.includes('应急预案')).click()`);
      await until('document.querySelector(".requirements-reader")?.innerText.includes("应急预案")');
      assert.equal(await evaluate('document.querySelectorAll(".requirements-source").length'), 2);
      await select('筛选状态', '');
      await select('筛选分类', '强制参数');
      assert(await evaluate('document.querySelector(".requirements-reader").innerText.includes("容灾")'));
      await select('筛选分类', '');
      await evaluate('document.querySelector(".requirements-filters input").focus()');
      await send('Input.insertText', { text: '响应时间' });
      await until('document.querySelector(".requirements-reader")?.innerText.includes("A2:A3")');
      assert(await evaluate('document.querySelector(".requirements-option label").innerText.includes("≤2秒")'));
      await screenshot(step + '-' + mode + '-excel');
      await search('长文验证');
      await until('document.querySelector(".requirements-reader")?.innerText.includes("长文验证")');
      await pointAt('.requirements-other input');
      assert(await evaluate('document.querySelector(".requirements-reader").scrollTop>0'));
      await search('');
      await until(`[...document.querySelectorAll('.requirements-list button')].some(b=>b.innerText.includes('质保期'))`);
      await evaluate(`[...document.querySelectorAll('.requirements-list button')].find(b=>b.innerText.includes('质保期')).click()`);
      await until('document.querySelector(".requirements-reader")?.innerText.includes("质保期")');
      if (mode === 'modern') {
        assert(!(await evaluate('!!window.findButton("确认要求",".requirements-dialog")')));
        await inDialog('定位待核对项（1）');
        const point = await pointAt('.requirements-option input', 1);
        for (const type of ['mousePressed', 'mouseReleased'])
          await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
        await until('document.querySelectorAll(".requirements-option input")[1].checked');
        await inDialog('关闭');
        await dialog('继续核对');
        await inDialog('确认要求');
        await until('!!document.querySelector(".requirements-summary .is-saved")');
      } else {
        assert(await evaluate('document.querySelectorAll(".requirements-option input")[1].checked'));
        await select('要求分类', '其他条款');
        await select('核对标段', 'n2');
        await dialog('放弃调整');
      }
      if (mode === 'modern') await select('核对标段', 'n2');
      await until(
        'document.querySelector(".requirements-reader")&&document.querySelector(".requirements-filters select").value==="n2"',
      );
      assert(!(await evaluate('document.querySelector(".requirements-list").innerText.includes("质保期")')));
      await select('核对标段', 'n1');
      await until('!!document.querySelector(".requirements-summary .is-saved")');
      assert(await evaluate('document.querySelectorAll(".requirements-option input")[1].checked'));
      await check(card);
      assert(
        await evaluate(`(()=>{
        const [a,b]=Array.from(document.querySelectorAll('.requirements-option input')).map(input=>getComputedStyle(input));
        return a.borderColor!==b.borderColor&&a.borderRadius==='50%'&&b.borderRadius==='50%';
      })()`),
        '已选项颜色应与未选项不同',
      );
      await screenshot(step + '-' + mode + '-confirmed');
      await inDialog(mode === 'modern' ? '用于写作' : '改用主文件');
      await until('!!document.querySelector(".basis-impact")');
      await check(card);
      await screenshot(step + '-' + mode + '-impact');
      await dimensions(760, 600);
      await check(card);
      if (!expansion) {
        assert(
          await evaluate(`(()=>{const list=document.querySelector('.basis-impact .requirements-list');
          list.scrollTop=list.scrollHeight;return list.scrollTop>0&&list.innerText.includes('保留正文');})()`),
          '影响列表滚动与已有正文提示',
        );
        await check(card);
      }
      await dimensions(960, 620);
      await inDialog('返回核对');
      await until('!!document.querySelector(".requirements-reader")');
      await inDialog(mode === 'modern' ? '用于写作' : '改用主文件');
      await until('!!document.querySelector(".basis-impact")');
      await inDialog('确认切换');
      await until('!!document.querySelector(".app-action-dialog-card")');
      assert(await evaluate('document.activeElement?.textContent==="取消"'));
      await dialog('取消');
      assert(await evaluate('!!document.querySelector(".basis-impact")'));
      const project = expansion ? 'window.expansionProject' : "{projectId:'default',workflowKind:'technical-plan'}";
      assert.equal(await evaluate(`window.yibiao.technicalPlan.loadState(${project}).then(p=>!!p.tenderFile.writing)`), mode !== 'modern');
      if (!expansion) {
        await evaluate('document.querySelector(".basis-tabs button:first-child").click()');
        await check(card);
        await screenshot(step + '-' + mode + '-changes');
        await evaluate('document.querySelector(".basis-tabs button:last-child").click()');
        await check(card);
        const suggested = await evaluate('document.querySelector(".basis-impact article input")?.checked');
        assert.equal(suggested, false, '修改建议默认不勾选');
        if (mode === 'modern') await evaluate('document.querySelector(".basis-transition input").click()');
        await evaluate('document.querySelector(".basis-impact article input").click()');
        await screenshot(step + '-' + mode + '-edits');
        await inDialog('切换并更新');
        await dialog('确认应用修改');
      } else {
        await inDialog('确认切换');
        await dialog('确认切换依据');
      }
      await closed();
      if (!expansion) {
        assert.equal(await evaluate('read().then(p=>p.outlineData.outline[1].content)'), mode === 'modern' ? '交付期限为45日。' : '交付期限为30日。');
        assert.equal(await evaluate('read().then(p=>p.globalFacts.length)'), mode === 'modern' ? 1 : 0);
      }
      await until('!!window.findButton("核对要求","#generation-smoke")');
      assert.equal(
        await evaluate(
          `window.yibiao.technicalPlan.loadState(${expansion ? 'window.expansionProject' : "{projectId:'default',workflowKind:'technical-plan'}"}).then(plan=>!!plan.tenderFile.writing)`,
        ),
        mode === 'modern',
      );
      await click('核对要求');
      await ready();
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      });
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      });
      await closed();
      assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
      console.log(
        '通过',
        step,
        mode,
        '三主题、分页、清单与原文滚动、鼠标命中、搜索和分类、冲突和补遗、来源、标段切换、确认和键盘关闭',
      );
    }

    // 从守矩启用并追加，到启象撤回。取消二次确认和最终保存都不能改变原写作版本。
    await click('核对要求');
    await ready();
    await inDialog('用于写作');
    await until('!!document.querySelector(".basis-impact")');
    await inDialog('确认切换');
    await dialog('确认切换依据');
    await until('!document.querySelector(".requirements-dialog") || !!window.findButton("完成",".requirements-dialog")');
    if (await evaluate('!!window.findButton("完成",".requirements-dialog")')) await inDialog('完成');
    await closed();
    const read = () => evaluate(`window.yibiao.technicalPlan.loadState(${expansion ? 'window.expansionProject' : "{projectId:'default',workflowKind:'technical-plan'}"})
      .then(p=>({id:p.tenderFile.writing?.id, count:p.tenderFile.fileCount, pending:!!p.tenderFile.writing?.pending,
        facts:p.globalFacts, outline:p.outlineData}))`);
    const before = await read();
    assert(before.id && !before.pending);
    const files = label => click(label, '.tender-files-dialog');
    pickPending();
    await click('添加或管理文件');
    await files('添加文件');
    await until('document.querySelector(".tender-file-list button:last-child")?.innerText.includes("未启用")');
    await files('核对变更');
    await until('document.querySelector(".tender-files-review")?.innerText.includes("继续使用原写作依据")');
    await files('确认应用');
    await dialog('确认变更');
    await until('!document.querySelector(".tender-files-dialog")');
    const pending = { ...before, count: before.count + 1, pending: true };
    assert.deepEqual(await read(), pending);
    await open('modern', step, expansion ? '.plan-expansion-import-panel' : '.modern-document-source');
    await click('添加或管理文件');
    await until('document.querySelector(".tender-file-list button:last-child")?.innerText.includes("未启用")');
    await evaluate('document.querySelector(".tender-file-list button:last-child").click()');
    await until('document.querySelector(".tender-files-preview")?.innerText.includes("驻场技术支持")');
    await screenshot(step + '-pending');
    await files('移除');
    await files('核对变更');
    await until('document.querySelector(".tender-files-review")?.innerText.includes("继续使用原写作依据")');
    await files('确认应用');
    await dialog('取消');
    assert.deepEqual(await read(), pending);
    await files('确认应用');
    await dialog('确认变更');
    await until('!document.querySelector(".tender-files-dialog")');
    assert.deepEqual(await read(), before);
    console.log('通过', step, '守矩追加、启象撤回未启用附件，确认可取消，写作版本和原稿保留');

    const project = expansion ? 'window.expansionProject' : "{projectId:'default',workflowKind:'technical-plan'}";
    assert(await evaluate(`(async()=>{
      const payload=${project}, api=window.yibiao.technicalPlan;
      if (${expansion}) await api.saveOutline({...payload,outlineData:{outline:[
        {id:'2',title:'交付安排'},{id:'3',title:'验收方案'},{id:'4',title:'售后保障'},
        ...Array.from({length:5},(_,i)=>({id:String(i+5),title:'项目资料管理 '+(i+1)}))
      ]}});
      for(const [nodeId,content] of [['2','交付期限为45日。'+'交接登记后做好资料留存。'.repeat(520)],['3','项目交付期限为45日。合同生效后45日内完成供货。'],['4','质保期为5年，含驻场服务。国产化适配：必须兼容国产系统。']])
        await api.saveChapterContent({...payload,nodeId,content});
      for (let i=5;i<=9;i++)
        await api.saveChapterContent({...payload,nodeId:String(i),content:'记录培训和交接信息。'});
      return true;
    })()`));
    const original = await read();
    for (const mode of ['modern', 'classic']) {
      await dimensions(960, 620);
      await open(mode, step, expansion ? '.plan-expansion-import-panel' : mode === 'modern' ? '.modern-document-source' : '.analysis-import-card');
      await click('添加或管理文件');
      await until('document.querySelectorAll(".tender-file-list button").length===6');
      await evaluate('[...document.querySelectorAll(".tender-file-list button")].find(b=>b.innerText.includes("招标补遗")).click()');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("调整为45日")');
      await files('移除');
      await files('核对变更');
      await until('!!document.querySelector(".tender-removal-impact")');
      const impact = await evaluate('document.querySelector(".tender-removal-impact").innerText');
      assert(impact.includes('交付期限为30日') && impact.includes('质保期'), impact);
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input").length'), 3);
      assert(impact.includes('删除整句'));
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input:checked").length'), 0);
      for (const [theme,w,h] of [['classic',1040,720],['aurora',1280,768],['dark',760,600]]) {
        await dimensions(w,h);
        await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
        await check('.tender-files-dialog');
        assert(await evaluate(`(()=>{const d=document.querySelector('.tender-files-review');
          return d.scrollWidth<=d.clientWidth+1 && d.scrollHeight>d.clientHeight;})()`));
      }
      await evaluate('document.querySelector(".tender-files-review").scrollTop=0');
      await files('移除并保留正文');
      await dialog('取消');
      assert.deepEqual(await read(), original);
      const toggleDeletion = () => evaluate('[...document.querySelectorAll(".tender-removal-choice")].find(el=>el.innerText.includes("删除整句")).querySelector("input").click()');
      await toggleDeletion();
      await files('移除并修改正文');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("删除 1 个完整句子")');
      await dialog('取消');
      await toggleDeletion();
      await evaluate('document.querySelector(".tender-removal-impact summary").click()');
      assert(await evaluate('document.querySelector(".tender-removal-impact details[open]").innerText.includes("招标补遗.md")'));
      await dimensions(960, 620);
      const point = await pointAt('.tender-removal-choice input');
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      await until('!!window.findButton("移除并修改正文",".tender-files-dialog")');
      await screenshot(step + '-' + mode + '-removal');
      const scope = value => evaluate(`document.querySelector('.tender-review-scope input[value="${value}"]').click()`);
      assert.equal(await evaluate('document.querySelector(".tender-review-scope input:checked").value'), 'related');
      await files('AI 深度复核');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("可能产生费用")');
      assert(await evaluate('document.querySelector(".app-action-dialog-card").innerText.includes("关联章节")'));
      await dialog('取消');
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input:checked").length'), 1);
      await scope('custom');
      await until('!!document.querySelector(".tender-review-filter input")');
      assert(!await evaluate('!!window.findButton("AI 深度复核",".tender-files-dialog")'));
      const filter = text => search(text, '.tender-review-filter input');
      await filter('3 验收');
      await until('document.querySelectorAll(".tender-review-list input").length===1');
      await files('全选搜索结果');
      await filter('');
      await until('document.querySelectorAll(".tender-review-list input").length>=8');
      assert.equal(await evaluate('document.querySelector(".tender-review-list input:checked").value'), '3');
      await files('清空选择');
      assert(!await evaluate('!!window.findButton("AI 深度复核",".tender-files-dialog")'));
      await evaluate(`document.querySelector('.tender-review-list input[value="3"]').click()`);
      for (const [theme,w,h] of [['classic',1040,720],['aurora',1280,768],['dark',760,600]]) {
        await dimensions(w,h);
        await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
        await check('.tender-files-dialog');
        assert(await evaluate(`(()=>{
          const list=document.querySelector('.tender-review-list'), pane=document.querySelector('.tender-files-review');
          return pane.scrollWidth<=pane.clientWidth+1 && list.scrollHeight>list.clientHeight && list.scrollTop>0;
        })()`));
      }
      await dimensions(1050,780);
      await evaluate('document.querySelector(".tender-review-list").scrollTop=0;document.querySelector(".tender-removal-impact").scrollIntoView({block:"start"})');
      await delay(160);
      await screenshot(step + '-' + mode + '-scope');
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input:checked").length'), 1);
      let completedBatches, remainingBatches;
      if (mode === 'modern') {
        await scope('all');
        await files('AI 深度复核');
        await dialog('开始复核');
        await until('document.querySelector(".tender-files-status")?.innerText.includes("AI 复核中")');
        const progress = await evaluate('document.querySelector(".tender-files-status").innerText');
        console.log(step, '模拟中途停止', progress);
        const [current, total] = progress.match(/\d+/g).map(Number);
        assert(current > 1 && current <= total, progress);
        completedBatches = current - 1;
        remainingBatches = total - completedBatches;
        await files('停止复核');
        await until('document.querySelector(".tender-deep-review")?.innerText.includes("已停止复核")');
        assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input:checked").length'), 1);
      }
      if (mode === 'modern') {
        assert(await evaluate('document.querySelector(".tender-review-scope input:checked").disabled'));
        await files('继续 AI 复核');
        await until(`document.querySelector(".app-action-dialog-card")?.innerText.includes("已完成 ${completedBatches} 批，只继续剩余的 ${remainingBatches} 批")`);
        await dialog('继续复核');
      } else {
        await files('AI 深度复核');
        await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("所选 1 节")');
        await dialog('开始复核');
      }
      await until('!!document.querySelector(".tender-ai-note")');
      const summary = await evaluate('document.querySelector(".tender-deep-review").innerText');
      assert(summary.includes(mode === 'modern' ? '全文已复核' : '指定章节已复核 1 /'), summary);
      console.log('通过', step, mode, '默认关联、指定搜索与勾选、清空、全文、确认范围、滚动及结果', summary.split('\n')[0]);
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input:checked").length'), 1);
      assert.equal(await evaluate('document.querySelectorAll(".tender-removal-choice input").length'), 4);
      assert(await evaluate('document.querySelector(".tender-removal-choice input:checked").parentElement.innerText.startsWith("交付期限为45日")'));
      await evaluate('document.querySelector(".tender-removal-choice input:checked").click()');
      for (const [theme,w,h] of [['aurora',1120,700],['classic',960,620],['dark',760,600]]) {
        await dimensions(w,h);
        await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
        await check('.tender-files-dialog');
      }
      await dimensions(1050,780);
      const aiIndex = await evaluate('[...document.querySelectorAll(".tender-removal-choice")].findIndex(el=>el.innerText.includes("合同生效后30日"))');
      assert(aiIndex>=0);
      const aiPoint = await pointAt('.tender-removal-choice input', aiIndex);
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, ...aiPoint, button: 'left', clickCount: 1 });
      await until('!!window.findButton("移除并修改正文",".tender-files-dialog")');
      await evaluate('document.querySelector(".tender-removal-impact").scrollIntoView({block:"start"})');
      await screenshot(step + '-' + mode + '-ai');
      await files('移除并修改正文');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("AI 提示的修改")');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("1 处正文")');
      await dialog('取消');
      assert.deepEqual(await read(), original);
      if (mode === 'modern') {
        await files('返回编辑');
        await files('取消');
        await dialog('放弃调整');
        await closed();
        assert.deepEqual(await read(), original);
      } else {
        await files('移除并修改正文');
        await dialog('确认移除并修改');
        await until('!document.querySelector(".tender-files-dialog")');
        if (await evaluate('!!window.findButton("完成",".requirements-dialog")')) await inDialog('完成');
        await closed();
        const result = await read();
        assert.equal(result.count, original.count - 1);
        assert(!result.id);
        assert.equal(result.outline.outline.find(c=>c.id==='2').content, original.outline.outline.find(c=>c.id==='2').content);
        assert.equal(result.outline.outline.find(c=>c.id==='3').content, '项目交付期限为45日。合同生效后30日内完成供货。');
        assert.equal(result.outline.outline.find(c=>c.id==='4').content, '质保期为5年，含驻场服务。国产化适配：必须兼容国产系统。');
      }
      console.log('通过', step, mode, '已启用附件移除、AI 深度复核、原句依据、未勾选保护、二次确认和小窗滚动');
    }
  }
}
module.exports = { samples, verify };
