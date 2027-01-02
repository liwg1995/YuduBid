const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, 'yibiao-presales-export-');
const { app, dialog } = require('electron');
const AdmZip = require('adm-zip');
const { createPresalesWorkbenchService } = require('../electron/services/presalesWorkbenchService.cjs');

app.setPath('userData', path.join(root, '中文用户数据'));

async function checkLongOutline(service) {
  // 先核对普通长页纲，再核对带长备注、超过六万字的原文。
  const titles = Array.from({ length: 23 }, (_, index) => `分期验收事项${index + 1}`);
  const markdown = titles.map((title, index) => [
    `## 第 ${index + 1} 页：${title}`,
    `核心观点：核对第 ${index + 1} 阶段建设目标。`,
    '页面内容要点：',
    '- 逐项复核交付清单。',
  ].join('\n')).join('\n\n');
  service.savePresentationResult({ markdown });
  const deck = await service.exportPresentationPptx({ formats: ['pptx', 'html'], useAiVisuals: false });
  const outline = await service.exportPresentationOutline();
  assert.ok(deck.success && outline.success);
  const pptx = new AdmZip(deck.outputs.find(item => item.type === 'pptx').filePath);
  const slides = pptx.getEntries().filter(entry => /^ppt\/slides\/slide\d+\.xml$/.test(entry.entryName));
  const html = fs.readFileSync(deck.outputs.find(item => item.type === 'html').filePath, 'utf8');
  const htmlTitles = [...html.matchAll(/<h1>([^<]+)<\/h1>/g)].map(match => match[1]).slice(2);
  const source = fs.readFileSync(outline.filePath, 'utf8');
  const counts = Object.fromEntries(outline.state.exportRecords.slice(0, 3).map(item => [item.type, item.pageCount]));
  const longMarkdown = Array.from({ length: 201 }, (_, index) => [
    index % 2 ? `- 页码：第 ${index + 1} 页：分项核验${index + 1}` : `## 第 ${index + 1} 页：分项核验${index + 1}`,
    '讲解备注：' + '请复核项目资料。'.repeat(40),
  ].join('\n')).join('\n\n');
  service.savePresentationResult({ markdown: longMarkdown });
  const longOutline = await service.exportPresentationOutline();
  const longSource = fs.readFileSync(longOutline.filePath, 'utf8');
  console.log('[售前长页纲核对]', {
    input: titles.length, pptx: slides.length - 2, html: htmlTitles.length,
    markdown: (source.match(/^## 第 /gm) || []).length, counts,
    longSourceComplete: longSource.endsWith(longMarkdown + '\n'), longPages: longOutline.state.exportRecords[0].pageCount,
  });
  assert.equal(slides.length, titles.length + 2, 'PPTX 应保留封面、目录和全部内容页');
  titles.forEach((title, index) => assert.ok(pptx.readAsText(`ppt/slides/slide${index + 3}.xml`).includes(title), title));
  assert.deepEqual(htmlTitles, titles);
  assert.ok(source.endsWith(markdown + '\n'));
  assert.deepEqual(counts, { pptx: titles.length + 2, html: titles.length + 2, outline: titles.length });
  assert.ok(longSource.endsWith(longMarkdown + '\n'), 'Markdown 必须保留完整的长页纲');
  assert.equal(longOutline.state.exportRecords[0].pageCount, 201, '记录应保留三位数页码及完整页数');
}

async function run() {
  const outputDir = path.join(root, '中文导出');
  fs.mkdirSync(outputDir);
  const originalDialog = dialog.showOpenDialog;
  const originalSave = dialog.showSaveDialog;
  const selectDirectory = async () => ({ canceled: false, filePaths: [outputDir] });
  dialog.showOpenDialog = selectDirectory;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(outputDir, '中文页纲.md') });
  try {
    const service = createPresalesWorkbenchService({
      app,
      aiService: { chat: () => { throw new Error('离线导出验收不允许调用模型'); } },
    });
    service.createProject({ projectName: '中文售前导出验收' });
    service.saveProfile({ projectName: '中文售前导出验收', customerName: '合成客户', keyBackground: '仅用于隔离验收的合成资料。' });
    service.savePresentationResult({ markdown: '# 合成方案汇报\n\n## 第1页：建设目标\n核心观点：建设统一服务体系。\n页面内容要点：\n- 提升公共服务能力。\n- 统一数据口径。\n\n## 第2页：实施计划\n核心观点：分阶段交付。\n页面内容要点：\n- 需求核验。\n- 分期实施与验收。' });
    const result = await service.exportPresentationPptx({ formats: ['pptx', 'html'], useAiVisuals: false });
    assert.equal(result.success, true);
    assert.equal(result.outputs.length, 2);
    const pptxPath = result.outputs.find((item) => item.type === 'pptx').filePath;
    const htmlPath = result.outputs.find((item) => item.type === 'html').filePath;
    const zip = new AdmZip(pptxPath);
    const slides = zip.getEntries().filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.entryName));
    assert.equal(slides.length, 4, 'PPTX 应包含封面、目录及两页内容');
    const text = slides.map((entry) => entry.getData().toString('utf8')).join('\n');
    for (const value of ['中文售前导出验收', '建设目标', '实施计划', '提升公共服务能力']) assert.ok(text.includes(value), `PPTX 缺少已保存内容：${value}`);
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('建设目标') && html.includes('实施计划'));
    const restored = createPresalesWorkbenchService({ app }).loadState();
    assert.equal(restored.exportRecords.filter((item) => ['pptx', 'html'].includes(item.type)).length, 2);
    const fileCount = fs.readdirSync(outputDir).length;
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    const canceled = await service.exportPresentationPptx({ formats: ['pptx'], useAiVisuals: false });
    assert.equal(canceled.canceled, true);
    assert.equal(canceled.success, false);
    assert.equal(fs.readdirSync(outputDir).length, fileCount, '取消导出不应新增文件');
    assert.equal(service.loadState().exportRecords.length, restored.exportRecords.length);
    console.log('[presales-export-electron] 中文路径 PPTX/HTML、已保存内容、导出记录持久化和取消导出验证通过。');
    console.log(JSON.stringify({ slideCount: slides.length, pptxBytes: fs.statSync(pptxPath).size, htmlBytes: fs.statSync(htmlPath).size }));
    dialog.showOpenDialog = selectDirectory;
    await checkLongOutline(service);
  } finally {
    dialog.showOpenDialog = originalDialog;
    dialog.showSaveDialog = originalSave;
  }
}

app.whenReady().then(run).then(() => app.exit(0)).catch((error) => {
  console.error(error?.stack || String(error));
  app.exit(1);
});
