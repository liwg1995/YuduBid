const { lotNumbers, detectBidSections, normalizeBidSections } = require('./bidSectionSelection.cjs');

const common = /通用|公共(?:条款|要求|补遗)|全项目|(?:所有|全部|各|全体)(?:标段|标包|分包|采购包|包件)/;
const notice = /澄清|答疑|修改通知|补遗|更正|变更公告/;
const ambiguous =
  /(?:除|其他|其余|不适用|以外|之外|至|[\d一二三四五六七八九十段包]\s*[~～—-])[^，。；]{0,12}(?:标段|标包|分包|采购包|包件)|(?:标段|标包|分包|采购包|包件)(?:以外|之外|除外|不适用)/;
const lotColumn = /^(?:适用|所属|对应)?(?:标段|分包|包号|标包|采购包|包件)(?:编号|号|名称)?$/;
const nameColumn =
  /^(?:评分项(?:名称|目)?|评分因素|评审项|要求名称|技术指标|设备名称|指标(?:名称)?|采购内容|参数(?:名称)?|名称|品名|项目|技术参数|条款名称)$/;
const serial = /^(?:顺序|序号|序|编号|项号|行号|No\.?)$/i;
const looksHeader =
  /^(?:序号|评分项|技术参数|评分标准|评分因素|分值|计量单位|单位|指标|参数名称|数量|规格型号|技术要求|适用标段|交付要求|验收标准|设备名称|采购内容|最低要求|建议值|参数值|品名|备注|要求)(?:[（(].+[）)])?$/;
const clean = (text) =>
  String(text ?? '')
    .replace(/\*\*|<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const stripNumber = (text) =>
  text
    .replace(/^(?:[•\-*]\s+|\d+(?:\.\d+)+\s+|(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[、.．)）](?!\d)\s*)/, '')
    .trim();

function scopeOf(text, dedicated = false) {
  const value = clean(text);
  if (!value) return null;
  if (ambiguous.test(value)) return { uncertain: true };
  const prefix = value.replace(
    /(?<![0-9一二三四五六七八九十])(标段|标包|分包|采购包|包件)\s*[:：]?\s*([0-9一二三四五六七八九十]+)/g,
    '$2$1',
  );
  let ids = /标段|包/.test(prefix) ? lotNumbers(prefix).map((number) => 'n' + number) : [];
  if (common.test(value) && !ids.length) return { ids: [] };
  if (dedicated && !ids.length) {
    ids = value
      .split(/[,，、；;]+/)
      .map((part) => {
        const t = part.trim();
        if (/^第?[\d零一二三四五六七八九十]+$/.test(t)) return 'n' + lotNumbers(t + '标段')[0];
        return 's' + t;
      })
      .filter((id) => id !== 's');
  }
  return ids.length ? { ids } : null;
}

function sectionInfo(section) {
  const rangeScope = scopeOf(section.title);
  return rangeScope?.ids?.length === 1 ? rangeScope.ids[0] : 's' + section.title;
}

function makeScope(file, lots) {
  const configured = scopeOf(file.scope, true);
  const inferred = scopeOf(file.fileName.replace(/\.[^.]+$/, ''));
  const register = (scope) => {
    for (const id of scope?.ids || []) {
      if (!lots.has(id)) lots.set(id, id.startsWith('n') ? '第' + id.slice(1) + '标段' : id.slice(1));
    }
    return scope;
  };
  // 项目里按名称手工指定的标段优先匹配原文标题。
  if (configured?.ids)
    configured.ids = configured.ids.map((id) =>
      id[0] === 's' ? [...lots].find(([, title]) => title === id.slice(1))?.[0] || id : id,
    );
  const outer = register(configured || inferred);
  return (detail, inner) => {
    const local = register(inner);
    const explicit = register(detail);
    const parts = [outer, local, explicit].filter(Boolean);
    const scopes = parts.filter((item) => item.ids?.length);
    let ids = scopes[0]?.ids || [];
    for (const item of scopes.slice(1)) ids = ids.filter((id) => item.ids.includes(id));
    const uncertain = parts.some((item) => item.uncertain) || (scopes.length > 0 && !ids.length);
    return { ids: uncertain ? configured?.ids || [] : ids, uncertain };
  };
}

function tableValues(cells, headers) {
  const fields = cells.filter((cell) => cell.value).map((cell) => ({ ...cell, label: clean(headers.get(cell.c)) }));
  const lot = fields.find((f) => lotColumn.test(f.label));
  const evidence = fields.filter((f) => !lotColumn.test(f.label) && !serial.test(f.label));
  const name =
    evidence.find((f) => nameColumn.test(f.label)) ||
    evidence.find((f) => !/^(\d+([.]\d+)?|[一二三四五六七八九十]+)$/.test(f.value)) ||
    evidence[0];
  const rest = evidence.filter((f) => f !== name);
  const unit = (f) => /^(?:计量)?单位$/.test(f.label);
  const severalValues = rest.filter((field) => !unit(field)).length > 1;
  const ordered = severalValues ? rest : [...rest.filter((f) => !unit(f)), ...rest.filter(unit)];
  const values = ordered
    .map((f, i) => {
      if (unit(f)) return f.value;
      const label = f.label && (/最低要求|建议值|最高|上限|下限/.test(f.label) || severalValues) ? f.label + ' ' : '';
      return (i ? '，' : '') + label + f.value;
    })
    .join('');
  return {
    scope: scopeOf(lot?.value, true),
    text: clean([name?.value, values].filter(Boolean).join('：')),
    label: rest.length ? name?.value : undefined,
    columns: evidence.map((f) => f.label).join(' '),
    dimensions:
      !severalValues && ordered.every((f) => unit(f) || /^(?:要求|技术要求|评分标准|参数值)$/.test(f.label))
        ? undefined
        : rest.map((f) => f.label || String(f.c)),
    details: fields.map((f) => [f.label, f.value].filter(Boolean).join('：')).join('　'),
  };
}

function parseWorkbook(sheets, add, scope) {
  const xlsx = require('xlsx');
  for (const sheet of sheets) {
    const rows = new Map();
    for (const cell of sheet.cells) {
      if (!rows.has(cell.r)) rows.set(cell.r, []);
      rows.get(cell.r).push(cell);
    }
    const ranges = sheet.merges
      .map((ref) => ({ ref, ...xlsx.utils.decode_range(ref) }))
      .sort((a, b) => a.s.r - b.s.r);
    let active = [],
      offset = 0;
    const headers = new Map();
    const sheetScope = scopeOf(sheet.name);
    let headerId,
      headerLines = [],
      headerMerges = [],
      previousHeader = false;
    for (const [r, cells] of rows) {
      while (offset < ranges.length && ranges[offset].s.r <= r) active.push(ranges[offset++]);
      active = active.filter((range) => range.e.r >= r);
      const merged = active.map((range) => range.ref);
      const raw = cells.map((c) => c.address + ' ' + c.value).join('　');
      const headerCells = cells.filter(
        (c) =>
          lotColumn.test(c.value) || serial.test(c.value) || nameColumn.test(c.value) || looksHeader.test(c.value),
      );
      const header =
        headerCells.length >= (headers.size && !previousHeader && cells.length > 1 ? 2 : 1) &&
        cells.every((c) => c.value.length < 30 && !/[\d≥≤]/.test(c.value)) &&
        (cells.length > 1 || active.some((range) => range.e.c > range.s.c));
      if (header) {
        if (!previousHeader) {
          headerId = r;
          headers.clear();
          headerLines = [];
          headerMerges = [];
        }
        previousHeader = true;
        headerLines.push(raw);
        headerMerges.push(...merged);
        for (const cell of cells) {
          const end = active.find((range) => range.s.r === r && range.s.c === cell.c)?.e.c ?? cell.c;
          for (let col = cell.c; col <= Math.min(end, 16383); col++) headers.set(col, cell.value);
        }
        continue;
      }
      previousHeader = false;
      const effective = [...cells];
      for (const range of active) {
        if (range.s.r === r || effective.some((c) => c.c === range.s.c)) continue;
        const anchor = rows.get(range.s.r)?.find((c) => c.c === range.s.c);
        if (anchor) effective.push(anchor);
      }
      effective.sort((a, b) => a.c - b.c);
      const row = tableValues(effective, headers);
      if (!row.text) continue;
      const addresses = cells.map((c) => c.address);
      const width = Math.max(...headers.keys(), effective.at(-1).c) + 1;
      add({
        ...row,
        table:
          headerLines.length && width <= 64
            ? {
                id: JSON.stringify([sheet.name, headerId]),
                order: r,
                columns: Array.from({ length: width }, (_, i) => headers.get(i) || ''),
                values: Array.from({ length: width }, (_, i) => effective.find((cell) => cell.c === i)?.value || ''),
              }
            : undefined,
        quote: raw,
        heading: sheet.name,
        scope: scope(row.scope || scopeOf(row.text), sheetScope),
        location:
          sheet.name + ' · ' + (addresses.length === 1 ? addresses[0] : addresses[0] + ':' + addresses.at(-1)),
        excel: {
          sheet: sheet.name,
          row: r + 1,
          addresses,
          headers: headerLines,
          merges: [...new Set([...headerMerges, ...merged])],
          inherited: effective.filter((c) => c.r !== r).map((c) => c.address + ' ' + c.value),
        },
      });
    }
  }
}

function markdownRows(markdown) {
  // HTML 表格在 Markdown 中可能只有一行。记录解析文本起始行和表内行号，不伪造页码。
  const rows = [];
  let line = 1,
    last = 0;
  for (const match of markdown.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const before = markdown.slice(last, match.index).split('\n');
    before.forEach((raw, i) => {
      if (raw.trim()) rows.push({ raw, line: line + i });
    });
    line += before.length - 1;
    const $ = require('cheerio').load(match[0], { sourceCodeLocationInfo: true });
    $('tr').each((i, tr) => {
      const cells = $(tr)
        .children('th,td')
        .toArray()
        .map((el) => clean($(el).text()));
      rows.push({
        line: line + (tr.sourceCodeLocation?.startLine || 1) - 1,
        raw: cells.join(' | '),
        cells,
        tableRow: i + 1,
      });
    });
    line += match[0].split('\n').length - 1;
    last = match.index + match[0].length;
  }
  markdown
    .slice(last)
    .split('\n')
    .forEach((raw, i) => rows.push({ raw, line: line + i }));
  return rows;
}

function parseDocument(markdown, sections, add, scope, lots, confirmed) {
  const rows = markdownRows(markdown);
  let titles = [],
    tableId = 0,
    scopes = [],
    headingScope = null,
    header = new Map(),
    headerText = '',
    inTable = false;
  const ranges = sections.flatMap((section) =>
    section.includeRanges.map((range) => ({ ...range, id: sectionInfo(section) })),
  );
  for (const [index, row] of rows.entries()) {
    const { line, raw, tableRow } = row;
    const text = clean(raw);
    if (!text) {
      inTable = false;
      continue;
    }
    const table =
      row.cells ||
      (text.includes('|')
        ? text
            .replace(/^\||\|$/g, '')
            .split('|')
            .map(clean)
        : null);
    const heading = text.match(/^(#{1,6})\s*(.*)$/);
    const named = scopeOf(text);
    const lotHeading =
      named &&
      text.length < 60 &&
      /^(?:第?[\d一二三四五六七八九十]+(?:[、和及与]第?[\d一二三四五六七八九十]+)*(?:标段|标包|采购包|分包|包件|包)|(?:标段|标包|采购包|分包|包件)\s*[\d一二三四五六七八九十]+)\s*(?:技术要求|技术参数|评分标准|补遗|澄清|更正|交付要求|验收标准)?[：:]?$/.test(
        text,
      );
    if (
      !table &&
      (heading ||
        lotHeading ||
        /^(?:(?:通用|公共)(?:要求|条款|补遗)|技术要求|技术参数|评分标准|验收标准|交付要求|编制要求|补遗通知)[：:]?$/.test(
          text,
        ))
    ) {
      const level = heading?.[1].length || 1;
      const title = heading?.[2] || text;
      titles = titles.slice(0, level - 1);
      titles[level - 1] = title;
      const found = named || (lots.has('s' + title) ? { ids: ['s' + title] } : null);
      if (heading || found) {
        scopes = scopes.slice(0, level - 1);
        headingScope = found || scopes.at(-1) || null;
        scopes[level - 1] = headingScope;
      }
      inTable = false;
      // 标题本身含有约束时也保留。
      if (!/[≥≤<>]|[0-9]\s*(?:天|日|分|月|年|台|套|小时)|必须|不得/.test(title)) continue;
    }
    const path = titles.filter(Boolean).join(' / ');
    const matches = ranges.filter((r) => r.startLine <= line && line <= r.endLine);
    const rangeScope = matches.length ? { ids: [...new Set(matches.map((r) => r.id))] } : null;
    let values;
    if (table) {
      if (/^[|:\s-]+$/.test(text)) continue;
      if (!inTable || tableRow === 1) {
        tableId++;
        inTable = true;
        header = new Map();
        headerText = '';
        if (
          /^[\s|:-]*-[\s|:-]*\|[\s|:-]*$/.test(rows[index + 1]?.raw || '') ||
          (table.some((v) => looksHeader.test(v) || lotColumn.test(v)) && !/\d|[≥≤]/.test(text))
        ) {
          table.forEach((label, c) => header.set(c, label));
          headerText = text;
          continue;
        }
      }
      values = tableValues(
        table.map((value, c) => ({ value, c })),
        header,
      );
      if (header.size)
        values.table = { id: String(tableId), order: index, columns: [...header.values()], values: table };
    } else inTable = false;
    if (/^[\s=*_#-]+$/.test(text)) continue;
    if (
      /^(?:本[^，。；]{0,10})?(?:适用范围[：:]|仅适用于|适用于|针对)/.test(text) &&
      named &&
      text.length < 45 &&
      !/[，。；]/.test(text)
    ) {
      headingScope = named;
      continue;
    }
    // 明确的通用条款和补遗不归入上一个标段的连续行号范围。
    const inner =
      confirmed && rangeScope && headingScope?.ids?.length !== 0 && !notice.test(path)
        ? rangeScope
        : headingScope || rangeScope;
    const direct = values?.scope || named;
    if (
      !values?.scope &&
      direct?.ids?.length > 1 &&
      /(?:标段|标包|采购包|分包|包件).+(?:标段|标包|采购包|分包|包件)/.test(text)
    )
      direct.uncertain = true;
    const loc = '第 ' + line + ' 行' + (tableRow ? ' · 表内第 ' + tableRow + ' 行' : '');
    const content = values?.text || stripNumber(text.replace(/^#+\s*/, ''));
    if (!content) continue;
    add({
      ...values,
      text: content,
      quote: raw.trim(),
      location: loc,
      line,
      heading: path,
      headers: table ? headerText : undefined,
      scope: scope(direct, inner),
    });
  }
}

function collectRows(files, savedSections) {
  const lots = new Map(),
    rows = [];
  const sections = normalizeBidSections(savedSections, files[0].markdown);
  const primarySections = sections.length ? sections : detectBidSections(files[0].markdown);
  for (const item of primarySections) lots.set(sectionInfo(item), item.title);
  for (const [i, file] of files.entries()) {
    const scope = makeScope(file, lots);
    const add = (row) =>
      rows.push({
        ...row,
        fileId: file.id,
        category: file.category,
        notice:
          notice.test([file.category, file.fileName, row.heading].join(' ')) ||
          /^(?:通用|公共)?(?:补遗|更正|答疑|澄清)(?:通知)?[：:]/.test(row.text),
      });
    if (file.sheets) parseWorkbook(file.sheets, add, scope);
    else
      parseDocument(
        file.markdown,
        i === 0 ? primarySections : detectBidSections(file.markdown),
        add,
        scope,
        lots,
        i === 0 && sections.length > 0,
      );
  }
  if (!lots.size) lots.set('all', '全部要求');
  return { lots, rows, primarySections };
}
module.exports = { collectRows, sectionInfo };
