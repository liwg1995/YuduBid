module.exports = async function({evaluate, uiWait, send, delay, assert, fs, path, shots}) {
  const button = label => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  async function click(label) {
    const target = button(label);
    await uiWait(`${target} && !${target}.matches(':disabled')`);
    await evaluate(target + '.click()');
  }
  const clickAria = label => evaluate(`[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)}).click()`);
  const fill = (selector, value) => evaluate(`(()=>{
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});
    el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
  })()`);
  const nameField = '#factory-chat-project-form input[name=projectName]';
  const waitForm = () => uiWait(`document.querySelector('${nameField}')`);
  const list = () => evaluate('window.yibiao.factory.conversationList()');
  const projects = () => evaluate('window.yibiao.factory.conversationProjectsList()');
  const get = id => evaluate(`window.yibiao.factory.conversationGet(${JSON.stringify(id)})`);
  const resize = (width, height=900) => send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false});
  const [standalone] = await list();

  await fill('[aria-label="搜索对话"]','无匹配项目');
  await fill('[aria-label="筛选对话状态"]','running');
  await click('新建项目');
  await waitForm();
  await uiWait(`document.activeElement.matches('${nameField}')`);
  await fill(nameField,'   ');
  for (const label of ['仅创建','创建并进入']) assert(await evaluate(button(label)+'.disabled'));
  await fill('textarea[aria-label=项目目标与范围]','共享需求说明，独立讨论与实现');
  await evaluate('document.querySelector(".yb-project-create-dialog .app-dialog-close").click()');
  await click('继续编辑');
  assert.equal((await projects()).length, 0);
  await fill(nameField,'  宝宝成长记录  ');
  await click('仅创建');
  await uiWait('document.querySelector(".factory-chat-project-group")');
  assert.equal((await list()).length, 1, '仅创建不会添加对话');
  assert.equal(await evaluate('document.querySelector("[aria-label=搜索对话]").value'), '');
  assert.equal(await evaluate('document.querySelector("[aria-label=筛选对话状态]").value'), 'all');
  const [group] = await projects();
  assert.equal(group.name,'宝宝成长记录');
  assert.equal(group.context.goal,'共享需求说明，独立讨论与实现');

  await clickAria('在项目 宝宝成长记录 中新建对话');
  await uiWait('document.querySelector("select[aria-label=对话所属项目]")');
  assert.equal(await evaluate('document.querySelector("select[aria-label=对话所属项目]").value'),group.id);
  await click('创建对话');
  await uiWait('!document.querySelector("select[aria-label=对话所属项目]")');
  await uiWait('document.querySelectorAll(".factory-chat-project-children .factory-chat-select").length===1');
  await fill('textarea[aria-label=开发消息]','项目对话草稿');
  const conversation = (await list()).find(v=>v.chatProjectId===group.id);
  await evaluate('document.querySelector(".factory-chat-standalone .factory-chat-move").click()');
  await uiWait('document.querySelector("select[aria-label=移动目标项目]")');
  await fill('select[aria-label=移动目标项目]',group.id);
  await click('移动对话');
  await uiWait('document.querySelectorAll(".factory-chat-project-children .factory-chat-select").length===2');
  assert.equal((await get(standalone.id)).chatProjectId,group.id);
  await evaluate('document.querySelector(".factory-chat-project-toggle").click()');
  assert(!await evaluate('Boolean(document.querySelector(".factory-chat-project-children"))'));
  await evaluate('document.querySelector(".factory-chat-project-toggle").click()');

  for (const theme of ['classic','aurora','dark','modern']) for (const width of [1280,520]) {
    await resize(width);
    await evaluate(`document.documentElement.setAttribute('data-ui-appearance','${theme==='modern'?'modern':'classic'}');
      document.documentElement.setAttribute('data-ui-theme','${theme==='modern'?'dark':theme}')`);
    await evaluate('document.querySelectorAll(".app-toast-close").forEach(el=>el.click())');
    await delay(100);
    assert(await evaluate('document.querySelector(".factory-chat-page").scrollWidth<=document.querySelector(".factory-chat-page").clientWidth+1'),'项目侧栏不能挤出页面');
    assert(await evaluate('(()=>{const r=document.querySelector(".factory-chat-sidebar").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})()'),'宽窄项目侧栏保持边界');
    const shot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,`项目对话-${theme}-${width}.png`),Buffer.from(shot.data,'base64'));
  }
  await resize(1280);
  await clickAria('管理项目 宝宝成长记录');
  await waitForm();
  await fill(nameField,'成长记录项目');
  await click('保存项目');
  await uiWait('document.querySelector("button[aria-label=\\"管理项目 成长记录项目\\"]")');
  await clickAria('管理项目 成长记录项目');
  await click('删除项目分组');
  await click('删除分组');
  await uiWait('!document.querySelector(".factory-chat-project-group")');
  assert.equal(await evaluate('document.querySelectorAll(".factory-chat-standalone .factory-chat-select").length'),2);
  assert.equal((await get(conversation.id)).draft,'项目对话草稿');

  await clickAria('返回对话首页');
  await uiWait('document.querySelector("textarea[aria-label=开始需求]")');
  await fill('textarea[aria-label=开始需求]','尚未发送的工单需求');
  await click('新建项目');
  await waitForm();
  await click('选择资料');
  await uiWait('document.querySelector(".factory-reference-list input[type=checkbox]")');
  assert(!await evaluate('Boolean(document.querySelector("[aria-label=引用资源类型] option[value=role]"))'));
  await evaluate('document.querySelector(".factory-reference-list input[type=checkbox]").click()');
  await click('完成选择');
  await uiWait('document.querySelector(".factory-project-resources .factory-reference-chip")');
  await fill(nameField,'工单系统');
  await evaluate('document.querySelector(".yb-project-create-more summary").click()');
  await fill('[aria-label=技术栈与目录分工]','React');
  await fill('[aria-label=开发与验收约定]','筛选可以清空');
  for (const width of [1280,410]) {
    await resize(width,640);
    await delay(150);
    assert(await evaluate(`[...document.querySelectorAll('.yb-project-create-dialog,.yb-project-create-form,.app-dialog-actions,.factory-project-resources')].every(e=>e.scrollWidth<=e.clientWidth+1)`),'弹窗不能横向溢出');
    assert(await evaluate(`document.querySelector('.yb-project-create-dialog .app-dialog-actions').getBoundingClientRect().bottom<=innerHeight`),'按钮始终可见');
  }
  await evaluate(`(()=>{const form=document.getElementById('factory-chat-project-form');form.requestSubmit();form.requestSubmit()})()`);
  await uiWait('document.querySelector(".factory-chat-project-name")?.textContent==="工单系统"');
  await uiWait('document.querySelector("textarea[aria-label=开发消息]")?.value==="尚未发送的工单需求"');
  await uiWait('document.activeElement.matches("textarea[aria-label=开发消息]")');
  const created = await projects();
  assert.equal(created.length,1,'快速重复提交只创建一个项目');
  assert.equal(created[0].conversationCount,1);
  const first = (await list()).find(v=>v.chatProjectId===created[0].id);
  const chat = await get(first.id);
  assert.equal(chat.projectContext.stack,'React');
  assert.equal(chat.projectContext.conventions,'筛选可以清空');
  assert.equal(chat.projectContext.references.length,1);
  assert.equal(chat.messages.length,0);
  assert.equal(chat.draft,'尚未发送的工单需求');
  assert(!chat.workspace);
  console.log('对话项目通过，已验证必填、取消保护、仅创建、进入首条对话、防重复、草稿和公共资料、移动、折叠、改名、删除及宽窄布局。');
};
