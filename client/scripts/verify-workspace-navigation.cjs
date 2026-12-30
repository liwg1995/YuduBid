// cd client && npm run build && node scripts/verify-workspace-navigation.cjs
// 使用正式入口、preload 和本地服务。验证重复工作次数，不使用机器相关的耗时阈值。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const client = path.resolve(__dirname, '..');

if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-navigation-'));
  try {
    require('node:child_process').execFileSync(require('electron'), [__filename], {
      cwd: client, stdio: 'inherit', timeout: 90000, env: { ...process.env, YIBIAO_USER_DATA_DIR: root },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
} else {
  const { app, BrowserWindow, ipcMain, session } = require('electron');
  const root = process.env.YIBIAO_USER_DATA_DIR;
  assert.ok(root && path.basename(root).startsWith('yibiao-navigation-'));
  app.setPath('userData', root);
  app.setAppPath(client);

  async function run() {
    await app.whenReady();
    const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
    try {
      const library = require('../electron/services/knowledgeBaseStore.cjs').createKnowledgeBaseStore({ app, db: database.db });
      for (const name of ['甲', '乙']) {
        const folder = library.createFolder(name);
        library.createDocument({ id: name, folder_id: folder.id, status: 'success', file_name: name + '.md' });
      }
    } finally {
      database.close();
    }
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
    const win = new BrowserWindow({
      width: 1512, height: 882, show: false, useContentSize: true,
      webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true },
    });
    require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
    ipcMain.removeHandler('app:get-latest-version');
    ipcMain.handle('app:get-latest-version', () => null);
    const { getThesisTutorDir, getOfficialDocumentDir, getGrantApplicationDir } = require('../electron/utils/paths.cjs');
    const open = section => win.loadFile(path.join(client, 'dist/index.html'), { query: { section } });
    const js = code => win.webContents.executeJavaScript(code);
    const button = (selector, index) => `document.querySelectorAll('${selector}')[${index}]`;
    const click = (selector, index = 0) => js(`${button(selector, index)}.click()`);
    const wait = async expression => {
      for (let i = 0; i < 250; i++) {
        if (await js(`Boolean(${expression})`)) return;
        await pause(40);
      }
      throw Error('等待超时 ' + expression);
    };
    const edit = (selector, value) => js(`(() => {
      const field = document.querySelector('${selector}');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

    await open('home');
    await js('localStorage.setItem("yudubid-modern-welcome-v2", "seen")');
    const panels = 'diagnosis topic literature methodology data charts drafting writing review format'.split(' ');
    const content = Array.from({ length: 90 }, (_, i) =>
      `## 研究问题 ${i}\n\n| 指标 | 结论 |\n|---|---|\n| 样本 | 核验通过 |\n\n`).join('') + '文末核验';
    const panelResults = Object.fromEntries(panels.filter(p => p !== 'data').map(panel =>
      [panel, { panel, input: panel, content: panel === 'methodology' ? content : panel }]));
    const stateFile = path.join(getThesisTutorDir(app), 'state.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ activePanel: 'format', draft: 'format', panelResults }), 'utf8');
    let subscriptions = 0;
    ipcMain.on('thesis-tutor:subscribe', () => subscriptions++);
    const stages = '.modern-thesis-journey-group button';
    const editor = 'textarea[aria-label="论文工作稿"]';
    const stage = index => wait(`${button(stages, index)}?.classList.contains("is-active")`);
    await open('thesis-methodology');
    await stage(3);
    await js('window.journey = document.querySelector(".modern-thesis-journey")');
    await js('document.querySelector(".thesis-tutor-preview").scrollIntoView({ block: "center" })');
    await wait('document.querySelector(".thesis-tutor-preview")?.textContent.includes("文末核验")');
    assert.ok(await js(`document.querySelector('${editor}').value.endsWith("文末核验")`));
    assert.equal(await js(`getComputedStyle(document.querySelector('${editor}')).contentVisibility`), 'visible');
    assert.equal(await js('document.querySelectorAll(".thesis-tutor-preview table").length'), 90);
    // 整篇替换不能沿用已经完成的排版进度，围栏内的空行和标题不能成为分批边界。
    const sample = ['````text', '样例'.repeat(950), '', '## 这是代码', '```', '', '仍是代码', '````', '', ''].join('\r\n');
    await js(`window.previewCounts = [];
      const preview = document.querySelector('.thesis-tutor-preview');
      window.previewObserver = new MutationObserver(() => previewCounts.push(preview.querySelectorAll('table').length));
      previewObserver.observe(preview, { childList: true, subtree: true })`);
    await edit(editor, sample + content.replaceAll('研究问题', '替换核验'));
    await wait('document.querySelector(".thesis-tutor-preview")?.textContent.includes("替换核验 89")');
    await js('previewObserver.disconnect()');
    assert.ok(await js('previewCounts.some(count => count > 0 && count < 90)'), '替换长稿后应分批显示');
    assert.ok(await js('document.querySelector(".thesis-tutor-preview pre code")?.textContent.includes("仍是代码")'));
    assert.equal(await js('document.querySelectorAll(".thesis-tutor-preview h2").length'), 90);
    assert.equal(await js('document.querySelectorAll(".thesis-tutor-preview table").length'), 90);
    await edit('.thesis-tutor-textarea', '待补问题');
    await edit(editor, '研究设计未保存稿');
    for (const index of [4, 5, 6, 7, 8, 9, 0, 1, 2, 3]) {
      await click(index % 2 ? stages : '.modern-navigation nav button', index);
      await stage(index);
      assert.equal(await js(`document.querySelector('${editor}').value`), index === 3 ? '研究设计未保存稿' : panelResults[panels[index]]?.content || '');
    }
    assert.equal(subscriptions, 1);
    assert.ok(await js('journey === document.querySelector(".modern-thesis-journey")'));
    assert.equal(await js('document.querySelector(".thesis-tutor-textarea").value'), '待补问题');
    await click('.thesis-tutor-result-actions .primary-action');
    await wait('!document.querySelector(".thesis-tutor-result-actions .primary-action").disabled');
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(saved.panelResults.methodology.content, '研究设计未保存稿');
    assert.equal(saved.panelResults.format.content, 'format');

    let officialSubscriptions = 0;
    ipcMain.on('official-document:subscribe', () => officialSubscriptions++);
    const official = '.modern-official-stages button';
    const draft = 'textarea[aria-label="公文草稿"]';
    const confirmDialog = '.official-document-confirm-dialog';
    const switchPanel = async index => {
      await click(official, index);
      await wait(`${button(official, index)}?.classList.contains("is-active")`);
    };
    const officialDir = getOfficialDocumentDir(app);
    fs.mkdirSync(officialDir, { recursive: true });
    fs.writeFileSync(path.join(officialDir, 'state.json'), JSON.stringify({ draft: content, review: content }), 'utf8');
    await open('official-document-polish');
    await wait(`document.querySelector('${draft}')?.value.endsWith("文末核验")`);
    await js(`window.officialSteps = document.querySelector(".modern-official-stages");
      window.firstTables = new Map();
      window.officialObserver = new MutationObserver(() => {
        for (const pane of document.querySelectorAll('.official-document-draft-preview')) {
          const count = pane.querySelectorAll('table').length;
          if (count && !firstTables.has(pane)) firstTables.set(pane, count);
        }
      });
      officialObserver.observe(document.querySelector('.modern-content'), { childList: true, subtree: true })`);
    await switchPanel(1);
    await wait('firstTables.size === 2 && [...firstTables.keys()].every(pane => pane.querySelectorAll("table").length === 90)');
    await js('officialObserver.disconnect()');
    assert.ok(await js('[...firstTables.values()].every(count => count < 10)'), '双栏预览首批应只排少量表格');
    await switchPanel(2);
    await edit(draft, '已保存的公文');
    await click('.official-document-draft-actions button', 1);
    await wait('!document.querySelector(".modern-official-draft-status") && !document.querySelector(".official-document-draft-actions button").disabled');
    assert.equal(fs.readFileSync(path.join(officialDir, 'draft.md'), 'utf8'), '已保存的公文');
    await edit(draft, '暂不保存');
    await wait('document.querySelector(".modern-official-draft-status")');
    for (const action of ['secondary', 'primary']) {
      await click(official, 1);
      await wait(`document.querySelector('${confirmDialog}')`);
      await click(`${confirmDialog} .app-action-dialog-actions .${action}-action`);
      await wait(`!document.querySelector('${confirmDialog}')`);
      if (action === 'secondary') assert.equal(await js(`document.querySelector('${draft}').value`), '暂不保存');
    }
    await wait('document.querySelector(".official-document-draft-preview.is-readonly")?.textContent.includes("已保存的公文")');
    for (const index of [3, 0, 1, 2]) await switchPanel(index);
    assert.equal(await js(`document.querySelector('${draft}').value`), '已保存的公文');
    assert.ok(await js('officialSteps === document.querySelector(".modern-official-stages")'));
    assert.equal(officialSubscriptions, 1, '公文阶段切换不应重复加载和订阅');

    // 工作区和插件管理页都可能订阅同一事件。反复打开面板不能累积窗口监听器。
    const before = win.webContents.listenerCount('destroyed');
    await js(`(async () => {
      for (let i = 0; i < 12; i++) {
        const unsubscribe = window.yibiao.plugins.onEvent(() => {});
        unsubscribe();
      }
      await window.yibiao.plugins.list();
    })()`);
    assert.equal(win.webContents.listenerCount('destroyed'), before, '重复订阅插件通知增加了窗口监听器');

    const grantFile = path.join(getGrantApplicationDir(app), 'projects/default/state.json');
    const modified = () => fs.statSync(grantFile, { throwIfNoEntry: false })?.mtimeMs;
    const grant = '.modern-grant-journey button';
    const grantStage = index => wait(`${button(grant, index)}?.classList.contains("is-active")`);
    await open('grant-diagnosis');
    await grantStage(0);
    const initial = modified();
    await pause(1100);
    assert.equal(modified(), initial, '静置时不应反复保存课题');
    await edit('.grant-application-textarea', '切页前最后一次输入');
    await click(grant, 1);
    await grantStage(1);
    await click(grant, 0);
    await grantStage(0);
    assert.equal(await js('document.querySelector(".grant-application-textarea").value'), '切页前最后一次输入');
    const afterEdit = modified();
    assert.notEqual(afterEdit, initial);
    await pause(1100);
    assert.equal(modified(), afterEdit, '保存回执不应触发下一次写入');
    await click('.grant-application-output-mode-row button', 1);
    await wait('document.querySelector(".grant-application-output-editor textarea")');
    await edit('.grant-application-textarea', '新的课题问题');
    await edit('.grant-application-output-editor textarea', '正文内容');
    await click('.grant-application-output-controls .grant-application-panel-actions button');
    await wait('!document.querySelector(".grant-application-output-controls .grant-application-panel-actions button").disabled');
    const grantState = JSON.parse(fs.readFileSync(grantFile, 'utf8'));
    assert.equal(grantState.inputs.diagnosis.taskText, '新的课题问题');
    assert.equal(grantState.outputs.diagnosis, '正文内容');

    await open('knowledge-base');
    await wait('document.querySelector("[data-knowledge-document]")');
    await js('window.list = document.querySelector(".knowledge-document-table")');
    await js('document.querySelector(".knowledge-list-toolbar input").focus()');
    await win.webContents.insertText('无匹配结果');
    await wait('document.querySelector(".knowledge-list-no-results")');
    await click('.modern-knowledge-folder:not(.is-active) > button');
    await wait('document.querySelector("[data-knowledge-document]")');
    assert.ok(await js('list === document.querySelector(".knowledge-document-table")'));
    assert.equal(await js('document.querySelector(".knowledge-list-toolbar input").value'), '');

    // 复用的是样式，不能把搜索条件或上一套主题的变量留给下一次访问。
    await click('.modern-rail-items button');
    const shortcut = '.modern-home [data-section="grant-projects"]';
    const search = '.yb-project-list-toolbar input';
    const table = '.modern-grant-list .ant-table';
    const palette = `getComputedStyle(document.querySelector('${table}')).getPropertyValue('--ant-color-text').trim()`;
    let lastPalette;
    for (let i = 0; i < 2; i++) {
      await wait(`document.querySelector('${shortcut}')`);
      await click(shortcut);
      await wait(`document.querySelector('${table}') && ${palette}`);
      const currentPalette = await js(palette);
      assert.notEqual(currentPalette, lastPalette);
      lastPalette = currentPalette;
      await js(`window.tableVars = [...document.querySelectorAll('style[data-css-hash]')]
        .find(style => style.textContent.includes('.ant-table-css-var')); void 0`);
      assert.ok(await js('tableVars?.isConnected'));
      await edit(search, '临时搜索');
      await wait(`document.querySelector('${search}').value === '临时搜索'`);
      await click('.modern-rail-items button');
      await wait(`document.querySelector('${shortcut}')`);
      assert.ok(await js('tableVars.isConnected'), '离开页面时仍复用表格变量');
      await click(shortcut);
      await wait(`document.querySelector('${table}') && document.querySelector('${search}')`);
      assert.equal(await js(`document.querySelector('${search}').value`), '');
      assert.equal(await js(palette), currentPalette);
      await click('.modern-theme-toggle');
      await wait(`${palette} && ${palette} !== '${currentPalette}'`);
      await click('.modern-rail-items button');
    }

    await open('bid-template-management');
    const editButton = '.modern-template-preview-head button:last-child';
    await wait(`document.querySelector('${editButton}:not(:disabled)')?.textContent.includes("编辑")`);
    await click(editButton);
    await wait('document.querySelector("#modern-template-tab-layout:not(:disabled)")');
    await click('#modern-template-tab-layout');
    await wait('document.querySelector("#modern-template-tab-layout").ariaSelected === "true"');
    for (let i = 0; i < 2; i++) {
      const theme = await js('document.documentElement.dataset.uiTheme');
      for (const selector of ['.modern-rail button.is-active', '#modern-template-tab-layout']) {
        assert.equal(await js(`getComputedStyle(document.querySelector('${selector}')).boxShadow`), 'none', theme + selector);
      }
      await click('.modern-theme-toggle');
      await wait(`document.documentElement.dataset.uiTheme !== "${theme}"`);
    }
    console.log('论文阶段、长稿替换与围栏预览、公文阶段与草稿保护、插件订阅、课题保存、知识库切换、项目表格样式复用和两套启象选中样式通过');
  }

  run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
}
