const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app, nativeImage } = require('electron');
const { rasterize } = require('../electron/services/bidFigure.cjs');
const { renderHtmlToPng } = require('../electron/services/htmlIllustrationService.cjs');
const { createLocalImageRenderService } = require('../electron/services/localImageRenderService.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), '配图恢复-'));
app.setPath('userData', dir);
// 此脚本没有主窗口，故障注入关闭唯一的隐藏窗口后仍需运行下一项。
app.on('window-all-closed', () => {});

async function verify() {
  const mermaid = createLocalImageRenderService();
  const cases = [
    ['SVG', () => rasterize('<svg width="480" height="120" xmlns="http://www.w3.org/2000/svg"><text x="20" y="60">复核通过</text></svg>')],
    ['HTML', async () => (await renderHtmlToPng('<h1 style="padding:40px">验收流程</h1>')).png],
    ['Mermaid', async () => Buffer.from((await mermaid.renderMermaidToDataUrl('graph TD; A-->B')).split(',')[1], 'base64')],
  ];
  for (const [name, draw] of cases) {
    let closed = false;
    app.once('browser-window-created', (_event, win) => {
      win.webContents.once('dom-ready', () => {
        closed = true;
        win.destroy();
      });
    });
    const interrupted = assert.rejects(draw(), { code: 'RENDER_WINDOW_FAILED' });
    const next = draw();
    const [, png] = await Promise.all([interrupted, next]);
    assert.ok(closed);
    assert.ok(!nativeImage.createFromBuffer(png).isEmpty(), name + ' 下一张图未生成');
    console.log(name + ' 隐藏窗口中断后，排队任务已重建窗口并输出图片');
  }
}

app.whenReady().then(verify).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
