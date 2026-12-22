const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');
const { ask, batches, coverageFingerprint, readReport } = require('./scoringCoverage.cjs');
const prompts = require('../../src/shared/prompts/bidDeviation.cjs');

function quantity(text) {
  const values = [
    ...text.matchAll(/(\d+(?:\.\d+)?)\s*(工作日|日历天|日历日|天|小时|分钟|个月|年|Gbps|Mbps|GB|MB|%|台|个|次|秒)/g),
  ];
  if (values.length !== 1) return null;
  const [, n, unit] = values[0];
  const [dimension, factor] = {
    年: ['个月', 12],
    小时: ['秒', 3600],
    分钟: ['秒', 60],
    日历日: ['天', 1],
    日历天: ['天', 1],
    Gbps: ['Mbps', 1000],
  }[unit] || [unit, 1];
  return { dimension, value: Number(n) * factor };
}
// 数值与模型判断冲突时，保留原文供人工核对。
function checkedStatus(rule, match) {
  const a = quantity(rule.quote),
    b = quantity(match.quote);
  if (!a && !b && !/\d/.test(rule.quote)) return match.status;
  if (!a || !b || a.dimension !== b.dimension) return 'uncertain';
  const upper = /不超过|至多|≤|以内|不得超过/.test(rule.quote);
  const lower = /不少于|至少|不低于|≥|以上|不得低于/.test(rule.quote);
  if (upper && lower) return 'uncertain';
  if (!upper && !lower) {
    if (a.value !== b.value && match.status === 'met') return 'uncertain';
    return match.status;
  }
  const expected = (upper ? b.value <= a.value : b.value >= a.value) ? 'met' : 'deviation';
  return expected === match.status ? expected : 'uncertain';
}
async function checkDeviation(ai, state, onProgress = () => {}, options = {}) {
  const groups = batches(state.outlineData?.outline);
  if (!groups.length) throw Error('请先生成并保存正文。');
  const tender = options.basis ? options.basis.entries.map(entry=>entry.text).join('\n') : options.tender || '';
  const chunks = splitUserTextByContextLimit(tender, { triggerChars: 9000, maxChars: 9000 });
  const prior = options.resume ? readReport(state, 'deviationReview') : null;
  const resume = prior?.rules?.length && prior.rows.length < prior.rules.length;
  const rules = resume ? prior.rules : [];
  const rows = resume ? prior.rows : [];
  const fingerprint = coverageFingerprint(state);
  const serialize = () => JSON.stringify({ version: 2, fingerprint, rules, rows, total: rules.length });
  if (!resume) {
    for (const [i, chunk] of chunks.entries()) {
      onProgress({ percent: 20 * i / chunks.length, title: `正在提取招标要求 · 第 ${i+1}/${chunks.length} 段` });
      const source = (chunks[i - 1]?.slice(-500) || '') + chunk;
      const entries = await ask(ai, prompts.requirements(source), '偏离检查提取要求', 'rules');
      for (const entry of entries) {
        const quote = typeof entry?.quote === 'string' ? entry.quote.trim() : '';
        if (
          !quote ||
          quote.length > 500 ||
          !source.includes(quote) ||
          !tender.includes(quote) ||
          (options.basis && !options.basis.entries.some(row => row.text.includes(quote))) ||
          !['工期', '质保期', '技术参数'].includes(entry.category)
        )
          throw Error('未能核对招标要求原文或类型，请重试。');
        if (!rules.some((r) => r.quote === quote && r.category === entry.category))
          rules.push({ category: entry.category, quote });
      }
    }
    console.debug('[bid-deviation] 提取结束', { chunks: chunks.length, characters: tender.length, rules: rules.length });
    if (!rules.length) return serialize();
    options.checkpoint?.(serialize());
  }
  const size = 8,
    total = Math.ceil(rules.length / size) * groups.length;
  for (let start = rows.length; start < rules.length; start += size) {
    const subset = rules.slice(start, start + size).map((rule, index) => ({ ...rule, index }));
    const pending = subset.map((rule) => ({
      title: rule.category,
      source: rule.quote,
      notes: require('./tenderWritingBasis.cjs').citationsFor(options.basis, rule.quote).map(ref=>'招标依据　'+ref),
      evidence: [],
      statuses: new Set(),
    }));
    for (const [i, group] of groups.entries()) {
      const done = (start / size) * groups.length + i;
      onProgress({
        percent: 20 + 75 * done / total,
        title: `已提取 ${rules.length} 项要求 · 正在比对第 ${start + 1}–${start + subset.length} 项 · 正文第 ${i+1}/${groups.length} 批`,
      });
      const sections = group.map(({ title, content }, section) => ({ section, title, content }));
      const checks = await ask(ai, prompts.compare(subset, sections), '偏离检查正文比对', 'checks');
      const seen = new Set();
      for (const check of checks) {
        const index = check?.index;
        if (!Number.isInteger(index) || !pending[index] || seen.has(index) || !Array.isArray(check.matches))
          throw Error('比对项编号无效，请重试。');
        seen.add(index);
        const row = pending[index];
        for (const match of check.matches) {
          const item = Number.isInteger(match?.section) ? group[match.section] : null;
          const quote = typeof match?.quote === 'string' ? match.quote.trim() : '';
          if (
            !item ||
            !quote ||
            quote.length > 500 ||
            !item.content.includes(quote) ||
            !item.raw.includes(quote) ||
            !['met', 'deviation', 'uncertain'].includes(match.status) ||
            typeof match.reason !== 'string' ||
            !match.reason.trim()
          ) {
            row.statuses.add('uncertain');
            row.notes.push('有引文或判断依据无法核实，请手动对照正文。');
            continue;
          }
          const status = checkedStatus(subset[index], { ...match, quote });
          row.statuses.add(status);
          if (row.evidence.some((e) => e.id === item.id && e.quote === quote)) continue;
          row.evidence.push({ id: item.id, title: item.title, quote });
          row.notes.push(
            '证据 ' +
              row.evidence.length +
              ' · ' +
              (status !== match.status ? '数值、单位或比较结果需复核。' : match.reason.slice(0, 300)),
          );
        }
      }
      if (seen.size !== subset.length) throw Error('模型未逐条完成比对，请继续检查。');
    }
    for (const { statuses, ...row } of pending) {
      const label = !statuses.size
        ? '疑似遗漏'
        : statuses.size > 1
          ? '待核验'
          : statuses.has('met')
            ? '已找到响应'
            : statuses.has('deviation')
              ? '疑似偏离'
              : '待核验';
      if (statuses.size > 1) row.notes.push('各处证据判断不一致，请逐一复核。');
      rows.push({ ...row, label });
    }
    options.checkpoint?.(serialize());
  }
  return serialize();
}
module.exports = { checkDeviation };
