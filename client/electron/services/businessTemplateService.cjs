const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { getPreparedBusinessWordPath } = require('../utils/paths.cjs');
const AdmZip = require('adm-zip');
const { appendAttachmentWord, attachmentMarkerKey, buildAttachmentWord, describeAttachmentSlots } = require('./businessAttachments.cjs');
const { neutralWordText, neutralizeWordBuffer, hasWordSignature, signedWordError } = require('./wordNeutralText.cjs');
const { keepBidSignatures } = require('./bidWordPagination.cjs');
const { assertBusinessTemplateIntegrity, createBusinessEdits } = require('./businessTemplateIntegrity.cjs');
const { inspectBusinessTables, planBusinessRows, validateRows } = require('./businessTableRows.cjs');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const { listBusinessForms, extractBusinessForms, listMarkdownBusinessForms, extractMarkdownBusinessForms } = require('./businessFormExtraction.cjs');

const profileAliases = require('./businessTemplateFields.json');
const {priceScope,priceRole,decimal} = require('../../src/shared/utils/bidQuote.mjs');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML = 'http://www.w3.org/XML/1998/namespace';

function templateParagraphs(zip) {
  if (!zip.getEntry('word/document.xml')) throw new Error('请选择有效的 Word 模板');
  return zip.getEntries()
    .filter(({ entryName }) => /^word\/(?:document|header\d+|footer\d+)\.xml$/.test(entryName))
    .map((entry) => {
      const fail = () => { throw new Error('Word 模板结构无效'); };
      const doc = new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } })
        .parseFromString(zip.readAsText(entry, 'utf8'), 'application/xml');
      const groups = Array.from(doc.getElementsByTagNameNS(WORD, 'p')).flatMap((paragraph) => {
        const groups = [];
        let nodes = [];
        function visit(node) {
          if (node.namespaceURI === WORD && node.localName === 't') {
            nodes.push(node);
            return;
          }
          if (node !== paragraph && node.namespaceURI === WORD && ['p', 'tab', 'br', 'drawing', 'fldChar'].includes(node.localName)) {
            if (nodes.length) groups.push(nodes);
            nodes = [];
            return;
          }
          for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
        }
        visit(paragraph);
        if (nodes.length) groups.push(nodes);
        return groups;
      });
      return { entry, doc, groups };
    });
}

function normalizeLabel(label) {
  const name = label.trim().replace(/[：:]$/, '').trim();
  // 仅为已知字段消除排版空格，保留自定义字段名和原表文字。
  const compact = name.replace(/[ \u00a0\u3000]+/g, '');
  return recognizedLabels.has(compact) ? compact : name;
}

const profileFields = new Map(Object.entries(profileAliases)
  .flatMap(([key, aliases]) => aliases.map((alias) => [alias, key])));

const recognizedLabels = new Set([
  ...profileFields.keys(), '项目名称', '招标项目名称', '招标编号', '项目编号',
  '报价总额', '报价合计', '投标总价（小写）', '投标总价（大写）', '投标报价（大写）', '投标报价（小写）',
  '最高限价', '最高投标限价', '包号', '标段名称', '标段编号', '投标报价', '投标总价', '报价有效期', '投标有效期', '交货期', '工期',
]);

function directWordChildren(element, localName) {
  return Array.from(element.childNodes).filter((node) => node.namespaceURI === WORD && node.localName === localName);
}

function hasOnlyWordChildren(element, allowed) {
  return Array.from(element.childNodes).every((node) =>
    (node.nodeType === 3 && !node.nodeValue.trim())
    || (node.namespaceURI === WORD && allowed(node)));
}

function blankFieldParagraph(cell) {
  const paragraphs = directWordChildren(cell, 'p');
  if (paragraphs.length !== 1 || !hasOnlyWordChildren(cell, (node) => ['tcPr', 'p'].includes(node.localName))) return null;
  const [paragraph] = paragraphs;
  if (!hasOnlyWordChildren(paragraph, (node) => ['pPr', 'r', 'proofErr'].includes(node.localName))) return null;
  if (!directWordChildren(paragraph, 'r').every((run) => hasOnlyWordChildren(run, (node) =>
    node.localName === 'rPr' || (node.localName === 't' && /^[\s_＿]*$/.test(node.textContent))))) return null;
  return paragraph;
}

function wordProperty(element, container, name) {
  const properties = directWordChildren(element, container)[0];
  return properties && directWordChildren(properties, name)[0];
}

function describeTableRow(row) {
  let column = Number(wordProperty(row, 'trPr', 'gridBefore')?.getAttributeNS(WORD, 'val')) || 0;
  return directWordChildren(row, 'tc').map((cell) => {
    const start = column;
    const span = Number(wordProperty(cell, 'tcPr', 'gridSpan')?.getAttributeNS(WORD, 'val')) || 1;
    column += Math.max(1, span);
    const merge = wordProperty(cell, 'tcPr', 'vMerge');
    return {
      cell, start, end: column,
      vertical: merge ? merge.getAttributeNS(WORD, 'val') || 'continue' : '',
      horizontal: Boolean(wordProperty(cell, 'tcPr', 'hMerge')),
    };
  });
}

function hasAlignedContinuation(rows, rowIndex, label, field) {
  if (label.vertical === '' && field.vertical === '') return true;
  if (label.vertical !== 'restart' || field.vertical !== 'restart') return false;
  let sharedRows = 0;
  for (let index = rowIndex + 1; index < rows.length; index += 1) {
    if (rows[index].some((entry) => entry.vertical === 'unsupported')) return false;
    const continuation = (origin) => rows[index].find((entry) => entry.vertical === 'continue'
      && entry.start < origin.end && entry.end > origin.start);
    const left = continuation(label);
    const right = continuation(field);
    if (!left && !right) break;
    if (!left || !right
      || left.start !== label.start || left.end !== label.end || right.start !== field.start || right.end !== field.end
      || left.horizontal || right.horizontal || !blankFieldParagraph(left.cell) || !blankFieldParagraph(right.cell)) return false;
    sharedRows += 1;
  }
  return sharedRows > 0;
}

function blankTableFields(doc) {
  const fields = [];
  for (const table of Array.from(doc.getElementsByTagNameNS(WORD, 'tbl'))) {
    const rows = Array.from(table.getElementsByTagNameNS(WORD, 'tr')).filter((row) => {
      let owner = row.parentNode;
      while (owner && !(owner.namespaceURI === WORD && owner.localName === 'tbl')) owner = owner.parentNode;
      return owner === table;
    }).map((row) => row.parentNode === table ? describeTableRow(row) : describeTableRow(row).map((entry) => ({
      ...entry, vertical: entry.vertical ? 'unsupported' : '',
    })));
    for (const [rowIndex, cells] of rows.entries()) {
      for (let index = 1; index < cells.length; index += 1) {
        const label = cells[index - 1];
        const field = cells[index];
        if (label.horizontal || field.horizontal || !hasAlignedContinuation(rows, rowIndex, label, field)) continue;
        if (directWordChildren(label.cell, 'p').length !== 1 || label.cell.getElementsByTagNameNS(WORD, 'tbl').length) continue;
        const name = normalizeLabel(Array.from(label.cell.getElementsByTagNameNS(WORD, 't'))
          .map((node) => node.textContent).join(''));
        if (!recognizedLabels.has(name)) continue;
        const paragraph = blankFieldParagraph(field.cell);
        if (paragraph) fields.push({ name, paragraph });
      }
    }
  }
  return fields;
}

function readFieldValue(values, name) {
  const value = values && Object.hasOwn(values, name) ? values[name] : '';
  if (typeof value !== 'string' || !value.trim()) return '';
  if (value.length > 5000 || /[\u0000-\u001f\ufffe\uffff]/.test(value)) {
    throw new Error('字段值须为不超过 5000 字符的单行文本');
  }
  return value;
}

function wordText(node) {
  return Array.from(node.getElementsByTagNameNS(WORD, 't')).map(part=>part.textContent).join('').trim();
}

// 签署位置可能复用普通姓名、企业名的插槽名。只按所在段落和单元格判断，
// 不影响同名普通位置（如“投标人：{{企业名称}}（盖章）”）。
const signingLabel = text => /(?:签字|签名|签章|盖章|公章|印章|签署|印鉴|手签|用印)(?:处|栏|区)?[）)]?[：:]?$/.test(text.replace(/\s/g, ''));
function signingCells(doc) {
  const protectedCells = new Set();
  for (const table of Array.from(doc.getElementsByTagNameNS(WORD, 'tbl'))) {
    let headers;
    for (const row of directWordChildren(table, 'tr')) {
      const cells = describeTableRow(row);
      const labels = cells.map(({ cell }) => signingLabel(wordText(cell)));
      if (!headers) headers = cells.filter((_, i) => labels[i]);
      cells.forEach(({ cell, start, end }, i) => {
        if (labels[i - 1] || headers.some(header => header.cell !== cell && start < header.end && end > header.start)) {
          for (const p of directWordChildren(cell, 'p')) protectedCells.add(p);
        }
      });
    }
  }
  return protectedCells;
}

function scopeParts(text) {
  const parts = priceScope(text).split(' / ');
  return { lot: parts.find(part => part.includes('标段')), pack: parts.find(part => part.includes('包')) };
}

function columnScope(value, kind) {
  const number = value?.trim();
  if (!number) return;
  const explicit = scopeParts(number)[kind];
  if (explicit) return explicit;
  if (/^[A-Za-z\d零〇一二三四五六七八九十百_-]{1,24}$/.test(number))
    return (kind === 'lot' ? '标段' : '包号') + number;
}

// 仅识别列含义唯一、没有合并或嵌套的明细表。已印好的数字供复算使用，不建立可写字段。
function quoteColumns(doc) {
  const rows = new Map();
  const sections = [];
  const labels = ['数量', '单价', '合价'];
  for (const table of Array.from(doc.getElementsByTagNameNS(WORD, 'tbl'))) {
    let header;
    for (const row of directWordChildren(table, 'tr')) {
      const cells = describeTableRow(row);
      if (cells.some(({cell, start, end, horizontal, vertical}, i) => horizontal || vertical || start !== i ||
          end !== i + 1 || directWordChildren(cell, 'p').length !== 1 || cell.getElementsByTagNameNS(WORD, 'tbl').length)) {
        header = undefined;
        continue;
      }
      const text = cells.map(({cell}) => wordText(cell));
      const titles = text.map(value => value.replace(/\s|（元）|\(元\)/g, ''));
      const column = pattern => {
        const matches = titles.flatMap((value, i) => pattern.test(value) ? [i] : []);
        return matches.length > 1 ? -2 : matches[0] ?? -1;
      };
      const indices = [/^(数量|工程量)$/, /^(含税)?单价$/, /^(合价|金额|小计|总价)$/].map(column);
      const lot = column(/^标段(?:编号|号)?$/);
      const pack = column(/^(?:合同包|采购包|标包|包件|包)(?:编号|号)?$/);
      const detail = indices.every(i => i >= 0);
      if (detail || ((lot >= 0 || pack >= 0) && titles.some(t => priceRole(t) === 'totals'))) {
        header = lot === -2 || pack === -2 ? undefined : {
          indices: detail ? indices : null, count: cells.length, lot, pack, serial: /^(序号|编号)$/.test(titles[0]),
          entries: [],
        };
        if (header?.indices) sections.push(header.entries);
        continue;
      }
      if (!header || cells.length !== header.count || titles.some(t => /^(?:总计|合计|小计|备注)[：:]?$/.test(t))) continue;
      const scope = { lot: columnScope(text[header.lot], 'lot'), pack: columnScope(text[header.pack], 'pack') };
      // 未能识别标段或包号的行不自动补空格，也不借用其他行的标识。
      const uncertain = (header.lot >= 0 && !scope.lot) || (header.pack >= 0 && !scope.pack);
      const fields = !header.indices || uncertain ? [] : header.indices.map((index, i) => {
        const {cell} = cells[index];
        const name = labels[i];
        const paragraph = blankFieldParagraph(cell);
        if (paragraph) return {name, paragraph};
        if (decimal(text[index]) != null) return {name, paragraph:directWordChildren(cell, 'p')[0], fixed:text[index]};
        if (/^\{\{[^{}]+\}\}$/.test(text[index]) && priceRole(text[index].slice(2, -2)) === priceRole(name))
          return {placeholder:true};
      });
      const spare = !!header.indices && text.every((v, i) => /^[\s_＿]*$/.test(v) || (!i && header.serial && /^\d+$/.test(v)));
      const data = { scope, uncertain, spare, fields: fields.every(Boolean) ? fields : [] };
      if (data.fields.length) header.entries.push(data);
      rows.set(row, data);
    }
  }
  // 全空模板至少保留首行待填，避免空白报价表被误判为已填完。
  for (const entries of sections) if (entries.length && entries.every(entry => entry.spare)) entries[0].spare = false;
  return rows;
}

function qualifiedFields(doc, emptyCells, fixed, locations, entryName, plans) {
  const batchRows = new Map();
  for (const plan of plans) for (const row of plan.body || []) batchRows.set(row, plan.info);
  // 表前的标段与包号可沿用，表格行内的范围只在该行生效，不污染下一行或表后投标函。
  const scopeByParagraph = new Map(), rowByParagraph = new Map();
  const part = entryName.match(/(header|footer)(\d+)/);
  const prefix = part ? (part[1] === 'header' ? '页眉' : '页脚') + part[2] + ' · ' : '';
  const tables = new Map(Array.from(doc.getElementsByTagNameNS(WORD, 'tbl'), (table, i) => [table, { number: i + 1, row: 0 }]));
  let lot = '', pack = '', line = 0, paragraph = 0, title = '';
  // 只提取有明确人民币单位和总价标签的完整数值，保留原件的只读状态。
  function printedTotal(text, scope) {
    if (part || !scope || !/(?:元|[￥¥]|人民币)/.test(text)) return;
    const match = /^((?:(?:含税|不含税|未税))?(?:投标总价|投标报价|报价总额|报价总价)(?:[（(](?:含税|不含税|未税)[）)])?)(?:[（(](?:人民币)?元[）)])?\s*[：:]\s*(.+)$/.exec(text);
    if (!match || decimal(match[2]) == null) return;
    const key = [scope.lot, scope.pack, scope.source, match[1]].filter(Boolean).join(' / ');
    fixed[key] = match[2];
  }
  for (const p of Array.from(doc.getElementsByTagNameNS(WORD, 'p'))) {
    let parent = p.parentNode;
    while (parent && parent.localName !== 'tc') parent = parent.parentNode;
    const raw = wordText(p);
    const text = raw.replace(/\{\{.*?\}\}/g, '').trim();
    const scope = text.length <= 80 && !/[。；]/.test(text) ? scopeParts(text) : {};
    if (!parent) {
      paragraph++;
      if (/^(?:[一二三四五六七八九十\d]+[、.．])?\s*(投标函|开标一览表|投标报价表|报价一览表)$/.test(text)) title = text;
      else if (/^第[一二三四五六七八九十\d]+[章节]/.test(text)) title = '';
      if (scope.lot && lot !== scope.lot) { lot = scope.lot; pack = ''; }
      if (scope.pack) pack = scope.pack;
      if (!scope.lot && !scope.pack && /^第[一二三四五六七八九十\d]+[章节]/.test(text)) { lot = ''; pack = ''; }
    }
    const source = prefix + (title ? title + ' · ' : '') + '第 ' + paragraph + ' 段';
    const scopeInfo = { lot, pack, source };
    if (raw.includes('{{') && raw.indexOf('{{') === raw.lastIndexOf('{{')) {
      if (/签字|签名|盖章|签章|签署/.test(text) && !/日期|时间/.test(text)) scopeInfo.signature = true;
      if (/选填|可不填|如有|非必填/.test(text)) scopeInfo.optional = true;
    }
    scopeByParagraph.set(p, scopeInfo);
    if (!parent && !raw.includes('{{')) printedTotal(text, scopeInfo);
  }
  function qualify(name, node) {
    const role = priceRole(name);
    let p = node;
    while (p && p.localName !== 'p') p = p.parentNode;
    const scope = scopeByParagraph.get(p);
    const explicit = priceScope(name);
    const row = ['quantity','unitPrice','amount'].includes(role) || name === '总价' ? rowByParagraph.get(p) : '';
    const key = !role ? name : explicit ? (scope?.lot && !explicit.includes('标段') ? scope.lot + ' / ' + name : name)
      : [scope?.lot, scope?.pack, row, name].filter(Boolean).join(' / ');
    if (scope && locations) {
      const entries = locations[key] ||= [];
      if (entries.at(-1)?.source !== scope.source) {
        const { source, spare, optional, signature } = scope;
        entries.push({ source, spare, optional, signature, ...(scope.batchId && { batchId: scope.batchId }) });
      }
    }
    return key;
  }
  const columns = quoteColumns(doc);
  let rowNumber = 0;
  for (const row of Array.from(doc.getElementsByTagNameNS(WORD, 'tr'))) {
    rowNumber++;
    const cells = directWordChildren(row, 'tc');
    const labels = cells.map(wordText).join(' ');
    const data = columns.get(row);
    let owner = row.parentNode;
    while (owner && !tables.has(owner)) owner = owner.parentNode;
    const table = tables.get(owner);
    const source = table && prefix + '表 ' + table.number + ' · 第 ' + (++table.row) + ' 行';
    const detail = data?.fields.length || (/\{\{\s*(?:数量|工程量)\s*\}\}/.test(labels) && /\{\{\s*单价\s*\}\}/.test(labels));
    if (detail) line++;
    const local = data?.scope || scopeParts(labels.replace(/\{\{.*?\}\}/g, ''));
    for (const cell of cells) for (const p of directWordChildren(cell, 'p')) {
      if (detail) rowByParagraph.set(p, '分项' + line);
      const scope = scopeByParagraph.get(p);
      const batch = batchRows.get(row);
      if (batch) {
        scope.batchId = batch.id;
        if (batch.kind === 'quote') batch.scope = [scope.lot, scope.pack].filter(Boolean).join(' / ');
      }
      if (source) scope.source = source;
      if (data?.spare) scope.spare = true;
      if (data?.uncertain) {
        scope.lot = '待核对第' + rowNumber + '行';
        scope.pack = '';
        continue;
      }
      if (local.lot && scope.lot !== local.lot) { scope.lot = local.lot; scope.pack = ''; }
      if (local.pack) scope.pack = local.pack;
    }
    if (!data?.uncertain && cells.length === 2 && !labels.includes('{{')) {
      const label = normalizeLabel(wordText(cells[0]));
      const scope = scopeByParagraph.get(directWordChildren(cells[1], 'p')[0]);
      printedTotal(label + '：' + wordText(cells[1]), scope);
    }
    for (const field of data?.fields || []) {
      if (field.placeholder) continue;
      if (field.fixed != null) fixed[qualify(field.name, field.paragraph)] = field.fixed;
      else emptyCells.push(field);
    }
  }
  return qualify;
}

function quoteDrafts(input=[]) {
  if (!Array.isArray(input) || input.length>100) throw Error('请检查复算分组。');
  const ids=new Set();
  return input.map(group=>{
    if (!group || typeof group.key!=='string' || !group.key.trim() || group.key.length>160 || ids.has(group.key)
      || !['line','total'].includes(group.round) || ![0,1,2,3,4].includes(group.digits) || typeof group.truncate!=='boolean'
      || !Array.isArray(group.lines) || group.lines.length>1000) throw Error('报价复算设置无效。');
    ids.add(group.key);
    const data=(obj,keys)=>Object.fromEntries(keys.map(name=>[name,readFieldValue(obj,name)]));
    return {key:group.key,round:group.round,digits:group.digits,truncate:group.truncate,...data(group,['limit','total','upper']),
      lines:group.lines.map(row=>data(row,['label','quantity','unitPrice','amount']))};
  });
}

function fillTemplate(buffer, values = {}, tableRows = [], { paginate = false } = {}) {
  const edits = [];
  let tables = [], extraRows = [], allowedCells = [];
  const zip = new AdmZip(buffer);
  const signed = hasWordSignature(zip);
  if (signed && tableRows?.length) throw signedWordError('批量回填明细或扩行');
  const fields = new Set();
  const fixed = {};
  const locations = Object.create(null);
  for (const { entry, doc, groups } of templateParagraphs(zip)) {
    let changed = false;
    const emptyCells = blankTableFields(doc);
    const protectedCells = signingCells(doc);
    const main = entry.entryName === 'word/document.xml';
    const plans = main ? inspectBusinessTables(doc, buffer) : [];
    if (main) tables = plans.map(plan => plan.info);
    const batch = main ? planBusinessRows(plans, tableRows) : null;
    const qualify = qualifiedFields(doc, emptyCells, fixed, locations, entry.entryName, plans);
    const recordEdit = createBusinessEdits(doc, entry.entryName, edits);
    // 制表符或手动换行会切开文字组，签字提示仅能延续到同一段的下一组。
    let signingParagraph;
    for (const nodes of groups) {
      let paragraph = nodes[0];
      while (paragraph && paragraph.localName !== 'p') paragraph = paragraph.parentNode;
      if (batch?.managed.has(paragraph)) continue;
      const text = nodes.map((node) => node.textContent).join('');
      const followsSignature = signingParagraph === paragraph;
      signingParagraph = signingLabel(text) || (followsSignature && !text.trim()) ? paragraph : undefined;
      const matches = [...text.matchAll(/\{\{\s*([^{}\r\n]{1,80}?)\s*\}\}/g)]
        .filter(match => {
          if (attachmentMarkerKey(match[1])) return false;
          if (/日期|时间/.test(match[1])) return true;
          const prefix = text.slice(0, match.index);
          return !protectedCells.has(paragraph) && !signingLabel(prefix) && !(followsSignature && !prefix.trim());
        });
      for (const match of matches) fields.add(qualify(match[1].trim(),nodes[0]));
      for (const match of matches.reverse()) {
        const key = qualify(match[1].trim(),nodes[0]);
        const value = readFieldValue(values, key);
        if (!value) continue;
        if (signed) throw signedWordError('回填字段');
        recordEdit(nodes[0], value, match[0], match.index);
        let offset = 0;
        const end = match.index + match[0].length;
        for (const node of nodes) {
          const current = node.textContent;
          const next = offset + current.length;
          if (offset < end && next > match.index) {
            node.textContent = current.slice(0, Math.max(0, match.index - offset))
              + (offset <= match.index ? value : '') + current.slice(Math.min(current.length, end - offset));
            node.setAttributeNS(XML, 'xml:space', 'preserve');
          }
          offset = next;
        }
        changed = true;
      }
    }
    for (const { name:label, paragraph } of emptyCells) {
      if (batch?.managed.has(paragraph) || protectedCells.has(paragraph)) continue;
      const name=qualify(label,paragraph);
      fields.add(name);
      const value = readFieldValue(values, name);
      if (!value) continue;
      if (signed) throw signedWordError('回填单元格');
      recordEdit(paragraph, value);
      for (const placeholder of Array.from(paragraph.getElementsByTagNameNS(WORD, 't'))) placeholder.textContent = '';
      const prefix = paragraph.prefix ? paragraph.prefix + ':' : '';
      const run = directWordChildren(paragraph, 'r')[0] || paragraph.appendChild(doc.createElementNS(WORD, prefix + 'r'));
      const text = run.appendChild(doc.createElementNS(WORD, prefix + 't'));
      text.setAttributeNS(XML, 'xml:space', 'preserve');
      text.textContent = value;
      changed = true;
    }
    if (batch?.managed.size) {
      ({ extraRows, allowedCells } = batch.apply());
      changed = true;
    }
    if (main && paginate && !signed) {
      changed = keepBidSignatures(doc) || changed;
    }
    if (changed) zip.updateFile(entry.entryName, Buffer.from(new XMLSerializer().serializeToString(doc), 'utf8'));
  }
  return { fields: [...fields].filter(Boolean), fixed, locations, tables, edits, extraRows, allowedCells, signed,
    toBuffer: () => signed ? buffer : zip.toBuffer() };
}

function createBusinessTemplateService(dialog, getCredentialLibraryService, app, getTenderSource, getTenderParsedSource, buildWord) {
  function preparedPath(key) {
    const match = /^(technical-plan|existing-plan-expansion):([a-z0-9_-]{1,120})$/.exec(key);
    if (!match) throw new Error('商务部分项目标识无效');
    const [, workflow, id] = match;
    const userData = app.getPath('userData');
    const scope = id === 'default'
      ? (workflow === 'technical-plan' ? userData : path.join(userData, workflow))
      : path.join(userData, 'technical-plan-projects', workflow, id);
    return getPreparedBusinessWordPath({ getPath: () => scope });
  }

  async function draftHash(key) {
    try {
      return createHash('sha256').update(await fs.readFile(sessionPath(key))).digest('hex');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  async function readPrepared(key, read) {
    await sessionQueues.get(key)?.catch(() => {});
    try {
      const metadata = JSON.parse(await fs.readFile(preparedPath(key) + '.source.json', 'utf8'));
      if (!metadata || metadata.version !== sourceVersion(key)) return null;
      // 旧项目只有来源与成稿摘要。新项目还要核对当前草稿，防止还原快照后借用同标段的旧卷。
      if (Object.hasOwn(metadata, 'draftHash') && metadata.draftHash !== await draftHash(key)) return null;
      const buffer = await fs.readFile(preparedPath(key));
      if (metadata.hash !== createHash('sha256').update(buffer).digest('hex')) return null;
      return read === fs.readFile ? buffer : await read(preparedPath(key));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  async function savePrepared(prepareKey, document, expectedVersion, expectedQueue) {
    if (sessionQueues.get(prepareKey) !== expectedQueue) throw new Error('商务草稿已变化，请按当前草稿重新准备');
    const queued = (sessionQueues.get(prepareKey) || Promise.resolve()).catch(() => {}).then(async () => {
      const target = preparedPath(prepareKey);
      if (expectedVersion !== sourceVersion(prepareKey)) throw new Error('招标文件或标段已变化，请重新准备商务部分');
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temporary = target + '.' + randomUUID() + '.tmp';
      const metadata = target + '.source.json';
      const temporaryMetadata = temporary + '.json';
      try {
        await fs.writeFile(temporary, document, { flag: 'wx' });
        const stamp = { version: expectedVersion, hash: createHash('sha256').update(document).digest('hex'), draftHash: await draftHash(prepareKey) };
        await fs.writeFile(temporaryMetadata, JSON.stringify(stamp), { encoding: 'utf8', flag: 'wx' });
        if (expectedVersion !== sourceVersion(prepareKey)) throw new Error('招标文件已变化，旧商务部分未保存');
        await fs.rename(temporary, target);
        await fs.rename(temporaryMetadata, metadata);
      } finally {
        await fs.rm(temporary, { force: true });
        await fs.rm(temporaryMetadata, { force: true });
      }
    });
    sessionQueues.set(prepareKey, queued);
    return queued;
  }
  const templates = new WeakMap();
  const tenderSources = new WeakMap();
  function installTemplate(sender, file, buffer, name) {
    const { fields, fixed, locations, tables } = fillTemplate(buffer);
    const profileBindings = Object.fromEntries(fields.flatMap((field) => {
      const key = profileFields.get(normalizeLabel(field));
      return key ? [[field, key]] : [];
    }));
    const attachmentSlots = describeAttachmentSlots(buffer);
    templates.set(sender, { file, buffer, name, fields, tables });
    return { name: neutralWordText(name), fields, fixed, locations, tables, profileBindings, attachmentSlots };
  }
  const sessionContexts = new WeakMap();
  const sessionQueues = new Map();
  function checkContext(sender, context) {
    if (sessionContexts.get(sender) !== context || (context && sourceVersion(context.key) !== context.version)) {
      throw new Error('项目或招标文件已变化，请重新进入生成设置');
    }
  }
  function sessionPath(key) { return path.join(path.dirname(preparedPath(key)), 'business-session.zip'); }
  function sourceVersion(key) {
    preparedPath(key);
    const [workflowKind, projectId] = key.split(':');
    return createHash('sha256').update(getTenderParsedSource?.({ workflowKind, projectId })?.markdown || '', 'utf8').digest('hex');
  }
  async function atomicSession(key, buffer) {
    const target = sessionPath(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = target + '.' + randomUUID() + '.tmp';
    try { await fs.writeFile(temp, buffer, { flag: 'wx' }); await fs.rename(temp, target); }
    finally { await fs.rm(temp, { force: true }); }
  }
  return {
    async resetSession(sender, key) {
      const queued = (sessionQueues.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
        await fs.rm(sessionPath(key), { force: true });
        await fs.rm(preparedPath(key), { force: true });
        await fs.rm(preparedPath(key) + '.source.json', { force: true });
      });
      sessionQueues.set(key, queued);
      await queued;
      return this.loadSession(sender, key);
    },
    async loadSession(sender, key) {
      const version = sourceVersion(key);
      const context = { key, version };
      sessionContexts.set(sender, context);
      templates.delete(sender);
      tenderSources.delete(sender);
      await sessionQueues.get(key)?.catch(() => {});
      let zip;
      try { zip = new AdmZip(await fs.readFile(sessionPath(key))); }
      catch (error) { if (error.code === 'ENOENT') return null; throw new Error('商务工作草稿读取失败，请检查项目文件'); }
      let data;
      try { data = JSON.parse(zip.readAsText('session.json', 'utf8')); if (!data || typeof data !== 'object') throw new Error(); }
      catch { throw new Error('商务工作草稿结构损坏，可重新读取或清除后重建'); }
      checkContext(sender, context);
      if (data.version !== version) return null;
      const template = zip.getEntry('template.docx')
        ? installTemplate(sender, data.template.file, zip.readFile('template.docx'), data.template.name) : null;
      let formSource = null;
      if (data.source) {
        const source = { ...data.source };
        if (zip.getEntry('source.docx')) source.buffer = zip.readFile('source.docx');
        tenderSources.set(sender, source);
        const candidates = source.markdown !== undefined ? listMarkdownBusinessForms(source.markdown) : listBusinessForms(source.buffer);
        formSource = { name: neutralWordText(source.name), sourceKind: source.markdown !== undefined ? 'reconstructed' : 'original-word',
          candidates: candidates.map(({ id, title, tableCount, preview }) => ({ id, title: neutralWordText(title), tableCount, preview: neutralWordText(preview) })) };
      }
      return { template, formSource, tableRows: validateRows(template?.tables || [], data.tableRows), quotes:quoteDrafts(data.quotes), values: data.values, companyId: data.companyId, attachmentIds: data.attachmentIds, selectedForms: data.selectedForms, preserveNumbers: data.preserveNumbers !== false, formDraft: data.formDraft };
    },
    saveSession(sender, key, payload) {
      const context = sessionContexts.get(sender);
      if (!context || context.key !== key || context.version !== sourceVersion(key)) throw new Error('项目或招标文件已变化，请重新进入生成设置');
      const template = templates.get(sender);
      const source = payload.formSourceActive ? tenderSources.get(sender) : null;
      const values = {};
      for (const field of template?.fields || []) values[field] = readFieldValue(payload.values, field);
      const attachmentIds = {};
      for (const field of ['employeeIds', 'projectIds', 'certificateIds', 'imageIds']) {
        const ids = payload.attachmentIds?.[field] || [];
        if (!Array.isArray(ids) || ids.length > 5000 || ids.some((id) => typeof id !== 'string' || id.length > 200)) throw new Error('附件选择无效');
        attachmentIds[field] = [...new Set(ids)];
      }
      if (payload.formDraft != null && (typeof payload.formDraft !== 'string' || payload.formDraft.length > 300000)) throw new Error('整理稿过长');
      if (!Array.isArray(payload.selectedForms) || payload.selectedForms.some((id) => typeof id !== 'string')) throw new Error('表单章节选择无效');
      const zip = new AdmZip();
      if (template) zip.addFile('template.docx', template.buffer);
      if (source?.buffer) zip.addFile('source.docx', source.buffer);
      const data = { version: context.version, tableRows: validateRows(template?.tables || [], payload.tableRows), quotes:quoteDrafts(payload.quotes), values, attachmentIds, companyId: String(payload.companyId || ''),
        selectedForms: payload.selectedForms, preserveNumbers: payload.preserveNumbers !== false, formDraft: payload.formDraft ?? null,
        template: template ? { file: template.file, name: template.name } : null,
        source: source ? { file: source.file, name: source.name, markdown: source.markdown } : null };
      zip.addFile('session.json', Buffer.from(JSON.stringify(data), 'utf8'));
      const buffer = zip.toBuffer();
      const queued = (sessionQueues.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
        if (context.version !== sourceVersion(key)) throw new Error('招标文件已变化，旧商务草稿未保存');
        await atomicSession(key, buffer);
        await fs.rm(preparedPath(key), { force: true });
      });
      sessionQueues.set(key, queued);
      return queued.then(() => true);
    },
    getPrepared(key) {
      return readPrepared(key, fs.readFile);
    },
    async getPreparedStatus(key) {
      return Boolean(await readPrepared(key, fs.stat));
    },
    async saveDraftWord({ content, prepareKey }, buildWord) {
      const version = prepareKey ? sourceVersion(prepareKey) : null;
      const expectedQueue = sessionQueues.get(prepareKey);
      const markdown = String(content || '').trim();
      if (!markdown || markdown.length > 300000) throw new Error('商务卷草稿为空或过长');
      const selection = prepareKey ? null : await dialog.showSaveDialog({
        title: '导出商务卷草稿',
        defaultPath: '商务卷草稿.docx',
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (!prepareKey && (selection.canceled || !selection.filePath)) return null;
      const document = neutralizeWordBuffer(await buildWord({
        documentScope: 'bid', exportMode: 'basic', project_name: '商务卷草稿',
        outline: [{ id: '', title: '商务卷', content: markdown }],
      }));
      if (prepareKey) {
        await savePrepared(prepareKey, document, version, expectedQueue);
        return 'prepared';
      }
      await fs.writeFile(selection.filePath, document);
      return selection.filePath;
    },
    async select(sender) {
      const context = sessionContexts.get(sender);
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'], filters: [{ name: 'Word 模板', extensions: ['docx'] }],
      });
      if (canceled || !filePaths[0]) return null;
      const file = filePaths[0];
      const buffer = await fs.readFile(file);
      checkContext(sender, context);
      return installTemplate(sender, file, buffer, path.basename(file));
    },
    async inspectTenderForms(sender, projectKey) {
      const context = sessionContexts.get(sender);
      if (projectKey && context && context.key !== projectKey) throw new Error('项目已变化，请重新进入生成设置');
      let projectFile;
      if (projectKey !== undefined) {
        const match = /^(technical-plan|existing-plan-expansion):([a-z0-9_-]{1,120})$/.exec(projectKey);
        if (!match) throw new Error('项目标识无效');
        projectFile = getTenderSource?.({ workflowKind: match[1], projectId: match[2] });
        if (!projectFile) {
          const source = getTenderParsedSource?.({ workflowKind: match[1], projectId: match[2] });
          if (!source?.markdown?.trim()) throw new Error('当前项目没有可提取的招标内容，请先导入招标文件');
          const candidates = listMarkdownBusinessForms(source.markdown);
          tenderSources.set(sender, { markdown: source.markdown, name: source.name || '项目招标文件' });
          return { name: neutralWordText(source.name || '项目招标文件'), sourceKind: 'reconstructed',
            candidates: candidates.map(({ id, title, tableCount, preview }) => ({ id, title: neutralWordText(title), tableCount, preview: neutralWordText(preview) })) };
        }
      }
      const { canceled, filePaths } = projectFile ? { canceled: false, filePaths: [projectFile] } : await dialog.showOpenDialog({
        title: '选择包含商务表单的招标文件', properties: ['openFile'],
        filters: [{ name: 'Word 招标文件', extensions: ['docx'] }],
      });
      if (canceled || !filePaths[0]) return null;
      const file = filePaths[0];
      const buffer = await fs.readFile(file);
      checkContext(sender, context);
      const candidates = listBusinessForms(buffer);
      const name = projectFile ? '当前项目主文件.docx' : path.basename(file);
      tenderSources.set(sender, { file, buffer, name });
      return { name: neutralWordText(name), sourceKind: 'original-word', candidates: candidates.map(({ id, title, tableCount, preview }) => ({
        id, title: neutralWordText(title), tableCount, preview: neutralWordText(preview),
      })) };
    },
    readTenderFormDraft(sender, ids) {
      const source = tenderSources.get(sender);
      if (source?.markdown === undefined) throw new Error('当前来源不需要重建整理稿');
      return extractMarkdownBusinessForms(source.markdown, ids);
    },
    async useTenderForms(sender, ids, editedMarkdown, preserveNumbers = true) {
      const context = sessionContexts.get(sender);
      const source = tenderSources.get(sender);
      if (!source) throw new Error('请先读取招标文件中的商务表单');
      let buffer;
      if (source.markdown !== undefined) {
        if (!buildWord) throw new Error('表单转换服务未初始化');
        let content = extractMarkdownBusinessForms(source.markdown, ids);
        if (editedMarkdown !== undefined) {
          if (typeof editedMarkdown !== 'string' || !editedMarkdown.trim() || editedMarkdown.length > 300000) throw new Error('整理稿须为非空文本，且不超过 30 万字符');
          content = editedMarkdown;
        }
        // Only turn explicit empty underline placeholders into editable fields.
        for (const label of [...recognizedLabels].sort((a, b) => b.length - a.length)) {
          const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          content = content.replace(new RegExp(`(${escaped}[ \t]*[：:][ \t]*)[_＿]{3,}`, 'g'), `$1{{${label}}}`);
        }
        buffer = await buildWord({ documentScope: 'bid', exportMode: 'basic', project_name: '商务表单整理稿',
          outline: [{ id: 'business-forms', title: '商务表单', content }] });
      } else buffer = extractBusinessForms(source.buffer, ids, preserveNumbers !== false);
      checkContext(sender, context);
      return installTemplate(sender, source.file, buffer, source.name.replace(/\.[^.]+$/, '') + (source.markdown !== undefined ? '-商务表单整理稿.docx' : '-商务原表.docx'));
    },
    async export(sender, values, attachments, prepareKey, tableRows = []) {
      const version = prepareKey ? sourceVersion(prepareKey) : null;
      const expectedQueue = sessionQueues.get(prepareKey);
      const context = sessionContexts.get(sender);
      if (prepareKey && context && (context.key !== prepareKey || context.version !== version)) {
        throw new Error('项目或招标文件已变化，请重新进入生成设置');
      }
      const template = templates.get(sender);
      if (!template) throw new Error('请先选择商务标模板');
      const filled = fillTemplate(template.buffer, values, tableRows, { paginate: true });
      const { canceled, filePath } = prepareKey ? {} : await dialog.showSaveDialog({
        defaultPath: neutralWordText(template.name).replace(/\.docx$/i, '') + '-商务标.docx',
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (!prepareKey && (canceled || !filePath)) return null;
      let appendix;
      let outputBuffer = filled.toBuffer();
      if (attachments) {
        const selection = {};
        for (const key of ['employeeIds', 'projectIds', 'certificateIds', 'imageIds']) {
          const ids = attachments[key];
          if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw new Error('附件选择无效');
          selection[key] = ids;
        }
        if (Object.values(selection).some((ids) => ids.length)) {
          if (filled.signed) throw signedWordError('追加资信附件');
          const library = getCredentialLibraryService?.();
          if (!library || typeof attachments.companyId !== 'string' || !attachments.companyId) throw new Error('请重新选择资信库企业');
          const snapshot = library.load(attachments.companyId);
          appendix = await buildAttachmentWord(snapshot, selection, (image) => library.readAttachmentImage(image));
          outputBuffer = appendAttachmentWord(outputBuffer, appendix);
        }
      }
      assertBusinessTemplateIntegrity(template.buffer, outputBuffer, {
        edits: filled.edits, appendix, extraRows: filled.extraRows, allowedCells: filled.allowedCells,
      });
      const document = neutralizeWordBuffer(outputBuffer);
      if (prepareKey) {
        checkContext(sender, context);
        await savePrepared(prepareKey, document, version, expectedQueue);
        return 'prepared';
      }
      const [source, output] = await Promise.all([template.file ? fs.realpath(template.file).catch(() => path.resolve(template.file)) : null, fs.realpath(filePath).catch(() => path.resolve(filePath))]);
      if (source) {
        const stat = file => fs.stat(file, { bigint: true }).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        const [from, to] = await Promise.all([stat(source), stat(output)]);
        if (source.toLowerCase() === output.toLowerCase() || (from && to && from.dev === to.dev && from.ino === to.ino)) {
          throw new Error('请选择其他位置，避免覆盖原模板');
        }
      }
      await fs.writeFile(filePath, document);
      return filePath;
    },
  };
}

module.exports = { createBusinessTemplateService, fillTemplate };
