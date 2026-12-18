const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { figureBlocks, flowTable } = require('../../src/shared/utils/figureDocument.mjs');
const { nativeImage } = require('electron');
const { getSafeImageDimensions } = require('../utils/safeImageDimensions.cjs');

// 只检查本地图片，逐张读取并释放，不下载 Markdown 中的外部地址。
async function inspectFile(file) {
  if (!file) return { problem: '本地图片缺失' };
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || !stat.size) return { problem: '本地图片缺失' };
    if (stat.size > 32 * 1024 * 1024) return { problem: '图片超过 32 MB，请检查能否导出' };
    const bytes = await fs.readFile(file);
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
    return variation < 3 ? { problem: '疑似空白或纯色图片' } : { hash };
  } catch (error) {
    return { problem: error.code === 'ENOENT' ? '本地图片缺失' : '图片损坏或无法读取' };
  }
}

async function auditFigures(outline, ids) {
  const { resolveAssetImagePath } = require('./exportService.cjs');
  const filter = Array.isArray(ids) ? new Set(ids) : null;
  const cache = new Map(),
    seen = new Map(),
    issues = [],
    missing = new Set();
  async function visit(items) {
    for (const item of items || []) {
      if (!filter || filter.has(item.id)) {
        const { metadata, digest } = require('./bidFigure.cjs');
        let sourceHash;
        for (const block of figureBlocks(item.content || '')) {
          const { index, title: alt, url } = block;
          const entry = { nodeId: item.id, title: item.title, index, alt };
          if (!cache.has(url)) {
            let file;
            try {
              file = resolveAssetImagePath(url);
            } catch {
              /* 无效本地资源地址 */
            }
            cache.set(url, { ...(await inspectFile(file)), meta: metadata(file) });
          }
          const { hash, problem, meta } = cache.get(url);
          if (meta?.draft && block.block.includes('yibiao-illustration:svg')) {
            const draft = meta.draft,
              reasons = [];
            sourceHash ??= digest(item.content);
            if (meta.sourceHash && sourceHash !== meta.sourceHash) reasons.push('正文已变更，请复核配图');
            if (draft.title !== alt || (block.caption && block.caption !== draft.title))
              reasons.push('图内外标题不一致');
            if (draft.paired && block.table !== flowTable(draft.items)) reasons.push('逐线表与图片不一致');
            if (!draft.paired && block.table) reasons.push('请核对图后原有的逐线表');
            reasons.push(...(meta.notices || []));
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
