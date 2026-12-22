const fs = require('node:fs/promises');
const path = require('node:path').posix;
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const XLSX = require('xlsx');

const MB = 1024 * 1024;
const maxBytes = 64 * MB;
const maxExpandedBytes = 128 * MB;
const maxCells = 500000;
const maxTextLength = 16 * MB;

function inspectWorkbook(bytes) {
  // 不让通用表格解析器将改了后缀的任意文本当作 CSV 读入。
  if (bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') return null;
  if (bytes.subarray(0, 4).toString('hex') !== '504b0304') {
    throw new Error('文件不是有效的 Excel 工作簿，请在 Excel 或 WPS 中另存为 .xlsx 后重试');
  }
  let zip;
  try {
    zip = new AdmZip(bytes);
    if (!zip.getEntry('xl/workbook.xml')) throw new Error();
  } catch {
    throw new Error('Excel 工作簿结构不完整，请重新保存后再试');
  }
  let expanded = 0;
  for (const entry of zip.getEntries()) {
    expanded += entry.header.size;
    if (expanded > maxExpandedBytes) throw new Error('Excel 工作簿解压后超过 128 MB，请拆分后添加');
  }
  return zip;
}

// 只沿工作簿内部的关系查找原图。不打开外链，也不将工作表里的文本当作 Markdown 图片。
function relatedParts(zip, part, kind) {
  const dir = path.dirname(part);
  const rels = zip.getEntry(path.join(dir, '_rels', path.basename(part) + '.rels'));
  const targets = new Map();
  if (!rels) return targets;
  const $ = cheerio.load(zip.readAsText(rels), { xmlMode: true });
  $('Relationship').each((_, el) => {
    const { Id, Target, Type, TargetMode } = el.attribs;
    if (!Target || !Type?.endsWith('/' + kind) || TargetMode === 'External') return;
    const target = path.resolve('/', dir, Target).slice(1);
    if (target.startsWith('xl/') && zip.getEntry(target)) targets.set(Id, target);
  });
  return targets;
}

function sheetImages(zip, part) {
  const hashes = new Set();
  for (const drawing of relatedParts(zip, part, 'drawing').values()) {
    const images = relatedParts(zip, drawing, 'image');
    if (!images.size) continue;
    const $ = cheerio.load(zip.readAsText(drawing), { xmlMode: true });
    const embedded = new Set($('[r\\:embed]').toArray().map(el => el.attribs['r:embed']));
    for (const [id, image] of images) {
      if (!image.startsWith('xl/media/') || !embedded.has(id)) continue;
      hashes.add(crypto.createHash('sha256').update(zip.readFile(image)).digest('hex'));
    }
  }
  return [...hashes];
}

// 用实际坐标保存稀疏工作表。文本预览保留普通空列，极远的格式残留不展开成巨型矩阵。
function sheetText(cells) {
  let row = -1, col = -1;
  const parts = [];
  for (const { address, value, r, c } of cells) {
    if (r !== row) {
      if (row !== -1) parts.push('\n');
      row = r;
      col = -1;
    }
    const gap = c - col - 1;
    if (col !== -1) parts.push('\t');
    parts.push(gap > 64 ? '[' + address + '] ' : '\t'.repeat(gap), value.replace(/[\t\r\n]+/g, ' '));
    col = c;
  }
  return parts.join('');
}

// 只将同一格、紧邻栏名的值作为该字段的证据。合并格从右边界或下边界继续。
function sheetFields(sheet, parseLabel) {
  const cells = new Map(sheet.cells.map(cell => [cell.address, cell]));
  const ranges = new Map(sheet.merges.map(range => [range.split(':')[0], XLSX.utils.decode_range(range).e]));
  const fields = new Map();
  for (const { address, value } of sheet.cells) {
    const match = parseLabel(value);
    if (!match) continue;
    const [, key, inline] = match;
    const candidates = fields.get(key) || [];
    fields.set(key, candidates);
    if (inline || key.endsWith('日期')) {
      candidates.push({ address, value: inline });
      continue;
    }
    const start = XLSX.utils.decode_cell(address);
    const end = ranges.get(address) || start;
    const right = cells.get(XLSX.utils.encode_cell({ r: start.r, c: end.c + 1 }));
    const below = cells.get(XLSX.utils.encode_cell({ r: end.r + 1, c: start.c }));
    const adjacent = right && !parseLabel(right.value) ? right : below;
    if (adjacent && !parseLabel(adjacent.value)) candidates.push(adjacent);
  }
  return fields;
}

async function readTenderWorkbook(filePath, {expectedHash} = {}) {
  if ((await fs.stat(filePath)).size > maxBytes) throw new Error('Excel 工作簿超过 64 MB，请拆分后添加');
  const bytes = await fs.readFile(filePath);
  if (expectedHash && crypto.createHash('sha256').update(bytes).digest('hex') !== expectedHash)
    throw Error('表格原件与导入版本不一致，请从快照恢复。');
  const zip = inspectWorkbook(bytes);
  let book;
  try {
    // 保留编号前导零、日期和百分比等显示格式。仅读取公式缓存值，不计算公式。
    book = XLSX.read(bytes, { type: 'buffer', cellFormula: false, cellHTML: false, cellText: true, dense: false });
  } catch (error) {
    if (/password|encrypt|protect/i.test(error.message)) throw new Error('Excel 文件已加密，请先另存为无密码的工作簿');
    throw new Error('Excel 工作簿读取失败，请检查文件是否损坏或加密，再另存为 .xlsx');
  }

  const sheets = [];
  const parts = zip && relatedParts(zip, 'xl/workbook.xml', 'worksheet');
  let count = 0;
  let length = 0;
  for (const [index, name] of book.SheetNames.entries()) {
    const info = book.Workbook?.Sheets?.[index];
    if (info?.Hidden) continue;
    const sheet = book.Sheets[name];
    if (!sheet || ['chart', 'macro', 'dialog'].includes(sheet['!type'])) continue;
    const cells = [];
    // 按实际单元格读取，避免 Excel 残留格式将遍历范围扩展到整张空表。
    for (const key of Object.keys(sheet)) {
      if (key.startsWith('!')) continue;
      const cell = sheet[key];
      if (cell?.v == null || cell.t === 'e' || cell.t === 'z') continue;
      const value = String(cell.w ?? cell.v).trim();
      if (!value) continue;
      length += value.length;
      if (++count > maxCells || length > maxTextLength) throw new Error('Excel 工作表内容过多，请按工作表拆分后添加');
      cells.push({ address: key, value, ...XLSX.utils.decode_cell(key) });
    }
    const part = parts?.get(info?.id);
    const imageHashes = part ? sheetImages(zip, part) : [];
    if (cells.length || imageHashes.length) {
      const merges = (sheet['!merges'] || []).map(range => XLSX.utils.encode_range(range));
      cells.sort((a, b) => a.r - b.r || a.c - b.c);
      sheets.push({ name, cells, merges, text: sheetText(cells), imageHashes });
    }
  }
  if (!sheets.length) throw new Error('Excel 可见工作表中没有可读取的内容，请检查工作表和公式结果');
  return sheets;
}

module.exports = { readTenderWorkbook, sheetFields };
