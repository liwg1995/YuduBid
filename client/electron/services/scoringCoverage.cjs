const { createHash } = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');
const { scoringRules } = require('../../src/shared/utils/scoringRules.mjs');
const { evidenceMessages, reviewMessages } = require('../../src/shared/prompts/scoringCoverage.cjs');

function coverageFingerprint(state) {
  function outline(items) {
    return (items || []).map((item) => [item.id, item.title, item.content || '', outline(item.children)]);
  }
  return createHash('sha256')
    .update(
      JSON.stringify([
        state.tenderFile?.contentHash,
        state.selectedBidSectionId,
        state.techRequirements,
        outline(state.outlineData?.outline),
      ]),
    )
    .digest('hex');
}

const labels = { met: '已找到响应', partial: '响应不足', missing: '疑似遗漏', uncertain: '待核验' };
const compact = (text) => text.replace(/[\s*|]/g, '');
function locate(source, standard, title) {
  const key = compact(standard);
  if (!key || /^(未提供|未提及|无|未明确|未说明|不详|待确认)$/.test(key)) return '';
  if (!title || title === '未命名评分项' || !source.text.includes(compact(title))) return '';
  const start = source.text.indexOf(key);
  if (start < 0 || source.text.indexOf(key, start + 1) !== -1) return '';
  return source.raw.slice(source.offsets[start], source.offsets[start + key.length - 1] + 1);
}
function sourceIndex(raw) {
  const offsets = [];
  for (const match of raw.matchAll(/[^\s*|]/g)) offsets.push(match.index);
  return { raw, text: compact(raw), offsets };
}
function readReport(state, key='scoringCoverage') {
  const task = state.bidAnalysisTasks?.[key];
  if (!task?.content) return null;
  try {
    const data = JSON.parse(task.content);
    if (data.version === 2 && data.fingerprint === coverageFingerprint(state) && Array.isArray(data.rows)) return data;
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
async function checkScoringCoverage(ai, state, onProgress = () => {}, options = {}) {
  const rules = scoringRules(state.techRequirements);
  if (!rules.length) throw Error('未找到结构化技术评分项，请先提取技术评分要求');
  const groups = batches(state.outlineData?.outline);
  if (!groups.length) throw Error('请先生成并保存正文，再检查评分覆盖');
  const source = sourceIndex(options.tender || '');
  const fingerprint = coverageFingerprint(state);
  const prior = options.resume ? readReport(state) : null;
  const rows = prior?.total === rules.length && prior.rows.length < rules.length ? prior.rows : [];
  const serialize = () => JSON.stringify({ version: 2, fingerprint, rows, total: rules.length });
  const unit = groups.length + 1,
    total = unit * rules.length;
  for (let index = rows.length; index < rules.length; index++) {
    const { title, standard } = rules[index];
    const original = locate(source, standard, title);
    const row = { title, source: original, evidence: [], notes: [], label: labels.uncertain };
    const progress = (n) =>
      onProgress({ completed: index * unit + n, total, title: `第 ${index + 1}/${rules.length} 项 · ${title}` });
    if (!original) {
      row.notes.push('招标文件未找到相关内容，请手动查验。评分标准未能唯一定位，无法判断是否遗漏。');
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
        const conditions = await ask(
          ai,
          reviewMessages({ title, standard: original }, quotes),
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
        if (invalid || !statuses.length) row.notes.push('评分条件或证据编号无法核实，请人工检查。');
        else if (!statuses.includes('uncertain'))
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
