// 数量与单价分别支持 8 位小数，乘积保留 16 位，直至用户选定的舍入环节。
const unit = 100000000n;
const scale = unit * unit;
export function decimal(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/^(?:人民币|[¥￥])\s*/, '')
    .replace(/\s*元$/, '');
  if (!/^(?:\d{1,15}|\d{1,3}(?:[,，]\d{3}){1,4})(?:\.\d{1,8})?$/.test(text)) return;
  const [whole, fraction = ''] = text.replace(/[,，]/g, '').split('.');
  return BigInt(whole) * unit + BigInt(fraction.padEnd(8, '0'));
}

const digits = '零壹贰叁肆伍陆柒捌玖';
function groupText(n) {
  let result = '',
    zero = false;
  for (const [i, char] of String(n).padStart(4, '0').split('').entries()) {
    if (char === '0') {
      if (result) zero = true;
      continue;
    }
    result += (zero ? '零' : '') + digits[Number(char)] + ['仟', '佰', '拾', ''][i];
    zero = false;
  }
  return result;
}
export function upperMoney(cents) {
  if (cents < 0n || cents >= 10n ** 18n) return;
  const groups = [];
  for (let n = cents / 100n; n > 0n; n /= 10000n) groups.unshift(n % 10000n);
  let whole = '',
    zero = false;
  for (const [i, n] of groups.entries()) {
    if (!n) {
      zero = true;
      continue;
    }
    if (whole && (zero || n < 1000n)) whole += '零';
    whole += groupText(n) + ['', '万', '亿', '万亿'][groups.length - i - 1];
    zero = false;
  }
  const jiao = Number((cents / 10n) % 10n),
    fen = Number(cents % 10n);
  return (whole || '零') + '元' + (jiao ? digits[jiao] + '角' : fen && whole ? '零' : '') + (fen ? digits[fen] + '分' : '整');
}

function money(amount) {
  const s = String(amount / scale),
    part = String(amount % scale)
      .padStart(16, '0')
      .replace(/0+$/, '');
  return s + '.' + part.padEnd(2, '0');
}
function normalizeUpper(value) {
  return String(value)
    .replace(/\s|人民币|[￥¥]/g, '')
    .replace(/圆/g, '元')
    .replace(/正$/, '整')
    .replace(/角$/, '角整')
    .replace(/^零元(?=[壹贰叁肆伍陆柒捌玖])/, '');
}

export function calculateQuote({
  lines = [],
  totals = [],
  uppers = [],
  limits = [],
  round = 'line',
  digits = 2,
  truncate = false,
}) {
  const unitStep = scale / 10n ** BigInt(digits);
  const rounded = (value) => ((value + (truncate ? 0n : unitStep / 2n)) / unitStep) * unitStep;
  const issues = [];
  const read = (value, label) => {
    const result = decimal(value);
    if (result == null) issues.push(label + (String(value || '').trim() ? '格式无效' : '待填'));
    return result;
  };
  const compare = (value, expected, label) => {
    if (value == null || expected == null || expected === value) return;
    const diff = value - expected;
    issues.push(label + '比复算值' + (diff > 0n ? '多' : '少') + money(diff > 0n ? diff : -diff) + ' 元');
  };
  let total = 0n,
    complete = !!lines.length;
  const amounts = lines.map((row, index) => {
    const label = row.label || '分项' + (index + 1);
    if (row.ambiguous) {
      complete = false;
      issues.push(label + '字段重复，请分开标注包号和分项');
      return undefined;
    }
    const qty = read(row.quantity, label + '数量'),
      price = read(row.unitPrice, label + '单价');
    const amount = row.amount == null ? undefined : read(row.amount, label + '金额');
    if (qty == null || price == null) {
      complete = false;
      return undefined;
    }
    const raw = qty * price;
    total += round === 'line' ? rounded(raw) : raw;
    if (amount != null) compare(amount * unit, rounded(raw), label + '金额');
    return money(rounded(raw));
  });
  const sum = complete ? rounded(total) : undefined;
  const actual = totals.map(({ label, value }) => {
    const number = read(value, label);
    return number == null ? undefined : number * unit;
  });
  const base = sum ?? actual.find(value => value != null);
  if (!lines.length) issues.push('尚无数量和单价，不能复算分项合计');
  actual.forEach((value, i) => compare(value, sum, totals[i].label));
  for (const { first, other, delta } of totalDifferences(totals)) issues.push(first + '与' + other + '相差 ' + delta + ' 元');
  const toUpper = (number) =>
    number != null && number % (scale / 100n) === 0n ? upperMoney(number / (scale / 100n)) : undefined;
  const upper = toUpper(base);
  const declared = actual.map(toUpper);
  if (base != null && !upper) issues.push('金额超出大写核对范围或含分以下尾数，请人工核对');
  for (const { label, value } of uppers) {
    if (!String(value || '').trim()) issues.push(label + '待填');
    else {
      if (upper && normalizeUpper(value) !== normalizeUpper(upper)) issues.push(label + '与核对金额不一致');
      declared.forEach((stated, i) => {
        if (stated && stated !== upper && normalizeUpper(stated) !== normalizeUpper(value))
          issues.push(label + '与' + totals[i].label + '大小写不一致');
      });
    }
  }
  for (const { label, value } of limits) {
    const limit = read(value, label);
    if (limit == null) continue;
    const amounts = [
      ...(sum != null ? [{ label: '复算合计', value: sum }] : []),
      ...actual.map((value, i) => ({ label: totals[i].label, value })),
    ];
    for (const row of amounts) {
      if (row.value != null && row.value > limit * unit)
        issues.push(row.label + '超过' + label + ' ' + money(row.value - limit * unit) + ' 元');
    }
  }
  return { amounts, total: sum == null ? undefined : money(sum), upper, issues };
}

// 申报值彼此直接比较，不用某一份表的金额代替复算值，也不按分项取舍规则改写申报值。
export function totalDifferences(totals) {
  const differences = [];
  let first;
  for (const item of totals) {
    const value = decimal(item.value);
    if (value == null) continue;
    if (!first) first = { label: item.label, value };
    else if (first.value !== value) {
      const diff = value - first.value;
      differences.push({ first: first.label, other: item.label, delta: money((diff > 0n ? diff : -diff) * unit) });
    }
  }
  return differences;
}

export function priceScope(text) {
  const pending = text.match(/^待核对第\d+行(?= \/ )/);
  if (pending) return pending[0];
  text = text.replace(/第\s*([零〇一二三四五六七八九十百\dA-Za-z_-]+)\s*(标段|标包|合同包|包)/g, '第$1$2');
  const lot = text.match(
    /第?[零〇一二三四五六七八九十百\dA-Za-z_-]+标段|标段(?:编号|号)?[：:\s]*[零〇一二三四五六七八九十百\dA-Za-z_-]+/,
  )?.[0];
  const pack = text.match(
    /第?[零〇一二三四五六七八九十百\dA-Za-z_-]+(?:标包|合同包|采购包|包)(?!含(?!税)|括|装|号|编号|件)|(?:合同包|采购包|标包|包件|包)(?:编号|号)?[：:\s]*[零〇一二三四五六七八九十百\dA-Za-z_-]+/,
  )?.[0];
  return [lot, pack].filter(Boolean).join(' / ');
}
export function priceRole(field) {
  const label = field.replace(/\s/g, '').replace(/[（(](?:(?:人民币)?元|含税|不含税|未税)[）)]|[：:]$/g, '');
  if (/万元|亿元|美元|欧元|日元|港元|港币|外币|百分比|[%％]|注册资本|注册资金|保证金/.test(label)) return;
  if (/(?:限价|控制价|预算金额|最高投标限价)/.test(label)) return 'limits';
  if (/(?:人民币|金额|报价|总价|合计|小写|^|\/)[（(]?大写[）)]?$/.test(label)) return 'uppers';
  if (/数量$|工程量$/.test(label)) return 'quantity';
  if (/单价$/.test(label)) return 'unitPrice';
  if (/\/(?:含税|不含税|未税)?(?:投标总价|投标报价|报价总额|报价总价)$/.test(label)) return 'totals';
  if (/(?:分项|明细|项\d+|第[一二三四五六七八九十百\d]+行).*(?:报价|合价|小计|金额|总价)$/.test(label) || /(?:合价|小计)$/.test(label)) return 'amount';
  if (/(?:报价|报价总额|总价|总金额|总计|合计|小写)[）)]?$/.test(label)) return 'totals';
  if (/金额$/.test(label)) return 'amount';
}

export function quoteGroups(fields, values) {
  const groups = new Map();
  for (const field of fields) {
    const role = priceRole(field);
    if (!role) continue;
    const scope = priceScope(field) || '未标注包号';
    const basis = /不含税|未税/.test(field) ? '不含税' : /含税/.test(field) ? '含税' : '';
    const key = basis ? scope + ' · ' + basis : scope;
    if (!groups.has(key)) groups.set(key, { key, lines: new Map(), totals: [], uppers: [], limits: [] });
    const group = groups.get(key);
    if (['totals', 'uppers', 'limits'].includes(role)) group[role].push({ label: field, value: values[field] || '' });
    else {
      const label =
        field
          .replace(scope, '')
          .replace(/(?:数量|工程量|单价|小计|合价|总价|金额|报价)(?:（元）|\(元\))?$/, '')
          .replace(/^[/\s]+|[·/：:\s]+$/g, '') || '分项';
      if (!group.lines.has(label)) group.lines.set(label, { label });
      const row = group.lines.get(label);
      if (row[role] != null) row.ambiguous = true;
      row[role] = values[field] || '';
    }
  }
  return [...groups.values()].map((group) => ({ ...group, lines: [...group.lines.values()] }));
}

// 明确的空白备用行整行未用时不参加复算。只要任一格开始填写，其余格就恢复为待办。
export function reviewBusinessFields(fields, values, locations = {}) {
  const started = new Set();
  for (const field of fields) {
    if (!values[field]?.trim()) continue;
    for (const location of locations[field] || []) if (location.spare) started.add(location.source);
  }
  const pending = [], signatures = [], unused = [], optional = [], exempt = [], quoteFields = [];
  for (const field of fields) {
    const value = values[field]?.trim() || '';
    const sources = locations[field] || [];
    if (sources.length && sources.every(s => s.spare && !started.has(s.source))) {
      unused.push(field);
      continue;
    }
    if (/^(?:不适用|本项不适用|无此项)$/.test(value)) {
      exempt.push(field);
      continue;
    }
    if (/(?:签字|签名|签章|盖章|盖公章|签署)(?:处|栏|区)?[）)]?$/.test(field)) {
      signatures.push(field);
      continue;
    }
    // “投标人 {{企业名称}}（盖章）”同时有名称与签章两件事，填入名称后仍须核对签章。
    if (sources.some(s => s.signature)) signatures.push(field);
    if (!value && (/(?:选填|可不填|如有|非必填|备注|补充说明)[）)]?$/.test(field) || sources.length && sources.every(s => s.optional))) {
      optional.push(field);
      continue;
    }
    if (!value || /^(?:待填(?:写)?|待定|待补充|待确认|待核实|[_＿?？]+)$/.test(value)) pending.push(field);
    quoteFields.push(field);
  }
  return { pending, signatures, unused, optional, exempt, quoteFields };
}
