const { createHash } = require('node:crypto');
const { collectRows, sectionInfo } = require('./tenderRequirementRows.cjs');
const categories = ['技术评分', '强制参数', '技术要求', '交付验收', '编制格式', '其他条款'];
const hash = (value, replacer) => createHash('sha256').update(JSON.stringify(value, replacer), 'utf8').digest('hex');
const norm = (value) =>
  value
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[。；;]+$/, '');
const delivery =
  /交付(?:期限|时间|地点|期|周期)|供货(?:期|时间|地点)|交货(?:期限|时间|地点|期)|质保(?:期限|期)|服务期限|工期|验收(?:标准|要求|时间|方式)|履约期限|实施周期/;
const format =
  /编制(?:要求|格式)|投标文件格式|装订|页边距|纸张|字号|字体|页码|封面|盖章|签章|正本|副本|行距|排版|暗标/;
const score =
  /评分|评审因素|分值|(?:得|加|扣|满分|最高|最多|计)\s*\d+(?:\.\d+)?\s*分(?!钟)|[\d.]+\s*分(?:[，。、；)]|$)/;
const required = /★|必须|务必|强制|不得|实质性|否决投标|无效投标|废标|须(?!知)/;
const technical =
  /技术|指标|参数|规格|功能|性能|设备|配置|采购|数量|并发|吞吐|带宽|内存|容量|响应时间|可用性|[≥≤<>]|支持|不低于|不少于/;
function classify(row, text) {
  const local = (text + ' ' + (row.columns || '')).trim();
  const topic = row.heading + ' ' + row.category;
  if (score.test(local) || (score.test(topic) && !delivery.test(text))) return '技术评分';
  if (format.test(local)) return '编制格式';
  if (delivery.test(local) || /交付|交货|服务期|质保|验收|售后/.test(local)) return '交付验收';
  if (required.test(local)) return '强制参数';
  if (format.test(topic)) return '编制格式';
  if (/交付|验收/.test(topic)) return '交付验收';
  if (technical.test(local + ' ' + topic)) return '技术要求';
  return '其他条款';
}

function bare(value) {
  return value
    .trim()
    .replace(/^[“「『"‘]|[”」』"’。；;]+$/g, '')
    .trim();
}
function subject(text) {
  const start = text.slice(0, 128);
  const colon = start.search(/[：:]/);
  if (colon > 0 && colon <= 60) return start.slice(0, colon);
  const end = start.search(
    /(?:不得|不应|不低于|不少于|不大于|不高于|最多|高于|至少|必须|应当|应为|应在|应支持|应具备|应达到|须为|≥|≤|>=?|<=?|=|为(?=\d)|\d+(?:\.\d+)?(?:天|日|月|年|分|小时|台|个|套|GB|TB|%))/i,
  );
  if (end < 0) return text;
  const label = start.slice(0, end).trim();
  return label.length >= 2 && label.length <= 60 ? label : text;
}
function normalizeItem(row) {
  let text = row.text.replace(
    /^(?:(?:通用|公共)?(?:补遗|更正|答疑|澄清)(?:通知)?|第?[一二三四五六七八九十\d]+(?:[、和及与]第?[一二三四五六七八九十\d]+)*(?:标段|标包|分包|采购包|包件))\s*[:：]\s*/,
    '',
  );
  const edit =
    row.notice && text.match(/^(.+?)(?:现)?(?:调整为|修改为|更改为|变更为|更正为|改为|修订为|替换为)[：:]?\s*(.+)$/);
  let oldText,
    label = row.label,
    amendment = false;
  if (edit) {
    amendment = true;
    const before = bare(edit[1].replace(/^(?:将\s*)?(?:原文|原条款|原)?\s*[:：]?/, '').replace(/[，,：:\s]+$/, ''));
    const pair = before.match(/^(.+?)(?:[：:]?\s*(?:由(?!器)|从|原为|原值为)|[：:])\s*(.+)$/);
    label = bare(pair?.[1] || subject(before));
    oldText = bare(pair?.[2] || before.slice(label.length)).replace(/^为/, '');
    const after = bare(edit[2]);
    text = after.startsWith(label) ? after : label + '：' + after;
  }
  label = bare(label || subject(text)).replace(/^(?:[★※*]\s*)+/, '') || text;
  const category = classify(row, text);
  const key = norm(label);
  // 条款名称一样、条件或数值不一样时作为候选冲突，不以文件顺序决定采用项。
  const family = category === '技术评分' ? '评分' : category === '编制格式' ? '格式' : '要求';
  const value = norm(text).replace(/^[★※*]+/, '');
  const suffix = value.startsWith(key) ? value.slice(key.length).replace(/^[:为]/, '') : value;
  const condition = category === '强制参数' || /★/.test(text);
  return {
    label,
    category,
    key: [family, key],
    value: suffix,
    identity: [suffix, condition, row.dimensions],
    text,
    amendment,
    oldText: norm(oldText || ''),
  };
}

function groupRows(rows, lot) {
  const groups = new Map();
  for (const row of rows) {
    if (row.scope.ids.length && !row.scope.ids.includes(lot)) continue;
    const item = normalizeItem(row);
    const id = hash([lot, item.key]);
    if (!groups.has(id))
      groups.set(id, {
        id,
        title: item.label,
        category: item.category,
        options: new Map(),
        uncertain: false,
        edits: new Map(),
      });
    const group = groups.get(id);
    if (item.category === '强制参数') group.category = item.category;
    const optionId = hash([id, item.identity]);
    if (!group.options.has(optionId))
      group.options.set(optionId, { id: optionId, text: item.text, value: item.value, sources: [], base: false });
    const option = group.options.get(optionId);
    const { fileId, quote, heading, location, line, headers, excel, details } = row;
    option.sources.push({
      table: row.table,
      fileId,
      quote,
      heading,
      location,
      line,
      headers,
      excel,
      details,
      amendment: item.amendment,
      scope: row.scope.uncertain ? '范围待核对' : row.scope.ids.length ? '指定标段' : '通用',
    });
    group.uncertain ||= row.scope.uncertain;
    if (item.amendment) group.edits.set(JSON.stringify([optionId, item.oldText]), { optionId, old: item.oldText });
    else option.base = true;
  }
  return [...groups.values()]
    .map(({ options, edits, uncertain, ...group }) => {
      const values = [...options.values()];
      let status = uncertain ? 'scope' : values.length > 1 ? 'conflict' : 'single';
      let recommended = '';
      if (edits.size && !uncertain) {
        const changes = [...edits.values()];
        const valid = changes.every((change) => {
          const prior = values.filter((v) => v.id !== change.optionId && (!change.old || v.value === change.old));
          return prior.length === 1 && prior[0].base;
        });
        // 只有更正对象唯一且没有其他竞争版本时才建议采用，旧条款仍可查阅和选回。
        if (valid && values.length === 2 && changes.every((c) => c.optionId === changes[0].optionId)) {
          status = 'amended';
          recommended = changes[0].optionId;
        } else status = 'conflict';
      }
      return { ...group, status, recommended, options: values.map(({ base, value, ...option }) => option) };
    })
    .sort((a, b) => rank(a) - rank(b));
}
function rank(group) {
  return { conflict: 0, scope: 1, amended: 2, single: 3 }[group.status];
}
function analyze(files, sections, selected, requested, primary) {
  const { lots, rows, primarySections } = collectRows(files, sections);
  const current = primarySections.find((section) => section.id === selected);
  const lot = requested || (current && sectionInfo(current)) || lots.keys().next().value;
  if (!lots.has(lot)) throw Error('标段已变化，请重新打开核对窗口。');
  const groups = groupRows(rows, lot);
  // 仅用于切换预览。主文件原先覆盖整个项目时，被排除的其他标段也可能影响旧稿。
  if (primary) {
    const file = files[0];
    for (const row of rows) {
      if (
        row.fileId !== file.id ||
        (current && row.scope.ids.length && !row.scope.ids.includes(sectionInfo(current)))
      )
        continue;
      const item = normalizeItem(row);
      primary.push({
        title: item.label,
        category: item.category,
        text: item.text,
        sources: [{ heading: row.heading, ...(row.scope.uncertain && { scope: '范围待核对' }) }],
        citations: [file.fileName + ' v' + file.version + ' · ' + row.location],
      });
    }
  }
  return {
    categories,
    selectedLot: current ? sectionInfo(current) : undefined,
    lots: [...lots].map(([id, title]) => ({ id, title })),
    lot,
    groups,
    files: files.map(({ id, fileName, version, scope, category }) => ({ id, fileName, version, scope, category })),
  };
}

function validateDecisions(report, input) {
  if (!Array.isArray(input) || !report.groups.length) throw Error('没有可确认的要求。');
  const choices = new Map(input.map((row) => [row?.id, row]));
  if (choices.size !== input.length) throw Error('条款选择重复。');
  const decisions = [];
  for (const group of report.groups) {
    const row = choices.get(group.id);
    if (!row) {
      if (['scope', 'conflict'].includes(group.status)) throw Error('请先处理所有待核对条款。');
      continue;
    }
    if (
      !categories.includes(row.category) ||
      !['none', 'all', ...group.options.map((option) => option.id)].includes(row.choice)
    )
      throw Error('条款选择无效，请重新核对。');
    decisions.push({ id: group.id, category: row.category, choice: row.choice });
  }
  if (decisions.length !== input.length) throw Error('条款版本不匹配，请重新打开核对窗口。');
  return decisions;
}
module.exports = { analyze, hash, validateDecisions };
