const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getGeneratedImagesDir } = require('../utils/paths.cjs');
const { figureBlocks } = require('../../src/shared/utils/figureDocument.mjs');

const vectorUrl = /^yibiao-asset:\/\/generated-images\/((?:figure|visio)-[\da-f-]{36})\.png$/;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function requireReportProjectId(payload) {
  const id = payload?.projectId || payload?.project_id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(id) || id.endsWith('-')) {
    throw new Error('可研项目 ID 无效，请重新打开项目');
  }
  return id;
}

// 配图引擎和预览协议共用生成目录。项目内单独记录本项目生成的 UUID，随清空或删除项目失效。
// 只有主进程绘图结果可以登记；只粘贴资源地址不能获得别的项目的可编辑图稿。
function files(app, projectId, url) {
  const name = vectorUrl.exec(url)?.[1];
  if (!name) throw new Error('无效的可研配图地址');
  const id = requireReportProjectId({ projectId });
  const dir = path.join(app.getPath('userData'), 'feasibility-report-projects', id, 'workspace', 'feasibility-report', 'figures');
  return {
    record: path.join(dir, name + '.json'),
    png: path.join(getGeneratedImagesDir(app), name + '.png'),
    svg: name.startsWith('figure-') ? path.join(getGeneratedImagesDir(app), name + '.svg') : undefined,
  };
}

function registerFigure(app, projectId, url) {
  const { record, png, svg } = files(app, projectId, url);
  if (fs.existsSync(record)) return;
  const data = { png: hash(fs.readFileSync(png)), svg: svg && hash(fs.readFileSync(svg)) };
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, JSON.stringify(data), { encoding: 'utf8', flag: 'wx' });
}

function assertProjectFigure(app, projectId, url) {
  if (!fs.existsSync(files(app, projectId, url).record)) {
    throw new Error('配图不属于当前可研项目，请在本项目中重新绘制');
  }
}

function isReportVector(url) {
  if (vectorUrl.test(url)) return true;
  if (!/^yibiao-asset:\/\/generated-images\//i.test(url)) return false;
  // 与协议解析一致。编码、大小写或额外路径不能使矢量图被当作普通素材读取。
  const name = path.win32.basename(decodeURIComponent(new URL(url).pathname));
  if (/^(?:figure|visio)-[\da-f-]{36}\.(?:png|svg|json)$/i.test(name)) {
    throw new Error('可研配图地址无效，请从当前项目重新选择');
  }
  return false;
}

function readReportSvg(app, projectId, url, preview) {
  const { record, png, svg } = files(app, projectId, url);
  try {
    const digests = JSON.parse(fs.readFileSync(record, 'utf8'));
    const source = fs.readFileSync(svg);
    if (digests.svg === hash(source) && digests.png === hash(preview || fs.readFileSync(png))) return source;
  } catch {
    throw new Error('SVG 源文件或预览缺失，请重新生成配图');
  }
  throw new Error('SVG 源文件或预览已变化，请重新生成配图');
}

function validateReportContent(app, projectId, content, generatedFigureUrls = []) {
  if (!content || !/generated-images\//i.test(content)) return;
  // 同时覆盖 Markdown 引用式图片和表格内的图片。生成入口还须核对确有对应的图块。
  const generated = new Set(generatedFigureUrls);
  const blocks = generated.size ? figureBlocks(content) : [];
  for (const [url] of String(content).matchAll(/yibiao-asset:\/\/generated-images\/[^\s"'<>)\]]+/gi)) {
    if (!isReportVector(url)) continue;
    if (generated.has(url) && blocks.some(block => block.url === url)) registerFigure(app, projectId, url);
    else assertProjectFigure(app, projectId, url);
  }
}

function findChapter(items, nodeId) {
  for (const item of items || []) {
    const found = item.id === nodeId ? item : findChapter(item.children, nodeId);
    if (found) return found;
  }
}

function checkChapter(state, nodeId, expected) {
  const item = findChapter(state.outlineData?.outline, nodeId);
  if (!item) throw new Error('正文小节不存在或已被删除，请刷新后重试');
  if (expected !== undefined && (item.content || '') !== expected) {
    throw new Error('正文已变化，未覆盖当前稿件。请重新打开小节后再试');
  }
  return item;
}

async function reportFigureAction({ app, aiService, dialog, load }, input) {
  const projectId = requireReportProjectId(input);
  const state = load();
  const { action, nodeId, url, expected } = input;
  if (input.originalKey) throw new Error('可研章节不支持替换扩写原稿配图');
  const item = action !== 'check' && checkChapter(state, nodeId, expected);
  if (action === 'history') return { versions: [] };
  if (url) {
    if (!figureBlocks(item.content || '').some(block => block.url === url)) throw new Error('只能操作本节引用的配图');
    assertProjectFigure(app, projectId, url);
  }
  const checkCurrent = () => {
    const current = checkChapter(load(), nodeId, expected);
    if (current.title !== item.title) throw new Error('小节标题已变化，请重新打开小节');
  };
  const exportDialog = {
    async showSaveDialog(options) {
      const result = await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return result;
      checkCurrent();
      const relative = path.relative(app.getPath('userData'), result.filePath);
      if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
        throw new Error('导出位置不能覆盖客户端工作区，请选择其他目录');
      }
      if (url?.includes('/figure-') && input.format === 'svg') readReportSvg(app, projectId, url);
      return result;
    },
  };
  const result = await require('./bidFigure.cjs').figureAction({
    app, aiService, dialog: exportDialog, store: { loadTechnicalPlan: () => state },
  }, input);
  if (result.figure?.url) {
    checkCurrent();
    registerFigure(app, projectId, result.figure.url);
  }
  return result;
}

module.exports = { requireReportProjectId, reportFigureAction, validateReportContent, checkChapter, assertProjectFigure, readReportSvg, isReportVector };
