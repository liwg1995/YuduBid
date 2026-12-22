const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function verifyChapterRewrite({ send, evaluate, until, delay, click, scroll, mode, scope }) {
  const actions = '.quality-dialog .app-dialog-actions button';
  const preview = '.revision-dialog .app-dialog-actions button';
  const confirm = '.app-action-dialog-card button';
  const read = () =>
    evaluate(`window.yibiao.technicalPlan.loadState(${scope}).then(p=>p.outlineData.outline.map(c=>c.content))`);
  const original = await read();
  const shoot = async (name) => {
    if (!process.env.TENDER_SHOTS) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.TENDER_SHOTS, `${name}-${mode}.png`), Buffer.from(data, 'base64'));
  };
  const measure = async (name, selector) => {
    for (const [width, height, theme] of [
      [1512, 884, 'dark'],
      [1100, 720, 'aurora'],
      [760, 600, 'classic'],
    ]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
      await delay(300);
      await shoot(name + '-' + width);
      const errors = await evaluate(`(() => {
        const dialog=document.querySelector('${selector}');
        const r=dialog.getBoundingClientRect(), errors=[];
        if(r.left<0||r.right>innerWidth||r.top<0||r.bottom>innerHeight) errors.push('弹窗越界');
        for(const el of dialog.querySelectorAll('.quality-workspace,.quality-filter,.quality-advice,.quality-detail,.chapter-review-scroll,.quality-items,.chapter-direction,.revision-review,.revision-scroll,.app-dialog-actions')){
          if(el.scrollWidth>el.clientWidth+1) errors.push(el.className+' 横向溢出');
        }
        const filter=dialog.querySelector('.quality-filter select');
        if(filter && !dialog.querySelector('.quality-kind > svg')?.getBoundingClientRect().width) errors.push('正文筛选缺少下拉箭头');
        for(const el of dialog.querySelectorAll('.app-dialog-close, .quality-sections button, .app-dialog-actions button, .revision-detail header button, .chapter-direction textarea, .quality-filter input, .quality-filter select, .chapter-issue:first-child .chapter-issue-meta button, .chapter-issue:first-child input')){
          const box=el.getBoundingClientRect();
          if(!el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))) errors.push((el.innerText || el.className || el.tagName)+' 被遮挡');
        }
        return errors;
      })()`);
      assert.deepEqual(errors, [], mode + ' ' + name + ' ' + width + ' ' + errors);
    }
  };

  async function selectConflict() {
    await click('.plan-tools-trigger');
    await click('.plan-tools-menu strong', '综合质量报告');
    await click('.quality-sections button:nth-child(5)');
    await until('document.querySelector(".quality-reference")?.innerText.includes("部署项目.md")');
    await click(actions, '按章复核');
    await until('document.querySelector(".chapter-issue")?.innerText.includes("部署项目.md")');
    await click('.chapter-issue input');
  }
  await selectConflict();
  await click('.chapter-evidence summary');
  assert.equal(await evaluate('document.querySelector(".chapter-issue").innerText.includes("**")'), false);
  await evaluate('document.querySelector(".chapter-direction textarea").focus()');
  await send('Input.insertText', {
    text: '按招标文件核对项目经理。' + (mode === 'classic' ? '保留无关内容。'.repeat(90) : ''),
  });
  await measure('review', '.quality-dialog');
  await scroll('.chapter-review .quality-items');
  await scroll('.chapter-review-scroll');
  await evaluate('document.querySelector(".chapter-review input[type=search]").focus()');
  await send('Input.insertText', { text: '无匹配项' });
  await until(
    '!document.querySelector(".chapter-review-body") && document.querySelector(".quality-dialog .app-dialog-actions .primary-action").disabled',
  );
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Backspace',
    code: 'Backspace',
    windowsVirtualKeyCode: 8,
    commands: ['SelectAll', 'DeleteBackward'],
  });
  await until('document.querySelector(".chapter-issue input:checked")!=null');
  await click(actions, 'AI 重写本节');
  await click(confirm, '取消');
  assert.deepEqual(await read(), original);
  assert.equal(
    await evaluate(
      `window.yibiao.technicalPlan.contentRevision({action:'inspect',projectId:'default'}).then(v=>!!v.draft)`,
    ),
    false,
  );
  await click(actions, 'AI 重写本节');
  await click(confirm, '生成预览');
  await until('!!document.querySelector(".revision-chapter-dialog .revision-change input")');
  assert.deepEqual(await read(), original);
  assert(await evaluate('document.querySelector(".revision-dialog .app-dialog-actions .primary-action").disabled'));
  await click('.revision-dialog .app-dialog-close');
  await selectConflict();
  await click(actions, 'AI 重写本节');
  await click(confirm, '查看已有预览');
  await until('!!document.querySelector(".revision-chapter-dialog .revision-change input")');
  await click('.revision-change input');
  await measure('preview', '.revision-chapter-dialog');
  if (mode === 'classic') {
    await click('.revision-instruction summary');
    await scroll('.revision-sidebar .revision-scroll');
    await click('.revision-instruction summary');
  }
  await click('.revision-detail header button', '预览勾选结果');
  await until('!!document.querySelector(".bid-version-diff")');
  assert(
    await evaluate('["张三","王五"].every(s=>document.querySelector(".revision-detail").innerText.includes(s))'),
  );
  await shoot('compare');
  await click(preview, '应用勾选项');
  await click(confirm, '取消');
  assert.deepEqual(await read(), original);
  await click(preview, '应用勾选项');
  await click(confirm, '确认应用');
  await until('!document.querySelector(".revision-dialog")');
  assert.deepEqual(await read(), [original[0].replace('张三', '王五'), ...original.slice(1)]);
  await send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 884, deviceScaleFactor: 1, mobile: false });
  await delay(300);
  await click('.plan-tools-trigger');
  await click('.plan-tools-menu strong', '全文调整');
  await click(preview, '撤销上一批');
  await click(confirm, '撤销修改');
  await until('!document.querySelector(".revision-dialog")');
  assert.deepEqual(await read(), original);
  console.log('通过', mode, '按章复核、滚动与按钮、取消、重写比对、确认应用及撤销');

  await click('.plan-tools-trigger');
  await click('.plan-tools-menu strong', '综合质量报告');
  await click('.quality-sections button:nth-child(3)');
  await until('!!document.querySelector(".quality-filter select")');
  for (const [key, label] of [
    ['duplicate', '重复段落'],
    ['vague', '空泛承诺'],
    ['boilerplate', '套话'],
    ['near', '近义重复'],
  ]) {
    await evaluate(`(() => {
      const select=document.querySelector('.quality-filter select');
      select.value='${key}';
      select.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await until(`document.querySelector(".quality-detail h3")?.innerText.includes('${label}')`);
    assert(await evaluate('!!document.querySelector(".quality-detail .quality-advice")'));
  }
  assert.equal(await evaluate('document.querySelectorAll(".quality-comparison .quality-place").length'), 2);
  await measure('writing', '.quality-dialog');
  await scroll('.quality-detail');
  await click('.quality-comparison .quality-place:nth-child(2)');
  await until(
    'CSS.highlights.has("bid-quality") && Array.from(CSS.highlights.get("bid-quality"))[0].toString().includes("实施团队每周采集")',
  );
  await click('.plan-tools-trigger');
  await click('.plan-tools-menu strong', '综合质量报告');
  await until('!!document.querySelector(".quality-filter input")');
  await evaluate('document.querySelector(".quality-filter input").focus()');
  await send('Input.insertText', { text: '近义重复' });
  await until(
    'document.querySelectorAll(".quality-items button").length===1 && !!document.querySelector(".quality-advice")',
  );
  await click(actions, '按章复核');
  await until('document.querySelector(".chapter-issue")?.innerText.includes("近义重复")');
  await click('.chapter-issue input');
  await click('.chapter-evidence summary');
  await measure('writing-review', '.quality-dialog');
  await scroll('.chapter-review-scroll');
  await click(actions, 'AI 重写本节');
  await click(confirm, '生成预览');
  await until('document.querySelector(".revision-change")?.innerText.includes("梳理运行问题")');
  await click('.revision-change input');
  await click('.revision-detail header button', '预览勾选结果');
  await until('!!document.querySelector(".bid-version-diff")');
  await measure('writing-preview', '.revision-chapter-dialog');
  await scroll('.revision-sidebar .revision-scroll');
  await click(preview, '放弃预览');
  await click(confirm, '放弃预览');
  await until('!document.querySelector(".revision-dialog")');
  assert.deepEqual(await read(), original);
  await send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 884, deviceScaleFactor: 1, mobile: false });
  console.log('通过', mode, '正文质量分类、双向原文对照、定向重写、对比滚动和放弃预览');

  await click('.plan-tools-trigger');
  await click('.plan-tools-menu strong', '综合质量报告');
  await click('.quality-sections button:nth-child(4)');
  await until('!!document.querySelector(".quality-filter select[aria-label=筛选事实与资信]")');
  async function facts(key, label) {
    await evaluate(`(() => {
      const select=document.querySelector('.quality-filter select');
      select.value='${key}';
      select.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await until(`document.querySelector(".quality-detail h3")?.innerText.includes('${label}')`);
  }
  await facts('certificate', '企业资质');
  await facts('project', '项目业绩');
  await facts('missing', '缺少佐证');
  await facts('found', '响应时间');
  assert(await evaluate('document.querySelector(".quality-reference").innerText.includes("0.35 秒")'));
  assert(!(await evaluate('document.querySelector(".quality-dialog .app-dialog-actions").innerText.includes("按章复核")')));
  await facts('product', '资料不一致');
  assert.equal(await evaluate('document.querySelectorAll(".quality-items button").length'), 2);
  await measure('evidence', '.quality-dialog');
  await scroll('.quality-detail');
  await facts('conflict', '资料不一致');
  await evaluate('document.querySelector(".quality-filter input").focus()');
  await send('Input.insertText', {text:'星舟服务器产品手册'});
  await until('document.querySelector(".quality-reference")?.innerText.includes("第 2 行")');
  await click(actions,'按章复核');
  await until('document.querySelector(".chapter-issue")?.innerText.includes("64 GB")');
  const evidenceRows = await evaluate(`Array.from(document.querySelectorAll('.chapter-issue'), item => ({
    label:item.querySelector('label').innerText, editable:!!item.querySelector('input'),
  }))`);
  const manual = evidenceRows.filter(row => /缺少佐证|资料不一致/.test(row.label));
  assert.equal(manual.length, 3, JSON.stringify(evidenceRows));
  assert(manual.every(row => !row.editable), JSON.stringify(evidenceRows));
  console.log('通过', mode, '只读来源检查', manual.length, '项，同章其他问题', evidenceRows.length-manual.length, '项');
  await measure('evidence-review', '.quality-dialog');
  await click('.chapter-issue-meta button','查看原文');
  await until('CSS.highlights.has("bid-quality") && Array.from(CSS.highlights.get("bid-quality"))[0].toString().includes("128 GB")');
  assert.deepEqual(await read(), original);
  await send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 884, deviceScaleFactor: 1, mobile: false });
  console.log('通过', mode, '事实与资信来源、冲突、资料筛选、只读复核及原文跳转');
};
