// 使用 verify-generation-safety-desktop.cjs 的临时账户，实际切换窗口大小和侧栏状态。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function verifyCompactMenu({ send, evaluate, until, origin, delay }) {
  await evaluate(`(()=>{
    localStorage.setItem('yudubid-ui-appearance','classic');
    localStorage.setItem('yudubid-ui-theme','dark');
    localStorage.setItem('yudubid-sidebar-collapsed','false');
    localStorage.setItem('yudubid-sidebar-groups-collapsed',JSON.stringify({presales:true}));
  })()`);
  await send('Page.navigate', { url: origin + '/?section=technical-plan&test=sidebar' });
  await until('!!document.querySelector(".sidebar [data-section-id=technical-plan].is-active")');
  const resize = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(480);
  };
  async function check(compact, collapsed = false) {
    const metrics = await evaluate(`(()=>{
      const bar=document.querySelector('.sidebar'), nav=bar.querySelector('nav');
      const box=bar.getBoundingClientRect(), link=nav.querySelector('.nav-item.is-active');
      const rect=link.getBoundingClientRect(), settings=bar.querySelector('.settings-trigger');
      const hit=el=>{const b=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));};
      const rows=[...nav.querySelectorAll('button')].map(el=>el.getBoundingClientRect());
      const clean=rows.every((r,i)=>!i || rows[i-1].bottom<=r.top+0.2);
      return {width:box.width, height:rect.height, visible:hit(link), settings:hit(settings),
        toggle:hit(bar.querySelector('.collapse-button')), description:!!link.querySelector('small').offsetHeight,
        name:!!link.querySelector('strong').offsetWidth, clean, overflow:nav.scrollWidth>nav.clientWidth+1,
        scroll:nav.scrollHeight>nav.clientHeight, stored:localStorage.getItem('yudubid-sidebar-collapsed')};
    })()`);
    const msg = JSON.stringify(metrics);
    assert(metrics.settings && metrics.toggle && metrics.visible && metrics.clean && !metrics.overflow, msg);
    assert.equal(metrics.name, !collapsed, msg);
    assert.equal(metrics.description, !compact && !collapsed, msg);
    assert.equal(metrics.stored, String(collapsed));
    if (collapsed) assert.equal(metrics.width, 86, msg);
    else if (compact) assert(metrics.width <= 227 && metrics.height >= 36 && metrics.height <= 44, msg);
    else assert.equal(metrics.width, 286, msg);
    return metrics;
  }
  for (const [width, height, compact] of [[1512,884,false],[1073,882,true],[1040,720,true],[1366,768,true],[1280,820,true]]) {
    await resize(width, height);
    const metrics = await check(compact);
    console.log('通过', width, height, '导航宽度', metrics.width, '菜单项高度', metrics.height);
    if (process.env.TENDER_SHOTS && width === 1073) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.TENDER_SHOTS,'sidebar.png'), Buffer.from(data,'base64'));
    }
  }
  for (const theme of ['classic', 'aurora', 'dark']) {
    await evaluate(`document.documentElement.dataset.uiTheme='${theme}'`);
    await delay(240);
    await check(true);
  }
  await evaluate("document.querySelector('.sidebar .nav-item.is-active').focus()");
  await until('!!document.querySelector(".tooltip-content")');
  await evaluate("document.querySelector('.sidebar .collapse-button').click()");
  await delay(550);
  await check(true, true);
  await resize(1512,884);
  await check(false, true);
  await evaluate("document.querySelector('.sidebar .collapse-button').click()");
  await delay(500);
  await check(false);
  await resize(1040,720);
  await evaluate("document.querySelector('[data-module-id=bid]').click()");
  await until('!document.querySelector(".sidebar [data-section-id=technical-plan]")');
  await resize(760,600);
  await until('!!document.querySelector(".sidebar [data-section-id=technical-plan]")');
  await resize(1040,720);
  assert.equal(await evaluate("document.querySelector('[data-module-id=bid]').ariaExpanded"),'false');
  await evaluate("document.querySelector('[data-module-id=bid]').click()");
  await delay(500);
  await check(true);
  assert(await evaluate(`(()=>{const nav=document.querySelector('.sidebar-nav');
    nav.scrollTop=nav.scrollHeight;
    return nav.scrollTop>0 && nav.getBoundingClientRect().bottom<=document.querySelector('.sidebar-footer').getBoundingClientRect().top;
  })()`));
  // 正在浏览下方分组时，切换该分组不应将导航拉回当前页面。
  for (const step of ['切换', '恢复']) {
    const group = await evaluate(`(() => {
      const nav = document.querySelector('.sidebar-nav');
      const button = [...nav.querySelectorAll('button[data-module-id]')].at(-1);
      button.scrollIntoView({block: 'center', behavior: 'instant'});
      button.click();
      return button.dataset.moduleId;
    })()`);
    await delay(800);
    const result = await evaluate(`(() => {
      const button = document.querySelector('.sidebar [data-module-id="${group}"]');
      const b = button.getBoundingClientRect();
      return { top: document.querySelector('.sidebar-nav').scrollTop, group: '${group}',
        visible: button.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)) };
    })()`);
    assert(result.visible, step + '分组后滚动位置异常 ' + JSON.stringify(result));
  }
  console.log('通过  提示、滚动、底部设置、分组切换保持可见和手动折叠状态');
};
