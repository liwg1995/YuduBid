const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { getSafeImageDimensions } = require('../utils/safeImageDimensions.cjs');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const { HtmlTableLayoutError, htmlTableRows } = require('./htmlTableLayout.cjs');
const {
  reviewBidDocument,
  candidates,
  sourceRows,
  savedPolicy,
  chapterPolicies,
  identityTerms,
  identityRisk,
} = require('./bidBlind.cjs');

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const bookmark = (item) => 'YdSec_' + digest(item.chapterKey || item.id).slice(0, 24);
const issue = (item, stage, detail, blocking = true) => ({
  id: item.id,
  chapterKey: item.chapterKey,
  title: item.title,
  stage,
  detail,
  blocking,
});
const maxBytes = 24 * 1024 * 1024;

async function checkPixels(buffer) {
  const { width, height, type } = getSafeImageDimensions(buffer);
  if (!['png', 'jpg'].includes(type) || width * height > 16000000) return 'unknown';
  const { loadImage, createCanvas } = require('@napi-rs/canvas');
  const image = await loadImage(buffer);
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  for (let y = 0; y < height; y += 256) {
    const data = ctx.getImageData(0, y, width, Math.min(256, height - y)).data;
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 3) return 'color';
    }
    if (y % 1024 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  return 'gray';
}

let tableParser;
function checkMergedTables(content, report) {
  const mergedCell = /<t[dh]\b[^<>]*\srowspan\s*=/i;
  if (!mergedCell.test(content)) return;
  // 只检查 Word 会转换的 HTML 块，跳过代码、行内示例和普通表格。
  if (!tableParser) {
    const { unified } = require('unified');
    tableParser = unified().use(require('remark-parse').default).use(require('remark-gfm').default);
  }
  const visit = (nodes) => {
    for (const node of nodes) {
      if (node.children) visit(node.children);
      if (node.type !== 'html') continue;
      const html = node.value.replace(/<!--[\s\S]*?-->/g, '');
      if (!/<table\b/i.test(html) || !mergedCell.test(html)) continue;
      const $ = require('cheerio').load(html, null, false);
      for (const table of $('table').toArray()) {
        try {
          htmlTableRows($, table);
        } catch (error) {
          if (!(error instanceof HtmlTableLayoutError)) throw error;
          report(error.message);
        }
      }
    }
  };
  visit(tableParser.parse(content).children);
}

function chapterMedia(item) {
  const issues = [],
    images = [];
  const content = String(item.content || '');
  const lines = content.split(/\r?\n/);
  let fence,
    columns,
    hasTable = false,
    htmlTable = 0;
  const cells = (line) =>
    line
      .trim()
      .replace(/^\||\|$/g, '')
      .replace(/\\\|/g, '')
      .split('|');
  const tableError = (i, detail) => issues.push(issue(item, '表格', '第 ' + (i + 1) + ' 行' + detail));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1].startsWith(fence) && !mark[2].trim()) fence = undefined;
      columns = 0;
      continue;
    }
    if (fence) continue;
    const raw = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, '');
    for (const match of raw.matchAll(
      /!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi,
    ))
      images.push(match[1] || match[2]);
    for (const tag of raw.matchAll(/<(\/?)table\b[^>]*>/gi)) {
      hasTable = true;
      htmlTable += tag[1] ? -1 : 1;
      if (htmlTable < 0) {
        tableError(i, '出现未配对的表格结束标记。');
        htmlTable = 0;
      }
    }
    if (!line.includes('|')) {
      columns = 0;
      continue;
    }
    const cellsHere = cells(line);
    if (i && lines[i - 1].includes('|') && cellsHere.every((c) => /^\s*:?-+:?\s*$/.test(c))) {
      columns = cells(lines[i - 1]).length;
      if (columns !== cellsHere.length) tableError(i, '分隔行与表头列数不一致。');
    } else if (columns && cellsHere.length !== columns)
      tableError(i, '有 ' + cellsHere.length + ' 列，表头为 ' + columns + ' 列。');
  }
  if (htmlTable) issues.push(issue(item, '表格', 'HTML 表格缺少结束标记。'));
  if (hasTable) checkMergedTables(content, (detail) => issues.push(issue(item, '表格', detail)));
  return { issues, images };
}

async function inspectImage(url, mono) {
  let buffer;
  if (/^data:image\/[^;,]+;base64,/i.test(url)) {
    if (url.length > maxBytes * 1.4) return '图片过大，请缩小后重试。';
    buffer = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  } else if (/^yibiao-asset:\/\//.test(url)) {
    const file = require('./exportService.cjs').resolveAssetImagePath(url);
    if (!file || (await fs.stat(file)).size > maxBytes) return '资源不存在或超过图片大小上限。';
    buffer = await fs.readFile(file);
  } else return;
  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(buffer.subarray(0, 300).toString('utf8'))) return;
  getSafeImageDimensions(buffer);
  if (mono && (await checkPixels(buffer)) === 'color') return '检出彩色像素，请换用灰度图。';
}

function snapshot(store, rootIds, options = {}) {
  const state = store.loadTechnicalPlan();
  const roots = state.outlineData?.outline || [];
  const outline = rootIds ? rootIds.map((id) => roots.find((row) => row.id === id)) : roots;
  if (!outline.length || outline.some((row) => !row) || new Set(outline).size !== outline.length)
    throw Error('目录已变化，请刷新后再检查。');
  const policy = savedPolicy(store, state);
  const map = chapterPolicies(state, policy),
    terms = identityTerms(state, policy);
  const whole = !options.volumeOnly && roots.length === outline.length && roots.every((item, i) => item === outline[i]);
  const forms = whole && ['business', 'complete'].includes(state.contentGenerationOptions?.bidGenerationScope)
    ? { outline, includeBusiness: !!options.businessProjectKey } : undefined;
  const stamp = digest([
    outline,
    policy,
    terms,
    state.tenderFile?.contentHash,
    state.selectedBidSectionId,
    state.tenderFile?.writing?.id,
    forms && require('./bidFormIntegrity.cjs').bookFormVersion(store, state, forms),
  ]);
  return { outline, map, terms, stamp, policy, state, forms };
}

async function preflight(store, rootIds, options = {}) {
  const { outline, map, terms, stamp, policy, state, forms } = snapshot(store, rootIds, options);
  const issues = [],
    cache = new Map();
  const pending = !policy && !!state.tenderFile && candidates(sourceRows(store, state)).rules.length > 0;
  for (const item of contentChapters(outline)) {
    const limit = map.get(item.id);
    if (options.original && require('./bidWordRecheck.cjs').richOriginalContent(item)) {
      issues.push(issue(item, '原方案格式', '此方式保留底稿图表，新增图表只会写入文本，不能用于图表复验。请选用基础格式、优化排版或自定义模板保留新增图表。', !!options.repeat));
    }
    const { issues: tables, images } = chapterMedia(item);
    issues.push(...tables);
    if (limit?.anonymous && identityRisk([item.title, item.content].join('\n').replace(/!\[[^\]]*\]\([^)]+\)/g, ''), terms)) {
      issues.push(issue(item, '匿名', '发现疑似署名、联系方式或已登记的核对词，请核对标题和正文。'));
    }
    for (const [index, url] of images.entries()) {
      const key = digest([url, limit?.mono]);
      if (!cache.has(key)) {
        try {
          cache.set(key, await inspectImage(url, limit?.mono));
        } catch {
          cache.set(key, '图片丢失、无法读取或数据损坏。');
        }
      }
      if (cache.get(key)) issues.push(issue(item, '图片', '第 ' + (index + 1) + ' 张图 · ' + cache.get(key)));
    }
    if (limit?.anonymous && (images.length || /```mermaid/.test(item.content || ''))) {
      issues.push(issue(item, '匿名', '请人工检查图中文字、印章和标识。', false));
    }
  }
  const report = forms && await require('./bidFormIntegrity.cjs').inspectBookForms(store, state, forms);
  if (report) {
    const nodes = new Map(contentChapters(outline).map(item => [item.id, item]));
    for (const row of report.issues) {
      const item = nodes.get(row.places[0]?.id) || { id: '', title: '整册表单' };
      issues.push({ ...issue(item, '表单', [row.title, row.detail].filter(Boolean).join(' · '), false),
        source: row.source, quote: row.references?.[0]?.quote });
    }
  }
  if (stamp !== snapshot(store, rootIds, options).stamp) throw Error('检查期间项目内容已变化，请重新检查。');
  return { issues, pending, stamp, ...(report && { formSummary: report.summary, handledFormIds: [...report.handledIds] }) };
}

// 预检和正式写入都从当前项目重新取得范围，不能仅凭界面发回的检查结果写文件。
function bindOutput(store, payload) {
  const roots = payload.outline.map((row) => row.id);
  const { stamp, map, terms, outline, state } = snapshot(store, roots, payload);
  if (payload.preflightStamp && payload.preflightStamp !== stamp) throw Error('预检后目录或核对依据已变化，请重新导出。');
  const current = contentChapters(outline),
    sent = contentChapters(payload.outline);
  if (payload.exportMode === 'original-template' && current.some((item) => map.has(item.id))) {
    throw Error('原格式会保留原稿中的署名和用色，无法按章节执行已确认的暗标要求。请选用基础格式、优化格式或自定义模板。');
  }
  if (
    sent.length !== current.length ||
    current.some(
      (item, i) =>
        item.chapterKey !== sent[i].chapterKey ||
        item.id !== sent[i].id ||
        item.title !== sent[i].title ||
        (item.content || '') !== (sent[i].content || ''),
    )
  )
    throw Error('正文已变化，请重新打开项目后导出。');
  const recheck = payload.wholeBook || payload.recheckId
    ? require('./bidWordRecheck.cjs').beginRecheck(store, state, payload) : undefined;
  return {
    map,
    terms,
    recheck,
    beforeWrite() {
      const fresh = snapshot(store, roots, payload);
      if (stamp !== fresh.stamp) throw Error('导出期间项目已变化，文件未写入，请重新检查。');
      recheck?.check(fresh.state);
    },
  };
}

function review(store, payload) {
  if (payload.action === 'last-export') return require('./bidWordRecheck.cjs').lastExport(store);
  if (payload.action === 'check') return preflight(store, payload.rootIds, payload);
  return reviewBidDocument(store, payload);
}
module.exports = { review, preflight, bindOutput, bookmark, issue, checkPixels, chapterMedia };
