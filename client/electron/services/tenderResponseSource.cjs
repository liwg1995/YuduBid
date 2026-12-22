const AdmZip = require('adm-zip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { load } = require('cheerio');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const children = (node, name) => Array.from(node?.childNodes || []).filter(n => n.namespaceURI === WORD && (!name || n.localName === name));
const first = (node, name) => children(node, name)[0];
const attr = (node, name) => node?.getAttributeNS(WORD, name);
const span = n => Math.max(1, Math.min(64, parseInt(n, 10) || 1));
const clean = s => s.replace(/\s+/g, ' ').trim();
const note = /^(?:附?注(?:意事项|意|释)?|填表说明|说明)\s*[：:、\d（(]|^注$/;
const tableTitle = /技术|商务|应答|响应|偏离|评分|要求|参数|采购|评审|指标/;

function collect(blocks, source, classify) {
  const tables = [];
  let heading = '';
  for (const [i, block] of blocks.entries()) {
    if (typeof block === 'string') {
      if (block.length <= 100 && (classify !== identify || tableTitle.test(block)) && !note.test(block)) heading = block;
      else if (block && !note.test(block)) heading = '';
      continue;
    }
    const notes = [];
    for (const next of blocks.slice(i + 1, i + 10)) {
      if (typeof next !== 'string' || !(note.test(next) || (notes.length && /^[（(]?\d+[）).、]/.test(next)))) break;
      notes.push(next);
    }
    const table = classify({ ...block, source, title: block.caption || heading, notes });
    if (table) tables.push(table);
    heading = '';
  }
  return tables;
}

// Word 自动序号不在 w:t 中。按文档顺序计数，包括原表之前使用同一列表的段落。
function listLabels(zip, body) {
  const labels = new Map();
  if (!zip.getEntry('word/numbering.xml')) return labels;
  const { headingLabels } = require('./planExpansionPreview.cjs');
  const serializer = new XMLSerializer();
  const sections = [];
  for (const paragraph of Array.from(body.getElementsByTagNameNS(WORD, 'p'))) {
    const props = first(paragraph, 'pPr');
    if (!first(props, 'numPr') && !first(props, 'pStyle')) continue;
    sections.push({ id: paragraph, title: '', level: 1, headingXml: serializer.serializeToString(props) });
  }
  for (const { id, title } of headingLabels({ zip, sections })) {
    if (title.trim() && !/[\uE000-\uF8FF]/.test(title)) labels.set(id, title);
  }
  return labels;
}

function docxTables(buffer, classify) {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry('word/document.xml');
  if (!entry || entry.header.size > 40 * 1024 * 1024) throw Error('招标原件无法解析或正文过大');
  const xml = zip.readAsText(entry, 'utf8');
  if (/<!DOCTYPE/i.test(xml)) throw Error('不支持带文档类型定义的招标原件');
  const body = new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(WORD, 'body')[0];
  const labels = listLabels(zip, body);
  const text = p => clean((labels.get(p) || '') + Array.from(p.getElementsByTagNameNS(WORD, 't'), t => t.textContent).join(''));
  const blocks = [];
  for (const n of children(body)) {
    if (n.localName === 'p') {
      const line = text(n);
      if (line) blocks.push(line);
    }
    if (n.localName !== 'tbl') continue;
    const widths = children(first(n, 'tblGrid'), 'gridCol').map(col => Number(attr(col, 'w')));
    const rows = children(n, 'tr').map(tr => {
      let col = 0;
      const cells = children(tr, 'tc').map(tc => {
        const props = first(tc, 'tcPr');
        const merge = first(props, 'vMerge');
        const fill = attr(first(props, 'shd'), 'fill');
        const cell = {
          text: children(tc, 'p').map(text).join('\n').trim(), col, span: span(attr(first(props, 'gridSpan'), 'val')),
          merge: merge ? (attr(merge, 'val') === 'restart' ? 'restart' : 'continue') : '',
          fill: /^[a-f0-9]{6}$/i.test(fill) ? fill : '',
        };
        col += cell.span;
        return cell;
      });
      const repeated = first(first(tr, 'trPr'), 'tblHeader');
      return { cells, header: !!repeated && !/^(0|false|off)$/i.test(attr(repeated, 'val')) };
    });
    blocks.push({ rows, widths });
  }
  return collect(blocks, 'DOCX', classify);
}

function htmlBlocks(html) {
  const $ = load(html, {}, false);
  $('script,style').remove();
  $('br').replaceWith('\n');
  const blocks = [];
  $('p,h1,h2,h3,h4,h5,h6,table').each((_, el) => {
    if ($(el).parents('table').length) return;
    if (el.name !== 'table') { blocks.push(clean($(el).text())); return; }
    const rows = [];
    const pending = new Map();
    $(el).find('tr').each((_, tr) => {
      if ($(tr).parents('table').first()[0] !== el) return;
      let col = 0;
      const cells = [];
      function carry() {
        while (pending.has(col)) {
          const record = pending.get(col);
          cells.push({ text: '', col, span: record.span, merge: 'continue' });
          if (--record.left === 0) pending.delete(col);
          col += record.span;
        }
      }
      $(tr).children('th,td').each((_, td) => {
        carry();
        const width = span($(td).attr('colspan'));
        const height = span($(td).attr('rowspan'));
        if (height > 1) pending.set(col, { span: width, left: height - 1 });
        cells.push({ col, text: $(td).text().trim(), span: width, merge: height > 1 ? 'restart' : '' });
        col += width;
      });
      carry();
      rows.push({ cells, header: $(tr).parent().is('thead') || !$(tr).children('td').length });
    });
    blocks.push({ rows, caption: clean($(el).children('caption').text()) });
  });
  return blocks;
}

async function markdownTables(markdown, classify) {
  const [{ unified }, { default: parse }, { default: gfm }] = await Promise.all([import('unified'), import('remark-parse'), import('remark-gfm')]);
  const tree = unified().use(parse).use(gfm).parse(markdown);
  function text(n) {
    if (n.type === 'html') return /^<br\s*\/?>$/i.test(n.value) ? '\n' : '';
    return n.value ?? (n.children || []).map(text).join('');
  }
  const blocks = [];
  for (const node of tree.children) {
    if (node.type === 'html') {
      for (const block of htmlBlocks(node.value)) blocks.push(block);
    }
    else if (node.type === 'table') blocks.push({ rows: node.children.map((row, i) => ({
      header: !i, cells: row.children.map((cell, col) => ({ text: text(cell).trim(), col, span: 1 })),
    })) });
    else if (node.type === 'paragraph' || node.type === 'heading') {
      for (const line of text(node).split('\n').map(clean).filter(Boolean)) blocks.push(line);
    }
  }
  return collect(blocks, '解析文本', classify);
}

function columnRole(name) {
  const s = name.replace(/\s/g, '');
  if (/^(?:序号|序|编号|项号|条目号|条款(?:编号|号|序号)|招标文件条款号|条款索引|章节号|No\.?)$/i.test(s)) return 'number';
  if (/页码|所在页|页次/.test(s)) return 'page';
  if (/偏离(?:情况|程度|结果|说明|描述)?$|差异$|偏差$|是否偏离/.test(s)) return 'status';
  if (/招标文件(?:章节|条款)|采购文件(?:章节|条款)/.test(s) && !/内容|要求/.test(s)) return 'number';
  if (/章节|证明材料位置|所在位置|佐证位置|对应位置/.test(s)) return 'chapter';
  if (/^投标文件$|投标(?:文件|人|方)?(?:响应|应答|参数|技术|商务|规格|承诺)|应答|响应(?:内容|情况|说明|参数|值|结果)|^响应$/.test(s)) return 'answer';
  if (/评[分审标](?:项|因素|标准|内容|细则|办法|点)|打分标准|分值/.test(s)) return 'score';
  if (/要求|指标|技术参数|技术规格|采购需求|招标文件|采购内容|技术条款|商务条款|招标条款|规范|标准/.test(s)) return 'requirement';
  if (/名称|项目|类别|条款|内容|参数|事项|功能|评审点|品目|题目|描述/.test(s)) return 'subject';
  return '';
}

function identify(table) {
  const { rows } = table;
  if (rows.length < 2 || !rows[0].cells.length) return null;
  const width = rows.reduce((max, row) => Math.max(max, row.cells.reduce((n, c) => n + c.span, 0)), 0);
  if (width < 2 || width > 64) return null;
  const start = rows[0].cells.length === 1 && rows[0].cells[0].span === width ? 1 : 0;
  if (start) table.title = rows[0].cells[0].text || table.title;
  let head = start + 1;
  while (head < rows.length && (rows[head].header ||
    (rows[head - 1].cells.some(c => c.span > 1 || c.merge === 'restart') &&
      rows[head].cells.some(c => c.text && c.text.length < 20 && columnRole(c.text)) &&
      rows[head].cells.every(c => !c.text || (c.text.length < 20 && columnRole(c.text)))))) head++;
  const names = Array.from({ length: width }, (_, col) => rows.slice(start, head).map(row =>
    row.cells.find(c => c.col <= col && col < c.col + c.span)?.text || '').filter(Boolean));
  const roles = names.map(parts => columnRole(parts.at(-1) || '') || columnRole(parts.join('')));
  const header = names.flat().join(' ');
  const scoring = roles.includes('score') || /评分|评审因素/.test(table.title);
  if (!roles.includes('requirement') && !scoring && !(roles.includes('subject') && (roles.includes('answer') || roles.includes('status')))) return null;
  if (!table.title) table.title = names.flat().find(n => /要求|评分|条款|参数|指标/.test(n)) || '招标原表';
  const business = /商务|合同|付款|质保|售后/.test(table.title + header);
  const deviation = /偏离表|偏差表/.test(table.title);
  const kind = scoring ? '评分因素页码索引表' : (business ? '商务' : '技术') + (deviation ? '偏离表' : '要求点对点应答表');
  const entries = [];
  const values = [];
  for (let i = head; i < rows.length; i++) {
    const { cells } = rows[i];
    if (!cells.length || (cells.length === 1 && cells[0].span === width) || note.test(cells[0].text)) continue;
    const fields = [];
    let number = '';
    for (const cell of cells) {
      if (cell.merge !== 'continue') values[cell.col] = cell.text;
      const value = values[cell.col];
      if (!value) continue;
      const role = roles[cell.col];
      if (role === 'number') number = number ? number + ' · ' + value : value;
      if (['subject', 'requirement', 'score'].includes(role) && !/^(?:分值|满分|权重)$/.test(names[cell.col].at(-1))) fields.push(value);
    }
    const requirement = [...new Set(fields)].join(' · ');
    if (!requirement || requirement === '合计' || cells.every(c => !c.text || names[c.col]?.includes(c.text))) continue;
    entries.push({ index: i, number, requirement, fields });
  }
  if (!entries.length) return null;
  return { ...table, width, head, roles, entries, kind };
}

function protectOriginals(store,filePath,referencePaths = []) {
  const fs=require('node:fs');
  if(!fs.existsSync(filePath))return;
  const originals=store.protectedTenderPaths?.() || [store.getTenderSource()];
  const output=fs.statSync(filePath);
  for(const source of [...originals,...referencePaths]){
    if(!source || !fs.existsSync(source))continue;
    const stat=fs.statSync(source);
    if(stat.dev===output.dev&&stat.ino===output.ino)throw Error('请选择其他位置，避免覆盖招标原件、原表或参考资料。');
  }
}

// 只允许已采用的行进入应答表。逐行核实整张表后才能复用 Word 列宽、底色与合并信息。
function confirmedTables(basis,files,classify){
  const groups=new Map();
  for(const entry of basis.entries)for(const source of entry.sources){
    if(!source.table||source.amendment)continue;
    const key=JSON.stringify([source.fileId,source.table.id]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(source);
  }
  const tables=[];
  let parsed=false;
  const row=values=>({cells:values.map((text,col)=>({text,col,span:1}))});
  const key=rows=>JSON.stringify(rows.map(r=>r.cells.filter(cell=>clean(cell.text)).map(cell=>[cell.col,clean(cell.text)])));
  for(const file of files){
    const sets=[...groups.values()].filter(entries=>entries[0].fileId===file.id);
    if(!sets.length)continue;
    const originals=new Map();
    if(file.source&&/\.docx$/i.test(file.fileName)){
      const bytes=require('node:fs').readFileSync(file.source);
      if(require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==file.sourceHash)
        throw Error('招标表格原件已变化，请重新导入或恢复项目快照。');
      try {
        for(const table of docxTables(bytes,t=>t)){
          const id=key(table.rows);
          originals.set(id,originals.has(id)?null:table);
        }
      }catch{parsed=true;}
    }
    for(const entries of sets){
      entries.sort((a,b)=>a.table.order-b.table.order);
      const first=entries[0];
      const rows=[{...row(first.table.columns),header:true},...entries.map(item=>row(item.table.values))];
      const original=originals.get(key(rows));
      const kind=original?'DOCX':first.excel?'Excel':'解析行';
      const source=file.fileName+' v'+file.version+' · '+kind+' · '+first.location;
      const table=classify({rows:original?.rows||rows,widths:original?.widths,title:first.heading||file.fileName,
        notes:['招标依据　'+source],source});
      if(table){
        if(!original&&/\.docx$/i.test(file.fileName))parsed=true;
        tables.push(table);
      }
    }
  }
  return {tables,warning:'只列出已启用版本中可识别的表格行。请核对补遗、空表和表注。'+(parsed?' 部分 Word 原表无法逐行对应，已使用核对后的解析行。':'')};
}

async function extractResponseTables({ markdown, source, scoped, classify = identify,basis,files }) {
  if(basis)return confirmedTables(basis,files,classify);
  let warning = '';
  // 标段范围由解析文本的行号划定，不能从完整原件回填其他标段的行或表注。
  if (source && !scoped) {
    try {
      const tables = docxTables(source, classify);
      if (tables.length) return { tables, warning };
    } catch {
      warning = '无法读取 Word 原表，已改用解析文本。';
    }
  }
  if (scoped) warning = '仅使用当前标段和通用条款的解析文本，请复核原表合并与表注。';
  return { tables: await markdownTables(markdown, classify), warning };
}

module.exports = { extractResponseTables,protectOriginals };
