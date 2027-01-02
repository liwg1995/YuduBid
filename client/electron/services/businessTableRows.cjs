const { createHash } = require('node:crypto');
const { validateRows } = require('../../src/shared/utils/businessTable.mjs');
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML = 'http://www.w3.org/XML/1998/namespace';
const children = (node, name) => Array.from(node.childNodes).filter(child => child.namespaceURI === WORD && child.localName === name);
const descendants = (node, name) => Array.from(node.getElementsByTagNameNS(WORD, name));
const text = node => descendants(node, 't').map(t => t.textContent).join('').trim();
const compact = value => value.replace(/\s/g, '').replace(/[(（]人民币元[)）]|[(（]元[)）]$/g, '');
const signature = /签字|签名|签章|盖章|公章|印章|签署|印鉴|手签|用印/;
const labels = {
  employee: { name: ['姓名', '人员姓名', '人员名称'], position: ['岗位', '职务', '拟任岗位', '拟担任职务', '拟任职务'], professionalTitle: ['职称', '专业职称'], major: ['专业', '所学专业'], education: ['学历', '最高学历'], school: ['毕业院校', '毕业学校'] },
  project: { projectName: ['项目名称', '工程名称', '业绩名称', '合同名称'], customerName: ['客户名称', '客户', '采购人', '业主', '业主单位', '建设单位', '发包人', '采购单位'], projectNumber: ['项目编号'], projectManager: ['项目经理', '项目负责人'], startDate: ['开始日期', '开始时间', '开工日期'], endDate: ['结束日期', '结束时间', '竣工日期'], projectStatus: ['项目状态'], contractAmount: ['合同金额', '合同价'] },
  certificate: { name: ['证书名称', '资质名称'], number: ['证书编号', '证书号码', '资质编号'], validFrom: ['生效日期'], validTo: ['有效期至', '到期日期'] },
  equipment: { label: ['设备名称', '仪器名称', '机械名称', '材料名称'], model: ['规格', '规格型号', '型号'], quantity: ['数量', '台数'] },
  quote: { label: ['名称', '品名', '项目名称', '分项名称', '货物名称', '设备名称', '产品名称', '服务名称'], quantity: ['数量', '工程量'], unitPrice: ['单价', '含税单价', '不含税单价', '未税单价'], amount: ['合价', '小计', '金额', '总价', '含税合价', '不含税合价'] },
};

function classify(titles) {
  for (const kind of ['quote', 'employee', 'project', 'certificate', 'equipment']) {
    const keys = titles.map(title => Object.entries(labels[kind]).find(([, names]) => names.includes(title))?.[0]);
    const id = { quote: 'quantity', employee: 'name', project: 'projectName', certificate: 'name', equipment: 'label' }[kind];
    if (kind === 'quote' ? ['quantity', 'unitPrice', 'amount'].every(k => keys.includes(k))
      : keys.includes(id) && keys.filter(Boolean).length >= 2) return { kind, keys };
  }
}

// 只复制普通单段明细。含域、脚注、嵌套表、自动列表或修订的行不能安全克隆。
function plainRow(row) {
  const simple = (node, names) => Array.from(node.childNodes).every(child =>
    child.nodeType === 3 ? !child.nodeValue.trim() : child.namespaceURI === WORD && names.includes(child.localName));
  return simple(row, ['trPr', 'tc']) && !['numPr', 'gridBefore', 'gridAfter', 'tblHeader', 'ins', 'del', 'tcPrChange', 'trPrChange', 'pPrChange'].some(name => descendants(row, name).length)
    && children(row, 'tc').every(cell => {
      const paragraphs = children(cell, 'p');
      return paragraphs.length === 1 && simple(cell, ['tcPr', 'p']) && simple(paragraphs[0], ['pPr', 'r', 'proofErr'])
        && children(paragraphs[0], 'r').every(run => simple(run, ['rPr', 't']));
    });
}

function inspectTable(table, number, fingerprint) {
  const rows = children(table, 'tr');
  const header = rows.slice(0, 3).findIndex(row => classify(children(row, 'tc').map(c => compact(text(c)))));
  if (header < 0) return;
  const headings = children(rows[header], 'tc').map(text);
  const titles = headings.map(compact);
  const { kind, keys } = classify(titles);
  const info = { table: number, id: fingerprint + '-' + number, kind, start: header + 2, capacity: 0, columns: [] };
  const skip = reason => ({ info: { ...info, reason } });
  if (header !== 0 || table.parentNode?.localName !== 'body' ||
      ['tbl', 'hMerge', 'vMerge', 'gridSpan', 'sdt', 'fldSimple', 'fldChar', 'instrText'].some(name => descendants(table, name).length) ||
      rows.length !== descendants(table, 'tr').length) return skip('存在合并、嵌套、域或多层表头，请在 Word 中核对。');
  if (titles.length > 40 || titles.some(t => !t || t.length > 60 || signature.test(t) || /标段|标包|包号|合同包|采购包|包件|包名称|包编号|包组|分包|^包$/.test(t))
      || new Set(titles).size !== titles.length || new Set(keys.filter(Boolean)).size !== keys.filter(Boolean).length) {
    return skip('表头含分包、签署或含义不明确的列，请人工填写。');
  }
  if (kind !== 'quote' && titles.some(t => /单价|合价|总价/.test(t))) {
    return skip('报价列或金额单位不明确，请核对数量、单价和合价。');
  }
  if (kind === 'quote') {
    if (titles.some((title, i) => !keys[i] && /单价|合价|金额|总价|小计|工程量|数量/.test(title))) {
      return skip('存在额外的金额或数量列，请核对单位和计税口径。');
    }
    const bases = new Set(titles.map(t => /不含税|未税/.test(t) ? '不含税' : /含税/.test(t) ? '含税' : '').filter(Boolean));
    if (bases.size > 1) return skip('表头含多个计税口径，请逐项核对。');
    info.basis = [...bases][0];
  }
  const serial = titles[0] === '序号' || titles[0] === '序';
  const body = [];
  let fixedUnit;
  const unit = titles.indexOf('单位');
  const width = titles.length;
  let footer = false;
  for (const row of rows.slice(1)) {
    const values = children(row, 'tc').map(text);
    if (values.some(value => /^(?:合计|总计|小计|备注|说明|注[：:])/.test(value) || signature.test(compact(value)))) {
      footer = true;
      continue;
    }
    if (footer) return skip('合计或签署行之后仍有其他内容，请人工核对。');
    if (values.length !== width || !plainRow(row)) return skip('明细行含复杂内容或行列不齐，请在 Word 中核对。');
    for (const [i, value] of values.entries()) {
      if (serial && !i && /^\d+$/.test(value)) {
        if (String(body.length + 1) !== value) return skip('原表序号不连续，请保留并人工核对。');
        continue;
      }
      if (i === unit && /^(台|套|项|人|份|个|件|组|批|本|次|辆|米|吨|小时|天)$/.test(value)) {
        if (body.length && fixedUnit !== value) return skip('原表各行的单位不同，请人工核对。');
        fixedUnit = value;
        continue;
      }
      if (i === unit && fixedUnit) return skip('原表各行的单位不同，请人工核对。');
      if (/^[\s_＿]*$/.test(value)) continue;
      const marker = /^\{\{([^{}]+)\}\}$/.exec(value);
      if (marker && (compact(marker[1]) === titles[i] || labels[kind][keys[i]]?.includes(compact(marker[1])))) continue;
      return skip('原表已有固定数据或特殊标记，已保留原文，请逐项核对。');
    }
    body.push(row);
  }
  if (!body.length) return skip('未找到可复制的空白明细行，请人工填写。');
  info.capacity = body.length;
  info.footerRows = rows.length - 1 - body.length;
  info.fixedUnit = fixedUnit;
  info.columns = headings.flatMap((label, i) => (serial && !i) || (fixedUnit && unit === i) ? [] :
    [{ label, index: i, key: keys[i] }]);
  return { info, body, serial };
}

function inspectBusinessTables(doc, buffer) {
  const fingerprint = createHash('sha256').update(buffer).digest('hex');
  return descendants(doc, 'tbl').map((table, i) => inspectTable(table, i + 1, fingerprint)).filter(Boolean);
}

function setCell(cell, value) {
  const p = children(cell, 'p')[0];
  const create = name => cell.ownerDocument.createElementNS(WORD, (cell.prefix ? cell.prefix + ':' : '') + name);
  const run = children(p, 'r')[0] || p.appendChild(create('r'));
  const nodes = descendants(p, 't');
  const target = nodes[0] || run.appendChild(create('t'));
  for (const node of nodes.slice(1)) node.textContent = '';
  target.setAttributeNS(XML, 'xml:space', 'preserve');
  target.textContent = value;
}

// 先按原始位置填普通字段，再写入清单，避免新增行导致后续表格的分项编号变化。
function planBusinessRows(plans, batches) {
  const managed = new Set();
  const selected = validateRows(plans.map(plan => plan.info), batches).map(batch => {
    const plan = plans.find(p => p.info.id === batch.id);
    for (const row of plan.body) for (const p of descendants(row, 'p')) managed.add(p);
    return { ...plan, rows: batch.rows };
  });
  function apply() {
    const extraRows = [], allowedCells = [];
    for (const { info, body, serial, rows } of selected) {
      const original = body.at(-1);
      const next = original.nextSibling;
      const count = rows.length - body.length;
      if (count > 0) extraRows.push({ table: info.table, afterRow: info.start + body.length - 1, count });
      for (let i = 0; i < count; i++) {
        const clone = original.cloneNode(true);
        for (const p of descendants(clone, 'p')) {
          for (const attr of Array.from(p.attributes)) if (['paraId', 'textId'].includes(attr.localName)) p.removeAttributeNode(attr);
        }
        original.parentNode.insertBefore(clone, next);
        body.push(clone);
      }
      body.forEach((row, i) => {
        const cells = children(row, 'tc');
        const write = (index, value) => {
          if (value === undefined && !text(cells[index]).includes('{{')) return;
          const content = value ?? '';
          if (text(cells[index]) === content) return;
          setCell(cells[index], content);
          allowedCells.push({ table: info.table, row: info.start + i, column: index + 1, value: content });
        };
        if (serial) write(0, rows[i] ? String(i + 1) : undefined);
        info.columns.forEach(({ index }, column) => write(index, rows[i]?.[column]));
      });
    }
    return { extraRows, allowedCells };
  }
  return { managed, apply };
}

module.exports = { inspectBusinessTables, validateRows, planBusinessRows };
