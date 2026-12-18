const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker, workerData, parentPort } = require('node:worker_threads');

async function chooseOutlineDocument() {
  const { canceled, filePaths } = await require('electron').dialog.showOpenDialog({
    title: '选择用于识别目录的文档',
    properties: ['openFile'],
    filters: [{ name: 'Word、PDF、Markdown 或文本', extensions: ['docx','pdf','md','markdown','txt'] }],
  });
  return canceled ? undefined : filePaths[0];
}

function heading(line, level) {
  let title = line.replace(/\s+/g,' ').trim().replace(/^[#]+\s+|\s+#+$/g,'').trim();
  if (!title || title.length > 220 || /^(?:目\s*录|contents|table of contents)$/i.test(title)) return;
  const numbered = title.match(/^(\d{1,3}(?:[.．]\d{1,3}){0,8})(?:[.．、)）:：]\s*|\s+|(?=[\u4e00-\u9fff]))(.+)$/);
  const chapter = title.match(/^第[一二三四五六七八九十百千零〇两\d]+(章|节|篇|部分|卷)[、\s:：]*(.+)$/);
  const chinese = title.match(/^([（(]?)[一二三四五六七八九十百零]+[、.．)）]\s*(.+)$/);
  if (chapter) {
    level ||= chapter[1] === '节' ? 2 : 1;
    title = chapter[2];
  } else if (chinese) {
    level ||= chinese[1] ? 2 : 1;
    title = chinese[2];
  } else if (numbered) {
    level ||= numbered[1].split(/[.．]/).length;
    title = numbered[2];
  }
  if (!level || !title.trim() || /^(?:目\s*录|contents)$/i.test(title)) return;
  return {level,title:title.trim()};
}

// 对照目录页和正文标题。以较完整的一组为基础，按相邻标题补回另一组独有的层级。
function mergeSources(body, catalog) {
  if (!catalog.length) return body;
  if (!body.length) return catalog;
  const [base, extra] = catalog.length >= body.length ? [catalog, body] : [body, catalog];
  const key = row => row.title.replace(/\s+/g,'');
  const positions = new Map();
  base.forEach((row,i) => positions.set(key(row), positions.has(key(row)) ? -1 : i));
  const before = new Map();
  let last = -1, pending = [];
  for (const row of extra) {
    const index = positions.get(key(row));
    if (index === undefined) { pending.push(row); continue; }
    if (index > last) {
      if (pending.length && (last >= 0 || index > 0)) before.set(index,pending);
      last = index;
    }
    pending = [];
  }
  if (pending.length && last === base.length - 1) before.set(base.length,pending);
  return base.flatMap((row,i)=>[...(before.get(i) || []),row]).concat(before.get(base.length) || []);
}

function fromLines(lines, notices, bookmarks = []) {
  const body = [], catalog = [];
  let fence = '';
  for (const entry of lines) {
    const line = entry.text?.trim() ?? entry.trim();
    const marker = line.match(/^(?:```|~~~)/)?.[0];
    if (marker) { if (!fence || fence === marker) fence = fence ? '' : marker; continue; }
    if (fence || !line || line.length > 260 || line.startsWith('|')) continue;
    const md = line.match(/^(#{1,6})\s+(.+)$/);
    const level = entry.level || md?.[1].length;
    const original = md?.[2] || line;
    const text = original.replace(/(?:[.．·…]{2,}|\t+|\s{3,})\s*\d+\s*$/,'').trim();
    if (entry.toc || text !== original) {
      const row = heading(text, entry.toc);
      if (row) catalog.push(row);
      continue;
    }
    if (!level && (text.length > 90 || /[。；！？]$/.test(text))) continue;
    const row = heading(text, level);
    if (!row) continue;
    const number = text.match(/^(\d{1,3}(?:[.．]\d{1,3}){0,8})/u)?.[1]?.replaceAll('．','.');
    body.push({ ...row, styled:!!level, number, chapter:/^第.+?(章|节|篇|部分|卷)/.test(text) });
  }
  const marked = body.filter(row=>row.styled);
  let candidates = body;
  if (marked.length) {
    // 有样式时只补入有层级或连续编号依据的短标题，避免把条款列表当目录。
    const bookTitle = marked.length === 1 && body[0] === marked[0] && !body[0].chapter && !body[0].number;
    const numberedRoots = body.filter(row=>!row.styled && row.level===1 && (row.number || row.chapter));
    const nestedRoots = new Set(body.filter(row => !row.styled && row.number?.includes('.')).map(row => row.number.split('.')[0]));
    const hasRoots = numberedRoots.some((row, i) => nestedRoots.has(row.number) ||
      (i > 0 && (row.chapter || Number(row.number) === Number(numberedRoots[i - 1].number) + 1)));
    const hasNested = nestedRoots.size > 0;
    const standalone = bookTitle && (catalog.length || hasRoots);
    const titles = new Set(marked.map(row=>row.title));
    candidates = body.filter(row=>row.styled ? !(standalone && row===marked[0])
      : !titles.has(row.title) && (row.chapter || row.number?.includes('.') ||
        ((standalone || hasNested) && hasRoots && !!row.number)));
    if (candidates.length !== marked.length || standalone || body.length > marked.length) {
      notices.push('检测到混合标题和编号，请核对层级并取消勾选正文条款。');
    }
  }
  if (catalog.length && !marked.length) {
    const catalogTitles = new Set(catalog.map(row => row.title));
    candidates = candidates.filter(row => row.chapter || row.number?.includes('.') || catalogTitles.has(row.title));
  }
  const headings = mergeSources(mergeSources(candidates, catalog),bookmarks);
  if (headings.length === 1 && !notices.length) notices.push('只识别到一个标题，请核对是否缺少下级目录。');
  return headings;
}

async function readHeadings(file, notices) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.docx') {
    const { inspectOriginalDocx } = require('./planExpansion.cjs');
    const source = inspectOriginalDocx(file);
    const styled = new Map(source.sections.filter(row=>row.headingXml)
      .map(row=>[Number(row.id.split('_').at(-1)), row.level]));
    const $ = require('cheerio').load(source.xml,{xmlMode:true});
    const lines = [];
    const body = $('w\\:body').first().children().toArray();
    const index = new Map(body.map((node,i)=>[node,i]));
    for (const node of $('w\\:body w\\:p').toArray()) {
      if ($(node).closest('w\\:tbl,w\\:del').length) continue;
      const style = $(node).children('w\\:pPr').children('w\\:pStyle').attr('w:val') || '';
      const text = $(node).find('w\\:t, w\\:tab').toArray().map(t=>t.name==='w:tab'?'\t':$(t).text()).join('');
      const toc = Number(/^(?:TOC|目录)\s*([1-9])$/i.exec(style)?.[1]);
      if (!toc && $(node).find('w\\:del,w\\:fldChar,w\\:instrText').length) continue;
      lines.push({ text, toc, level:styled.get(index.get(node)) });
    }
    return fromLines(lines, notices);
  }
  if (extension === '.pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({data:await fs.readFile(file)});
    try {
      const rows = [];
      function visit(entries,level) {
        for (const entry of entries || []) {
          const row = heading(entry.title,level);
          if (row) rows.push(row);
          visit(entry.items,level+1);
        }
      }
      visit((await parser.getInfo()).outline,1);
      return fromLines((await parser.getText()).pages.flatMap(page=>page.text.split(/\r?\n/)), notices, rows);
    } finally { await parser.destroy(); }
  }
  if (!['.md','.markdown','.txt'].includes(extension)) throw Error('该文档格式不支持目录识别。');
  return fromLines((await fs.readFile(file,'utf8')).split(/\r?\n/), notices);
}

function outlineRows(headings) {
  if (!headings.length) throw Error('未识别到目录。请使用带标题样式的 DOCX、带书签或编号标题的 PDF、Markdown 标题或带编号的文本。');
  const stack = [], counts = new Map();
  return headings.map(({title,level})=>{
    if (title.length > 200) throw Error('有标题超过 200 字，请先精简标题。');
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    if (stack.length >= 9) throw Error('目录超过 9 层，请先合并过深的标题层级。');
    const parent = stack.at(-1)?.id || '';
    const index = (counts.get(parent) || 0)+1;
    counts.set(parent,index);
    const id = parent ? parent+'.'+index : String(index);
    stack.push({level,id});
    return {id,title};
  });
}

function recognizeOutline(file,signal,onNotice) {
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker = new Worker(__filename,{workerData:{outlineFile:file}});
    const stop = ()=>{ void worker.terminate(); reject(Error('已停止识别目录。')); };
    signal?.addEventListener('abort',stop,{once:true});
    worker.once('message',({items,error,notice})=>{
      if (error) return reject(Error(error));
      if (notice) onNotice?.(notice);
      resolve(items);
    });
    worker.once('error',reject);
    worker.once('exit',()=>{
      signal?.removeEventListener('abort',stop);
      reject(Error('目录识别进程已退出，请检查文件。'));
    });
  });
}

if (workerData?.outlineFile && parentPort) {
  const notices = [];
  readHeadings(workerData.outlineFile, notices).then(outlineRows)
    .then(items=>parentPort.postMessage({items,notice:notices.join('')}))
    .catch(error=>parentPort.postMessage({error:'文档读取失败，请检查文件和加密状态。'+error.message}));
}
module.exports = { chooseOutlineDocument, recognizeOutline, outlineRows };
