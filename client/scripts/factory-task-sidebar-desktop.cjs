module.exports = async ({ evaluate, uiWait, send, assert, fs, path, root, shots }) => {
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const button = (under, label) => evaluate(`[...document.querySelectorAll(${JSON.stringify(under + ' button')})]
    .find(button => button.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
  await button('.factory-page', '新建对话');
  await uiWait('[...document.querySelectorAll(".factory-page button")].some(button => button.textContent.trim() === "创建对话")');
  await button('.factory-page', '创建对话');
  await uiWait('document.querySelector(".factory-chat-list-row")');
  const { conversationId, taskId } = await evaluate(`(async () => {
    const factory = window.yibiao.factory;
    const conversationId = (await factory.conversationList())[0].id;
    const taskId = await factory.requirementCreate({
      title: '学生成绩管理系统 · 需求到交付完整流程',
      description: '验证对话中的任务侧栏',
      workflowId: 'personal-full-delivery', sourceMode: 'new', executor: 'model'
    });
    return { conversationId, taskId };
  })()`);
  const file = path.join(root, 'workspace', 'factory-requirements', taskId + '.json');
  const task = JSON.parse(fs.readFileSync(file, 'utf8'));
  task.originConversation = { id: conversationId, title: '任务侧栏验证', excerpt: '验证产物', at: new Date().toISOString() };
  task.artifacts = [
    { id: 'requirements', nodeId: 'clarify', path: 'requirement.md', content: '# 需求规格\n\n用于验证完整视图的文档正文。' },
    { id: 'design', nodeId: 'design', path: 'design.md', content: '# 软件设计正文' },
  ];
  task.status = 'needs-input';
  task.cursor = 6;
  task.developmentPlan = {
    revision: 1, status: 'running', mode: 'step', batches: [],
    modules: [{ id:'student', name:'学生端页面', status:'completed', previewRoute:'/scores', scope:'成绩界面', acceptance:'显示成绩', dependencies:[] }],
  };
  task.projectId = require('node:crypto').randomUUID();
  const workspace = path.join(root, 'workspace');
  const projectRoot = path.join(workspace, 'factory-code', task.projectId);
  const projectStore = path.join(workspace, 'factory-projects');
  fs.mkdirSync(path.join(projectRoot, 'source'), { recursive: true });
  fs.mkdirSync(projectStore, { recursive: true });
  fs.writeFileSync(path.join(projectStore, task.projectId + '.json'), JSON.stringify({
    id: task.projectId, root: fs.realpathSync(projectRoot), name: '侧栏测试工作区', requirementPrepared: true, runs: [], createdAt: new Date().toISOString()
  }), 'utf8');
  fs.writeFileSync(file, JSON.stringify(task), 'utf8');

  await click('.factory-chat-list-row button');
  const taskTrigger = '.factory-chat-view-task';
  await uiWait(`document.querySelector('${taskTrigger}[aria-expanded=false]')?.textContent.trim() === '查看任务'`);
  assert(await evaluate(`document.querySelector('${taskTrigger}').previousElementSibling.matches('.factory-workflow-status-label')`));
  await click(taskTrigger);
  const panel = '.factory-requirement-embedded';
  const timeline = panel + ' .factory-req-timeline';
  await uiWait(`document.querySelector('${timeline} details[open]') && document.querySelector('${taskTrigger}[aria-expanded=true]')`);
  await uiWait(`(() => {
    const track = document.querySelector('${timeline} ol').getBoundingClientRect();
    const active = document.querySelector('${timeline} li[data-state=current]').getBoundingClientRect();
    return track.width > 0 && active.left >= track.left - 1 && active.right <= track.right + 1;
  })()`);
  const currentStatus = timeline + ' li[data-state=current] .factory-req-node-status';
  assert(await evaluate(`(() => {
    const states=['done','current','next'].map(state=>document.querySelector('${timeline} li[data-state='+state+'] .factory-req-node-status'));
    return new Set(states.map(state=>getComputedStyle(state).color)).size===3;
  })()`), '完成、待补充与等待前序使用不同颜色');
  await send('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion',value:'no-preference'}] });
  assert(await evaluate(`(() => {
    const status=document.querySelector('${currentStatus}');
    status.dataset.state='running';
    const animation=getComputedStyle(status.querySelector('i')).animationName;
    status.dataset.state='input';
    return animation==='factory-loading-spin'&&getComputedStyle(status.querySelector('i')).animationName==='none';
  })()`), '执行中有动效，待补充保持静止');
  await send('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion',value:'reduce'}] });
  assert(await evaluate(`(() => {
    const status=document.querySelector('${currentStatus}');
    status.dataset.state='running';
    const animation=getComputedStyle(status.querySelector('i')).animationName;
    status.dataset.state='input';
    return animation==='none';
  })()`), '减少动态效果时使用静态标记');
  await send('Emulation.setEmulatedMedia', { features:[] });
  await button(panel + ' .factory-req-tabs', '开发计划');
  await button(panel + ' .factory-development-summary', '查看计划');
  await uiWait('document.querySelector(".factory-development-dialog button[aria-label=预览学生端页面]")');
  await click('.factory-development-dialog .app-dialog-close');
  await uiWait('!document.querySelector(".factory-development-dialog")');
  const overview = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, '任务侧栏-默认展开.png'), Buffer.from(overview.data, 'base64'));
  await button(panel + ' .factory-req-tabs', '阶段产物');
  await uiWait(`document.querySelector('${panel} .factory-deliverables-list')?.textContent.includes('需求规格说明书')`);
  assert(await evaluate(`!document.querySelector('${panel} .factory-deliverables-reader') &&
    !document.querySelector('${panel} .factory-req-runbar, ${panel} .factory-source-conversation')`));
  await click(panel + ' button[aria-label="更多操作"]');
  assert(await evaluate(`[...document.querySelectorAll('${panel} .factory-req-runbar button')]
    .some(button => button.textContent.includes('打开本次运行工作区') && button.getClientRects().length)`));
  await click(panel + ' button[aria-label="更多操作"]');

  for (const width of [1512, 768]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 882, deviceScaleFactor: 1, mobile: false });
    const layout = await evaluate(`(() => {
      const panel = document.querySelector('${panel}');
      const top = panel.getBoundingClientRect().top;
      const list = panel.querySelector('.factory-deliverables-list');
      return { listOffset: list.getBoundingClientRect().top - top, overflow: panel.scrollWidth - panel.clientWidth };
    })()`);
    assert(layout.listOffset < 360 && layout.overflow <= 1, `侧栏 ${width}px 布局：${JSON.stringify(layout)}`);
    if (width === 1512) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, '任务侧栏-阶段产物.png'), Buffer.from(shot.data, 'base64'));
    }
  }
  await evaluate(`(() => {
    const search = document.querySelector('${panel} input[aria-label="筛选交付物"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'design.md');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await uiWait(`!document.querySelector('${panel} .factory-deliverables-list').textContent.includes('需求规格说明书')`);
  await click(panel + ' .factory-deliverable-row input[type=checkbox]');
  assert(await evaluate(`[...document.querySelectorAll('${panel} .factory-deliverables-actions button')]
    .filter(button => !button.hidden && !button.disabled && button.textContent.startsWith('导出')).length === 2`));
  await click(timeline + ' summary');
  await uiWait(`!document.querySelector('${timeline} details').open`);
  await send('Emulation.clearDeviceMetricsOverride');
  await click(taskTrigger);
  await uiWait(`!document.querySelector('${panel}') && document.querySelector('${taskTrigger}[aria-expanded=false]')`);
  await click(taskTrigger);
  await uiWait(`document.querySelector('${timeline} details[open]')`);
  await uiWait(`document.querySelector('${panel} .factory-req-tabs')`);
  await button(panel + ' .factory-req-tabs', '阶段产物');
  await uiWait(`document.querySelector('${panel} button[aria-label="打开文件夹"]')`);
  task.status='paused';
  task.developmentPlan.status='ready';
  task.developmentPlan.revision++;
  task.developmentPlan.modules.push({id:'teacher',name:'教师端页面',scope:'教师端工作范围',acceptance:'提交成绩',dependencies:['student'],status:'pending'});
  task.developmentPlan.batches.push({id:'old',moduleIds:['teacher'],status:'parked',blockedReason:'此前已保留故障回执'});
  task.developmentPlan.batches.push({id:'latest',moduleIds:['teacher'],status:'parked',blockedReason:'最近一次受阻原因'});
  fs.writeFileSync(file,JSON.stringify(task),'utf8');
  await evaluate(`(async()=>{const task=await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)});window.dispatchEvent(new CustomEvent('factory-workflow-progress-updated',{detail:task}));})()`);
  await uiWait('document.querySelector("[data-development-open].factory-development-dock-action")?.textContent.includes("处理受阻模块")');
  await click('[data-development-open].factory-development-dock-action');
  await uiWait('document.querySelector(".factory-development-dialog li[data-state=blocked]")');
  assert(await evaluate(`(() => {
    const dialog=document.querySelector('.factory-development-dialog');
    const row=dialog.querySelector('li[data-state=blocked]');
    return row.querySelector('input').checked&&row.textContent.includes('受阻待续')&&
      row.querySelector('details p:nth-of-type(2)').textContent.includes('最近一次受阻原因')&&
      !dialog.querySelector('[aria-label="受阻待续模块"]')&&!dialog.querySelector('li[data-state=completed] details').open;
  })()`));
  await click('.factory-development-dialog .app-dialog-close');
  await uiWait('!document.querySelector(".factory-development-dialog")');
  await click(panel + ' button[aria-label="完整任务视图"]');
  await uiWait('document.querySelector(".factory-deliverables-document")?.textContent.includes("用于验证完整视图的文档正文")');
  console.log('任务侧栏桌面通过：独立查看任务按钮、默认展开并定位当前节点、宽窄布局、产物筛选与导出入口、完整视图预览。');
};
