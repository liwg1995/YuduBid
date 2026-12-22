// 在 verify-generation-safety-desktop.cjs 的隔离用户目录和真实 preload 下运行。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function verifyFiles({ open, dialog, click, evaluate, send, until, delay, readTrace, pick, sample, workbook, attachments }) {
  const inDialog = (name) => click(name, '.tender-files-dialog');
  const shot = async (name) => {
    if (!process.env.TENDER_SHOTS) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.TENDER_SHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };
  const drop = async (files, selector) => {
    const point = await evaluate('(()=>{const r=document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
    const data = { items: [], files, dragOperationsMask: 1 };
    const dispatch = type => send('Input.dispatchDragEvent', { type, ...point, data });
    await dispatch('dragEnter');
    await dispatch('dragOver');
    await until('!!document.querySelector("[data-tender-drag]")');
    await dispatch('drop');
    await until('!document.querySelector("[data-tender-drag]")');
  };
  const bounds = async (selector) => {
    const issues = await evaluate(`(()=>{
      const root=document.querySelector('${selector}');
      const issues=[];
      if(!root || root.scrollWidth>root.clientWidth+2)issues.push('横向溢出');
      const actions = [...root.querySelectorAll('.tender-files-actions > button,.analysis-actions > button')];
      if(actions.some(b=>b.scrollWidth>b.clientWidth+1))issues.push('操作文字超出按钮');
      if(new Set(actions.map(b=>b.getBoundingClientRect().top)).size>1)issues.push('操作按钮换行');
      for(const b of root.querySelectorAll('button:not(:disabled),input,select')){
        if(!b.offsetWidth || b.closest('.tender-file-list'))continue;
        const box=b.getBoundingClientRect();
        const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
        if(box.bottom>innerHeight+1||box.top<0||!b.contains(hit))issues.push(b.innerText||b.tagName);
      }
      return issues;
    })()`);
    assert.deepEqual(issues, [], selector + ': ' + issues.join(','));
  };
  const close = async () =>
    until(
      '!document.querySelector(".tender-files-dialog,.app-action-dialog-card")&&getComputedStyle(document.body).pointerEvents!=="none"',
    );
  for (const step of ['document-analysis', 'expansion']) {
    const expansion = step === 'expansion';
    for (const mode of ['modern', 'classic']) {
      const panel = expansion
        ? '.plan-expansion-import-panel'
        : mode === 'modern'
          ? '.modern-document-source'
          : '.analysis-import-card';
      await send('Emulation.setDeviceMetricsOverride', {
        width: 1040,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await open(mode, step, panel);
      await until('!!window.findButton("添加或管理文件","#generation-smoke")');
      await bounds(panel);
      assert(!(await evaluate('!!window.findButton("添加文件","#generation-smoke")')));
      assert(!(await evaluate('!!window.findButton("查看内容","#generation-smoke")')));
      await shot(step + '-' + mode);
      await click('添加或管理文件');
      await until('!!document.querySelector(".tender-files-preview")?.innerText.match(/测试资料|三个月交付/)');
      if (step === 'document-analysis' && mode === 'modern') {
        assert.deepEqual(readTrace().trim().split('\n'), ['begin ok', 'preview ok']);
      }
      pick('cancel');
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-status")?.innerText.includes("已取消选择")');
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("验收记录")');
      assert.equal(await evaluate('document.querySelectorAll(".tender-file-list button").length'), 13);
      for (const [theme, width, height] of [
        ['classic', 1040, 720],
        ['aurora', 1280, 768],
        ['dark', 960, 620],
      ]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
        await delay(250);
        await bounds('.tender-files-dialog');
        const contrast = await evaluate(`(()=>{
          const th = document.querySelector('.tender-files-preview th');
          const css = getComputedStyle(th);
          const luminance = value => value.match(/[0-9.]+/g).slice(0,3).reduce((sum,n,i)=>{
            const c = Number(n)/255;
            return sum + [0.2126,0.7152,0.0722][i] * (c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
          },0);
          const a=luminance(css.color), b=luminance(css.backgroundColor);
          return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
        })()`);
        assert(contrast >= 4.5, mode + ' ' + theme + ' 表头对比度 ' + contrast);
        await shot(step + '-' + mode + '-' + theme);
        assert(
          await evaluate(`['.tender-file-list','.tender-files-preview'].every(s=>{
          const el=document.querySelector(s);el.scrollTop=el.scrollHeight; const ok=el.scrollTop>0;el.scrollTop=0;return ok;
        })`),
        );
      }
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-error")?.innerText.includes("重复")');
      assert.equal(await evaluate('document.querySelectorAll(".tender-file-list button").length'), 13);
      assert(!(await evaluate('document.querySelector(".tender-files-error").innerText.includes("remote method")')));
      await bounds('.tender-files-dialog');
      await evaluate(`document.querySelector('.tender-file-list button:last-child').click()`);
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("交付与验收要求 11")');
      await inDialog('设为主文件');
      await inDialog('核对变更');
      await until('!!document.querySelector(".tender-files-review")');
      assert(
        await evaluate(
          `document.querySelector('.tender-files-review').innerText.includes('${expansion ? '已扩写正文会保留' : '清空标段'}')`,
        ),
      );
      await bounds('.tender-files-dialog');
      await shot('review-' + step);
      await inDialog('返回编辑');
      await evaluate(`document.querySelectorAll('.tender-file-list button')[1].click()`);
      await inDialog('设为主文件');
      await evaluate(`document.querySelector('.tender-file-list button:last-child').click()`);
      await inDialog('移除');
      await inDialog('核对变更');
      if (mode === 'modern') {
        await inDialog('返回编辑');
        await inDialog('取消');
        await dialog('继续编辑');
        await inDialog('取消');
        await dialog('放弃调整');
        await close();
        assert(await evaluate('!!window.findButton("添加或管理文件","#generation-smoke")'));
      } else {
        await inDialog('确认应用');
        await close();
        await click('添加或管理文件');
        await until('document.querySelectorAll(".tender-file-list button").length===12');
        await until('!document.querySelector(".app-toast.is-success")');
        await bounds('.tender-files-dialog');
        await inDialog('取消');
        await close();
      }
      assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
      console.log('通过', step, mode, '三主题、长文件名、独立滚动、核对、取消和提交');
    }
  }
  for (const step of ['document-analysis', 'expansion']) {
    const expansion = step === 'expansion';
    for (const mode of ['modern', 'classic']) {
      await evaluate(`(async()=>{
        const workflowKind = '${expansion ? 'existing-plan-expansion' : 'technical-plan'}';
        const {project} = await window.yibiao.technicalPlan.createProject({workflowKind,projectName:'首次导入-${mode}'});
        if (${expansion}) window.expansionProject.projectId = project.id;
        else window.tenderTestId = project.id;
        window.importedCount = async () => (await window.yibiao.technicalPlan.loadState({workflowKind,projectId:project.id})).tenderFile?.fileCount || 0;
      })()`);
      const panel = expansion ? '.plan-expansion-import-panel' : mode === 'modern' ? '.modern-document-source' : '.analysis-import-card';
      await open(mode, step, panel);
      await bounds(panel);
      await shot('empty-' + step + '-' + mode);
      const choose = '选择文件（可多选）';
      await drop([sample], panel);
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
      assert.equal(await evaluate('importedCount()'), 0);
      await inDialog('取消');
      await dialog('放弃调整');
      await close();
      const before = readTrace();
      await click(choose);
      await until('!!document.querySelector(".tender-files-empty:enabled")');
      assert.equal(readTrace().slice(before.length).trim(), 'begin ok', '首次进入只应打开文件管理');
      await bounds('.tender-files-dialog');
      await delay(240);
      await shot('manager-' + step + '-' + mode);
      pick('cancel');
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-status")?.innerText.includes("已取消选择")');
      await drop([sample, workbook], '.tender-files-empty');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
      assert.equal(await evaluate('document.querySelectorAll(".tender-file-list button").length'), 2);
      await inDialog('移除');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("测试终端")');
      await drop([attachments[0]], '.tender-files-preview');
      await until('!!document.querySelector(".tender-files-preview th")');
      await drop([workbook], '.tender-files-nav');
      await until('document.querySelector(".tender-files-error")?.innerText.includes("重复")');
      assert.equal(await evaluate('document.querySelectorAll(".tender-file-list button").length'), 2);
      await inDialog('取消');
      await dialog('放弃调整');
      await close();
      assert.equal(await evaluate('importedCount()'), 0);
      await click(choose);
      pick('single');
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
      assert.equal(await evaluate('importedCount()'), 0);
      await bounds('.tender-files-dialog');
      await shot('staged-' + step + '-' + mode);
      await inDialog('确认导入');
      await close();
      await click('添加或管理文件');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
      await bounds('.tender-files-dialog');
      await shot('saved-' + step + '-' + mode);
      await inDialog('移除');
      await until('document.querySelector(".tender-files-empty")?.innerText.includes("全部文件待移除")');
      assert.equal(await evaluate('importedCount()'), 1);
      await inDialog('核对变更');
      await until('!!document.querySelector(".tender-files-review")');
      const impact = await evaluate('document.querySelector(".tender-files-review").innerText');
      assert(impact.includes(expansion ? '已扩写正文会保留' : '全部正文（包括手动修改）'));
      assert(impact.includes('项目快照'));
      if (expansion) assert(impact.includes('保留的正文可能仍含旧要求'));
      await bounds('.tender-files-dialog');
      await shot('remove-review-' + step + '-' + mode);
      await inDialog('移除全部文件');
      await until('!!window.findButton("确认移除并清空",".app-action-dialog-card")');
      await delay(240);
      await bounds('.app-action-dialog-card');
      await shot('remove-confirm-' + step + '-' + mode);
      await dialog('取消');
      assert.equal(await evaluate('importedCount()'), 1);
      await inDialog('移除全部文件');
      await dialog('确认移除并清空');
      await close();
      await until('!!window.findButton("选择文件（可多选）","#generation-smoke")');
      assert.equal(await evaluate('importedCount()'), 0);
      assert(!(await evaluate('document.querySelector("#generation-smoke").innerText.includes("三个月交付")')));
      await bounds(panel);
      console.log('通过', step, mode, '已保存末份移除、影响提示、取消、确认、清空预览');
      await click(choose);
      pick('single');
      await inDialog('添加文件');
      await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
      const single = mode === 'classic';
      if (single) {
        await inDialog('确认导入');
        await close();
        await until('!!window.findButton("添加或管理文件","#generation-smoke")');
        assert.equal(await evaluate('importedCount()'), 1);
        await click('添加或管理文件');
        await until('!!document.querySelector(".tender-files-preview")');
        assert(await evaluate('!!window.findButton("移除",".tender-files-dialog")'));
      } else {
        pick('cancel');
        await inDialog('添加文件');
        await until('document.querySelector(".tender-files-status")?.innerText.includes("已取消选择")');
        await inDialog('移除');
        await until('!!document.querySelector(".tender-files-empty:enabled")');
      }
      await inDialog('添加文件');
      await until('!!document.querySelector(".tender-files-preview th")');
      const count = single ? 13 : 12;
      assert.equal(await evaluate('document.querySelectorAll(".tender-file-list button").length'), count);
      assert.equal(await evaluate('importedCount()'), single ? 1 : 0);
      await inDialog('核对变更');
      await inDialog('确认应用');
      await close();
      await until('!!window.findButton("核对要求","#generation-smoke")');
      assert.equal(await evaluate('importedCount()'), count);
      assert(!(await evaluate('!!window.findButton("查看内容","#generation-smoke")')));
      await bounds(panel);
      await shot('multiple-' + step + '-' + mode);
      await click('添加或管理文件');
      await until('!!document.querySelector(".tender-files-preview")');
      await inDialog('移除');
      await until('document.querySelectorAll(".tender-file-list button").length===' + (count - 1));
      await inDialog('核对变更');
      await until('document.querySelector(".tender-files-review strong")?.innerText.includes("→")');
      await inDialog('确认更换主文件');
      await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("作为新主文件")');
      await dialog('取消');
      await inDialog('返回编辑');
      await inDialog('取消');
      await dialog('放弃调整');
      await close();
      assert.equal(await evaluate('importedCount()'), count);
      console.log('通过', step, mode, '卡片拖入、先管理、拖入多份和追加、重复、放弃、' + (single ? '单份确认后追加' : '移除末份再多选') + '、保存前后文件数量');
    }
  }
  await evaluate(`(async()=>{
    const params={workflowKind:window.expansionProject.workflowKind,projectName:'首次多选'};
    const result=await window.yibiao.technicalPlan.createProject(params);
    window.expansionProject.projectId=result.project.id;
  })()`);
  await open('modern', 'expansion', '.plan-expansion-import-panel');
  await click('选择文件（可多选）');
  await inDialog('添加文件');
  await until('document.querySelectorAll(".tender-file-list button").length===12');
  await inDialog('替换');
  await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
  await evaluate(`(()=>{
    const select=document.querySelector('.tender-files-fields select');
    select.value='技术规范';select.dispatchEvent(new Event('change',{bubbles:true}));
    document.querySelector('.tender-files-fields input').focus();
  })()`);
  await send('Input.insertText', { text: '二标段' });
  await inDialog('核对变更');
  await until('document.querySelector(".tender-files-review")?.innerText.includes("技术规范 · 二标段")');
  await bounds('.tender-files-dialog');
  await inDialog('确认应用');
  await close();
  await click('添加或管理文件');
  await until('document.querySelector(".tender-files-fields input")?.value==="二标段"');
  await until('document.querySelector(".tender-files-preview")?.innerText.includes("三个月交付")');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await close();
  await bounds('.plan-expansion-import-panel');
  await click('添加或管理文件');
  await until('document.querySelectorAll(".tender-file-list button").length===12');
  await evaluate(`document.querySelector('.tender-file-list button:last-child').click()`);
  await inDialog('设为主文件');
  await inDialog('核对变更');
  await inDialog('确认更换主文件');
  await dialog('取消');
  assert(await evaluate('!!document.querySelector(".tender-files-review")'));
  await inDialog('确认更换主文件');
  await dialog('确认更换并清空');
  await close();
  await until('document.querySelector(".plan-expansion-source-preview")?.innerText.includes("验收要求 11")');
  assert.equal(await evaluate('read().then(p=>p.outlineData.outline[0].content)'), '人工实施终稿。');
  assert.doesNotMatch(readTrace(), /已关闭或过期|文件正在解析/);
  console.log('通过  严格模式单会话、首次多选、替换、分类与标段编辑、持久化、Escape 关闭和主文件切换');
};
