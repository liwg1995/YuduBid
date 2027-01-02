const { reviewFigure, figureOutputLimit } = require('./figureReview.cjs');
const { fitFigureViewport } = require('./bidFigureViewport.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { getGeneratedImagesDir } = require('../utils/paths.cjs');
const { checkExchangeTable, drawingText, withConditions, checkParameters, checkSteps, checkCycle } = require('./figureEvidence.cjs');
const { isSoftwareKind, softwareMode, figureItemLimits, panoramaKinds } = require('../../src/shared/utils/softwareFigures.mjs');
const { drawPanorama } = require('./bidPanoramaFigures.cjs');
const { validateSoftware, drawSoftware } = require('./bidSoftwareFigures.cjs');
const { figureMessages, participantInstruction } = require('../../src/shared/prompts/bidFigure.cjs');
const { participantProblem } = require('../../src/shared/utils/expansionDirections.mjs');

const { listedGroups, parallelLayout, labelLines, layouts, autoLayout, renderLayout, chooseLayout, createLayoutPlan } = require('./bidFigureLayouts.cjs');
const { createHash } = require('node:crypto');
const { figureBlocks, figureMarkdown, figureSource, flowTable, vectorDefaults } = require('../../src/shared/utils/figureDocument.mjs');
const {
  directed,
  adaptive,
  checkEvidence,
  messageWarnings,
  formatCanvas,
  previewLayers,
  normalizeStyle,
  palette,
  themes,
  instructions,
} = require('./bidFigureStudio.cjs');
const digest = (value) => createHash('sha256').update(figureSource(value)).digest('hex');
const fileId = (url) => /^yibiao-asset:\/\/generated-images\/(figure-[0-9a-f-]{36})\.png$/.exec(url)?.[1];
function metadata(file) {
  if (!file || !/figure-[\da-f-]{36}\.png$/.test(file)) return;
  const companion = file.replace(/\.png$/, '.json');
  try {
    if (fs.existsSync(companion)) return JSON.parse(fs.readFileSync(companion, 'utf8'));
  } catch {
    console.warn('[svg] 配图数据不可读');
  }
}
function inspectSource(app, url, content) {
  const id = fileId(url);
  if (!id || !figureBlocks(content).some((b) => b.url === url)) throw Error('仅可编辑当前章节引用的 SVG。');
  const file = path.join(getGeneratedImagesDir(app), id + '.png');
  return { file, meta: metadata(file) };
}
function printMetrics(svg) {
  const w = Number(svg.match(/<svg[^>]*width="([\d.]+)"/)?.[1]) || 1240;
  const h = Number(svg.match(/<svg[^>]*height="([\d.]+)"/)?.[1]) || 700;
  const sizes = (xml) => [...xml.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  const nested = svg.match(/<svg [^>]*id="figure-info"[^>]*>[\s\S]*?<\/svg>/)?.[0];
  // 软件关系图在排版后会等比缩放，打印检查采用缩放后的字号。
  const layoutScale = Number(svg.match(/data-layout-scale="([\d.]+)"/)?.[1]) || 1;
  let size = Math.min(...sizes(nested ? svg.replace(nested, '') : svg)) * Math.min(layoutScale, 1);
  if (nested) {
    const [, bw, bh] = nested.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/) || [];
    if (bw && bh) size = Math.min(size, Math.min(...sizes(nested)) * Math.min(1176 / bw, 300 / bh));
  }
  return { width: w, height: h, minText: size };
}
// 导出副本重排只使用已校验的结构化图稿，不加载磁盘上的 SVG，也不覆盖用户的图和历史版本。
function planCollaborationPrint(draft, width, height) {
  if (!['collaboration', 'deployment'].includes(draft?.kind) || draft.legacy) return;
  const { title, items } = validate(draft, draft.kind);
  const style = normalizeStyle(draft.style);
  if (style.aspect !== 'auto') return;
  for (let size = Math.max(10, style.size); size >= 9; size--) {
    const svg = drawSoftware(draft.kind, items, title, '', draft.theme, { ...style, size }, false, true);
    const metrics = printMetrics(svg);
    if (metrics.minText * .75 * Math.min(width / metrics.width, height / metrics.height) >= 9) {
      return { svg, metrics };
    }
  }
}

async function printCollaboration(draft, width, height) {
  const plan = planCollaborationPrint(draft, width, height);
  if (plan) {
    const { svg, png } = await renderFigure(plan.svg);
    return { buffer: png, svg, metrics: printMetrics(svg) };
  }
}

// 历史图稿保存的是当时的固定宽高估算。导出前按本次版心重新估算，实际落版后再核验一次。
function printNotices(meta, area) {
  const notices = meta.notices || [];
  const m = meta.metrics;
  if (!(m?.width > 0 && m.height > 0 && m.minText > 0)) return notices;
  const width = Math.floor((area?.width ?? 156) * 96 / 25.4 + 1e-6);
  const height = Math.floor(Math.min(area?.height ?? 222, 222) * 96 / 25.4 + 1e-6);
  if (!(width > 0 && height > 0)) return notices;
  const result = notices.filter(line => !line.startsWith('按常用 Word 版心估算，最小字号约 '));
  const points = m.minText * .75 * Math.min(width / m.width, height / m.height);
  if (points < 8.95) {
    try {
      if (planCollaborationPrint(meta.draft, width, height)) return result;
    } catch {
      // 图稿不完整时仍按原图提示。
    }
    result.push((area ? '按当前版式' : '按常用 Word 版心') + '估算，最小字号约 ' + points.toFixed(1) + ' 磅，建议增大图宽或拆图。');
  }
  return result;
}

function noticesFor(svg, warnings = [], metrics = printMetrics(svg), draft) {
  // 使用导出时相同的重排能力估算，不能用横向预览的尺寸代替纸面字号。
  if (draft && ['collaboration','deployment'].includes(draft.kind))
    return printNotices({draft,metrics,notices:[...new Set(warnings)]});
  const points = metrics.minText * Math.min(390 / metrics.width, 465 / metrics.height);
  return [
    ...new Set([
      ...warnings,
      ...(points < 8.95
        ? ['按常用 Word 版心估算，最小字号约 ' + points.toFixed(1) + ' 磅，建议选自动比例、减少要点或拆图。']
        : []),
    ]),
  ];
}
function persist(app, draft, svg, png, content, warnings = [], sourceHash, previous, review) {
  // 保存独立的结构化副本，回退单张图时不覆盖其他正文。旧版无节点数据的图仍可按章节恢复。
  const history =
    previous?.draft && !previous.draft.legacy
      ? [{ draft: previous.draft, savedAt: previous.savedAt }, ...(previous.history || [])].slice(0, 5)
      : [];
  const metrics = printMetrics(svg);
  const notices = noticesFor(svg, warnings, metrics, draft);
  const dir = getGeneratedImagesDir(app),
    name = 'figure-' + randomUUID();
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, name);
  try {
    fs.writeFileSync(base + '.svg', svg, 'utf8');
    fs.writeFileSync(base + '.png', png);
    fs.writeFileSync(
      base + '.json',
      JSON.stringify({
        version: 1,
        metrics,
        draft,
        history,
        savedAt: Date.now(),
        notices,
        sourceHash: sourceHash || digest(content),
        ...(review && { review: {...review, sourceHash:digest(content)} }),
        ...(sourceHash && previous?.review && { review: previous.review }),
      }),
      'utf8',
    );
  } catch (error) {
    for (const ext of ['.png', '.svg', '.json']) fs.rmSync(base + ext, { force: true });
    throw error;
  }
  return {
    url: 'yibiao-asset://generated-images/' + name + '.png',
    title: draft.title,
    kind: draft.kind,
    style: draft.style,
    draft,
    notices,
    paired: draft.paired,
    ...(directed.has(draft.kind) && { flows: draft.items }),
  };
}
function makeDraft(data, kind, theme, style, paired) {
  if (!Object.hasOwn(layouts, kind) && !['info', 'diagram'].includes(kind)) throw Error('请选择有效图型');
  return {
    ...validate(data, kind),
    kind,
    theme: Object.hasOwn(themes, theme) ? theme : 'software',
    style: normalizeStyle(style),
    paired: !!paired && directed.has(kind),
  };
}
function score(title, body) {
  if (/术语|编制依据|参考文件|声明|承诺书/.test(title)) return 0;
  const text = drawingText(body).trim();
  if (!text) return 0;
  return (
    (/流程|部署|架构|组成|拓扑|步骤|阶段|体系|方案|实施/.test(title) || softwareMode(title) ? 5 : 0) +
    Math.min(4, (text.match(/模块|系统|流程|实施|步骤|阶段|平台|建设|服务/g) || []).length)
  );
}
function slots(total, percentage) {
  const ratio = Math.min(100, Math.max(0, Number(percentage ?? 100) || 0));
  return ratio && total ? Math.max(1, Math.floor((total * ratio) / 100)) : 0;
}
function validate(raw, kind) {
  const clean = (s, n, field = '图中文字') => {
    if (typeof s === 'string') s = s.replace(/<=(?=\d)/g,'≤').replace(/>=(?=\d)/g,'≥')
      .replace(/<(?=\d)/g,'小于').replace(/>(?=\d)/g,'大于');
    if (typeof s === 'string' && [...s.trim()].length > n)
      throw Error(field + '超过 ' + n + ' 字，请精简措辞并保留关键参数和条件。');
    if (typeof s !== 'string' || !s.trim() || /[<>\x00-\x1f\[\]\x60]|https?:|&/.test(s))
      throw Error(field + '为空或含无效字符，请使用纯文本。');
    return s.trim();
  };
  const title = clean(raw.title, 32, '图题');
  if (/[*|]/.test(title)) throw Error('请移除图题中的星号和竖线。');
  if (isSoftwareKind(kind)) return { title, ...validateSoftware(raw, kind, clean) };
  const edge = directed.has(kind);
  const { min: low, max: high } = figureItemLimits(kind);
  if (!Array.isArray(raw?.items) || raw.items.length < low || raw.items.length > high)
    throw Error('该图型需要 ' + low + ' 至 ' + high + ' 个要点');
  const items = raw.items.map((row, index) => {
    const item = {
      label: clean(row.label, 8, '第 ' + (index + 1) + ' 项标题'),
      detail: clean(row.detail, 20, '第 ' + (index + 1) + ' 项说明'),
    };
    if (kind === 'hierarchy') item.parent = row.parent ? clean(row.parent, 8) : '';
    if (kind === 'gantt') item.period = clean(row.period, 24);
    if (kind === 'matrix' || kind === 'mesh') {
      if (!Array.isArray(row.links) || row.links.length > 6 || (kind === 'matrix' && !row.links.length))
        throw Error('请检查每一行的连接或关联列');
      item.links = [...new Set(row.links.map((t) => clean(t, 8)))];
    }
    if (edge) {
      item.from = clean(row.from, 16);
      item.to = clean(row.to, 16);
    }
    if (kind === 'swimlane') item.owner = clean(row.owner, 8);
    return item;
  });
  if (!edge && new Set(items.map((row) => row.label)).size !== items.length) throw Error('图中存在重复要点');
  return { title, items };
}
async function compose(raw, kind, theme, source = '', styleInput, preview = false) {
  const data = validate(raw, kind);
  const { title, items, subject } = data;
  const style = normalizeStyle(styleInput);
  if (panoramaKinds.includes(kind)) return drawPanorama(kind, data, theme, style, preview);
  if (isSoftwareKind(kind)) return drawSoftware(kind, items, title, subject, theme, style, preview);
  checkEvidence(kind, items, source);
  const smart = adaptive(kind, items, title, theme, style, preview);
  if (smart) return smart;
  const colors = palette(theme, style);
  const color = colors[0];
  const parts = [];
  if (Object.hasOwn(layouts, kind)) {
    parts.push(renderLayout(kind, items, color, raw, source, preview));
  } else if (kind === 'info') {
    // AntV 只接收已校验的数据和内置模板，移除在线字体，并将 XHTML 标签转换为 SVG 文字。
    const renderToString = (workerData) =>
      new Promise((resolve, reject) => {
        const { Worker } = require('node:worker_threads');
        const worker = new Worker(path.join(__dirname, 'bidInfographicWorker.cjs'), { workerData });
        const timer = setTimeout(() => {
          worker.terminate();
          reject(Error('信息图排版超时'));
        }, 20000);
        worker.once('error', reject);
        worker.once('exit', () => {
          clearTimeout(timer);
          reject(Error('信息图排版进程已退出'));
        });
        worker.once('message', (markup) => {
          worker.terminate();
          resolve(markup);
        });
      });
    const { load } = require('cheerio');
    const markup = await renderToString({
      template: 'list-row-simple-horizontal-arrow',
      palette: [color, '#187781', '#3b6294', '#62529b', '#236b50'],
      data: { items: items.map(({ label }) => ({ label })) },
    });
    const $ = load(markup.slice(markup.indexOf('<svg')), { xmlMode: true });
    $('foreignObject').each((_, node) => {
      const el = $(node);
      el.replaceWith(
        `<text x="70" y="${Number(el.attr('y') || 0) + 15}" font-size="14" font-weight="bold" fill="#263952" text-anchor="middle">${el.text()}</text>`,
      );
    });
    const svg = $('svg').first();
    svg.attr({ x: '32', y: '120', width: '1176', height: '300', 'font-family': 'sans-serif' });
    svg.attr({ id: 'figure-info', 'font-family': 'inherit' });
    const [, , vw, vh] = svg.attr('viewBox').split(/\s+/).map(Number);
    const fs = Math.ceil((style.size * 1240) / 390 / Math.min(1176 / vw, 300 / vh));
    svg.find('text').each((_, node) => {
      const t = $(node),
        text = t.text();
      t.attr('font-size', String(Math.min(20, Math.max(fs, Number(t.attr('font-size'))))));
      if (text.length * fs > 124) t.attr({ textLength: '124', lengthAdjust: 'spacingAndGlyphs' });
    });
    svg.find('polygon').each((i, node) => $(node).attr('fill', colors[i % colors.length]));
    if (preview) {
      svg.find('text').each((_, node) => {
        const i = items.findIndex((row) => row.label === $(node).text());
        if (i >= 0) $(node).attr('data-edit-item', String(i));
      });
      svg.find('polygon').each((i, node) => $(node).attr('data-edit-item', String(i)));
    }
    const fragment = $.xml(svg);
    if (/script|href=|https?:\/\/(?!www.w3.org)|foreignObject|@import/i.test(fragment)) throw Error('信息图资源无效');
    parts.push(fragment);
    const w = 1130 / items.length;
    previewLayers(parts, items, preview).each(items, ({ detail }, i) => {
      const x = 55 + i * w;
      parts.push(`<rect x="${x + 4}" y="450" width="${w - 8}" height="175" rx="12" fill="#f0f5fb"/>`);
      labelLines(detail, 8).forEach((line, j) =>
        parts.push(
          `<text x="${x + w / 2}" y="${510 + 34 * j}" font-size="24" fill="#243854" text-anchor="middle">${line}</text>`,
        ),
      );
    });
  } else throw Error('请选择有效的图型');
  const body = parts
    .join('')
    .replace(
      /#16776f|#4764ad|#764a92|#a55728/g,
      (v) => colors[['#16776f', '#4764ad', '#764a92', '#a55728'].indexOf(v) + 1],
    );
  const top = ['inside', 'both'].includes(style.caption);
  const fitted = adjustLabels(body, style, kind);
  const shifted = top ? fitted : '<g transform="translate(0 -92)">' + fitted + '</g>';
  return formatCanvas(shifted, title, theme, style, { height: top ? 700 : 610, kind });
}
// 在同一列中测算可用行距。短说明优先放大，长标题限制在原图元的宽度内。
function adjustLabels(body, style, kind) {
  const re = /<text ([^>]+)>([^<]*)<\/text>/g;
  const groups = new Map(),
    words = [];
  for (const [, attrs, text] of body.matchAll(re)) {
    const num = (k) => Number(attrs.match(new RegExp('(?:^| )' + k + '="([\\d.]+)"'))?.[1]);
    const x = num('x'),
      y = num('y'),
      size = num('font-size');
    const entry = { attrs, text, x, y, size, fs: size, pos: y };
    words.push(entry);
    if (!size || size <= 15 || attrs.includes('dominant-baseline') || (kind === 'info' && x === 70)) continue;
    entry.fs = Math.max(size, Math.min(Math.ceil((style.size * 1240) / 390), Math.floor(size * 1.62), num('data-max-size') || Infinity));
    if (!groups.has(x)) groups.set(x, []);
    groups.get(x).push(entry);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.y - b.y);
    let start = 0;
    for (let i = 0; i < group.length; i++) {
      if (group[i + 1] && group[i + 1].y - group[i].y < 48) continue;
      const run = group.slice(start, i + 1);
      start = i + 1;
      if (run.length === 1) continue;
      const mid = (run[0].y + run.at(-1).y) / 2;
      const pitch = Math.max(...run.map((w) => w.fs)) * 1.32;
    for (const [j, w] of run.entries()) w.pos = mid + (j - (run.length - 1) / 2) * pitch;
    }
  }
  let i = 0;
  return body.replace(re, (all) => {
    const { attrs, text, y, size, fs, pos } = words[i++];
    if (!size || size <= 15 || attrs.includes('dominant-baseline')) return all;
    const count = Array.from(text).reduce((sum, ch) => sum + (/[a-z0-9 .]/i.test(ch) ? 0.65 : 1), 0);
    const width = kind === 'wbs' && y === 188 ? 610 : Math.max(70, Math.ceil(count * size * 1.035));
    const length = count * fs > width && count > 3 ? ' textLength="' + width + '" lengthAdjust="spacingAndGlyphs"' : '';
    return (
      '<text ' +
      attrs
        .replace(/ data-max-size="\d+"/, '')
        .replace(/font-size="[\d.]+"/, 'font-size="' + fs + '"')
        .replace(/\by="[\d.]+"/, 'y="' + pos.toFixed(1) + '"') +
      length +
      '>' +
      text +
      '</text>'
    );
  });
}
async function rasterize(svg, signal) {
  return (await renderFigure(svg, signal)).png;
}

let svgQueue;
async function renderFigure(svg, signal, preview = false) {
  const autoFit = svg.includes('data-auto-fit="true"');
  if (preview && !autoFit) return { svg };
  if (!svgQueue) {
    const { app, BrowserWindow } = require('electron');
    const { createRenderWindowQueue } = require('./renderWindowQueue.cjs');
    svgQueue = createRenderWindowQueue(() => {
      const win = new BrowserWindow({
        show: false, width: 1240, height: 700, useContentSize: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      return win;
    }, { label: 'SVG 图' });
    app.once('before-quit', svgQueue.shutdown);
  }
  return svgQueue.run(async win => {
    const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0}body>svg{display:block}</style>${svg}`;
    try {
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    } catch {
      // Electron 的加载错误可能包含整份图稿。
      throw Object.assign(new Error('SVG 图页面加载失败'), { code: 'RENDER_WINDOW_FAILED' });
    }
    if (autoFit) {
      const fitted = await win.webContents.executeJavaScript(`document.fonts.ready.then(${fitFigureViewport.toString()})`);
      if (fitted) svg = fitted;
    }
    if (preview) return { svg };
    const problem = await win.webContents.executeJavaScript(`document.fonts.ready.then(()=>{
      const boxes=[];
      for(const text of document.querySelectorAll('svg text')){
        const r=text.getBoundingClientRect();
        if(!r.width || !r.height)return '图中文字不可见';
        for(let svg=text.ownerSVGElement; svg; svg=svg.ownerSVGElement){
          const area=svg.getBoundingClientRect();
          if(r.left<area.left-1 || r.right>area.right+1 || r.top<area.top-1 || r.bottom>area.bottom+1)
            return '图中文字越界或截断';
        }
        if(boxes.some(b=>Math.min(b.right,r.right)-Math.max(b.left,r.left)>2 &&
          Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top)>Math.min(b.height,r.height)*0.15))
          return '图中文字重叠（第 '+(boxes.length+1)+' 处）';
        boxes.push(r);
      }
      return boxes.length?'':'图中没有可读文字';
    })`);
    if (problem) throw Error(problem);
    const encoded = await win.webContents.executeJavaScript(`(async()=>{
        const img=new Image();
        img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(document.querySelector('svg')));
        await img.decode();
        const canvas=document.createElement('canvas');
        const scale=Math.min(2,4000/Math.max(img.naturalWidth,img.naturalHeight));
        canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        return canvas.toDataURL('image/png').split(',')[1];
      })()`);
    return { svg, png: Buffer.from(encoded, 'base64') };
  }, signal);
}
async function draw({
  app,
  aiService,
  title,
  content,
  kind = 'auto',
  theme,
  style,
  direction,
  signal,
  layoutPlan,
  chapterPath,
  nodeId,
  participants,
  detail,
  previousLayouts = [],
  paired,
  source: selection,
  outline,
  originalText,
  chapterContent = content,
  keepTitle,
  previous,
  onProgress,
}) {
  const source = drawingText(content);
  const parts = Array.isArray(selection) ? selection : [];
  const focus = parts.join('\n\n').trim();
  if (parts.some((t) => typeof t !== 'string' || !content.includes(t))) throw Error('所选段落已变化，请重新选择。');
  const text = focus ? drawingText(focus) : source || originalText || '';
  const material = focus ? text : withConditions(text, outline);
  const intent = instructions(direction, { kind, participants, paired });
  const automatic = !intent.kind;
  const assign = (preferred) =>
    layoutPlan ? layoutPlan.reserve(nodeId, preferred) : chooseLayout(preferred, previousLayouts);
  kind =
    intent.kind ||
    (focus ? assign(autoLayout(title, text)) : layoutPlan?.get(nodeId) || assign(autoLayout(title, text)));
  const problem = participantProblem(kind, intent.participants, text);
  if (problem) throw Object.assign(Error(problem), { code: 'FIGURE_PARTICIPANTS', figureReason: problem });
  let failure, revision;
  for (let attempt = 0; attempt < (revision ? 4 : 3); attempt++) {
    signal?.throwIfAborted();
    const report = phase => onProgress?.({ kind, phase, attempt: attempt + 1, total: revision ? 4 : 3 });
    report('正在提取图稿');
    const requestedKind = kind;
    const regroup = automatic && !direction && !intent.participants?.length && attempt === 2 &&
      ['cards','diagram','mindmap','ring'].includes(kind);
    const messages = revision || (regroup
      ? require('../../src/shared/prompts/figureReview.cjs').groupedMessages(title,
          require('../../src/shared/prompts/bidFigure.cjs').extractSource(material,title), 'svg', failure?.message)
      : figureMessages(
      title,
      material,
      layouts[kind] || (kind === 'diagram' ? '要点与说明对照表' : '顺序信息图'),
      direction,
      kind,
      detail,
      chapterPath,
    ));
    if (directed.has(kind) && intent.participants?.length)
      messages.push({ role: 'user', content: participantInstruction(intent.participants, kind) });
    if (attempt && directed.has(kind) && !intent.participants?.length && kind==='collaboration')
      messages.push({ role:'user', content:'本次只画主干。选原文中2至3个交互方、2至3个动作，沿用完全相同的端点名称，不要求覆盖全文。' });
    if (!revision && !regroup && failure?.invalidDraft) messages.push({role:'assistant', content:failure.invalidDraft});
    if (!revision && !regroup && failure)
      messages.push({ role: 'user', content: '上次绘图不符合规范，请修正并严格按要求输出。' + failure.message });
    const data = await aiService.collectJsonResponse({
      output_token_limit: figureOutputLimit(aiService),
      messages,
      temperature: 0.2,
      signal,
      logTitle: 'SVG 配图',
      bid_stream: true,
      fail_on_truncated_output: true,
    });
    signal?.throwIfAborted();
    if (Array.isArray(data?.items) && !data.items.length) {
      if (automatic && !['cards', 'mindmap', 'ring', 'diagram'].includes(kind)) {
        kind = assign('cards');
        failure = Error('原图型缺少依据，改用并列要点。');
        continue;
      }
      const reason = kind === 'gantt'
        ? '甘特图需要正文中至少三个明确的同单位起止区间。'
        : '正文依据不足，请补充内容或选择其他图型。';
      throw Object.assign(Error(reason), { figureReason: reason });
    }
    let rendering = false;
    try {
      let draft = makeDraft(keepTitle ? { ...data, title: keepTitle } : data, kind, theme, style, intent.paired);
      if (directed.has(kind) && intent.participants?.length) {
        const actors = new Set(draft.items.flatMap((row) => [row.from, row.to]));
        if (actors.size !== intent.participants.length || intent.participants.some((name) => !actors.has(name)))
          throw Error('配图未覆盖指定的参与方，请按方向使用完整名称。');
      }
      if (automatic && !direction) draft = listedGroups(draft, text);
      checkExchangeTable(draft, text);
      checkParameters(draft, text, material);
      if (kind === 'cycle') {
        checkCycle(draft.items, text);
        if (automatic && !direction) {
          draft = parallelLayout(draft, text);
          kind = draft.kind;
        }
      }
      if (kind === 'flow') checkSteps(draft.items.map(row => row.label), text);
      let warnings = checkEvidence(kind, draft.items, text);
      report('正在对照正文复核图稿');
      const review = await reviewFigure(aiService, material, draft, signal);
      if (review?.evidence.length) {
        const verified = new Set(review.evidence.map(item => '连线 ' + item.line + ' 的方向需要核对'));
        warnings = warnings.filter(w => !verified.has(w));
      }
      // 自动选型不能把缺少收发方证据的推断交给用户确认。手动指定的交互图仍保留原始提示。
      if (automatic && !intent.participants?.length && !intent.paired &&
          warnings.some(w => /^连线 \d+ 的方向需要核对/.test(w))) {
        throw Object.assign(Error('无法从正文确认连线方向，只提取原句能证明的发起方、接收方和动作。'),
          { figureMismatch: true, uncertainDirection: true });
      }
      const svg = await compose(draft, kind, theme, text, draft.style);
      report('正在渲染并检查排版');
      rendering = true;
      const finished = await renderFigure(svg, signal);
      signal?.throwIfAborted();
      return persist(app, draft, finished.svg, finished.png, chapterContent, warnings, undefined, previous, review);
    } catch (error) {
      signal?.throwIfAborted();
      if (error.code) throw error;
      // 仅向任务日志传递本地校验提示，不记录请求、原始图稿、路径或浏览器异常。
      const reason = error.figureMismatch ? '配图与正文不符，需重新取材。' : (!rendering && /^[\u4e00-\u9fff「]/.test(error.message)) || /^图中/.test(error.message)
        ? error.message.replace(/[「“][^」”]*[」”]/g, '该项').slice(0, 120)
        : rendering ? '本地渲染失败，请减少图中内容或更换图型。' : '图稿结构或字段不符合所选图型的要求。';
      console.warn('[svg] 绘图校验未通过', { kind, attempt: attempt + 1, reason });
      error.figureReason = reason;
      if (regroup && (error.figureMismatch || /超过 \d+ 字/.test(error.message)) && !rendering)
        revision = require('../../src/shared/prompts/figureReview.cjs').reviseGroups(messages, data, error.message);
      if (attempt < 2 || (attempt === 2 && revision)) report('校验未通过，' + reason);
      if (
        automatic && !intent.participants?.length &&
        (attempt === 1 || error.uncertainDirection || (error.figureMismatch && ['flow','dataflow','cycle','timeline'].includes(kind) &&
          /并列|没有先后|无先后|不应串联|虚构顺序/.test(error.message))) &&
        (error.uncertainDirection || (!intent.paired && !direction && (error.figureMismatch || /拓扑连接缺少正文依据|请从正文逐字提取.*参与方/.test(error.message))) || ![
          'gantt',
          'sequence',
          'exchange',
          'integration',
          'bars',
          'trend',
          'share',
          'zones',
          'disaster',
          'mesh',
        ].includes(kind))
      )
        kind = assign('cards');
      if (!rendering && data && kind===requestedKind) error.invalidDraft = JSON.stringify(data).slice(0,24000);
      failure = error;
    }
  }
  throw failure || Error('未能完成绘图');
}
function append(content, figure) {
  return content.trimEnd() + '\n\n' + figureMarkdown(figure);
}
function planLayouts(rows) {
  const plan = createLayoutPlan(rows.map((row) => row.id));
  for (const row of rows) plan.reserve(row.id, row.preferred || autoLayout(row.title, drawingText(row.content)));
  return plan;
}
module.exports = { score, slots, compose, rasterize, draw, append, planLayouts, metadata, printCollaboration, printNotices, digest };

async function figureAction({ app, aiService, store, dialog }, input) {
  const { nodeId, action } = input;
  const state = store.loadTechnicalPlan();
  if (action === 'check') {
    const result = await require('./bidFigureAudit.cjs').auditFigures(state.outlineData?.outline, input.ids, input.printArea);
    if (input.printArea && state.bidAnalysisTasks?.scoringCoverage?.content) {
      const report = require('./scoringCoverage.cjs').getCurrentCoverageReport(state);
      result.scoringNotice = report.status==='current'
        ? report.rows.filter(r=>r.label!=='已找到响应').map(r=>r.title+'（'+r.label+'）').slice(0,5).join('、')
        : '评分覆盖报告未完成或与当前正文不一致';
    }
    return result;
  }
  const find = (items) =>
    items?.reduce((found, item) => found || (item.id === nodeId ? item : find(item.children)), null);
  const item = find(state.outlineData?.outline);
  if (!item) throw Error('小节已变化，请刷新后重试。');
  if (action === 'history') return { versions: store.chapterVersions(nodeId) };
  const content = item.content || '';
  if (content !== input.expected) throw Error('正文已变化，请重新打开配图管理。');
  const fromOriginal = input.originalKey && action==='draw'
    ? require('./bidFigureOrigin.cjs').originalMaterial(state,item,input.originalKey) : undefined;
  const visio = require('./visioFigure.cjs');
  if (input.format === 'vsdx' || visio.visioAsset.test(input.url))
    return visio.editVisio({app,aiService,dialog,outline:state.outlineData?.outline,fromOriginal},input,item);
  if (['preview','restyle'].includes(action) && !input.draft) {
    if (input.mermaidStart !== undefined) {
      const { illustrationBlocks } = require('../../src/shared/utils/figureDocument.mjs');
      const block = illustrationBlocks(content).find(row => row.mermaid && row.start === input.mermaidStart);
      if (!block || action !== 'preview') throw Error('找不到当前章节的 Mermaid 图。');
      const { styleMermaid } = require('../../src/shared/utils/mermaidSource.mjs');
      const renderer = require('./localImageRenderService.cjs').createLocalImageRenderService();
      const original = await renderer.previewMermaidForDocument(block.block);
      const next = styleMermaid(block.block, input.theme, input.style);
      const updated = next === block.block ? original : await renderer.previewMermaidForDocument(next);
      return { ...updated, originalPreview: original.preview };
    }
    if (input.url?.startsWith('yibiao-asset://generated-images/html-')) {
      const block = figureBlocks(content).find(row => row.url === input.url);
      if (!block) throw Error('仅可调整当前章节引用的 HTML 图。');
      return require('./htmlIllustrationService.cjs').restyleHtmlChart(app, block.url, block.title,
        {figureTheme:input.theme,figureStyle:input.style}, action === 'preview');
    }
  }
  // 原稿内容保存在 description。只用作绘图依据，不合并到可写正文和版本校验中。
  const originalText = state.originalPlanFile?.sourcePath && !item.expansionLevel ? drawingText(item.description || '') : '';
  if (['draft', 'preview', 'render', 'restyle'].includes(action)) {
    const { legacyImage } = require('./bidFigureStudio.cjs');
    const options = vectorDefaults(state.contentGenerationOptions);
    let original = input.url ? inspectSource(app, input.url, content) : null;
    if (input.originalKey) {
      if (input.url || !state.originalPlanFile?.sourcePath || item.expansionLevel)
        throw Error('原稿图片位置无效。');
      const linked = await require('./bidFigureOrigin.cjs').originalFigure(app, state, nodeId, input.originalKey);
      if (!linked) {
        if (action === 'draft') return { unavailable: '未找到唯一匹配的本地图稿，原稿图片仅可查看。' };
        throw Error('未找到对应的原图，请重新打开本节。');
      }
      original = { ...linked, meta: metadata(linked.file) };
    }
    const meta = original?.meta;
    const theme = input.theme || input.draft?.theme || meta?.draft?.theme || options.figureTheme || 'software';
    const style = normalizeStyle(input.style || input.draft?.style || meta?.draft?.style || options.figureStyle);
    const block = figureBlocks(content).find((row) => row.url === input.url);
    let old = meta?.draft;
    if (original && (!old || old.legacy)) {
      const file = original.file.replace(/\.png$/, '.svg');
      const raw = legacyImage(file, theme, style);
      const name = raw.originalTitle || old?.title || block?.title || original.title || item.title;
      // 旧版没有结构化图稿，始终使用原图元。图名仅用于标注，不参与模板选择。
      const primary = raw.primary;
      const originalTheme = Object.keys(themes).find((key) => themes[key] === primary);
      old = {
        legacy: true,
        legacyText: raw.legacyText,
        items: [],
        kind: old?.kind || 'legacy',
        title: name,
        theme: old?.theme || originalTheme || 'software',
        style:
          old?.style ||
          normalizeStyle({
            caption: raw.hasTitle ? 'both' : 'outside',
            color: originalTheme ? undefined : primary,
          }),
      };
    }
    if (action === 'draft') {
      if (!old) throw Error('未找到可编辑的配图。');
      return {
        draft: old,
        history: input.originalKey ? [] : meta?.history || [],
        originalTable: old.paired ? flowTable(old.items) : undefined,
        notices: meta?.notices,
      };
    }
    const proposed = action === 'restyle' || (action === 'preview' && !input.draft) ? old : input.draft;
    if (!proposed) throw Error('未找到可编辑的图稿。');
    const title = String(input.title || proposed.title || '').trim();
    if (!title || title.length > 32 || /[<>*|&\[\]\x00-\x1f]/.test(title))
      throw Error('图题须为 1 至 32 字，不能包含特殊标记。');
    let draft,
      svg,
      warnings = [];
    if (proposed.legacy) {
      if (!original || !old?.legacy) throw Error('旧图无法定位，请重新打开。');
      const { body, legacyText, header } = legacyImage(
        original.file.replace(/\.png$/, '.svg'),
        theme,
        style,
        proposed.legacyText,
        title,
        action === 'preview',
      );
      draft = { ...old, title, theme, style, legacyText };
      svg = formatCanvas(body, title, theme, style, { height: 700, header, legacy: true });
      warnings = ['保留原图布局，每行文字按原位置排版。'];
    } else {
      draft = makeDraft({ ...proposed, title }, proposed.kind, theme, style, proposed.paired);
      const source = drawingText(content) || originalText;
      // 手动图稿允许用户录入正文之外的对象，模型生成仍逐一核对消息端点。
      if (!isSoftwareKind(draft.kind)) warnings = checkEvidence(draft.kind, draft.items, source);
      else if (directed.has(draft.kind)) {
        // 只改外观不代表核对过消息。保留原方向提示，端点或消息改动时按新图重新判断。
        if (old?.kind === draft.kind && JSON.stringify(old.items) === JSON.stringify(draft.items)) {
          warnings = (meta?.notices || []).filter(line => /^连线 \d+ 的方向需要核对$/.test(line));
        } else {
          warnings = messageWarnings(draft.items, source);
        }
      } else warnings = [];
      svg = await compose(draft, draft.kind, theme, source, style, action === 'preview');
    }
    const finished = await renderFigure(svg, undefined, action === 'preview');
    if (action === 'preview') {
      return {
        draft,
        preview: 'data:image/svg+xml;base64,' + Buffer.from(finished.svg, 'utf8').toString('base64'),
        notices: noticesFor(finished.svg, warnings, undefined, draft),
      };
    }
    const keepSource =
      !input.originalKey && (action === 'restyle' || ['items', 'modules', 'bands'].every(
        key => JSON.stringify(draft[key]) === JSON.stringify(old?.[key]),
      ));
    const originalSlot = input.originalKey || figureBlocks(content).find(b => b.url === input.url)?.originalKey;
    const figure = persist(
      app,
      draft,
      finished.svg,
      finished.png,
      originalSlot ? item.description || content : content,
      warnings,
      keepSource ? meta?.sourceHash : undefined,
      input.originalKey ? undefined : meta,
    );
    return { figure, originalTable: old?.paired ? flowTable(old.items) : undefined };
  }
  if (action === 'export') {
    const match = /^yibiao-asset:\/\/generated-images\/(figure-[0-9a-f-]{36})\.png$/.exec(input.url);
    if (!match || !content.includes('(' + input.url + ')')) throw Error('仅可导出本节的本地 SVG 配图。');
    const extension = input.format === 'svg' ? 'svg' : 'png';
    const src = path.join(getGeneratedImagesDir(app), match[1] + '.' + extension);
    const result = await dialog.showSaveDialog({
      title: '导出图片',
      defaultPath:
        (figureBlocks(content).find((row) => row.url === input.url)?.title || '方案配图')
          .replace(/[\\/:*?"<>|]/g, '-')
          .slice(0, 70) +
        '.' +
        extension,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.copyFileSync(src, result.filePath);
    return { saved: true };
  }
  if (action === 'draw') {
    const previous = input.url && fileId(input.url) ? inspectSource(app, input.url, content).meta : null;
    const old = previous?.draft;
    const defaults = vectorDefaults(state.contentGenerationOptions);
    const meter = require('./taskMeter.cjs').createTaskMeter();
    const { runWithAiRequestActivity } = require('../utils/aiRequestActivity.cjs');
    const figure = await runWithAiRequestActivity(meter, () =>
      draw({
        outline:state.outlineData?.outline,
        app,
        aiService,
        title: fromOriginal?.title || item.title,
        content: fromOriginal?.content || content,
        chapterContent: fromOriginal ? item.description || fromOriginal.content : content,
        kind: input.kind,
        paired: input.paired,
        keepTitle: input.title,
        previous,
        source: input.source,
        originalText,
        style: input.style || old?.style || defaults.figureStyle,
        detail: defaults.visio.detail,
        previousLayouts: Array.isArray(input.previousLayouts) ? input.previousLayouts.slice(0, 6) : [],
        theme: input.theme || old?.theme || defaults.figureTheme,
        direction: String(input.direction || ''),
      }),
    );
    return { figure, usage: meter.snapshot(), originalTable: old?.paired ? flowTable(old.items) : undefined };
  }
  throw Error('不支持的配图操作');
}
module.exports.figureAction = figureAction;
