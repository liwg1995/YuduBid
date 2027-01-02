const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

function seedFiles(root) {
  const dir = path.join(root, 'workspace', 'generated-images');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 58; i++) {
    const id = randomUUID();
    for (const ext of ['png', 'svg', 'json']) {
      const file = path.join(dir, 'figure-' + id + '.' + ext);
      fs.writeFileSync(file, '图片样本'.repeat(300), 'utf8');
      if (i < 56) fs.utimesSync(file, 1, 1);
    }
  }
}

async function verify({ send, evaluate, until, origin, delay, root }) {
  const click = async (name, scope = 'body') => {
    const button = `Array.from(document.querySelectorAll('${scope} button')).find(b=>b.innerText.trim()==='${name}'&&!b.disabled)`;
    await until('!!' + button);
    await evaluate(button + '.scrollIntoView({block:"center"})');
    await delay(200);
    assert(
      await evaluate(`(() => {
      const el=${button},r=el.getBoundingClientRect();
      if (!el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) return false;
      el.click();return true;
    })()`),
      name + ' 按钮被遮挡',
    );
    await delay(180);
  };
  for (const [mode, width, height, theme] of [
    ['modern', 1100, 720, 'dark'],
    ['classic', 760, 600, 'classic'],
  ]) {
    const count = mode === 'modern' ? 56 : 55;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(() => {
      localStorage.setItem('yudubid-modern-welcome-v2','seen');
      localStorage.setItem('yudubid-ui-appearance','${mode}');
      localStorage.setItem('yibiao-settings-active-tab','general');
      localStorage.setItem('yudubid-ui-theme','${theme}');
    })()`);
    await send('Page.navigate', { url: origin + '/?section=settings&test=' + mode });
    await until(`location.search.includes('test=${mode}') && !!document.querySelector('.settings-page')`);
    await click('管理存储空间');
    await click('预览方案清理');
    await until('!!document.querySelector(".bid-storage-list,.bid-storage-dialog [role=alert]")');
    const text = await evaluate('document.querySelector(".bid-storage-dialog").innerText');
    assert(text.includes('可清理 ' + count + ' 项') && text.includes('保留 2 项'), text.slice(0, 450));
    assert(await evaluate('document.querySelector(".bid-storage-dialog .danger-action").disabled'));
    await click('保留 2 项');
    assert(
      await evaluate(
        'document.querySelector(".bid-storage-list").innerText.includes("7 天") && !document.querySelector(".bid-storage-item input")',
      ),
    );
    await click('可清理 ' + count + ' 项');
    await evaluate('document.querySelector(".bid-storage-item input").click()');
    await until('document.querySelector(".bid-storage-summary").innerText.includes("已选 3 个文件")');
    await click('保留 2 项');
    assert(await evaluate('document.querySelector(".bid-storage-dialog .danger-action").disabled'));
    await click('可清理 ' + count + ' 项');
    if (process.env.TENDER_SHOTS) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.TENDER_SHOTS, 'storage-' + mode + '.png'), Buffer.from(data, 'base64'));
    }
    assert(
      await evaluate(`(() => {
      const card=document.querySelector('.bid-storage-dialog'), list=card.querySelector('.bid-storage-list');
      list.scrollTop=list.scrollHeight;
      return list.scrollTop>0 && list.clientHeight>100 && list.scrollWidth<=list.clientWidth+1 &&
        card.scrollWidth<=card.clientWidth+1 && card.getBoundingClientRect().bottom<=innerHeight;
    })()`),
      mode + ' 清单不能正常滚动',
    );
    const pageButton = (name) => evaluate(`document.querySelector('.bid-storage-dialog nav button[aria-label="${name}"]').click()`);
    const rows = () => evaluate('Array.from(document.querySelectorAll(".bid-storage-item"), row => row.innerText)');
    const paged = await rows();
    assert.equal(paged.length, 8);
    while (paged.length < count) {
      await pageButton('下一页');
      await until('document.querySelector(".bid-storage-list").scrollTop === 0');
      await delay(80);
      const items = await rows();
      assert.equal(items.length, Math.min(8, count - paged.length));
      paged.push(...items);
    }
    assert.equal(new Set(paged).size, count);
    assert(await evaluate(`document.querySelector('.bid-storage-dialog nav button[aria-label="下一页"]').disabled`));
    await click('移入回收站');
    await until('document.querySelector(".app-action-dialog-card")?.innerText.includes("1 项位于其他页")');
    await click('取消');
    const search = async (term) =>
      evaluate(`(() => {
      const input=document.querySelector('.bid-storage-filter input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(term)});
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await search('没有匹配项');
    await until('document.querySelector(".bid-storage-list").innerText.includes("未找到匹配的文件")');
    await click('移入回收站');
    assert(
      await evaluate('document.querySelector(".app-action-dialog-card").innerText.includes("1 项不在当前搜索结果中")'),
    );
    await click('取消');
    await search('');
    await until('!!document.querySelector(".bid-storage-item input:checked")');
    await click('移入回收站');
    await click('确认移入回收站');
    await until(`document.querySelector('.bid-storage-dialog')?.innerText.includes('可清理 ${count - 1} 项')`);
    assert.equal(fs.readdirSync(path.join(root, 'workspace', 'generated-images')).length, (count + 1) * 3);
    await click('返回存储空间');
    await click('关闭', '.storage-space-dialog');
    await until('!document.querySelector(".storage-space-dialog")');
    console.log('通过', mode, width, height, '方案清理、分组勾选、列表滚动、取消、确认和回收后刷新');
  }
}
module.exports = { seedFiles, verify };
