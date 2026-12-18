const { randomUUID } = require('node:crypto');
const { buildExpansionSubchaptersPrompt } = require('../../src/shared/prompts/planExpansionPrompts.cjs');

// 仅拆分本次新增的纯文本。表格随前一段移动，旧正文和图示不交给模型重写。
function groupParagraphs(text) {
  const groups = [];
  for (const block of text.trim().split(/\n\s*\n/).filter(Boolean)) {
    if (block.startsWith('|') && groups.length) {
      groups[groups.length - 1] += '\n\n' + block;
      continue;
    }
    if (block.length <= 600) {
      groups.push(block);
      continue;
    }
    let part = '';
    for (const sentence of block.split(/(?<=[。！？])/u)) {
      part += sentence;
      if (part.length >= 250) {
        groups.push(part);
        part = '';
      }
    }
    if (part) groups.push(part);
  }
  return groups;
}

async function planSubchapters({ aiService, signal, layout, item, content, offset, count, direction, onStart }) {
  const index = layout.findIndex(entry => entry.item.id === item.id);
  const parent = layout[index];
  if (parent.level >= 9) throw new Error('已达到九级目录，无法继续创建下级。');
  if (!parent.added && !parent.anchor.headingXml) throw new Error('原稿开头没有标题，无法创建下级。');
  const groups = groupParagraphs(content.slice(offset));
  if (groups.length < (count ?? 2) + 1) throw new Error(`新增正文只有 ${groups.length} 段，保留概述后不足以拆分 ${count ?? 2} 个下级目录。`);
  const existing = new Set([item.title]);
  let end = index + 1;
  while (end < layout.length && layout[end].level > parent.level) {
    if (layout[end].level === parent.level + 1) existing.add(layout[end].item.title);
    end++;
  }
  onStart();
  const samples = groups.map(group => group.split('\n')[0].slice(0, 240));
  const messages = buildExpansionSubchaptersPrompt(item.title, [...existing], samples, count, direction);
  const request = () => aiService.collectJsonResponse({ messages, temperature: 0.2, logTitle: '方案扩写-下级目录', signal });
  let headings = (await request())?.headings;
  if (count && headings?.length !== count && !signal?.aborted) {
    messages.push({ role: 'user', content: `上次返回数量不符，请重新分组，headings 数组必须恰好包含 ${count} 项。` });
    headings = (await request())?.headings;
  }
  if (!count && Array.isArray(headings) && !headings.length) throw new Error('模型未识别出多个主题，可指定下级数量后重试。');
  if (!Array.isArray(headings) || (count ? headings.length !== count : headings.length < 2 || headings.length > 8)) {
    throw new Error('下级目录数量不符合要求');
  }
  const children = headings.map((heading, i) => {
    const title = typeof heading?.title === 'string' ? heading.title.trim() : '';
    const start = heading?.start;
    if (!title || title.length > 120 || /[\x00-\x1f]|^#|^\d+(?:[.、]|\s)/.test(title) || existing.has(title)
        || !Number.isInteger(start) || start > groups.length || (i ? start <= headings[i - 1].start : start !== 2)) {
      throw new Error('下级目录标题或段落位置无效');
    }
    existing.add(title);
    return {
      id: 'expansion-new-' + randomUUID(), title, expansionLevel: parent.level + 1,
      description: `围绕“${item.title}”中的“${title}”展开，结合技术要求说明具体做法。`,
      content: groups.slice(start - 1, i + 1 < headings.length ? headings[i + 1]?.start - 1 : groups.length).join('\n\n'),
    };
  });
  return {
    intro: [content.slice(0, offset), groups[0]].filter(Boolean).join('\n\n'),
    children,
  };
}

// 父子章节可能并发完成，提交时按最新层级重新定位整个子树的末尾。
function insertSubchapters(layout, outline, item, children) {
  const index = layout.findIndex(entry => entry.item.id === item.id);
  const parent = layout[index];
  let position = index + 1;
  while (position < layout.length && layout[position].level > parent.level) position++;
  layout.splice(position, 0, ...children.map(child => ({ item: child, added: true, level: child.expansionLevel })));
  outline.splice(position, 0, ...children);
}

module.exports = { planSubchapters, insertSubchapters };
