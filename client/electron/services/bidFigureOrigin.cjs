// 只在当前章节确实引用的内嵌图和本机保存的图稿之间建立关联。DOCX 可带任意文件名，
// 不能用替代文字直接拼路径，也不能仅凭同名图题取回其他章节的图稿。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getGeneratedImagesDir } = require('../utils/paths.cjs');
const { readPlanExpansionPreview } = require('./planExpansionPreview.cjs');

function pictures(blocks) {
  return blocks.flatMap((block) =>
    block.type === 'paragraph'
      ? block.parts.filter((part) => part.type === 'image')
      : block.rows.flatMap((row) => row.cells.flatMap((cell) => pictures(cell.blocks))),
  );
}
let cache;
function catalog(dir) {
  const modified = fs.statSync(dir).mtimeMs;
  if (cache?.dir === dir && cache.modified === modified) return cache;
  const entries = [];
  const files = new Set(
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name),
  );
  for (const name of files) {
    if (!/^figure-[0-9a-f-]{36}\.svg$/.test(name)) continue;
    const svg = path.join(dir, name);
    const file = svg.slice(0, -4) + '.png';
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 24 * 1024 * 1024) continue;
      // 只读取本地图题所在的开头，排除同一图库中无关的图片。
      const head = Buffer.alloc(4096);
      const fd = fs.openSync(svg, 'r');
      try {
        fs.readSync(fd, head, 0, head.length, 0);
      } finally {
        fs.closeSync(fd);
      }
      let title = head.toString('utf8').match(/<text\b[^>]*>([^<>]+)<\/text>/)?.[1];
      // 图题设置为仅在 Word 显示时，图中的第一行文字通常是节点。
      const json = name.replace(/\.svg$/, '.json');
      if (files.has(json)) {
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, json), 'utf8'));
          if (typeof meta?.draft?.title === 'string') title = meta.draft.title;
        } catch {
          /* 缺少结构化数据时仍可按旧版图稿核对 */
        }
      }
      entries.push({ file, title, size: stat.size });
    } catch {
      /* 尚未保存完整的图稿不会成为候选 */
    }
  }
  cache = { dir, modified, entries, matches: new Map() };
  return cache;
}
function size(bytes) {
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) return;
  const w = bytes.readUInt32BE(16),
    h = bytes.readUInt32BE(20);
  if (w >= 64 && h >= 64 && w * h <= 18000000) return { w, h };
}
async function pixels(data, w, h) {
  const { loadImage, createCanvas } = require('@napi-rs/canvas');
  const image = await loadImage(data);
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}
// Word 可能下采样 PNG。比较有效墨迹及大幅变化的像素，不能让大面积相同白底掩盖不同节点。
function sameDrawing(a, b) {
  let gap = 0,
    ink = 0,
    changed = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) continue;
    const delta = Math.abs(a[i] - b[i]);
    gap += delta;
    ink += Math.max(255 - a[i], 255 - b[i]);
    if (delta > 120 && ++changed > Math.max(2, a.length / 100000)) return false;
  }
  return ink > 0 && gap / ink < 0.1;
}
async function locate(app, picture) {
  const dir = getGeneratedImagesDir(app);
  if (!fs.existsSync(dir) || !picture.src.startsWith('data:image/png;base64,')) return;
  const index = catalog(dir);
  const bytes = Buffer.from(picture.src.split(',')[1], 'base64');
  const fingerprint = createHash('sha256').update(bytes).digest('hex');
  const key = fingerprint + '|' + picture.alt;
  const saved = index.matches.get(key);
  if (saved && fs.statSync(saved.file, { throwIfNoEntry: false })?.mtimeMs === saved.mtime) return saved.file;
  const exact = [],
    resized = [];
  const source = size(bytes);
  let reference;
  for (const row of index.entries) {
    if (row.size !== bytes.length && (!source || row.title !== picture.alt)) continue;
    const data = fs.readFileSync(row.file);
    if (bytes.equals(data)) {
      exact.push(row.file);
      continue;
    }
    if (!source || row.title !== picture.alt || exact.length) continue;
    const target = size(data);
    if (!target || Math.abs((source.w * target.h) / (source.h * target.w) - 1) > 0.01) continue;
    const scale = Math.min(1, 1280 / Math.max(source.w, source.h));
    const w = Math.round(source.w * scale),
      h = Math.round(source.h * scale);
    reference ??= await pixels(bytes, w, h);
    if (sameDrawing(reference, await pixels(data, w, h))) resized.push(row.file);
  }
  const matches = exact.length ? exact : resized;
  if (process.env.YIBIAO_PROFILE_EXPANSION === '1')
    console.debug('[原稿配图]', { exact: exact.length, resized: resized.length });
  if (matches.length !== 1) return;
  const file = matches[0];
  index.matches.set(key, { file, mtime: fs.statSync(file).mtimeMs });
  return file;
}
function originalMaterial(state, item, originalKey) {
  if (!state.originalPlanFile?.sourcePath || item.expansionLevel || item.sourceReplaced || item.summaryOnly)
    throw Error('此章节不再使用原稿图。');
  const { blocks } = readPlanExpansionPreview(state, item.id);
  const pic = pictures(blocks).find(p => p.imageKey === originalKey);
  if (!pic) throw Error('原稿图片位置已变化，请重新打开配图管理。');
  // 取原稿实际段落和表格的列边界，排除图题，避免旧图型影响重新选型。
  function paragraph(block) {
    if (block.type === 'paragraph') return block.parts.map(p=>p.text || '').join('').trim();
    return block.rows.map(row=>row.cells.map(c=>c.blocks.map(paragraph).join('')).join(' | ')).join('\n');
  }
  const content = blocks.map(paragraph).filter(s=>s && !/^图\s*\d+/.test(s)).join('\n\n');
  if (!content) throw Error('原稿本节没有可用的绘图正文。');
  return { content, title:pic.alt || item.title };
}


async function originalFigure(app, state, nodeId, originalKey) {
  const { blocks } = readPlanExpansionPreview(state, nodeId);
  const picture = pictures(blocks || []).find((p) => p.imageKey === originalKey);
  if (!picture) throw Error('原稿图片已变化，请重新打开本节。');
  const file = await locate(app, picture);
  return file ? { file, title: picture.alt } : null;
}
module.exports = { originalMaterial, originalFigure, pictures };
