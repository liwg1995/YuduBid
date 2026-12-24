const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { figureBlocks, flowTable } = require('../../src/shared/utils/figureDocument.mjs');
const { nativeImage } = require('electron');
const { getSafeImageDimensions } = require('../utils/safeImageDimensions.cjs');

// 只检查本地图片，逐张读取并释放，不下载 Markdown 中的外部地址。
async function inspectFile(file, url) {
  if (!file) return { problem: '本地图片缺失' };
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || !stat.size) return { problem: '本地图片缺失' };
    if (stat.size > 32 * 1024 * 1024) return { problem: '图片超过 32 MB，请检查能否导出' };
    const bytes = await fs.readFile(file);
    const { visioAsset, readVisio } = require('./visioFigure.cjs');
    let visio;
    if (visioAsset.test(url)) {
      try {
        const layout=readVisio(file, bytes);
        visio={ title: layout.title, sourceHash:layout.sourceHash, showTitle:layout.showTitle, height:layout.height, width:layout.width,
          size: Math.min(...layout.nodes.filter(n=>n.lines.length).map(n=>n.pt)) };
      } catch {
        return { problem: 'Visio 图稿异常，导出 Word 时只能保留静态预览' };
      }
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (!/\.(png|jpe?g)$/i.test(file)) return { hash };
    const { width, height } = getSafeImageDimensions(bytes);
    if (width * height > 24_000_000) return { hash, problem: '图片过大，未检查空白区域' };
    const img = nativeImage.createFromBuffer(bytes);
    if (img.isEmpty()) return { problem: '图片无法解码' };
    const pixels = img.resize({ width: 96, height: 96, quality: 'good' }).toBitmap();
    // 透明像素合成到白纸上，纯色和极低对比度图只提示复核。
    let variation = 0;
    const channel = (i) => pixels[i] + 255 - pixels[(i & ~3) + 3];
    for (let i = 4; i < pixels.length; i += 4) {
      if ([0, 1, 2].some((c) => Math.abs(channel(i + c) - channel(c)) > 12)) variation++;
    }
    return variation < 3 ? { problem: '疑似空白或纯色图片' } : { hash, visio };
  } catch (error) {
    return { problem: error.code === 'ENOENT' ? '本地图片缺失' : '图片损坏或无法读取' };
  }
}

async function auditFigures(outline, ids, printArea) {
  const { resolveAssetImagePath } = require('./exportService.cjs');
  const filter = Array.isArray(ids) ? new Set(ids) : null;
  const cache = new Map(),
    seen = new Map(),
    issues = [],
    missing = new Set();
  async function visit(items) {
    for (const item of items || []) {
      if (!filter || filter.has(item.id)) {
        const { metadata, digest, printNotices } = require('./bidFigure.cjs');
        let chapterHash, originalHash;
        for (const block of figureBlocks(item.content || '')) {
          const { index, title: alt, url } = block;
          const sourceHash = block.originalKey && item.description
            ? (originalHash ??= digest(item.description)) : (chapterHash ??= digest(item.content));
          const entry = { nodeId: item.id, title: item.title, index, alt };
          if (!cache.has(url)) {
            let file;
            try {
              file = resolveAssetImagePath(url);
            } catch {
              /* 无效本地资源地址 */
            }
            cache.set(url, { ...(await inspectFile(file, url)), meta: metadata(file) });
          }
          const { hash, problem, meta, visio } = cache.get(url);
          if (visio?.sourceHash && visio.sourceHash !== sourceHash)
            issues.push({...entry,reason:'正文已变更，请复核配图'});
          if (visio && printArea) {
            const scale = Math.min(printArea.width/visio.width,printArea.height/visio.height);
            const points = scale*visio.size;
            const reasons = [];
            if (points<8.95) reasons.push('Visio 最小字号约 '+points.toFixed(1)+' 磅，建议增大图宽或使用单栏');
            if (visio.showTitle && visio.title!==alt) reasons.push('图内外标题不一致');
            else if (block.caption && block.caption!==alt) reasons.push('图题与图片说明不一致');
            if (reasons.length) issues.push({...entry,reason:reasons.join('。'), smallVisio:points<8.95});
          }
          if (meta?.draft && block.block.includes('yibiao-illustration:svg')) {
            const draft = meta.draft,
              reasons = [];
            if (meta.sourceHash && sourceHash !== meta.sourceHash) reasons.push('正文已变更，请复核配图');
            // 一次核对仅适用于当时的正文和图稿。正文或连线有变时重新查证，避免沿用旧结论。
            if (meta.review && (meta.review.sourceHash !== sourceHash ||
                meta.review.contentHash !== createHash('sha256').update(JSON.stringify(draft.items || [])).digest('hex'))) {
              const { directed, messageWarnings } = require('./bidFigureStudio.cjs');
              if (directed.has(draft.kind)) {
                const { drawingText } = require('./figureEvidence.cjs');
                reasons.push(...messageWarnings(draft.items, drawingText(block.originalKey ? item.description : item.content)));
              }
            }
            if (draft.title !== alt || (block.caption && block.caption !== draft.title))
              reasons.push('图内外标题不一致');
            if (draft.paired && block.table !== flowTable(draft.items)) reasons.push('逐线表与图片不一致');
            if (!draft.paired && block.table) reasons.push('请核对图后原有的逐线表');
            reasons.push(...printNotices(meta, printArea));
            if (reasons.length) issues.push({ ...entry, reason: reasons.join('。') });
          }
          if (problem) {
            if (problem === '本地图片缺失') missing.add(item.id);
            issues.push({ ...entry, reason: problem });
          } else if (seen.has(hash)) {
            const first = seen.get(hash);
            issues.push({ ...entry, reason: `与「${first.title}」第 ${first.index + 1} 张图重复` });
          } else seen.set(hash, entry);
        }
      }
      await visit(item.children);
    }
  }
  await visit(outline);
  return { missing: [...missing], issues };
}
module.exports = { auditFigures };
