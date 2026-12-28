// 用独立书签而非标题匹配正文。目录页、同名章节、合并后的商务附件都不能借用其他章节的页码。
const AdmZip = require('adm-zip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { bookmark, checkPixels, issue } = require('./bidOutput.cjs');
const { identityRisk } = require('./bidBlind.cjs');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const descendants = (node, name, ns = WORD) => Array.from(node.getElementsByTagNameNS(ns, name));
const elements = (node) => Array.from(node.childNodes).filter((child) => child.nodeType === 1);
const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml');

function indexed(buffer, chapters) {
  const zip = new AdmZip(buffer);
  const doc = parse(zip.readAsText('word/document.xml', 'utf8'));
  const blocks = elements(descendants(doc, 'body')[0]);
  const keys = new Map(chapters.map((item) => [bookmark(item), item]));
  const boundaries = [];
  for (const [index, block] of blocks.entries()) {
    if (block.localName !== 'p') continue;
    for (const mark of descendants(block, 'bookmarkStart')) {
      const name = mark.getAttributeNS(WORD, 'name');
      if (name === 'YdSupplement') {
        boundaries.push({ index, supplement: true });
        continue;
      }
      if (!name?.startsWith('YdSec_')) continue;
      boundaries.push({ index, item: keys.get(name) });
    }
  }
  // 下一章即使不受暗标约束，也决定上一章在哪里结束。缺失、重名或错序都不能向后推测。
  const valid =
    keys.size === chapters.length &&
    boundaries.length >= chapters.length &&
    boundaries.every((entry, i) =>
      (!i || entry.index > boundaries[i - 1].index) &&
      (i < chapters.length ? entry.item === chapters[i] : entry.supplement),
    );
  return { zip, doc, blocks, boundaries, valid };
}

function pageRanges(buffer, layout, chapters) {
  if (!chapters?.length || !layout?.pages?.length) return [];
  const { blocks, boundaries, valid } = indexed(buffer, chapters);
  if (!valid) return [];
  const pages = new Map();
  // 布局引擎把正文元素位置编码在 fragment id 中。分页段落和跨页表格共享同一个元素编号。
  for (const [i, page] of layout.pages.entries()) {
    for (const fragment of page.fragments || []) {
      const match = /^\/word\/document\.xml#0\.0\.(\d+)#f\d+$/.exec(fragment.id || '');
      if (!match) continue;
      const index = Number(match[1]);
      const block = blocks[index];
      if (block?.localName !== (fragment.kind === 'paragraph' ? 'p' : 'tbl')) continue;
      const span = pages.get(index);
      pages.set(index, { first: span?.first || i + 1, last: i + 1 });
    }
  }
  const ranges = [];
  for (const [i, { index, item }] of boundaries.entries()) {
    if (!item || !pages.has(index)) continue;
    let next = i + 1;
    while (boundaries[next]?.item?.id.startsWith(item.id + '.')) next++;
    const stop = boundaries[next]?.index ?? blocks.length;
    const first = pages.get(index).first;
    let last = first,
      complete = true;
    for (let k = index; k < stop; k++) {
      if (blocks[k].localName === 'sectPr') continue;
      const span = pages.get(k);
      if (span) {
        last = Math.max(last, span.last);
        continue;
      }
      if (blocks[k].localName === 'tbl' || descendants(blocks[k], 't').length || descendants(blocks[k], 'drawing').length)
        complete = false;
    }
    if (complete) ranges.push({ id: item.id, chapterKey: item.chapterKey, title: item.title, first, last });
  }
  return ranges;
}

function blackText(doc, block) {
  for (const run of descendants(block, 'r')) {
    if (!descendants(run, 't').length) continue;
    let props = elements(run).find((child) => child.localName === 'rPr');
    if (!props) props = run.insertBefore(doc.createElementNS(WORD, 'w:rPr'), run.firstChild);
    let color = elements(props).find((child) => child.localName === 'color');
    if (!color) color = props.appendChild(doc.createElementNS(WORD, 'w:color'));
    color.setAttributeNS(WORD, 'w:val', '000000');
    for (const name of ['themeColor', 'themeTint', 'themeShade']) color.removeAttributeNS(WORD, name);
  }
  for (const node of descendants(block, '*')) {
    if (node.hasAttributeNS(WORD, 'color')) node.setAttributeNS(WORD, 'w:color', '000000');
    if (node.localName === 'highlight') node.setAttributeNS(WORD, 'w:val', 'none');
    if (node.localName === 'shd') {
      node.setAttributeNS(WORD, 'w:fill', 'FFFFFF');
      node.removeAttributeNS(WORD, 'themeFill');
    }
  }
}

async function enforce(buffer, outline, policy) {
  if (!policy?.map?.size) return buffer;
  const chapters = contentChapters(outline);
  const { zip, doc, blocks, boundaries, valid } = indexed(buffer, chapters);
  if (!valid) throw Error('章节书签缺失、重复或顺序异常，无法确认暗标应用范围。');
  const rels = parse(zip.readAsText('word/_rels/document.xml.rels', 'utf8'));
  const targets = new Map(
    Array.from(rels.getElementsByTagName('Relationship')).map((node) => [node.getAttribute('Id'), node.getAttribute('Target')]),
  );
  const errors = [],
    memo = new Map();
  let changed = false;
  for (const [pos, item] of chapters.entries()) {
    const rule = policy.map.get(item.id);
    if (!rule) continue;
    const stop = boundaries[pos + 1]?.index ?? blocks.length;
    let identity = false,
      unknown = false,
      color = false;
    for (const block of blocks.slice(boundaries[pos].index, stop)) {
      if (
        rule.anonymous &&
        identityRisk(
          descendants(block, 't')
            .map((node) => node.textContent)
            .join(''),
          policy.terms,
        )
      )
        identity = true;
      if (!rule.mono) continue;
      blackText(doc, block);
      changed = true;
      for (const img of descendants(block, 'blip', drawing)) {
        const target = targets.get(img.getAttribute('r:embed'));
        if (!target || !/^\/?(?:word\/)?media\/[^/]+$/.test(target)) {
          unknown = true;
          continue;
        }
        if (!memo.has(target)) {
          const file = zip.getEntry('word/' + target.replace(/^\/?(?:word\/)?/, ''));
          const pixels =
            file && file.header.size <= 24000000 ? await checkPixels(file.getData()).catch(() => 'unknown') : 'unknown';
          memo.set(target, pixels);
        }
        color ||= memo.get(target) === 'color';
        unknown ||= memo.get(target) === 'unknown';
      }
    }
    if (identity) errors.push(issue(item, '匿名', '成稿中检测到疑似身份信息，请核对正文。'));
    if (color || unknown)
      errors.push(
        issue(
          item,
          '图像灰度',
          color ? '成稿中仍含彩色图片，请改用灰度图。' : '无法验证图片灰度，请使用可核对的 PNG 或 JPEG。',
        ),
      );
  }
  if (errors.length) throw Object.assign(Error('暗标检查未通过，未写入 Word 文件。'), { issues: errors });
  if (!changed) return buffer;
  zip.updateFile('word/document.xml', Buffer.from(new XMLSerializer().serializeToString(doc), 'utf8'));
  return zip.toBuffer();
}
module.exports = { pageRanges, enforce };
