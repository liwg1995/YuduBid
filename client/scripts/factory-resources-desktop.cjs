module.exports = async ({ evaluate, uiWait, send, delay, assert, fs, path, shots, githubFixture }) => {
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const button = (label, scope = '.factory-resources-page') => evaluate(
    `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()`,
  );
  const field = (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  async function enter(label) {
    await button(label, '.factory-resource-nav');
    await uiWait(`document.querySelector('.factory-resource-heading h2')?.textContent === ${JSON.stringify(label)}`);
    assert(await evaluate('!document.querySelector(".app-dialog-card[data-state=open]")'), '资源面板应在页面内显示');
  }
  async function screenshot(label, width) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await delay(150);
    assert(await evaluate(`[...document.querySelectorAll('.factory-resource-scroll,.factory-resource-surface,.factory-resource-body')].every(element => element.scrollWidth <= element.clientWidth + 1)`), '资源内容应在窗口内换行');
    if (label === '角色库') {
      if (width === 1280) {
        const layout = await evaluate(`(() => {
        const panel = document.querySelector('.factory-role-surface');
        const viewport = panel.closest('.factory-resource-scroll');
        const prompt = panel.querySelector('.factory-role-instructions');
        const original = prompt.textContent;
        try {
          prompt.textContent = ('长角色指令\\n').repeat(200);
          return {gap: viewport.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom,
            promptHeight: prompt.clientHeight, promptScroll: prompt.scrollHeight, panelHeight: panel.clientHeight,
            viewportHeight: viewport.clientHeight};
        } finally { prompt.textContent = original; }
        })()`);
        assert(Math.abs(layout.gap) <= 1 && layout.promptHeight > 260 && layout.promptScroll > layout.promptHeight,
          '宽窗口角色面板填满内容区，长指令在自己的区域内滚动 ' + JSON.stringify(layout));
      }
      assert(await evaluate(`(() => {
        const list = document.querySelector('.factory-role-list');
        const group = list.querySelector('.factory-role-group:last-child button');
        const top = list.scrollTop;
        list.scrollTop = list.scrollHeight;
        const visible = group.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1;
        list.scrollTop = top;
        return visible;
      })()`), '不同窗口宽度下可以访问最后一组角色');
    }
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, label + '-' + width + '.png'), Buffer.from(shot.data, 'base64'));
  }

  async function go(label) {
    const target = `[...document.querySelectorAll('.modern-compact-navigation button,.modern-navigation:not(.is-hidden) nav button')]
      .find(button => button.getClientRects().length && button.textContent.trim().startsWith(${JSON.stringify(label)}))`;
    await uiWait(`(() => {
      if (${target}) return true;
      document.querySelector('.modern-navigation-toggle[aria-expanded=false]')?.click();
      return false;
    })()`);
    await evaluate(`(${target}).click()`);
  }
  const headingStyle = () => evaluate(`(() => {
    const style = getComputedStyle(document.querySelector('.factory-page > .factory-header h1'));
    return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight];
  })()`);
  const chatHeading = await headingStyle();
  const layoutTask = await evaluate(`window.yibiao.factory.requirementCreate({
    title: '流程字号对齐示例',
    description: '临时桌面验证',
    workflowId: 'personal-full-delivery',
    sourceMode: 'new',
    executor: 'model'
  })`);
  assert(layoutTask);
  for (const label of ['流程任务', '待我复核', '交付档案', '流程模板', '资源与配置']) {
    await go(label);
    await uiWait(`document.querySelector('.factory-page > .factory-header h1')?.textContent === ${JSON.stringify(label)}`);
    assert.deepEqual(await headingStyle(), chatHeading, label + '使用开发对话的标题字阶');
    if (label === '资源与配置') break;
    if (label === '流程模板') await uiWait('document.querySelector(".factory-req-template")');
    if (label === '流程任务') await uiWait('document.querySelector(".factory-requirement-row")?.textContent.includes("流程字号对齐示例")');
    for (const width of [1280, 520]) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme","dark")');
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await delay(150);
      assert(await evaluate(`[...document.querySelectorAll('.factory-requirement-page, .factory-req-list-panel, .factory-req-catalog')].every(element => element.scrollWidth <= element.clientWidth + 1)`),
        label + '页面无横向溢出');
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, label + '-' + width + '.png'), Buffer.from(shot.data, 'base64'));
    }
    await send('Emulation.clearDeviceMetricsOverride');
  }

  await uiWait('document.querySelector(".factory-role-readonly h3")');
  const primary = '.factory-role-readonly button.factory-primary';
  const feedback = () => evaluate(`(() => {
    const target = document.querySelector(${JSON.stringify(primary)});
    const style = getComputedStyle(target);
    return {color: style.backgroundColor, transform: style.transform, shadow: style.boxShadow, properties: style.transitionProperty};
  })()`);
  await send('Emulation.setEmulatedMedia', { features: [{name:'prefers-reduced-motion', value:'no-preference'}] });
  for (const theme of ['classic', 'aurora', 'dark']) {
    await evaluate(`document.documentElement.setAttribute('data-ui-theme', ${JSON.stringify(theme)})`);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".factory-role-readonly dd code")).backgroundColor'), 'rgba(0, 0, 0, 0)', theme + '适用产物使用面板底色');
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', x:1, y:1 });
    await delay(150);
    const initial = await feedback();
    const point = await evaluate(`(() => {
      const box = document.querySelector(${JSON.stringify(primary)}).getBoundingClientRect();
      return {x:box.x + box.width / 2, y:box.y + box.height / 2};
    })()`);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', clickCount:1 });
    await delay(150);
    const pressed = await feedback();
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', x:1, y:1, button:'left', clickCount:1 });
    assert.notEqual(pressed.color, initial.color, theme + '按钮保留轻微按下反馈');
    assert.equal(pressed.transform, 'none');
    assert.equal(pressed.shadow, initial.shadow);
    assert.equal(pressed.properties, 'background-color, border-color, color');
  }
  await send('Emulation.setEmulatedMedia', { features: [{name:'prefers-reduced-motion', value:'reduce'}] });
  assert.equal((await feedback()).properties, 'none');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".factory-resources-page")).animationName'), 'none');
  await send('Emulation.setEmulatedMedia', { features: [] });
  console.log('按钮反馈通过：三套主题按下时颜色柔和变化，位置与阴影保持稳定，支持减少动态效果。');
  const groupToggle = '.factory-role-group-toggle';
  const activeGroup = '.factory-role-group[data-current="true"]';
  const frontendGroup = '.factory-role-group[aria-label="通用前端交付 标准流程"]';
  assert(await evaluate(`document.querySelectorAll('${groupToggle}[aria-expanded=true]').length === 1
    && document.querySelector('${activeGroup} ${groupToggle}').getAttribute('aria-expanded') === 'true'
    && document.querySelector('${frontendGroup} ul').hidden`), '首次显示当前角色所属分类，其他分类可见并已收起');
  await evaluate('document.documentElement.setAttribute("data-ui-theme","dark")');
  for (const width of [1280, 520]) await screenshot('角色库', width);
  await send('Emulation.clearDeviceMetricsOverride');
  await click(`${frontendGroup} ${groupToggle}`);
  await uiWait(`document.querySelector('${frontendGroup} ul').getClientRects().length
    && document.querySelector('${activeGroup} ul').hidden`);
  await click(`${frontendGroup} .factory-role-row`);
  await uiWait(`document.querySelector('${frontendGroup}').dataset.current === 'true'
    && document.querySelector('.factory-role-readonly header p')?.textContent === '通用前端交付 标准流程'`);
  await click(`${frontendGroup} ${groupToggle}`);
  await uiWait(`!document.querySelector('${groupToggle}[aria-expanded=true]')`);
  const initialRoleCount = await evaluate('document.querySelectorAll(".factory-role-row").length');
  await field('input[aria-label=查找角色]', '方案设计');
  await uiWait('document.querySelectorAll(".factory-role-row").length < ' + initialRoleCount);
  const matchingGroupCount = await evaluate(`document.querySelectorAll('${groupToggle}[aria-expanded=true]').length`);
  assert(matchingGroupCount > 1, '同名角色在多个分类中可见');
  await click(`${frontendGroup} ${groupToggle}`);
  assert.equal(await evaluate(`document.querySelectorAll('${groupToggle}[aria-expanded=true]').length`), matchingGroupCount - 1);
  await click(`${frontendGroup} ${groupToggle}`);
  await click('.factory-role-row');
  await uiWait('document.querySelector(".factory-role-readonly h3")?.textContent.includes("方案设计")');
  assert(await evaluate('document.querySelectorAll(".factory-role-row[aria-current=true]").length === 1'));
  await field('input[aria-label=查找角色]', '不存在的角色');
  await uiWait('document.querySelector(".factory-role-empty")');
  await field('input[aria-label=查找角色]', '');
  await uiWait('document.querySelectorAll(".factory-role-row").length === ' + initialRoleCount);
  assert(await evaluate(`document.querySelectorAll('${groupToggle}[aria-expanded=true]').length === 1
    && document.querySelector('${activeGroup} .factory-role-row[aria-current=true]').getClientRects().length`), '清空搜索后显示所选角色');
  assert(await evaluate(`[...document.querySelectorAll('.factory-role-group ul:not([hidden]) .factory-role-row')].every(row => {
    const text = row.querySelector('.factory-role-row-name').getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return text.top >= box.top && text.bottom <= box.bottom;
  })`), '角色名称在选中行的边框内');
  const roleEditor = '.factory-role-editor[data-creating=true]';
  const roleFooter = '.factory-role-surface .factory-resource-actions';
  const roleTitle = await evaluate('document.querySelector(".factory-role-readonly h3").textContent');
  await send('Emulation.setEmulatedMedia', { features: [{name:'prefers-reduced-motion', value:'no-preference'}] });
  await click('.factory-role-add');
  await uiWait(`document.activeElement === document.querySelector('${roleEditor} input[aria-label="角色名称"]')`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${roleEditor}')).animationName`), 'factory-role-draft-enter');
  await button('取消', roleFooter);
  await uiWait(`!document.querySelector('${roleEditor}') && document.activeElement === document.querySelector('.factory-role-add')`);
  assert.equal(await evaluate('document.querySelector(".factory-role-readonly h3").textContent'), roleTitle);
  assert(await evaluate('!document.querySelector(".app-action-dialog-card")'));

  await send('Emulation.setDeviceMetricsOverride', { width: 520, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{name:'prefers-reduced-motion', value:'reduce'}] });
  await click('.factory-role-add');
  await uiWait(`document.querySelector('${roleEditor}')`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${roleEditor}')).animationName`), 'none');
  await field('input[aria-label=角色名称]', '待放弃的角色草稿');
  await button('取消', roleFooter);
  await uiWait('document.querySelector(".app-action-dialog-card")');
  await button('取消', '.app-action-dialog-card');
  await uiWait('!document.querySelector(".app-action-dialog-card")');
  assert.equal(await evaluate('document.querySelector("input[aria-label=角色名称]").value'), '待放弃的角色草稿');
  await button('取消', roleFooter);
  await uiWait('document.querySelector(".app-action-dialog-card")');
  await button('放弃输入', '.app-action-dialog-card');
  await uiWait(`!document.querySelector('${roleEditor}') && document.querySelector('.factory-role-readonly h3')?.textContent === ${JSON.stringify(roleTitle)}`);
  await send('Emulation.clearDeviceMetricsOverride');
  await send('Emulation.setEmulatedMedia', { features: [] });
  console.log('角色新建桌面通过：表单过渡、减少动态效果、空草稿直接取消、保留或放弃有内容的草稿。');
  await button('创建个人副本');
  await uiWait('document.querySelector("input[aria-label=角色名称]")?.value.includes("我的副本")');
  await button('Git 仓库', '.factory-resource-nav');
  await uiWait('document.querySelector(".app-action-dialog-card")');
  await send('Emulation.setEmulatedMedia', { features: [{name:'prefers-reduced-motion', value:'no-preference'}] });
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".app-action-dialog-card")).animationName'), 'factory-dialog-appear');
  await send('Emulation.setEmulatedMedia', { features: [] });
  await button('放弃输入', '.app-action-dialog-card');
  await uiWait('document.querySelector(".factory-git-manager-body")');
  assert(!await evaluate('document.querySelector("#factory-git-connection-form")'), '默认显示仓库管理列表');
  assert(await evaluate('(async()=> (await window.yibiao.factory.rolesList()).every(role=>role.builtin))()'), '浏览内置角色及放弃草稿应保留原数据');

  const gitDialog = '.factory-git-dialog';
  const chooseSource = async label => {
    await button('添加仓库');
    await uiWait('document.querySelector(".factory-git-sources")');
    await evaluate(`[...document.querySelectorAll('.factory-git-sources button')]
      .find(option => option.querySelector('strong').textContent === ${JSON.stringify(label)}).click()`);
  };
  await chooseSource('选择本地 Git 目录');
  await uiWait('document.querySelector("#factory-git-directory")');
  assert(await evaluate('document.querySelector(".factory-git-dialog button[type=submit]").disabled'));
  await button('返回选择来源', gitDialog);
  await uiWait('document.querySelector(".factory-git-sources")');
  for (const width of [1280, 520]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await delay(180);
    assert(await evaluate(`(() => {
      const dialog = document.querySelector('.factory-git-dialog');
      const rect = dialog.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth + 1;
    })()`));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, '仓库来源-' + width + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await button('取消', gitDialog);
  await uiWait('!document.querySelector(".factory-git-dialog")');
  await chooseSource('手动输入克隆地址');
  const first = 'https://git.example.test/team/one.git';
  const second = 'git@git.example.test:team/two.git';
  const third = 'https://git.example.test/team/three.git';
  const addresses = 'textarea[aria-label=Git克隆地址]';
  await field(addresses, first);
  await button('取消', gitDialog);
  await uiWait('document.querySelector(".app-action-dialog-card")');
  await button('取消', '.app-action-dialog-card');
  await uiWait('!document.querySelector(".app-action-dialog-card")');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(addresses)}).value`), first);
  await field(addresses, [first, 'bad-address', second, first].join('\n'));
  await button('保存 3 个仓库', gitDialog);
  await uiWait('document.querySelectorAll(".factory-git-managed-row").length === 2');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(addresses)}).value`), 'bad-address');
  assert(await evaluate('document.querySelector(".factory-git-errors").textContent.includes("第 2 项")'));
  await field(addresses, third);
  await button('保存仓库', gitDialog);
  await uiWait('document.querySelectorAll(".factory-git-managed-row").length === 3');
  for (const width of [1280, 520]) await screenshot('Git仓库', width);
  await send('Emulation.clearDeviceMetricsOverride');

  await field('input[aria-label=搜索已保存仓库]', 'team/two');
  await uiWait('document.querySelectorAll(".factory-git-managed-row").length === 1');
  await click('.factory-git-managed-row button');
  await uiWait('document.querySelector("input[aria-label=Git克隆地址]")?.value.includes("two.git")');
  await field('input[aria-label=Git克隆地址]', 'git@git.example.test:team/two-updated.git');
  await button('保存修改', gitDialog);
  await uiWait('document.querySelector(".factory-git-managed-row small")?.textContent.includes("two-updated.git")');
  const saved = await evaluate('window.yibiao.factory.gitConnections()');
  assert.deepEqual(saved.map(item => item.repository).sort(), ['team/one', 'team/three', 'team/two-updated']);

  if (githubFixture) {
    await field('input[aria-label=搜索已保存仓库]', '');
    await chooseSource('从 GitHub 选择');
    await uiWait('document.querySelector(".factory-github-picker strong")?.textContent.includes("fixture")');
    await button('选择我的仓库', '.factory-github-picker');
    await uiWait('document.querySelectorAll(".factory-github-repositories input").length === 50');
    await click('.factory-github-repositories input');
    await button('加载更多仓库', '.factory-github-picker');
    await field('input[aria-label=搜索GitHub仓库]', 'extra');
    await uiWait('document.querySelectorAll(".factory-github-repositories input").length === 1');
    await click('.factory-github-repositories input');
    await button('使用所选仓库（2）', '.factory-github-picker');
    await uiWait('document.querySelectorAll(".factory-git-import-review li").length === 2');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".factory-git-import-review li")].map(row => row.textContent)'), ['fixture/repo-1', 'fixture/extra']);
    assert(!await evaluate('document.querySelector("textarea[aria-label=Git克隆地址]")'));
    await button('保存 2 个仓库', gitDialog);
    await uiWait('document.querySelectorAll(".factory-git-managed-row").length === 5');
    const github = (await evaluate('window.yibiao.factory.gitConnections()')).filter(item => item.provider === 'github');
    assert.deepEqual(github.map(item => item.repository).sort(), ['fixture/extra', 'fixture/repo-1']);
    console.log('GitHub 仓库通过：跨页筛选、多选确认和批量保存，使用本地模拟 gh。');
  }

  await enter('技能与 MCP');
  await uiWait('document.querySelector(".factory-skill-card-open")');
  for(const query of ['Backend Development','backend-development']){
    await field('input[aria-label=搜索技能]',query);
    await uiWait('document.querySelectorAll(".factory-skill-card-open").length===1 && document.querySelector(".factory-skill-card-open").getAttribute("aria-label")==="预览Backend Development"');
  }
  await click('[aria-label="预览Backend Development"]');
  await uiWait('document.querySelector(".factory-resource-surface .factory-skill-preview-content") && document.querySelector(".factory-skill-preview-title").textContent.includes("Backend Development")');
  await button('返回技能列表');
  await uiWait('document.querySelector(".factory-skill-card-open")');
  await button('MCP 服务');
  await uiWait('document.querySelector(".factory-assets-body")');
  await button('返回工具目录');
  await enter('模型与开发执行器');
  await enter('工具调用记录');
  console.log('资源与配置通过：页内导航、角色草稿、Git 批量保存/失败重试/筛选/单项编辑、技能预览、MCP 编辑器和宽窄布局。');
};
