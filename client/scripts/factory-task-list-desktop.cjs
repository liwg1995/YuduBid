// 由 verify-factory-acceptance-desktop 在独立用户目录内调用，沿用真实的任务摘要与预加载桥接。
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function verifyTaskList({ win, index, ipcMain, js, wait, inspect, item, detail }) {
  assert.equal(item.cursor, detail.cursor);
  assert.equal(item.nodeCount, detail.nodes.length);
  assert(!('nodes' in item) && !('artifacts' in item) && !('workspace' in item));

  const rows = Array.from({ length: 18 }, (_, i) => ({
    ...item, id: randomUUID(), title: '工单联调 ' + (i + 1), workflowName: '开发 SOP',
    status: 'ready', stage: '需求规格说明', cursor: 0,
    updatedAt: new Date(2026, 11, 30, 12, 59 - i).toISOString(),
  }));
  Object.assign(rows[0], { status: 'paused', stage: '开发实现', cursor: 6, developmentAction: 'select' });
  Object.assign(rows[1], { status: 'completed', repository: { category: 'attention', status: 'failed' } });
  Object.assign(rows[2], { status: 'completed', repository: { category: 'local', status: 'local' } });
  const replace = (channel, handler) => {
    ipcMain.removeHandler('factory:' + channel);
    ipcMain.handle('factory:' + channel, handler);
  };
  let slow;
  let listUnavailable = false;
  replace('requirement-list', () => {
    if (listUnavailable) throw Error('模拟队列暂时不可用');
    return rows;
  });
  replace('requirement-progress', async (_, id) => {
    const row = rows.find(r => r.id === id);
    if (row === rows[12]) await new Promise(resolve => { slow = resolve; });
    return { ...row, nodes: detail.nodes, roles: [], attempts: [], artifacts: [], progressSnapshot: true,
      workflow: detail.workflow, executor: 'model', sourceMode: 'new', description: row.title };
  });
  const open = section => win.loadFile(index, { query: { section } });
  const click = async selector => {
    const target = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(target + '?.offsetWidth && !' + target + '.disabled');
    await js(`(()=>{const node=${target};node.focus();node.click()})()`);
  };
  const fill = (name, text) => js(`(()=>{
    const field = document.querySelector('[aria-label="${name}"]');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(text)});
    field.dispatchEvent(new Event(field.tagName==='SELECT' ? 'change' : 'input', { bubbles:true }));
  })()`);
  const current = "document.querySelector('.factory-queue-item[aria-current] strong')?.innerText";
  const first = "document.querySelector('.factory-requirement-row strong')?.innerText";
  const panel = "document.querySelector('.factory-req-list-panel')";
  win.setContentSize(1512, 676);
  await open('factory-tasks');
  await wait(first + "==='工单联调 1'");
  assert.equal(await js("document.querySelector('.factory-requirement-row .factory-req-status').innerText"), '待选模块');
  await click('[data-filter=ready]');
  await wait(first + "==='工单联调 4'");
  assert.equal(await js("document.querySelector('.factory-step-number').innerText"), '0 / ' + detail.nodes.length);
  assert.equal(await js("document.querySelector('.factory-step-track span').style.width"), '0%');
  await click('[data-filter=all]');
  await fill('搜索需求', '待选择开发模块');
  await wait("document.querySelectorAll('.factory-requirement-row').length===1");
  await fill('搜索需求', '开发 标准流程');
  await wait("document.querySelectorAll('.factory-requirement-row').length===8");
  await click('.ant-pagination-item-2');
  await wait(first + "==='工单联调 9'");
  const top = await js(`(()=>{const list=${panel};list.scrollTop=list.scrollHeight;return list.scrollTop})()`);
  assert(top > 0);
  await click('.factory-requirement-row:nth-last-child(2)');
  await wait(current + "==='工单联调 16'");
  await click('.factory-queue [aria-label=上一页]');
  await wait("!document.querySelector('.factory-queue-item[aria-current]')");
  await click('.factory-queue-locate');
  await wait(current + "==='工单联调 16'");
  await fill('查找流程任务', rows[15].id.toUpperCase());
  await wait("document.querySelectorAll('.factory-queue-item').length===1");
  assert.equal(await js(current), rows[15].title);
  await fill('查找流程任务', '待选择开发模块');
  await wait("document.querySelector('.factory-queue-item strong')?.innerText==='工单联调 1'");
  await click('.factory-queue-locate');
  await wait(current + "==='工单联调 16'");

  await click('.factory-queue-item:first-child');
  await wait(current + "==='工单联调 13'");
  await click('.factory-queue-item:nth-child(2)');
  const heading = "document.querySelector('.factory-req-detail-heading h2')?.innerText";
  await wait(heading + "==='工单联调 14'");
  assert.equal(typeof slow, 'function');
  slow();
  await inspect('任务队列-切换');
  assert.equal(await js(heading), rows[13].title, '旧任务迟到的结果不得覆盖当前任务');
  await click('.factory-req-back');
  await wait(panel + "?.offsetWidth && " + first + "==='工单联调 9'");
  assert.equal(await js("document.querySelector('[aria-label=搜索需求]').value"), '开发 标准流程');
  assert(Math.abs(await js(panel + '.scrollTop') - top) < 2, '返回保留列表滚动位置');
  assert.equal(await js("document.activeElement.querySelector('strong')?.innerText"), rows[15].title);
  await click('.factory-task-sort:last-of-type');
  await wait(first + "==='工单联调 18'");
  await click('.factory-task-sort:first-of-type');
  await wait(first + "==='工单联调 1'");
  assert.equal(await js("document.querySelectorAll('.factory-requirement-row strong')[1].innerText"), rows[1].title);
  for (const width of [1220, 940, 620, 520]) {
    win.setContentSize(width, 760);
    await inspect('流程列表-' + width);
  }
  win.setContentSize(1512, 882);
  // 带任务编号直达详情。在队列读取失败时，详情应照常可用，重试时重新定位。
  listUnavailable = true;
  await js(`localStorage.setItem('factory-active-requirement', '${rows[15].id}')`);
  await open('factory-tasks');
  await wait("document.querySelector('.factory-flow-load-error')?.textContent.includes('任务队列刷新失败')");
  await wait(heading + "==='工单联调 16'");
  listUnavailable = false;
  await click('.factory-flow-load-error button');
  await wait(current + "==='工单联调 16'");
  assert(!await js("Boolean(document.querySelector('.factory-flow-load-error'))"));

  replace('deliverables-list', () => []);
  replace('deliverables-location', () => ({ root: '' }));
  await open('factory-archive');
  await wait("document.querySelector('[aria-label=交付状态]')");
  await fill('交付状态', 'attention');
  await wait("document.querySelectorAll('.factory-archive-card').length===1");
  await click('.factory-archive-card .factory-req-quiet');
  await click('.factory-req-back');
  await wait(panel + "?.offsetWidth && document.querySelector('[aria-label=交付状态]')?.value==='attention'");
  assert.equal(await js("document.querySelectorAll('.factory-archive-card').length"), 1);

  replace('conversation-deliveries-list', () => { throw Error('模拟对话成果不可用'); });
  replace('chat-project-list', () => [{ id: 'folder', name: '客户资料' }]);
  await open('factory-chat');
  await wait("document.querySelector('.factory-home-tasks [role=alert]')?.innerText.includes('对话成果读取失败')");
  await wait("document.querySelector('.factory-home-tasks')?.innerText.includes('交付失败')");
  assert.equal(await js("document.querySelectorAll('.factory-home-task').length"), 2);
  const folder = '.factory-chat-project-toggle';
  await click(folder);
  await fill('搜索对话', '资料');
  await wait("document.querySelector('.factory-chat-project-toggle')?.ariaExpanded==='true'");
  await fill('搜索对话', '');
  await wait("document.querySelector('.factory-chat-project-toggle')?.ariaExpanded==='false'");
  console.log('流程任务搜索与排序、跨页定位、慢响应隔离、队列重试、返回位置、档案筛选、对话容错与项目折叠检查通过。');
};
