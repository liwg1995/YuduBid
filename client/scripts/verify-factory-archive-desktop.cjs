// 先构建客户端，再运行 node scripts/verify-factory-archive-desktop.cjs。可设置 FACTORY_UI_SHOTS 保存界面截图。
// 使用独立 Electron 配置和真实 Renderer，只给交付档案提供本地测试数据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pause = require('node:timers/promises').setTimeout;
const root = require('./bid-test-directory.cjs')(__filename, '工厂交付档案-');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const client = path.resolve(__dirname, '..');
const index = path.join(process.env.FACTORY_DESKTOP_DIST || path.join(client, 'dist'), 'index.html');
const shots = process.env.FACTORY_UI_SHOTS;
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('use-mock-keychain');

const modules = ['现状核验与构建基线', '学生信息管理', '课程维护', '成绩录入', '成绩查询', '班级统计', '课程报表', '学期数据导出', '操作日志'];
const task = {
  id: 'grades', title: '学生成绩管理系统 · 需求到交付完整流程', status: 'completed',
  workflowName: '个人完整交付流程', updatedAt: '2026-12-13T06:00:00Z',
  confirmedArtifacts: [
    ['clarify','需求规格说明','requirement.md'], ['design','软件设计说明','design.md'],
    ['test_design','测试方案与用例设计','test-cases.md'], ['test_design','测试方案与用例设计','unit-test-plan.md'],
  ].map(([nodeId, stage, path], i) => ({ id: 'artifact-' + i, nodeId, stage, path })),
  confirmedBatches: modules.map((name, i) => ({ id: 'batch-' + i, modules: [name], automatic: i % 2 === 1,
    confirmedAt: new Date(2026, 11, 4 + i, 15).toISOString() })),
};
const names = ['GradeBook.tsx', 'StudentList.tsx', 'GradeEditor.tsx', 'CourseFilter.tsx', 'grade-service.ts',
  'GradeHistory.tsx', 'GradeTable.tsx', 'grade-export.ts', 'legacy-view.tsx'];
const files = Array.from({ length: 17 }, (_, i) => ({
  path: names[i] ? 'src/grades/' + names[i] : 'tests/grades/grade-query-' + i + '.test.ts',
  kind: i === 8 ? 'deleted' : i % 2 ? 'modified' : 'added',
}));
function report(name) {
  const checks = ['查询结果与录入成绩一致', '导出文件按学号排序', '缺考标记未被写成零分', '平均分保留两位小数'];
  return [
    '# 学生成绩管理系统 · 验证结果', '本批核对了成绩管理系统的工程结构、依赖和构建命令，确认成绩录入与查询页面可用。',
    '## 工程检查', '- 核对课程、班级与学生信息的关联\n- 检查成绩取值范围及缺考标记\n- 复测成绩查询和导出',
    '### 验证记录', '| 检查项 | 结果 | 核对内容 |\n| --- | --- | --- |\n| 构建 | 通过 | 本地构建产物 |\n| 查询 | 通过 | 按班级和学期筛选 |',
    '#### 本地命令', '~~~sh\nnpm run build\nnpm test -- grades\n~~~',
    '##### 结果', '构建完成。录入空成绩、负数及超过满分的数值时均显示校验提示。',
    '###### 附录 · ' + name, '~~~sh\nnpm test -- tests/grades/semester-export.test.ts tests/grades/grade-editor.test.ts tests/grades/grade-history.test.ts --runInBand\n~~~',
    ...Array.from({ length: 40 }, (_, i) => (i + 1) + '. ' + (Math.floor(i / checks.length) + 1) + ' 班，' + checks[i % checks.length] + '。'),
  ].join('\n\n');
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1512, height: 882, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const reads = [], opened = [];
  for (const [channel, handler] of Object.entries({
    'app:get-latest-version': () => null,
    'factory:conversation-deliveries-list': () => [],
    'factory:requirement-list': () => [task],
    'factory:requirement-archive-changes': (_, input) => {
      reads.push(input);
      const batch = task.confirmedBatches.find(b => b.id === input.batchId);
      return { source: 'version', files, truncated: false, report: report(batch.modules[0]) };
    },
    'factory:requirement-archive-file': (_, input) => {
      opened.push(input);
      return { file: input.file, content: 'export const maxGrade = 100;', hash: 'example' };
    },
  })) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }
  const js = expr => win.webContents.executeJavaScript(expr);
  async function wait(expr) {
    for (let i = 0; i < 120; i++) {
      if (await js('Boolean(' + expr + ')')) return;
      await pause(50);
    }
    throw Error(expr + '\n' + await js('document.body.innerText.slice(-540)'));
  }
  async function click(selector) {
    const button = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(button + '?.getClientRects().length && !' + button + '.disabled');
    await js(button + '.scrollIntoView({block:"nearest"});' + button + '.click()');
  }
  async function inspect(name) {
    await pause(150);
    const overflow = await js(`[...document.querySelectorAll('.factory-delivery-archive,.factory-archive-stage,.factory-archive-batch-content,.factory-archive-report-dialog,.factory-archive-report-body,.factory-archive-file-list button')]
      .filter(node => node.scrollWidth > node.clientWidth + 2).map(node => node.className)`);
    assert.deepEqual(overflow, [], name + ' 不应横向溢出');
    if (shots) fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  const rows = '.factory-archive-batch-content .factory-archive-file-list button';
  const reportButton = 'button.factory-archive-batch-report';
  const reportBody = '.factory-archive-report-body';
  async function checkReport(name, heading) {
    await click(reportButton);
    await wait(`document.querySelector('${reportBody} h6')?.innerText.includes(${JSON.stringify(heading)})`);
    const sizes = await js(`['h1','h2','h3','h4','h5','h6','p','pre code','table'].map(tag=>getComputedStyle(document.querySelector('${reportBody} '+tag)).fontSize)`);
    assert.deepEqual(sizes, ['15px','14px','14px','14px','14px','14px','13px','12px','13px']);
    await inspect(name);
    const last = `[...document.querySelectorAll('${reportBody} ol li')].at(-1)`;
    await wait(`document.querySelectorAll('${reportBody} ol li').length===40`);
    await js(last + ".scrollIntoView({block:'end'})");
    await wait(last + '.getBoundingClientRect().bottom <= innerHeight + 1');
    await click('.factory-archive-report-dialog .app-dialog-close');
    await wait("!document.querySelector('.factory-archive-report-dialog')");
  }
  if (shots) fs.mkdirSync(shots, { recursive: true });
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen');localStorage.setItem('yudubid-ui-appearance','modern')");
  for (const [theme, label] of [['dark','夜间'], ['light','日间']]) {
    const count = reads.length;
    win.setContentSize(1512, 882);
    await js(`localStorage.setItem('yudubid-modern-theme','${theme}')`);
    await win.loadFile(index, { query: { section: 'factory-archive' } });
    await wait("document.querySelector('.factory-archive-card')");
    assert.equal(await js('document.documentElement.dataset.uiTheme'), theme);
    await js("[...document.querySelectorAll('.factory-delivery-toolbar nav button')].find(b=>b.textContent.includes('阶段成果')).click()");
    await wait("document.querySelectorAll('.factory-archive-batch').length===6");
    assert.equal(await js("document.querySelectorAll('.factory-archive-stage .factory-archive-file-list button').length"), 4);
    assert.equal(reads.length, count, '展开批次前不应读取改动文件');
    await inspect('阶段成果-' + label);
    await click('.factory-archive-batch > summary');
    await wait(`document.querySelectorAll('${rows}').length===8`);
    assert.deepEqual(reads.at(-1), {id:task.id, batchId:'batch-0'});
    await inspect('开发批次-' + label);
    await checkReport('本批报告-' + label, modules[0]);
    await click('.factory-archive-batch-content nav[aria-label=改动文件分页] [aria-label=下一页]');
    await wait(`document.querySelector('${rows}')?.innerText.includes('legacy-view.tsx')`);
    await click(rows);
    await wait("document.querySelector('.factory-flow-preview-dialog pre')?.innerText.includes('maxGrade')");
    assert.deepEqual(opened.at(-1), { id:task.id, batchId:'batch-0', file:files[8].path, source:'version', side:'before' });
    await click('.factory-flow-preview-dialog .app-dialog-close');
    await click('.factory-archive-batch-content nav[aria-label=改动文件分页] [aria-label=下一页]');
    await wait(`document.querySelectorAll('${rows}').length===1`);
    await click('.factory-archive-batches nav[aria-label=开发批次分页] [aria-label=下一页]');
    await wait("document.querySelectorAll('.factory-archive-batch').length===3");
    await js(`{const input=document.querySelector('input[aria-label=查找交付]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'学期数据导出');
      input.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await wait("document.querySelectorAll('.factory-archive-batch').length===1");
    win.setContentSize(520, 760);
    await click('.factory-archive-batch > summary');
    await wait(`document.querySelectorAll('${rows}').length===8`);
    assert.equal(reads.at(-1).batchId, 'batch-7');
    await inspect('开发批次-窄窗-' + label);
    await checkReport('本批报告-窄窗-' + label, modules[7]);
  }
  console.log('交付档案桌面检查通过，覆盖 9 批开发、17 个改动文件、搜索定位、删除前版本、报告排版、日夜与窄窗。');
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
