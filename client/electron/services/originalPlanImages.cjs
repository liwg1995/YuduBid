const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');

let parser;
function images(text, start = 1) {
  if (!text || !/!\[|<img\b/i.test(text)) return [];
  parser ??= require('unified').unified().use(require('remark-parse').default).use(require('remark-gfm').default);
  const references = [];
  const definitions = new Map();
  function collect(node) {
    const line = start + node.position.start.line - 1;
    if (node.type === 'image') references.push({ url:node.url, line });
    else if (node.type === 'imageReference') references.push({ key:node.identifier, line });
    else if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    else if (node.type === 'html' && /<img\b/i.test(node.value)) {
      const $ = require('cheerio').load(node.value, { sourceCodeLocationInfo:true }, false);
      $('img[src]').each((_, image) => {
        references.push({url:$(image).attr('src'), line:line + (image.sourceCodeLocation?.startLine || 1) - 1});
      });
    }
    for (const child of node.children || []) collect(child);
  }
  collect(parser.parse(text));
  return references.map(ref => ({line:ref.line, url:(ref.url || definitions.get(ref.key) || '').trim()})).filter(ref=>ref.url);
}

function positions(content) {
  const urls = new Map();
  for (const [i, ref] of images(content).entries()) {
    if (!urls.has(ref.url)) urls.set(ref.url, {indices:[], next:0, earlier:0});
    urls.get(ref.url).indices.push(i);
  }
  return urls;
}

// 逐章按原稿顺序消费相同地址的引用。额外插图不影响匹配，跨章共用各自核对。
// 只对照当前可见的引用，不读取图片文件，也不把未引用的参考材料判成生成失败。
function reviewOriginalImages(rows, outline) {
  const byChapter = new Map();
  for (const row of rows) {
    if (!row.assigned.length) continue;
    const expected = images(row.text, row.start);
    if (!expected.length) continue;
    for (const id of row.assigned) {
      if (!byChapter.has(id)) byChapter.set(id, []);
      byChapter.get(id).push({row, expected});
    }
  }
  if (!byChapter.size) return;
  for (const chapter of contentChapters(outline)) {
    const sources = byChapter.get(chapter.id);
    if (!sources) continue;
    const content = chapter.content?.trim();
    const urls = positions(content);
    let cursor = 0;
    for (const {row, expected} of sources) {
      const missing = [], moved = [];
      for (const {url, line} of expected) {
        const item = urls.get(url);
        if (!item) {
          missing.push(line);
          continue;
        }
        while (item.indices[item.next] < cursor) {
          item.earlier++;
          item.next++;
        }
        if (item.next < item.indices.length) cursor = item.indices[item.next++] + 1;
        else if (item.earlier) {
          item.earlier--;
          moved.push(line);
        } else missing.push(line);
      }
      const result = [chapter.id + ' ' + chapter.title];
      if (!content) result.push('暂无正文，待核对');
      else {
        result.push('已引用 ' + (expected.length - missing.length) + '/' + expected.length + ' 张');
        if (missing.length) result.push('未见原稿第 ' + missing.join('、') + ' 行图片');
        if (moved.length) result.push('原稿第 ' + moved.join('、') + ' 行图片顺序变化');
      }
      row.imageReview = [row.imageReview, result.join(' · ')].filter(Boolean).join('\n');
    }
  }
}
module.exports = { reviewOriginalImages };
