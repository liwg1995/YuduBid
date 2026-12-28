import { decimal } from '../../../shared/utils/bidQuote.mjs';

const compact = value => String(value ?? '').replace(/\s/g, '');
const units = new Set(['人', '台', '套', '个', '件', '组', '辆', '只', '部', '米', '平方米', '㎡', 'm²', 'm2', '公顷', '亩', '吨', '千克', 'kg', 't']);
function format(value) {
  const fraction = String(value % 100000000n).padStart(8, '0').replace(/0+$/, '');
  return String(value / 100000000n) + (fraction ? '.' + fraction : '');
}

function columnUnit(title) {
  if (/序号|编号|金额|价格|单价|合价|功率|比例|人日|人月|人次|台班|工时|峰值|最大|平均/.test(title)) return;
  if (/人数|劳动力|人员投入|工种|数量|面积|工程量|用地|台数/.test(title)) {
    const labels = [...title.matchAll(/[（(]([^（）()]+)[）)]/g)];
    if (labels.length === 1 && units.has(labels[0][1])) return labels[0][1];
    if (/[（(]/.test(title)) return;
    if (/^(人数|投入人数|人员数量)$/.test(title)) return '人';
    if (title === '台数') return '台';
    if (/^(数量|工程量)$/.test(title)) return '';
  }
}

function amount(text, unit) {
  const raw = String(text ?? '').trim();
  const pure = raw.endsWith(unit) ? raw.slice(0, -unit.length).trim() : raw;
  return /^[\d,.，]+$/.test(pure) ? decimal(pure) : undefined;
}

// 只对照原表中明确的总计行。空白备用行不计入，已用行缺值或混用单位时不推算。
export function scheduleTotals(form, rows, skippedColumns = new Set()) {
  const totals = form.footer.filter(row => /^(?:合计|总计)[：:]?$/.test(compact(row.cells[0]?.text)));
  if (totals.length !== 1) return [];
  const unitIndex = form.columns.findIndex(name => /^(?:计量)?单位$/.test(compact(name)));
  const used = rows.flatMap((row, i) => row.some((v, j) => (!form.serial || j !== 0) && compact(v)) ? [i] : []);
  if (!used.length) return [];
  const results = [];
  for (const cell of totals[0].cells.slice(1)) {
    const col = cell.col;
    const name = form.columns[col];
    const titleUnit = columnUnit(compact(name));
    if (titleUnit == null || cell.span !== 1 || cell.merge || skippedColumns.has(col)) continue;
    const declared = cell.text.trim();
    const first = used[0];
    const unit = titleUnit || compact(rows[first][unitIndex]);
    if (!units.has(unit)) continue;
    let sum = 0n;
    let problem;
    for (const index of used) {
      const source = form.body[index]?.cells.find(item => item.col === col);
      const value = amount(rows[index][col], unit);
      const rowUnit = compact(rows[index][unitIndex]);
      const merged = form.body[index] && (!source || source.merge || source.span !== 1);
      const checkUnit = !titleUnit || (/数量|工程量/.test(name) && rowUnit);
      if (merged || (checkUnit && rowUnit !== unit) || value == null) {
        problem = index;
        break;
      }
      sum += value;
    }
    if (problem != null) {
      if (declared) results.push({ col, row: problem, message: name + ' · 第 ' + (problem + 1) + ' 行数值、单位或合并区域需人工核对' });
      continue;
    }
    const actual = amount(declared, unit);
    if (actual === sum) continue;
    const result = name + ' · 明细合计 ' + format(sum) + ' ' + unit;
    const original = !declared ? '，原表合计留空' : actual == null ? '，原表合计请人工核对' : '，原表为 ' + declared;
    const row = used.find(i => !form.seed[i]?.[col]) ?? first;
    results.push({ col, row, message: result + original });
  }
  return results;
}

const scale = 100000000n;
const squareMetres = /^(?:平方米|㎡|m²|m2)$/i;
const normalizeUnit = value => squareMetres.test(value) ? '平方米' : /^(?:米|m)$/i.test(value) ? '米' : value;
const areaUnits = ['平方米', '亩', '公顷'];
const countUnits = ['处', '块', '个', '座', '间', '套', '项', '栋', '组', '片'];
const merged = (form, row, col) => {
  const structure = form.body[row];
  if (!structure) return false;
  const cell = structure.cells.find(c => c.col === col);
  return !cell || cell.span !== 1 || !!cell.merge;
};

function describeColumn(raw, col) {
  const title = compact(raw);
  const labels = [...title.matchAll(/[（(]([^（）()]+)[）)]/g)].map(match => normalizeUnit(match[1]));
  const name = title.split('/').at(-1).replace(/[（(][^（）()]+[）)]/g, '');
  return { col, name, title, unit: labels.length > 1 ? '混合' : labels[0] };
}

// 标题与值同时标单位时必须一致。未填、不适用、范围和不明确的计量单位均不折算为零。
function measure(raw, column, allowed, fallback, integer = false) {
  const match = /^([\d,.，]+)\s*([^\s]*)$/.exec(String(raw ?? '').trim());
  if (!match) return;
  const value = decimal(match[1]);
  const suffix = normalizeUnit(match[2]);
  const unit = column.unit || suffix || fallback;
  if (value == null || !allowed.includes(unit) || (suffix && suffix !== unit) || (integer && value % scale)) return;
  return { value, unit };
}

function bodyDifferences(review, claims, type, value, unit, row, col) {
  const statements = claims.filter(item => item.type === type);
  for (const item of statements) {
    const source = '正文 ' + item.source + '「' + item.text + '」';
    if (item.unit !== unit) {
      review.issues.push({ row, col, message: source + '与表内单位不同，请人工核对' });
    } else if (value !== decimal(item.value)) {
      review.issues.push({ row, col, message: source + '与本表 ' + format(value) + ' ' + unit + ' 不一致' });
    }
  }
}

function laborReview(form, rows, used, columns, claims, review, skippedColumns) {
  const stages = columns.filter(({ name, title, unit }) =>
    name && !/序号|编号|工种|岗位|单位|说明|备注|工日合计|合计|总计|峰值|平均|^人数$|^总人数$/.test(name)
    && (unit === '人' || /阶段|时期|施工期|劳动力|准备|收尾|安装|竣工|验收|装饰|主体|基础|第.+月/.test(title)));
  if (!stages.length) {
    review.summary = '未识别明确的阶段人数列，暂不计算峰值';
    return;
  }
  const results = [];
  for (const stage of stages) {
    const { col, name } = stage;
    let sum = 0n;
    const problem = used.find(row => {
      const parsed = measure(rows[row][col], stage, ['人'], /人数/.test(stage.title) ? '人' : '', true);
      if (!parsed || merged(form, row, col)) return true;
      sum += parsed.value;
      return false;
    });
    if (problem != null) {
      skippedColumns.add(col);
      const missing = !compact(rows[problem][col]);
      review.issues.push({ row: problem, col, message: `第 ${problem + 1} 行「${name}」` +
        (missing ? '人数未填，无投入请明确填 0' : '请核对人数单位、非负整数和合并区域') });
    } else {
      results.push({ row: used.find(r => !form.seed[r]?.[col]) ?? used[0], col, name, sum });
    }
  }
  const complete = results.length === stages.length;
  const peak = complete ? results.reduce((max, s) => s.sum > max ? s.sum : max, 0n) : undefined;
  review.stages = results.map(({ row, col, name, sum }) => ({ row, col, message: name + ' ' + format(sum) + ' 人', peak: sum === peak }));
  if (!complete) {
    review.summary = '阶段人数未核清，暂不计算峰值';
    return;
  }
  const peaks = results.filter(result => result.sum === peak);
  review.summary = '劳动力峰值 ' + format(peak) + ' 人 · ' + peaks.map(s => s.name).join('、');
  bodyDifferences(review, claims, 'labor', peak, '人', peaks[0].row, peaks[0].col);
}

function checkDimensions(form, row, index, dimensions, area, col) {
  const [length, width, count] = dimensions;
  const measurements = dimensions.map((column, i) => i === 2
    ? measure(row[column.col], column, countUnits, '个', true)
    : measure(row[column.col], column, ['米']));
  const missing = measurements.findIndex((item, i) => !item || merged(form, index, dimensions[i].col));
  const label = `第 ${index + 1} 行`;
  if (missing >= 0) {
    const target = dimensions[missing];
    return { row: index, col: target.col, message: label + '「' + target.name + '」未填或单位、数值不明确，未复核面积乘积' };
  }
  if (area.unit !== '平方米') return { row: index, col, message: label + '面积单位与长宽乘积不同，请人工核对' };
  // 长、宽各八位小数，数量必须为整数。乘积保留十六位，不预先舍入。
  const [a, b, n] = measurements.map(m => m.value);
  const product = a * b * (n / scale);
  if (product === area.value * scale) return;
  const digits = String(product % (scale * scale)).padStart(16, '0').replace(/0+$/, '');
  const result = String(product / (scale * scale)) + (digits ? '.' + digits : '');
  const expression = [length, width, count].map(c => row[c.col].trim()).join(' × ');
  return { row: index, col, message: label + ' ' + expression + ' ＝ ' + result + ' 平方米，与所填 ' + format(area.value) + ' 平方米不一致' };
}

function landReview(form, rows, used, columns, claims, review, skippedColumns) {
  const matches = columns.filter(c => /^(?:临时)?(?:占地|用地)?(?:总)?面积$/.test(c.name));
  if (matches.length !== 1) {
    review.summary = '未识别唯一的用地面积列，暂不合计';
    return;
  }
  const area = matches[0];
  const { col } = area;
  const unitsColumn = columns.find(c => /^(?:面积单位|计量单位|单位)$/.test(c.name));
  const dimensions = [/^长(?:度)?$/, /^宽(?:度)?$/, /^数量$/].map(pattern => {
    const matches = columns.filter(c => pattern.test(c.name));
    return matches.length === 1 ? matches[0] : undefined;
  });
  let sum = 0n, unit, complete = true;
  for (const row of used) {
    const values = rows[row];
    const explicit = unitsColumn && normalizeUnit(compact(values[unitsColumn.col]));
    const parsed = measure(values[col], area, areaUnits, explicit);
    if (!parsed || merged(form, row, col) || (unit && parsed.unit !== unit) || (explicit && explicit !== parsed.unit)) {
      const reason = !compact(values[col]) ? '面积未填，空白不计为 0' : '面积、单位或合并区域需人工核对';
      review.issues.push({ row, col, message: `第 ${row + 1} 行${reason}` });
      complete = false;
      continue;
    }
    unit = parsed.unit;
    sum += parsed.value;
    if (dimensions.every(Boolean)) {
      const issue = checkDimensions(form, values, row, dimensions, parsed, col);
      if (issue) review.issues.push(issue);
    }
  }
  if (!complete) {
    skippedColumns.add(col);
    review.summary = '用地面积未核清，暂不合计';
    return;
  }
  review.summary = '已填面积合计 ' + format(sum) + ' ' + unit;
  bodyDifferences(review, claims, 'land', sum, unit, used.find(row => !form.seed[row]?.[col]) ?? used[0], col);
}

export function scheduleReview(form, rows, claims = []) {
  const review = { summary: '', stages: [], issues: [] };
  // 人数不是整数、面积单位不一致时，不能再用通用表尾算法给出矛盾的合计。
  const skippedColumns = new Set();
  const type = form.type || form.id;
  if (type === 'land' || type === 'labor') {
    const used = rows.flatMap((row, i) => row.some((v, j) => (!form.serial || j !== 0) && compact(v)) ? [i] : []);
    if (used.length) {
      const calculate = type === 'land' ? landReview : laborReview;
      calculate(form, rows, used, form.columns.map(describeColumn), claims, review, skippedColumns);
    }
  }
  review.issues.push(...scheduleTotals(form, rows, skippedColumns));
  return review;
}
