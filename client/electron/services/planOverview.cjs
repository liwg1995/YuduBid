const { isOverviewChapter, overviewWords } = require('../../src/shared/utils/planChapters.mjs');
const { directionDetails } = require('../../src/shared/utils/expansionDirections.mjs');
const { countReadableWords } = require('../utils/wordCount.cjs');

// 只校验本次生成的概述。主动追加时不重新分段用户已有的正文，图表也不计入段数。
function validateOverview(paragraphs, target, words) {
  const issues = [];
  if (paragraphs.length > 2)
    issues.push(`概述实际 ${paragraphs.length} 段，请提炼共同要点，重新归纳成一段，最多两段。`);
  const listMarker = /^(?:[-+*]\s|[•●▪]|[（(][一二三四五六七八九十\d]{1,2}[）)]|[一二三四五六七八九十\d]{1,2}、|\d{1,2}\.\s)/u;
  if (paragraphs.some(text => listMarker.test(text) || /[\u2028\u2029]/u.test(text)))
    issues.push('概述请使用连贯的自然段，去掉分项编号、列表符号和段内换行。');
  if (target <= 5000 && Math.abs(words - target) > target * .1)
    issues.push(`概述实际 ${words} 字，请重新概括至 ${target} 字左右，偏差不超过 10%。`);
  if (issues.length) throw Error(issues.join(''));
}

// 只有单节重写要求和显式逐节设置可覆盖概述默认值，全篇配图、表格比例不参与。
function generationOverview(item, options, requirement = '') {
  if (!isOverviewChapter(item)) return;
  const override = options.overviewOverrides?.[item.chapterKey || item.id] || {};
  if (override.regular) return;
  const intent = requirement ? directionDetails(requirement) : {};
  const requested = Number(requirement.match(/(?:^|[^\d])([1-9]\d{1,3})\s*字/)?.[1]);
  const words = override.words ?? (requested <= 5000 ? requested : overviewWords);
  if (!Number.isInteger(words) || words < 1 || words > 5000) throw Error('概述字数应为 1–5000 的整数。');
  return {
    words,
    figure: override.figure ?? !!intent.wantsFigure,
    table: override.table ?? (!intent.noTable && /(?:用|配|带|附|加|插入|生成|提供|需要|保留|输出|补充)(?:一个|一张|个|张)?(?:[\u4e00-\u9fa5]{0,5})表(?:格|单)?(?:[，,。；、\s]|$)/u.test(requirement)),
  };
}

function checkGeneratedOverview(content, policy) {
  const lines = content.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const divider = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?$/;
  const hasDivider = lines.some(line=>divider.test(line));
  const isTable = line=>line.includes('|') && (hasDivider || /^\||\|.*\|/.test(line));
  const table = lines.filter(isTable);
  const paragraphs = lines.filter(line=>!isTable(line));
  if (/(?:mermaid\.ink\/|<(?:table|svg|img|br|figure|div|p|li)\b|!\[|^#{1,6}\s|^>|^\x60{3}|^(?:图|表)\s*\d+)/im.test(content))
    throw Error('请仅返回概述正文，不要图片、图题、标题、代码或 HTML。');
  if (!policy.table && table.length) throw Error('本节不加表，请将关键事实概括为自然段。');
  if (policy.table && (table.length < 3 || !divider.test(table[1])))
    throw Error('本节已指定配表，请在概述之后另附完整的 Markdown 表格。');
  const words = countReadableWords(paragraphs.join('\n'));
  validateOverview(paragraphs, policy.words, words);
  return { words, paragraphs:paragraphs.length };
}

module.exports = { generationOverview, checkGeneratedOverview, validateOverview };
