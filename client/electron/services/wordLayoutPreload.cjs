const fs = require('node:fs');
const { contextBridge } = require('electron');
const { openDocumentForExport } = require('@docx-editor.dev/core/export');
const { resolveDefaultSurfaceMeasurer } = require('@docx-editor.dev/core/layout');

async function readLayout(buffer, options) {
  await document.fonts.ready;
  const metrics = resolveDefaultSurfaceMeasurer(96 / 72, { context: document.createElement('canvas').getContext('2d') });
  if (metrics.producer !== 'canvas-measurer') throw new Error('Word 格式自检未取得字体测量器');
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const opened = openDocumentForExport(bytes, { measurer: metrics.measurer, producer: metrics.producer });
  if (!opened.ok) throw new Error('Word 格式自检解析失败：' + JSON.stringify(opened));
  try {
    const layout = await opened.session.layout();
    // 整本自检在分页进程汇总，避免将数百页文字、字形和图片多次复制回主进程。
    if (options?.audit === true) return require('./wordLayoutAudit.cjs').inspectWordDocument(buffer, layout, options.chapters);
    return JSON.parse(JSON.stringify(layout));
  } finally {
    opened.session.dispose();
  }
}

contextBridge.exposeInMainWorld('wordLayout', {
  async read(file, options) {
    const buffer = fs.readFileSync(file);
    try {
      return await readLayout(buffer, options);
    } catch (error) {
      if (options?.audit !== true) throw error;
      return require('./wordLayoutAudit.cjs').inspectStructureOnly(buffer, error);
    }
  },
});
