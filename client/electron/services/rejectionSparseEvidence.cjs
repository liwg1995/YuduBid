const { normalizeClause, plain } = require('../../src/shared/utils/bidText.mjs');
const { requirementScope, scopeState } = require('./rejectionResponseScope.cjs');
const { metricNames, timeUnits, quantity, requirementText, requiresProof, meetsBound } = require('./rejectionFocusedEvidence.cjs');

// 相同模板与独立应答交替出现时，只记录模板的起始行、步长和次数。
// 原文中其余行（含空行、标题和指标）按原序填入空位，不把已核实的指标从正文删掉。
function compactRuns(dictionary, sequence) {
  const runs = [], rows = [];
  let line = 0;
  for (const item of sequence) {
    if (typeof item === 'string') {
      rows.push(item);
      line++;
      continue;
    }
    const [id, serial, count] = item;
    const last = runs.at(-1);
    const step = last && line - (last.start + (last.count - 1) * last.step);
    if (last && last.id === id && last.serial.length === serial.length &&
        (!serial || Number(last.serial) + last.count === Number(serial)) &&
        (last.count === 1 || last.step === step) && (count === 1 || step === 1)) {
      last.step = step;
      last.count += count;
    } else {
      runs.push({ start:line, step:1, count, id, serial });
    }
    line += count;
  }
  if (runs.length > 64) return;
  return JSON.stringify({ dictionary, runs:runs.map(r => [r.start,r.step,r.count,r.id,r.serial]), rows });
}

// 将完全相同的长行存一次，行序列保持原顺序。数字前缀只允许等宽逐一递增，
// 表格、标题、含数值的参数正文等始终原样保留。超预算放弃压缩，不截断。
function packLines(text, limit = 22000, inline = false) {
  const dictionary = [], sequence = [], ids = new Map();
  let previous, size = 0;
  for (const line of text.split('\n')) {
    // 二次补查只额外合并明确标注的行内流水号。任何其他数字和表格均原样保留。
    const serial = inline && line.length >= 80 && line.match(/(?:编号|序号|记录号|流水号)[：:\s]*(\d{1,10})(?!\d)/);
    const prefix = serial ? serial[1] : line.match(/^\d{1,10}(?!\d)/)?.[0] || '';
    const start = serial ? serial.index + serial[0].length - prefix.length : 0;
    const left = line.slice(0,start), right = line.slice(start + prefix.length);
    if (left.length + right.length < 80 || /[\d|<>#★]/.test(left + right)) {
      sequence.push(line);
      previous = undefined;
      size += line.length;
    } else {
      const key = left.length + ':' + left + right;
      if (!ids.has(key)) {
        ids.set(key, dictionary.length);
        dictionary.push(left ? [left,right] : right);
        size += left.length + right.length;
      }
      const id = ids.get(key);
      if (previous && previous[0] === id && previous[1].length === prefix.length &&
          (!prefix || Number(previous[1]) + previous[2] === Number(prefix))) {
        previous[2]++;
      } else {
        previous = [id, prefix, 1];
        sequence.push(previous);
        size += prefix.length + 6;
      }
    }
    if (size > limit * 2) return;
  }
  if (!dictionary.length) return;
  const data = JSON.stringify({ dictionary, sequence });
  if (sequence.length > 24) {
    const compact = compactRuns(dictionary, sequence);
    if (compact && compact.length + 160 < data.length && compact.length <= limit) return compact;
  }
  if (data.length <= limit) return data;
}

function sparseMetric(req) {
  const metric = requirementText(req);
  if (!metric || /[|；;,，]|且|同时|如需|若|仅当|可选|除外|有条件|视情况|如有|需另|证明|承诺函|附件|截图/.test(metric)) return;
  const bound = quantity(metric);
  if (!bound?.direction || bound.subject.length < 4) return;
  return bound;
}

// 仅对独立、明确归属的直接应答比较。单位只允许同单位或确定的时间换算。
function directStatus(text, names, bound, section) {
  const response = /^(?:我方(?:承诺)?|本产品|本系统|实际响应[:：])/.test(text) || /实际响应|技术应答|投标响应/.test(section);
  if (!response ||
      /[|★]|要求|预计|(?:应|须)为|假设|示例|原有/.test(text)) return;
  const actual = quantity(text.replace(/^我方承诺[:：]?/, ''));
  if (!actual || actual.direction || !names.includes(actual.subject)) return;
  if (actual.unit !== bound.unit && !(timeUnits[actual.unit] && timeUnits[bound.unit])) return;
  return meetsBound(bound, actual) ? 'met' : 'partial';
}

const caution = /不满足|不支持|负偏离|不符合|无法|未达到|不达标|不能|暂不|不保证|例外|仅限|仅在|但仅|未响应|不承诺|部分满足/;
const reference = /仅限|测试环境|空载|假设|样例|目录|示例|原有|现状|参考|对比|历史|要求|需求|招标|采购|附件|偏离表/;

// 对剩余少量指标逐行检查所有位置，包括要求列、标题下方、实际应答及反例。
// 只给出可追溯的局部证据，局部未命中绝不能被解释为全文缺项。
function locateMetric(lines, req, bound, resolved) {
  const names = metricNames(bound.subject);
  const terms = [...new Set(names.flatMap(name => [name.slice(0,4),name.slice(-4)]))];
  const records = [];
  let section = '', heading = false, overflow = false, unsafe = false, status, directCount = 0;
  const scope = requirementScope(req);
  const unit = timeUnits[bound.unit] ? /\d\s*(?:毫秒|秒|分钟|小时|ms\b|s\b)/i : new RegExp('\\d\\s*' + bound.unit, 'i');
  for (const [i, raw] of lines.entries()) {
    const text = plain(raw).trim();
    if (!text) continue;
    if (/^(?:#+\s|第.{1,10}[章节]|\d+[、．])/.test(text)) {
      section = text.slice(0,120);
      heading = names.some(name => normalizeClause(section).includes(name));
    }
    const normalized = normalizeClause(text);
    const exact = names.some(name => normalized.includes(name));
    if (!exact && resolved.has(i+1)) continue;
    const related = exact || terms.some(term => normalized.includes(term));
    const risk = caution.test(text);
    if (!related && !(heading && (risk || unit.test(text)))) continue;
    const next = lines[i+1]?.trim() || '';
    const continuation = /^(?:但|仅|然而|注[:：]|备注|说明[:：]|条件|例外|不支持|实际|实测|生产(?:环境|负载)|满载|需另|\d+\.?\d*\s*(?:秒|毫秒))/.test(next);
    const direct = exact && directStatus(text,names,bound,section);
    if (direct && /仅限|仅在|测试环境|空载|示例|前提|选配|若|假设|参考/.test(lines[i-1] || '')) unsafe = true;
    if (direct) {
      directCount++;
      status = direct;
    }
    if (risk || continuation || reference.test(section) || (scope.length && scopeState(scope,{ sections:[section] }) !== 'match') ||
        (!direct && (exact || unit.test(text) || heading))) unsafe = true;
    const quote = continuation ? raw + '\n' + lines[i+1] : raw;
    const record = { direct, location:'正文第' + (i+1) + '行' + (section ? ' · ' + section : ''), quotes:[quote.slice(0,900)] };
    if (quote.length > 900 || records.length >= 8) overflow = true;
    // 即使线索超量也扫描到文末，优先保留否定或相反的数值供人工核对。
    if (risk || direct || exact) records.unshift(record);
    else records.push(record);
    if (records.length > 8) records.pop();
  }
  const evidence = records.map(({location,quotes},i) => ({location,quotes,part:i+1}));
  const reason = !records.length ? '未定位到可直接核实的应答' : overflow ? '相关线索过多或过长' :
    unsafe || directCount !== 1 ? '应答归属、数值或适用条件仍需核实' : '';
  if (reason) {
    return { records:evidence, sparse:true, decision:{ status:'unclear',
      response:reason + '。请对照原文或选择“仅复核此项”进行全文核验。', risk:'定向检索不足以确认满足或缺失。' } };
  }
  // 只对唯一、显式承诺的独立数值本地定稿。标题暗示、相似词、其他线索仍需复核。
  const answer = records[0].quotes[0].trim();
  if (records.length === 1 && /^(?:我方(?:承诺)?|本产品|本系统|实际响应[:：])/.test(answer) &&
      !/[<>|]/.test(answer) && !/附图|图片|见附件/.test(answer)) {
    const gap = status === 'partial';
    return { records:evidence, sparse:true, explicit:true, decision:{ status,
      response:'实际应答为“' + answer + '”，按统一单位核对' + (gap ? '未达到' : '符合') + '“' + requirementText(req) + '”。',
      risk:gap ? '实际数值未达到招标要求。' : '' } };
  }
  return { records:evidence, sparse:true, expected:status, directPart:records.findIndex(record => record.direct) + 1, explicit:true };
}

function planSparseReview({ input, remaining, allRequirements, focused, segmentCount }) {
  if (input.recheckId || !remaining.length || remaining.length > 3 ||
      remaining.some(req => req.kind !== 'mandatory' || req.commitment?.required || requiresProof(input.tenderContent || '',req.quote))) return;
  const metrics = remaining.map(sparseMetric);
  const large = segmentCount >= 32;
  let packed = large && metrics.some(item => !item) ? packLines(input.bidContent) : undefined;
  if (!packed && metrics.some(item => !item)) return;
  const lines = input.bidContent.split(/\r?\n/);
  // 本轮已经逐字、逐值核实的其他指标，不能仅因单位或后缀相同被当作本项的应答。
  const resolved = new Set();
  for (const item of focused.values()) {
    const record = item.records[0];
    const line = Number(record.location.match(/^正文第(\d+)行/)?.[1]);
    const tableLine = Number(record.location.match(/^响应表第(\d+)行/)?.[1]);
    if (item.decision?.status === 'met' && tableLine && lines[tableLine-1]?.trim().startsWith('|') &&
        !caution.test(lines[tableLine-1]) && lines[tableLine-1].includes(record.quotes[0])) resolved.add(tableLine);
    if (item.decision && line && lines[line-1]?.trim() === record.quotes[0]) resolved.add(line);
  }
  const located = new Map();
  for (const [i, req] of remaining.entries()) {
    const metric = metrics[i];
    if (!metric) continue;
    const names = metricNames(metric.subject);
    if (allRequirements.some(other => other !== req && names.includes(sparseMetric(other)?.subject))) return;
    located.set(req.id, locateMetric(lines, req, metric, resolved));
  }
  // 已找到应答或冲突时只核对定位结果，避免为一个数值重传其他数百条指标。
  if (!large) {
    // 小文件只接管无歧义的独立数值，其他情况保留原来的全文核验。
    for (const [id,item] of located) if (!item.decision || item.decision.status === 'unclear') located.delete(id);
    return located.size ? { located } : undefined;
  }
  if (!packed && [...located.values()].some(item => !item.records.length)) {
    packed = packLines(input.bidContent, 22000, true);
  }
  return { packed, located };
}
module.exports = { planSparseReview, packLines };

