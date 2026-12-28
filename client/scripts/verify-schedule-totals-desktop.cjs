// 由 verify-generation-safety-desktop.cjs --schedule-totals 在隔离的临时项目中运行。
const assert = require('node:assert/strict');

function seed(store) {
  require('./verify-bid-finishing-desktop.cjs').seed(store);
  store.updateTechnicalPlan({
    outlineData: { project_name: '工程附表复核', outline: [
      { id: '1', title: '施工组织', content: '劳动力峰值为 6 人。\n\n临时用地总面积为 12.5 平方米。' },
    ] },
  });
}

async function verify({ open, click, evaluate, until, send, scope }) {
  const inspect = () => evaluate(`window.yibiao.technicalPlan.industrySchedules({projectId:(${scope}).projectId, action:'inspect'})`);
  const select = async title => {
    await click('.schedule-workspace nav button span', title);
    await until(`document.querySelector('.schedule-editor header strong')?.innerText==='${title}'`);
  };
  const fill = async (row, col, value) => {
    await evaluate(`(() => {
      const el = document.querySelector('[data-cell="${row}-${col}"] textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles:true }));
    })()`);
  };
  const save = async () => {
    await click('.schedule-editor header button', '保存草稿');
    await until('document.querySelector(".schedule-workspace nav [data-current=true] small")?.innerText==="草稿"');
  };
  async function checkLocation(row, col, value) {
    await click('.schedule-checks button');
    await until(`document.activeElement===document.querySelector('[data-cell="${row}-${col}"] textarea')`);
    assert.equal(await evaluate('document.activeElement.value'), value, '只读定位不能改动单元格');
    assert(await evaluate(`(() => {
      const card = document.querySelector('.schedule-dialog');
      const sheet = document.querySelector('.schedule-content');
      const cell = document.activeElement.getBoundingClientRect(), box = sheet.getBoundingClientRect();
      return card.getBoundingClientRect().bottom <= innerHeight + 1 && sheet.scrollWidth <= sheet.clientWidth + 2
        && cell.left >= box.left && cell.right <= box.right + 1 && cell.top >= box.top && cell.bottom <= box.bottom + 1;
    })()`), '定位后单元格被遮挡或附表溢出窗口');
  }

  let signature;
  for (const [mode, theme, width] of [['classic', 'dark', 1050], ['modern', 'light', 1280]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile: false });
    await open(mode, 'content-edit', '.plan-tools-trigger', theme);
    const project = await inspect();
    signature ??= project.signature;
    assert.equal(project.signature, signature, '正文及资料应保持原样');
    assert.equal(project.claims.length, 2);
    await click('.plan-tools-trigger');
    await click('.plan-tools-menu button strong', '专项附表');
    await select('劳动力计划表');
    if (mode === 'classic') {
      await fill(0, 1, '焊工');
      await fill(0, 2, '3');
      await fill(0, 3, '0');
      await until('document.querySelector(".schedule-summary")?.innerText.includes("暂不计算峰值")');
      await fill(0, 4, '2');
      await click('.schedule-add');
      for (const [index, value] of ['电工', '1', '5', '0'].entries()) await fill(1, index + 1, value);
    }
    await until('document.querySelector(".schedule-summary")?.innerText.includes("劳动力峰值 5 人")');
    assert.equal(await evaluate('document.querySelectorAll(".schedule-stages button").length'), 3);
    assert.match(await evaluate('document.querySelector(".schedule-checks").innerText'), /施工组织.*第 1 行.*6 人/);
    await checkLocation(0, 3, '0');
    if (mode === 'classic') await save();
    await select('临时用地表');
    if (mode === 'classic') {
      await fill(0, 1, '工棚');
      await fill(0, 2, '12.4');
    }
    await until('document.querySelector(".schedule-summary")?.innerText.includes("12.4 平方米")');
    assert.match(await evaluate('document.querySelector(".schedule-checks").innerText'), /施工组织.*第 3 行.*12.5 平方米/);
    await checkLocation(0, 2, '12.4');
    if (mode === 'classic') await save();
    assert.equal((await inspect()).signature, signature);
    console.log(mode + ' 工程附表、阶段人数、用地面积、正文差异、回到单元格与草稿保持通过');
  }
}

module.exports = { seed, verify };
