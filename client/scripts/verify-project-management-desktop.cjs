// cd client && npm run build && npm run verify:project-management:desktop
// 使用正式渲染器、IPC、存储和 Word 导出。模型和文件对话框只接触离线样本。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '项目协作桌面-');
const client = path.resolve(__dirname, '..');
const { app, BrowserWindow, ipcMain, session, protocol, dialog } = require('electron');
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const name = '园区停车服务平台升级';
const background = '整合三个停车场的余位查询和在线支付，减少车主排队时间。首批覆盖 18 个停车区，6 月底前试运行。';
const draft = [
  '~~~markdown', '# 项目启动与规划方案', '',
  '> 首批在东区试运行，确认入场和支付流程稳定后，再推广至其余停车区。', '',
  '## 一、项目目标', '',
  '车主在入场前能查到实时余位，离场时可直接在线支付。**首期覆盖 18 个停车区**，保留原有人工收费通道。', '',
  '## 二、交付计划', '',
  '| 交付事项 | 责任团队 | 完成时间 | 验收依据 |', '| --- | --- | --- | --- |',
  '| 接入闸机状态 | 平台组 | 6 月 10 日 | 余位数量与现场一致 |',
  '| 联调在线支付 | 支付组 | 6 月 16 日 | 测试订单可对账 |',
  '| 东区试运行 | 运营组 | 6 月 28 日 | 完成一周试运行记录 |', '',
  '## 三、需要确认的问题', '', '- 运营团队确认夜间值班安排。', '- 财务团队提供退款和异常订单的处理规则。', '~~~',
].join('\n');

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1400, height: 850, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  const web = win.webContents;
  const errors = [];
  web.on('console-message', ({ level, message }) => {
    if (level === 'error' && !message.includes('Content Security Policy')) errors.push(message.slice(0, 240));
  });

  const config = { api_key: 'offline', model_name: 'offline', base_url: 'https://offline.invalid' };
  const host = require('../electron/services/projectManagementService.cjs');
  const createService = host.createProjectManagementService;
  const prompts = [];
  const writes = [];
  let service, rejectOnce = true, delayOnce = true, target, modelDelay = 120;
  const aiService = { async chat(request) {
    prompts.push(request.messages.at(-1).content);
    await pause(modelDelay);
    return request.logTitle.includes('启动') ? draft : '# 阶段成果\n\n根据本次材料，已确认首批试点范围。';
  } };
  host.createProjectManagementService = options => {
    service = createService({ ...options, aiService, configStore: { load: () => config } });
    return { ...service, saveDraft: async (payload, sender) => {
      const text = payload.changes.planningInput?.background;
      writes.push(Object.keys(payload.changes));
      if (text === '保存失败后仍要保留' && rejectOnce) {
        rejectOnce = false;
        throw Error('模拟磁盘写入失败');
      }
      const result = service.saveDraft(payload, sender);
      if (text === '前半句' && delayOnce) { delayOnce = false; await pause(400); }
      return result;
    } };
  };
  dialog.showSaveDialog = async () => target ? { filePath: target } : { canceled: true };
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const mock = (channel, callback) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, callback); };
  mock('app:get-latest-version', () => null);
  mock('config:load', () => config);
  mock('agent:get-status', () => ({ enabled: false }));
  const js = code => web.executeJavaScript(code, true);
  const wait = async condition => {
    for (let i = 0; i < 180; i++) {
      if (await js(`Boolean(${condition})`)) return;
      await pause(35);
    }
    throw Error('等待超时 ' + condition + ' ' + await js('document.body.innerText.slice(-380)') + ' ' + errors.join('\n'));
  };
  const shot = async filename => {
    const destination = process.env.PROJECT_MANAGEMENT_SCREENSHOTS;
    if (!destination) return;
    fs.mkdirSync(destination, { recursive: true });
    await js("all('.app-toast-close').forEach(button => button.click())");
    await pause(260);
    const capture = await web.capturePage();
    fs.writeFileSync(path.join(destination, filename + '.png'), capture.resize({ width: win.getContentSize()[0] }).toPNG());
  };
  const q = JSON.stringify;
  const click = async selector => {
    const expr = selector.startsWith('@') ? `byName(${q(selector.slice(1))})` : `one(${q(selector)})`;
    await wait(`${expr} && !${expr}.disabled && ${expr}.getClientRects().length`);
    await js(`${expr}.click()`);
    await pause(45);
  };
  const fill = async (selector, value) => {
    await wait(`one(${q(selector)}) && !one(${q(selector)}).disabled`);
    await js(`setText(one(${q(selector)}), ${q(value)})`);
  };
  const checkLayout = async () => {
    const overflow = await js(`all('.pm-sheet,.pm-index-head,.yb-project-list-header,.yb-project-list-toolbar,.pm-toolbar,.pm-result-head,.pm-entry-tools,.pm-compose-actions,.pm-dialog,.pm-form,.yb-project-create-dialog,.yb-project-create-form,.pm-result-footer,.pm-stage-switch,.pm-question,.pm-row')
      .filter(e=>e.clientWidth && (e.scrollWidth > e.clientWidth + 2 || e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().bottom > innerHeight + 1))
      .map(e=>[e.className,e.clientWidth,e.scrollWidth])`);
    assert.deepEqual(overflow, []);
    assert.equal(await js('document.documentElement.scrollHeight <= innerHeight + 1'), true);
  };
  const index = path.join(client, 'dist/index.html');
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  async function open(section = 'project-management', appearance = 'modern', theme = 'light', width = 1400, height = 850) {
    win.setContentSize(width, height);
    await js(`localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${theme}')`);
    await win.loadFile(index, { query: { section } });
    await js(`window.one = selector => document.querySelector(selector);
      window.all = selector => Array.from(document.querySelectorAll(selector));
      window.byName = name => all('button').findLast(el => !el.closest('[aria-hidden=true]') && el.getClientRects().length && el.innerText.trim() === name);
      window.setText = (el, value) => {
        el.focus();
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', {bubbles:true}));
      }; true`);
    await wait("one('.pm-index')");
  }
  const entry = '.pm-entry textarea';
  const editor = '.pm-editor textarea';
  const saveNow = () => js("window.dispatchEvent(new KeyboardEvent('keydown', {key:'s', ctrlKey:true}))");
  const saved = () => wait("one('.pm-save')?.textContent.includes('已保存')");
  const close = () => click(':is(.pm-dialog,.yb-project-create-dialog) .app-dialog-close');
  const chooseStage = async number => {
    if (await js("one('.pm-rail').clientWidth > 0")) await click(`.pm-rail button:nth-of-type(${number})`);
    else {
      await click('.pm-stage-switch button');
      await click(`.pm-menu button:nth-child(${number})`);
    }
  };

  try {
    await open();
    assert.equal(await js("all('.pm-project-link').length"), 0);
    await click('@新建项目');
    assert.equal(await js("all('.yb-project-create-form input').filter(el=>!el.closest('details:not([open])') && el.checkVisibility()).length"), 1);
    assert.equal(await js("one('.yb-project-create-dialog [type=submit]').disabled"), true);
    await fill('.yb-project-create-form input', name);
    await shot('新建项目');
    await click('.yb-project-create-more summary');
    await fill('.yb-project-create-grid label:first-child input', '园区运营中心');
    await click('.yb-project-create-grid .pm-field:last-child .project-management-select-trigger');
    await click('.project-management-select-add');
    await fill('.project-management-select-custom input', '本地交付');
    await click('@确定');
    await wait("!one('.project-management-select-menu')");
    await click('@创建并进入');
    await wait("one('.pm-entry')");
    const firstId = service.loadState().projectId;
    assert.equal(service.loadState().profile.projectGroup, '本地交付');
    assert.equal(await js("all('.pm-workbench :is(input,textarea)').length"), 1);
    await checkLayout();
    await click('@项目档案');
    await click('@合同与周期');
    await fill('.pm-form input', '80 万元');
    await fill('.pm-form input[type=date]', '2027-03-01');
    await fill('.pm-form label:nth-child(3) input', '2027-02-18');
    await wait("one('.pm-form [role=alert]')");
    await fill('.pm-form label:nth-child(3) input', '2027-06-30');
    await click('@团队与约束');
    await fill('.pm-form textarea', '项目负责人和两名开发工程师');
    await click('@基本信息');
    await shot('项目档案');
    await click('@保存档案');
    await wait("!one('.pm-dialog')");
    assert.equal(service.loadState().profile.contractAmount, '80 万元');
    assert.equal(service.loadState().profile.teamRoles, '项目负责人和两名开发工程师');
    await click('@项目档案');
    await fill('.pm-form input', '不应保留的名称');
    await close();
    assert.equal(service.loadState().profile.projectName, name);

    await fill(entry, '前半句');
    await saveNow();
    await wait("one('.pm-save').textContent.includes('保存中')");
    await fill(entry, '前半句加上后来输入的内容');
    await saved();
    assert.equal(service.loadState().planningInput.background, '前半句加上后来输入的内容');
    assert.deepEqual(writes.slice(-2), [['planningInput'], ['planningInput']]);
    await fill(entry, '保存失败后仍要保留');
    await saveNow();
    await wait("one('.pm-warning')");
    assert.equal(await js("one('.pm-entry textarea').value"), '保存失败后仍要保留');
    await click('.pm-warning');
    await saved();
    assert.equal(service.loadState().planningInput.background, '保存失败后仍要保留');
    await fill(entry, background);
    await click('@补充信息');
    await fill('.pm-extra textarea', '6 月底前打通入场、支付和退款流程。');
    await click('.pm-extra-list button:nth-child(2)');
    await fill('.pm-extra textarea', '本次包含闸机接入、用户端缴费和运营后台对账。');
    await shot('补充信息');
    await click('@完成');
    await saved();
    await wait("!one('.app-toast.is-error')");
    await shot('启动与规划');
    await click('.pm-entry-tools button');
    await fill('.pm-extra textarea', '取消后不保留');
    await click('@取消');
    assert.ok(Object.values(service.loadState().planningInput).includes('6 月底前打通入场、支付和退款流程。'));
    await click('@生成启动规划');
    await wait("one('.pm-prose strong') && one('.pm-prose table')");
    await shot('成果预览');
    assert.ok(prompts[0].includes('整合三个停车场'));
    assert.ok(!await js("one('.pm-prose').innerText.includes('~~~')"));
    await click('@调整材料');
    await click('@重新生成');
    await click('@取消');
    assert.equal(prompts.length, 1);
    await click('@返回成果');
    await click('@编辑');
    await fill(editor, draft.replace('东区试运行', '南区试运行'));
    await click('@预览');
    await wait("one('.pm-prose').innerText.includes('南区试运行')");
    await saved();
    assert.ok(service.loadState().planningResult.includes('南区试运行'));

    // 逐项切换、填写及返回，确认材料不串到另一个阶段。
    const stageIds = ['planning', 'discovery', 'execution', 'risk', 'stakeholder', 'delivery', 'reporting', 'commercial', 'retrospective', 'compliance'];
    const notes = [
      background,
      '车主希望进场前能查到余位，并在手机上缴费。财务需要每天下载对账单。',
      '本周接通东区的闸机，下周联调支付，运营组月底组织试运行。',
      '东区有两台旧闸机偶尔掉线，可能导致余位显示不准。周五前需要确认升级时间。',
      '运营组提出增加月租车自动续费，请评估对首批上线时间的影响。',
      '覆盖东区出入口，验证扫码支付、退款和异常抬杆记录，保留人工收费通道。',
      '本周接入 12 个停车区，完成首轮支付测试。还有两台闸机待升级，下周安排夜间联调。',
      '首款已到账，联调完成后请客户签署确认单，申请第二笔款项。',
      '现场核对设备型号比预计多花两天，下次进场前先向物业索取设备清单。',
      '检查第三方支付、定位权限与个人信息的使用范围。',
    ];
    for (let i = 1; i < stageIds.length; i++) {
      await chooseStage(i + 1);
      assert.equal(await js("all('.pm-workbench textarea').length"), 1);
      await fill(entry, notes[i]);
      if (i === 6) await shot('汇报材料');
    }
    await click('@手动撰写');
    await fill(editor, '# 上线合规清单\n\n**核查范围**包含第三方支付、定位权限与个人信息。');
    await click('@项目列表');
    await wait("one('.pm-project-link')");
    const current = service.loadState();
    stageIds.forEach((id, i) => assert.ok(Object.values(current[id + 'Input']).includes(notes[i]), id));
    assert.ok(current.complianceResult.includes('核查范围'));
    await click('.pm-project-link');
    await wait("one('.pm-prose')?.innerText.includes('核查范围')");
    await chooseStage(1);
    await wait("one('.pm-prose table')");
    for (const scope of ['当前', '全部']) {
      target = path.join(root, scope + '阶段成果.docx');
      await click('button[aria-label="导出"]');
      await click('@导出' + scope + '成果为 Word');
      for (let n = 0; n < 140 && !fs.existsSync(target); n++) await pause(50);
      assert.ok(fs.existsSync(target), scope + '导出失败 ' + await js('document.body.innerText.slice(-260)'));
      const raw = (await require('mammoth').extractRawText({ path: target })).value;
      assert.ok(raw.includes('南区试运行') && raw.includes('运营组') && !raw.includes('~~~'));
      assert.equal(raw.includes('核查范围'), scope === '全部');
      const html = (await require('mammoth').convertToHtml({ path: target })).value;
      assert.equal(html.match(/<h\d><strong>项目启动与规划方案<\/strong>/g)?.length, 1);
      assert.match(html, /<h2><strong>项目目标<\/strong><\/h2>/);
      assert.match(html, /<strong>首期覆盖 18 个停车区<\/strong>/);
      assert.match(html, /<table><thead>.*交付事项/);
      assert.equal(html.includes('上线合规清单'), scope === '全部');
    }
    await click('button[aria-label="更多项目操作"]');
    await click('@阶段说明');
    await checkLayout();
    await close();
    await click('@项目列表');
    await wait("one('.pm-project-link')");
    const second = service.createProject({ profile: { projectName: '新城档案馆数字化建设', clientName: '市档案馆', projectGroup: '本地交付', projectType: '系统集成' } }).state;
    await open('project-history');
    await click(`.pm-project-link[data-project-id="${firstId}"]`);
    await click('[aria-label="卡片视图"]');
    assert.equal(await js("all('.yp-card .pm-history-documents button').length"), 2);
    await click('[aria-label="列表视图"]');
    assert.equal(await js("all('.pm-history-documents button').length"), 2);
    await shot('项目历史');
    await click('.pm-history-documents button');
    await wait("one('.pm-preview-dialog table')");
    assert.equal(service.loadState().projectId, second.projectId);
    await shot('历史预览');
    await click('@编辑此阶段');
    await wait("one('.pm-editor textarea')");
    assert.equal(service.loadState().projectId, firstId);
    assert.ok(await js("one('.pm-editor textarea').value.includes('南区试运行')"));
    await click('@项目列表');
    await wait("all('.pm-project-link').length === 2");
    await fill('.pm-projects .yb-project-list-toolbar input', '市档案馆');
    await wait("all('.pm-project-link').length === 1");
    await click('@批量选择');
    await click('.yp-all input');
    await click('[aria-label="卡片视图"]');
    assert.equal(await js("all('.yp-card input:checked').length"), 1);
    await click('[aria-label="列表视图"]');
    assert.equal(await js("all('.yp-identity input:checked').length"), 1);
    await click('.pm-projects .yb-project-list-header .danger-action');
    await click('@取消');
    await wait("!one('[role=dialog]')");
    assert.equal(service.listProjects().projects.filter(p => p.hasContent).length, 2);
    await click('.pm-projects .yb-project-list-header .danger-action');
    await click('@确认删除');
    await wait("!one('.yp-all')");
    assert.equal(service.listProjects().projects.filter(p => p.hasContent).length, 1);

    await open('project-types');
    await wait("one('.pm-built-ins li')");
    assert.equal(await js("all('.pm-category-row .pm-tool').length"), 0);
    await fill('.pm-index-head input', '系统集成');
    await wait("all('.pm-built-ins li').length === 1");
    assert.equal(await js("one('.pm-built-ins li').innerText"), '系统集成');
    await fill('.pm-index-head input', '');
    await wait("all('.pm-built-ins li').length > 1");
    await click('@新增类型');
    await fill('.pm-form input', '系统集成');
    assert.equal(await js("one('.pm-dialog [type=submit]').disabled"), true);
    await fill('.pm-form input', '软硬件升级');
    await click('@添加');
    await click('.pm-category-row .pm-tool');
    await click('@重命名');
    await fill('.pm-form input', '平台升级');
    await click('@保存');
    await wait("one('.pm-index-scroll .pm-category-row')?.innerText.includes('平台升级')");
    await shot('项目类型');
    await click('.pm-category-row .pm-tool');
    await click('@移除');
    await click('@确认移除');
    await wait("!one('.pm-category-row .pm-tool')");
    await click('@项目分组');
    assert.ok(service.readDictionaries().projectGroups.includes('本地交付'));
    await click('.pm-category-row .pm-tool');
    await click('@移除');
    await click('@确认移除');
    await wait("!one('.pm-category-row')");
    assert.equal(service.loadState(firstId).profile.projectGroup, '本地交付');
    console.log('创建、档案、延迟回执、重试、十个阶段、历史、分类与两种 Word 导出通过。');

    for (const [appearance, theme, w, h] of [
      ['modern', 'light', 740, 610], ['modern', 'light', 860, 660], ['modern', 'dark', 1400, 850],
      ['classic', 'classic', 1040, 720], ['classic', 'aurora', 860, 660], ['classic', 'dark', 1280, 750],
    ]) {
      const prefix = appearance + '-' + theme + '-' + w;
      await open('project-management', appearance, theme, w, h);
      await checkLayout();
      await click('.pm-project-link');
      await wait("one('.pm-prose table')");
      await checkLayout();
      await shot(prefix + '-成果');
      await chooseStage(4);
      await wait("one('#pm-input-risk')");
      await checkLayout();
      await shot(prefix + '-材料');
      await click('.pm-entry-tools button');
      await checkLayout();
      await close();
      await click('@项目档案');
      await checkLayout();
      await close();
      await click('@项目列表');
      await wait("one('.pm-project-link')");
      await click('@新建项目');
      await click('.yb-project-create-more summary');
      await checkLayout();
      await close();
      await open('project-types', appearance, theme, w, h);
      await checkLayout();
      await open('project-history', appearance, theme, w, h);
      await click('.pm-project-link');
      await checkLayout();
      await click('.pm-history-documents button');
      await wait("one('.pm-preview-dialog table')");
      await checkLayout();
      console.log('外观检查', prefix, w + '×' + h);
    }
    // 启用助手时仍必须先由用户确认。缺少输入立即停下，暂停不再触发下一次模型调用。
    const actions = [];
    mock('agent:get-status', () => ({ enabled: true }));
    mock('agent:run-shadow', () => ({ shadowEvaluation: { agentAction: 'generate-discovery' } }));
    mock('agent:get-continuous-run', () => null);
    mock('agent:save-continuous-run', (_event, value) => { actions.push(value); return value; });
    service.saveDraft({ projectId: firstId, changes: { executionInput: {} } });
    await open();
    await click('.pm-project-link');
    await click('.pm-agent .agent-floating-trigger');
    await click('@规划下一步');
    await click('@按建议操作');
    await click('@取消');
    assert.equal(prompts.length, 1);
    await click('@按建议操作');
    await click('@确认生成');
    await wait("one('.pm-prose')?.innerText.includes('已确认首批试点范围')");
    assert.equal(prompts.length, 2);
    await click('@连续执行');
    await click('@开始执行');
    await wait("one('#pm-input-execution') && byName('继续执行')");
    assert.ok(actions.some(action => action.projectId === firstId && action.status === 'blocked'));
    assert.equal(prompts.length, 2);
    await fill(entry, '按时完成联调');
    modelDelay = 500;
    await click('@继续执行');
    await click('@开始执行');
    await click('@暂停连续执行');
    await wait("one('.pm-prose')?.innerText.includes('已确认首批试点范围')");
    await pause(150);
    assert.equal(actions.at(-1).status, 'paused');
    assert.equal(prompts.length, 3);
    console.log('助手单步确认、材料不足暂停、连续执行与手动暂停通过。');

    // 切换时上一份长文可能仍在分批排版。记录首帧耗时，不把硬件速度作为通过条件。
    mock('agent:get-status', () => ({ enabled: false }));
    const table = '| 事项 | 团队 | 截止日期 |\n| --- | --- | --- |\n| 试运行 | 运营组 | 6 月 28 日 |\n\n';
    const changes = Object.fromEntries(stageIds.map((id, i) => [
      id + 'Result', `# 第 ${i + 1} 份验收材料\n\n` + table.repeat(120),
    ]));
    service.saveDraft({ projectId: firstId, changes });
    await open();
    await click('.pm-project-link');
    await wait("one('.pm-prose table')");
    const timings = await js(`(async () => {
      const stages = all('.pm-rail button');
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const results = [];
      for (const stage of stages.slice(1)) {
        await frame();
        const start = performance.now();
        stage.click();
        await frame();
        results.push({ selected: stage.matches('[aria-current="step"]'), ms: Math.round(performance.now() - start) });
      }
      return results;
    })()`);
    assert.equal(timings.length, stageIds.length - 1);
    assert.ok(timings.every(item => item.selected), JSON.stringify(timings));
    await wait("all('.pm-prose table').length === 120");
    assert.deepEqual(await js("all('.pm-prose h1').map(h => h.innerText)"), ['第 10 份验收材料']);
    await checkLayout();
    console.log('连续切换长文，选中阶段首帧耗时（毫秒）', timings.map(item => item.ms).join(' / '));
    // 一张长表不能按空行或字符数拆成多张表，异步排版后要保留全部行。
    await click('@编辑');
    await fill(editor, '| 事项 | 负责人 | 日期 |\n| --- | --- | --- |\n' + '| 上线 | 运营组 | 6 月 28 日 |\n'.repeat(440));
    await click('@预览');
    await wait("all('.pm-prose tbody tr').length === 440");
    assert.equal(await js("all('.pm-prose table').length"), 1);
    assert.equal(await js("all('.pm-prose thead th').length"), 3);
    await saved();
    assert.deepEqual(errors, []);
    console.log('项目协作桌面检查通过。');
  } catch (error) {
    await shot('检查失败');
    console.error(await js("document.body.innerText.slice(-350)"), errors);
    throw error;
  } finally {
    win.destroy();
  }
}

run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
