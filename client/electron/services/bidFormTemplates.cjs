const { createHash } = require('node:crypto');
const fs = require('node:fs');
const AdmZip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');
const { validateRows } = require('./businessTableRows.cjs');
const { listBusinessForms, listMarkdownBusinessForms, reviewBusinessForms } = require('./businessFormExtraction.cjs');

const digest = data => createHash('sha256').update(data).digest('hex');
const label = title => String(title || '').replace(/^\s*(?:附件|附表)?\s*(?:[一二三四五六七八九十百\d]+[.．、：:\s]+)?/, '')
  .replace(/[（(](?:必交|必须提交|如有|如适用|选交|非必交|可选|无需提交)[）)]/g,'').replace(/\s+/g,'');
const pending = /【(?:待填[写报]?|待补[充齐]?|请填写)[^】]*】|\[(?:待填写|待补充)\]|\{\{[^{}\n]+\}\}|[_＿]{3,}/;
const signature = /签章|盖章|签字|签署|签名|公章|印章|印鉴|手签|用印/;

// 只使用项目托管文件，永远不按草稿记录的外部路径读取原件。
function fileVersion(store) {
  const files = store.businessReviewFiles?.();
  if (!files) return [];
  return [files.session, files.prepared, files.metadata].map(file=>{
    try {
      const stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false});
      return stat && [stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String);
    } catch { return 'unavailable'; }
  });
}

async function read(file) {
  try { return await fs.promises.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function reviewRow(form, info, row) {
  if (row.some(value => value.trim())) form.filled = true;
  row.forEach((value, index) => {
    if (/如有|选填|非必填|可不填|^备注$/.test(info.columns[index].label)) return;
    if (!value.trim() || pending.test(value)) form.missing++;
  });
}

// 已准备文件以实际单元格为准。只借用同源草稿已校验的表头和行范围，不能以草稿值代替 Word。
function reviewPreparedRows(buffer, tables, batches) {
  const managed = new Set();
  if (!batches.length) return managed;
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const xml = new AdmZip(buffer).readAsText('word/document.xml','utf8');
  const doc = new DOMParser().parseFromString(xml,'application/xml');
  const nodes = doc.getElementsByTagNameNS(word,'tbl');
  const children = (node, tag) => Array.from(node.childNodes).filter(c => c.namespaceURI === word && c.localName === tag);
  const text = node => Array.from(node.getElementsByTagNameNS(word,'t'), t => t.textContent).join('').trim();
  for (const {info, used, title} of batches) {
    const form = tables[info.table];
    const table = nodes[info.table - 1];
    if (!form || form.title !== title || table?.parentNode?.localName !== 'body') continue;
    const all = children(table,'tr');
    // 草稿与已准备文件的行数可能不同。按原表的表尾长度倒推实际明细终点，
    // 既要检查后来增加的行，也不能将合计或签署栏误认为明细。
    const count = all.length - (info.start - 1) - info.footerRows;
    if (count < info.capacity) { form.missing++; continue; }
    const body = all.slice(info.start - 1, info.start - 1 + count);
    if (body.length !== count) continue;
    const headers = children(all[0],'tc').map(text);
    if (info.columns.some(c => headers[c.index] !== c.label) || body.some(tr => children(tr,'tc').length !== headers.length)) continue;
    const line = form.lines.indexOf(text(table));
    for (const [index,tr] of body.entries()) {
      const cells = children(tr,'tc');
      const values = info.columns.map(column => text(cells[column.index]));
      managed.add(`表 ${info.table} · 第 ${info.start + index} 行`);
      if (index >= used && values.every(value => /^[\s_＿]*$/.test(value))) {
        // 备用行可能印有序号、单位或下划线。仅从内存中的核对文本剔除该行，保留表尾合计及签署栏。
        table.removeChild(tr);
      } else reviewRow(form, info, values);
    }
    if (line >= 0) form.lines[line] = text(table);
  }
  return managed;
}

function eachTemplate(buffer, names, visit, draft, preparedBatches = []) {
  const {forms,paragraphs,tables} = reviewBusinessForms(buffer,title=>names.has(label(title)));
  if (!forms.length) return [];
  const {values, tableRows = []} = draft || {};
  const {locations, fields, tables: plans} = require('./businessTemplateService.cjs').fillTemplate(buffer);
  // 核对草稿时只校验清单，不为预检克隆整份 Word 明细。
  const batches = [];
  for (const { id, rows } of validateRows(plans, tableRows)) {
    const info = plans.find(plan => plan.id === id);
    const form = tables[info.table];
    if (!form) continue;
    for (const row of rows) reviewRow(form, info, row);
    batches.push({ info, used:rows.length, title:form.title });
  }
  const managed = reviewPreparedRows(buffer, tables, preparedBatches);
  const active = new Set(batches.map(batch => batch.info.id));
  const editable = new Set(fields);
  for (const [key,places] of Object.entries(locations)) {
    // 复算用的固定数字也有定位信息，但不属于待填写字段。
    if (!editable.has(key)) continue;
    for (const place of places) {
      if (/^页[眉脚]/.test(place.source) || active.has(place.batchId) || managed.has(place.source)) continue;
      const table = /^表 (\d+) ·/.exec(place.source);
      const paragraph = /第 (\d+) 段$/.exec(place.source);
      const form = table ? tables[table[1]] : paragraph && paragraphs[paragraph[1]];
      if (!form) continue;
      if (String(values?.[key] ?? '').trim()) form.filled = true;
      else if (!place.signature && !place.optional && !place.spare) form.missing++;
    }
  }
  for (const form of forms) visit(form, {content:form.lines.join('\n'),filled:form.filled,missing:form.missing});
  return batches;
}

async function readTemplates(store, names) {
  const files = store.businessReviewFiles?.();
  const status = {forms:new Map(),warnings:[]};
  if (!files || !names.size) return status;
  function add(form, kind, extra) {
    const name = label(form.title);
    if (!name) return;
    if (!status.forms.has(name)) status.forms.set(name,[]);
    status.forms.get(name).push({kind, ...extra});
  }
  const [session, prepared, metadata] = await Promise.all([read(files.session),read(files.prepared),read(files.metadata)]);
  if (!session && !prepared) return status;
  const version = digest(store.readPrimaryTenderForSection?.() || '');
  let batches = [];
  if (session) {
    try {
      const zip = new AdmZip(session);
      const data = JSON.parse(zip.readAsText('session.json','utf8'));
      if (data.version !== version) status.warnings.push('已忽略与当前招标主文件或标段不一致的商务草稿。');
      else {
        if (data.source && data.selectedForms?.length) {
          const selected = new Set(data.selectedForms);
          const sources = data.source.markdown !== undefined ? listMarkdownBusinessForms(data.source.markdown)
            : listBusinessForms(zip.readFile('source.docx'));
          for (const form of sources) if (selected.has(form.id)) add(form,'selected');
        }
        const template = zip.readFile('template.docx');
        if (template) {
          batches = eachTemplate(template,names,(form,fields)=>add(form,'template',fields),data);
        }
      }
    } catch { status.warnings.push('商务模板或草稿无法核实，请在生成设置中检查所选文件。'); }
  }
  if (prepared) {
    try {
      const stamp = JSON.parse(metadata?.toString('utf8') || 'null');
      if (stamp?.version !== version || stamp.hash !== digest(prepared)
          || (Object.hasOwn(stamp, 'draftHash') && stamp.draftHash !== (session ? digest(session) : null))) {
        status.warnings.push('已忽略过期或已改动的商务合并文件，请按当前标段重新准备。');
      } else {
        eachTemplate(prepared,names,(form,fields)=>add(form,'prepared',fields),undefined,batches);
      }
    } catch { status.warnings.push('已准备的商务部分无法核实，请重新准备后再检查。'); }
  }
  return status;
}

module.exports = { fileVersion, readTemplates, label, pending, signature };
