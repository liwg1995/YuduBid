function normalizeWordCount(value) {
  const words = Number(value);
  return Math.max(0, Number.isFinite(words) ? Math.round(words) : 0);
}

function wordBudgetGuidance({ minimumWords, maximumWords, sectionWords }) {
  const minimum = Math.max(0, Number(minimumWords) || 0);
  const maximum = Math.max(0, Number(maximumWords) || 0);
  const perSection = Math.max(0, Number(sectionWords) || 0);
  if (!minimum && !maximum && !perSection) return '';
  return `请按篇幅目标规划目录：${minimum ? `全文不少于约 ${minimum} 字；` : ''}${maximum ? `全文尽量不超过约 ${maximum} 字；` : ''}${perSection ? `叶子小节平均约 ${perSection} 字，按评分重要性调整；` : ''}当前章节只承担与其评分要求相称的篇幅，不得为凑字数拆出空泛或重复小节。`;
}

function resolveSectionWordTarget(sectionWords, maximumWords, leafCount) {
  if (!maximumWords || !leafCount) return sectionWords || 0;
  const average = Math.max(1, Math.floor(maximumWords / leafCount));
  return sectionWords > 0 ? Math.min(sectionWords, average) : average;
}

// 与目录规划采用同一全文目标。按已关联的评分/技术条款数平缓加权，避免多条款章节占满篇幅。
function allocateSectionWords(items, { minimumWords, maximumWords, sectionWords, reserved }) {
  const targets = new Map();
  if (!items.length || (!minimumWords && !maximumWords)) return targets;
  const lower = Math.max(0, minimumWords - reserved);
  const upper = maximumWords ? Math.max(0, maximumWords - reserved) : Infinity;
  const preferred = sectionWords ? sectionWords * items.length
    : minimumWords && maximumWords ? Math.round((minimumWords + maximumWords) / 2) - reserved
    : (minimumWords || maximumWords) - reserved;
  const budget = Math.min(upper, Math.max(lower, preferred));
  // 已写稿件占满目标时仍需响应其余条款，不能给模型分配零字或负数字数。
  if (budget < items.length) return targets;
  const rows = items.map((item, index) => {
    const linked = new Set(String(item.source_requirement_id || '').split(',').map(id => id.trim()).filter(id => /^[RST]\d+$/.test(id)));
    return { id: item.id, index, weight: Math.sqrt(Math.max(1, linked.size)) };
  });
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  let remaining = budget;
  for (const row of rows) {
    const exact = 1 + (budget - rows.length) * row.weight / total;
    row.words = Math.floor(exact);
    row.remainder = exact - row.words;
    remaining -= row.words;
  }
  // 最大余数法。余数相同按目录顺序补齐，避免并发完成顺序改变分配结果。
  rows.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  rows.forEach((row, i) => targets.set(row.id, row.words + Number(i < remaining)));
  return targets;
}

module.exports = { normalizeWordCount, wordBudgetGuidance, resolveSectionWordTarget, allocateSectionWords };
