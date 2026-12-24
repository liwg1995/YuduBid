const { createHash } = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');
const { scoringRules } = require('../../src/shared/utils/scoringRules.mjs');
const { detectBidSections, lotNumbers } = require('./bidSectionSelection.cjs');
const { evidenceMessages, reviewMessages } = require('../../src/shared/prompts/scoringCoverage.cjs');

function coverageFingerprint(state) {
  function outline(items) {
    return (items || []).map((item) => [item.id, item.title, item.content || '', outline(item.children)]);
  }
  return createHash('sha256')
    .update(
      JSON.stringify([
        state.tenderFile?.contentHash,
        ...(state.tenderFile?.writing ? [state.tenderFile.writing.id] : []),
        state.selectedBidSectionId,
        state.techRequirements,
        outline(state.outlineData?.outline),
      ]),
    )
    .digest('hex');
}

const labels = { met: '已找到响应', partial: '响应不足', missing: '疑似遗漏', uncertain: '待核验' };
const compact = (text) => text.replace(/[\s*|]/g, '');
const scoringVersion = 3;
const trimLabel = text => compact(text).replace(/^#+|^【评分项名称】[：:]?/, '').replace(/[：:]$/, '');

// 唯一命中也可能是别的评分项。表格优先按表头取标题列，正文只认同行标签或紧邻的上一行标题。
function ownsStandard(source, line, prefix, name) {
  if (prefix.includes('|')) {
    const cells = prefix.trimStart().replace(/^\|/, '').split('|');
    cells.pop(); // 标准所在单元格内的文字不能充当评分项名称。
    const titleColumn = source.titleColumns.get(line);
    if (titleColumn !== undefined) return trimLabel(cells[titleColumn] || '') === name;
    const labels = cells.map(trimLabel).filter(cell => cell && !/^\d+(?:\.\d+)?分?$/.test(cell));
    return labels.at(-1) === name;
  }
  const label = trimLabel(prefix).replace(/[：:]?【评分标准】$/, '');
  if (label) return label === name;
  let previous = line - 1;
  while (previous >= 0 && !source.lines[previous].trim()) previous--;
  return trimLabel(source.lines[previous] || '') === name;
}

function locate(source, { standard, title, details }) {
  const key = compact(standard);
  if (!key || /^(未提供|未提及|无|未明确|未说明|不详|待确认)$/.test(key)) return null;
  if (!title || title === '未命名评分项' || !source.text.includes(compact(title))) return null;
  const start = source.text.indexOf(key);
  if (start < 0) return null;
  const lots = lotNumbers(title + '\n' + details.split('\n').filter(line => /【(?:数据来源|原文位置|来源)】/.test(line)).join('\n'));
  if (source.selected.length && lots.length && !lots.some(number => source.selected.includes(number))) return null;

  // 同一评分表可在正文和附件中重复。标题须紧邻标准，各处的完整条件和分值须一致。
  const lines = [];
  let original, condition, firstScope;
  const name = compact(title);
  for (let offset = start; offset !== -1; offset = source.text.indexOf(key, offset + key.length)) {
    const from = source.offsets[offset], to = source.offsets[offset + key.length - 1] + 1;
    const line = source.lineAt(from);
    const members = source.sections.filter(section => section.includeRanges?.some(range =>
      range.startLine <= line + 1 && range.endLine >= line + 1));
    const specific = members.length && members.length < source.sections.length;
    if (specific && lots.length && !members.some(section => lotNumbers(section.title).some(number => lots.includes(number)))) continue;
    const scope = specific ? members.map(section => section.id).join(',') : '';
    if (firstScope !== undefined && scope !== firstScope) return null;
    firstScope = scope;
    const rowStart = source.raw.lastIndexOf('\n', from - 1) + 1;
    const rowEnd = source.raw.indexOf('\n', to);
    const prefix = source.raw.slice(rowStart, from);
    const excerpt = source.raw.slice(from, to);
    if (excerpt.includes('|') || !ownsStandard(source, line, prefix, name)) return null;
    // 不把一格中前半段的唯一命中当成完整标准，例如“时间”之后还有“和地点”。
    const suffix = source.raw.slice(to, rowEnd < 0 ? undefined : rowEnd).split('|')[0];
    if (prefix.includes('|')) {
      // 标准截取到中段、尾段或遗漏后续句子时，不能只凭命中的部分判定整项已响应。
      const before = compact(prefix.split('|').at(-1));
      if (!/^(?:[（(]?\d+[）)、.])?(?:评分标准[:：])?$/.test(before) ||
          !/^[。；;，,]*(?:得?\d+(?:\.\d+)?分[。；;]*)?$/.test(compact(suffix))) return null;
    }
    if (/^(?:以及|同时|并且|和|与|及|且|并|、)/.test(compact(suffix))) return null;
    original ??= excerpt;
    const full = source.raw.slice(rowStart, rowEnd < 0 ? undefined : rowEnd).replace(/[\s*]/g, '');
    if (condition !== undefined && condition !== full) return null;
    condition = full;
    lines.push(line + 1);
  }
  return original ? { original, lines: lines.length > 1 ? lines : undefined } : null;
}
function sourceIndex(raw, state) {
  const offsets = [];
  for (const match of raw.matchAll(/[^\s*|]/g)) offsets.push(match.index);
  const lines = raw.split('\n');
  const starts = [0];
  const titleColumns = new Map();
  let column = -1;
  for (const [i, line] of lines.entries()) {
    starts.push(starts.at(-1) + line.length + 1);
    if (!line.includes('|')) column = -1;
    else if (/^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] || '')) {
      column = line.trimStart().replace(/^\|/, '').split('|')
        .findIndex(cell => /^(?:评分项(?:名称|目)?|评分因素|评审因素|评审项目|评分内容)$/.test(trimLabel(cell)));
    }
    if (column >= 0) titleColumns.set(i, column);
  }
  function lineAt(offset) {
    let low = 0, high = lines.length;
    while (low + 1 < high) {
      const mid = (low + high) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid;
    }
    return low;
  }
  // 选定标段后传入的是裁剪后的正文，不能再套用整份文件的原始行号范围。
  const current = state.bidSections?.find(section => section.id === state.selectedBidSectionId);
  const sections = state.selectedBidSectionId ? [] : state.bidSections || detectBidSections(raw);
  return { raw, text: compact(raw), offsets, lines, lineAt, titleColumns, sections, selected: lotNumbers(current?.title || '') };
}
function readReport(state, key='scoringCoverage') {
  const task = state.bidAnalysisTasks?.[key];
  if (!task?.content) return null;
  try {
    const data = JSON.parse(task.content);
    const version = key === 'scoringCoverage' ? scoringVersion : 2;
    if (data.version === version && data.fingerprint === coverageFingerprint(state) && Array.isArray(data.rows)) {
      const count = key === 'scoringCoverage' && scoringRules(state.techRequirements).length;
      if (count && data.total !== count) return null;
      return data;
    }
  } catch {
    /* 旧版自由文本报告需要重新检查。 */
  }
  return null;
}
function getCurrentCoverageReport(state, exportOutline, key='scoringCoverage') {
  const task = state.bidAnalysisTasks?.[key];
  if (task?.status === 'running') return { status: 'partial', content: '' };
  if (!task?.content) return { status: 'missing', content: '' };
  const report = readReport(state,key);
  if (
    report &&
    exportOutline &&
    report.fingerprint !== coverageFingerprint({ ...state, outlineData: { outline: exportOutline } })
  )
    return { status: 'stale', content: '' };
  if (!report) return { status: 'stale', content: '' };
  const { rows, total } = report;
  if (task.status !== 'success' || rows.length !== total) return { status: 'partial', content: '', rows, total };
  if (key==='deviationReview') return {status:'current',content:'',rows,total};
  const lines = ['> 按当前保存的正文核查，结果供人工复核，不代表最终评分。'];
  const literal = (value) =>
    String(value)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[\\`*_{}\[\]()<>#!|~]/g, '\\$&');
  for (const row of rows) {
    lines.push(`**${literal(row.title)}（${row.label}）**`);
    if (row.source) lines.push('评分原文：' + literal(row.source));
    for (const message of row.notes) lines.push(literal(message));
    for (const [i, item] of row.evidence.entries())
      lines.push(`证据 ${i + 1}「${literal(item.title)}」：${literal(item.quote)}`);
  }
  return { status: 'current', content: lines.join('\n\n'), rows, total };
}

function batches(outline) {
  const result = [];
  let batch = [],
    size = 0;
  function walk(items) {
    for (const item of items || []) {
      if (item.children?.length) {
        walk(item.children);
        continue;
      }
      const body = (item.content || '')
        .replace(/<!--[^]*?-->/g, '')
        .replace(/^```(?:mermaid|html)[^\n]*\n[\s\S]*?^```\s*$/gim, '')
        .replace(/!\[[^\]]*\]\([^\n]*?\)/g, '');
      const chunks = splitUserTextByContextLimit(body, { triggerChars: 8500, maxChars: 8500 });
      for (const [i, chunk] of chunks.entries()) {
        if (!chunk.trim()) continue;
        const content = (chunks[i - 1]?.slice(-300) || '') + chunk;
        if (size + content.length > 10000 || batch.length >= 12) {
          result.push(batch);
          batch = [];
          size = 0;
        }
        batch.push({ id: item.id, title: item.title, content, raw: item.content });
        size += content.length;
      }
    }
  }
  walk(outline);
  if (batch.length) result.push(batch);
  return result;
}
async function ask(ai, messages, logTitle, key) {
  const response = await ai.chat({ messages, logTitle, response_format: { type: 'json_object' }, temperature: 0.1 });
  let data;
  try {
    data = JSON.parse(
      String(response)
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```$/, ''),
    );
  } catch {}
  if (!Array.isArray(data?.[key])) throw Error(logTitle + '返回格式无效，请重试。');
  return data[key];
}
// 独立于模型返回值建立核对清单。保留条件中的数字和单位，排除单纯计分说明。
function conditionParts(standard) {
  const points = /^(?:每(?:项|条|个|提供一项)|各|共|合计|最高|最多|满分|本项|全部满足|满足要求|满足)?(?:可?得|加|计|扣|为|不超过)?\d+(?:\.\d+)?分$/;
  const conjunction = /以及|并且|同时|且|并(?!发|行|联|网|存|入)|和(?!平|谐)|(?<!参)与|(?<!涉|普|触)及(?!时|格|以上|以下|其)/u;
  const parts = standard.replace(/<br\s*\/?>/gi, '\n')
    .split(/[；;。！？、，\n]|,(?!\d{3}(?:\D|$))|[①-⑳]|[（(]\d+[）)]/u)
    .flatMap(part => part.split(conjunction))
    .map(part => part.trim().replace(/^\d+[.．](?!\d)\s*/, ''))
    .filter(part => part && !points.test(compact(part)) &&
      !/^(?:\d+|不得分|不计分|缺项不得分|包括|包含|如下)[：:]?$/.test(compact(part)));
  return parts.length > 1 ? parts : [];
}

function uncheckedParts(parts, conditions) {
  // 不以数量判断。重复返回同一条件或用整句代替分项复核，均不能覆盖其余条件。
  const key = value => compact(value).replace(/[，,。；;：:]+$/, '')
    .replace(/^(?:应当|须|应|需)?(?:明确|提供|说明|包括|包含|列明|注明|承诺|提交|具备|支持)[：:]?(?=.)/, '');
  const checked = new Map();
  for (const { requirement } of conditions) {
    const name = key(requirement);
    checked.set(name, (checked.get(name) || 0) + 1);
  }
  return parts.filter(part => {
    const name = key(part);
    const count = checked.get(name);
    if (!count) return true;
    checked.set(name, count - 1);
    return false;
  });
}

async function checkScoringCoverage(ai, state, onProgress = () => {}, options = {}) {
  const rules = scoringRules(state.techRequirements);
  if (!rules.length) throw Error('未找到结构化技术评分项，请先提取技术评分要求');
  const groups = batches(state.outlineData?.outline);
  if (!groups.length) throw Error('请先生成并保存正文，再检查评分覆盖');
  // 多文件的原文行号属于不同文件，不能套用主文件的行号区间，也不能跨条款拼接评分标准。
  const source = options.basis ? null : sourceIndex(options.tender || '', state);
  const fingerprint = coverageFingerprint(state);
  const prior = options.resume ? readReport(state) : null;
  const rows = prior?.total === rules.length && prior.rows.length < rules.length ? prior.rows : [];
  const serialize = () => JSON.stringify({ version: scoringVersion, fingerprint, rows, total: rules.length });
  const unit = groups.length + 1,
    total = unit * rules.length;
  for (let index = rows.length; index < rules.length; index++) {
    const { title } = rules[index];
    let located;
    let citations = [];
    if (source) located = locate(source, rules[index]);
    else {
      const matches = [];
      for (const entry of options.basis.entries) {
        if (!compact(entry.text).includes(compact(rules[index].standard || ''))) continue;
        const scoped = sourceIndex(entry.text, { bidSections: [] });
        scoped.selected = lotNumbers(options.basis.title);
        const match = locate(scoped, rules[index]);
        if (match) matches.push({ match, entry });
      }
      if (matches.length === 1) {
        located = matches[0].match;
        citations = matches[0].entry.citations;
      }
    }
    const original = located?.original || '';
    const row = { title, source: original, evidence: [], notes: [], label: labels.uncertain };
    if (citations.length) row.notes.push('招标依据　' + citations.join('；'));
    if (located?.lines) row.notes.push('同一评分标准出现在当前投标范围原文第 ' + located.lines.join('、') + ' 行，合并核验一次。');
    const progress = (n) =>
      onProgress({ completed: index * unit + n, total, title: `第 ${index + 1}/${rules.length} 项 · ${title}` });
    if (!original) {
      row.notes.push('无法确认评分标准与评分项的对应关系，请核对招标原文中的标题、标准及适用标段。');
      console.debug('[scoring-coverage] 无法确认评分标准归属，跳过模型核验', { item: index + 1 });
    } else {
      let invalid = false;
      for (const [i, group] of groups.entries()) {
        progress(i);
        const passages = group.map(({ title, content }, section) => ({ section, title, content }));
        const entries = await ask(
          ai,
          evidenceMessages({ title, standard: original }, passages),
          '评分正文证据检查',
          'evidence',
        );
        for (const entry of entries) {
          const item = Number.isInteger(entry?.section) ? group[entry.section] : null;
          const quote = typeof entry?.quote === 'string' ? entry.quote.trim() : '';
          if (!item || !quote || quote.length > 300 || !item.content.includes(quote) || !item.raw.includes(quote)) {
            invalid = true;
            continue;
          }
          if (!row.evidence.some((e) => e.id === item.id && e.quote === quote))
            row.evidence.push({ id: item.id, title: item.title, quote });
        }
      }
      progress(groups.length);
      if (!row.evidence.length && !invalid) {
        row.label = labels.missing;
        row.notes.push('全部已保存正文均未检出实质性证据，请核实是否需要补充。');
      } else if (invalid || row.evidence.reduce((n, e) => n + e.quote.length, 0) > 16000) {
        row.notes.push('存在无法核实的引文或证据过多，请人工核对。');
      } else {
        const quotes = row.evidence.map(({ title, quote }, index) => ({ index, title, quote }));
        const parts = conditionParts(original);
        const conditions = await ask(
          ai,
          reviewMessages({ title, standard: original, checks: parts.length ? parts : undefined }, quotes),
          '评分条件汇总复核',
          'conditions',
        );
        const statuses = [];
        for (const c of conditions) {
          const refs = c?.references;
          if (
            typeof c?.status !== 'string' ||
            !Object.hasOwn(labels, c.status) ||
            typeof c.requirement !== 'string' ||
            !compact(c.requirement) ||
            !compact(original).includes(compact(c.requirement)) ||
            !Array.isArray(refs) ||
            !refs.every((n) => Number.isInteger(n) && row.evidence[n]) ||
            (c.status === 'missing' && refs.length) ||
            (['met', 'partial'].includes(c.status) && !refs.length) ||
            typeof c.reason !== 'string' ||
            !c.reason.trim()
          ) {
            invalid = true;
            continue;
          }
          statuses.push(c.status);
          row.notes.push(
            `${labels[c.status]} · ${c.requirement}：${c.reason}${refs.length ? '（证据 ' + refs.map((n) => n + 1).join('、') + '）' : ''}`,
          );
        }
        const unchecked = invalid ? [] : uncheckedParts(parts, conditions);
        if (invalid || !statuses.length) row.notes.push('评分条件或证据编号无法核实，请人工检查。');
        else if (unchecked.length) {
          row.notes.push('以下评分条件未能逐项核实，请人工核对：' + unchecked.join('；'));
          console.debug('[scoring-coverage] 条件复核不完整', { item: index + 1, expected: parts.length, unchecked: unchecked.length });
        } else if (!statuses.includes('uncertain'))
          row.label = statuses.every((s) => s === 'missing')
            ? labels.missing
            : statuses.every((s) => s === 'met')
              ? labels.met
              : labels.partial;
      }
    }
    rows.push(row);
    console.debug('[scoring-coverage]', {
      item: index + 1,
      total: rules.length,
      groups: groups.length,
      evidence: row.evidence.length,
      status: row.label,
    });
    options.checkpoint?.(serialize());
    progress(unit);
  }
  return serialize();
}
module.exports = { ask, batches, readReport, checkScoringCoverage, coverageFingerprint, getCurrentCoverageReport };
