const { expansionWords } = require('../../src/shared/utils/expansionText.mjs');

function chapterContexts(layout) {
  const stack = [], contexts = new Map(), siblings = new Map();
  for (const {item, level} of layout) {
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1)?.item.id || '';
    if (!siblings.has(parent)) siblings.set(parent, []);
    const group = siblings.get(parent);
    group.push(item);
    contexts.set(item.id, { parentChapters:stack.map(entry => entry.item), path: [...stack.map(entry => entry.item.title), item.title].join(' > '), group });
    stack.push({item, level});
  }
  for (const [id,entry] of contexts) entry.childTitles = (siblings.get(id) || []).map(item=>item.title);
  return contexts;
}

function keywords(text) {
  const result = new Set(text.toLowerCase().match(/[a-z0-9]{2,}/g) || []);
  for (const match of text.matchAll(/(?=([\u4e00-\u9fff]{2}))/g)) result.add(match[1]);
  return result;
}

// 长条目按重叠窗口匹配，送入提示词的片段与计分片段相同。
function chapterKnowledge(records, entry, item, direction) {
  if (!records.length) return [];
  const query = [...keywords(entry.path + ' ' + direction + ' ' + (item.description || '').slice(0, 500))];
  function score(text) {
    const lower = text.toLowerCase();
    return query.reduce((sum, term) => sum + Number(lower.includes(term)), 0);
  }
  const width = 1800;
  const rank = records.map(record => {
    const content = record.content;
    let start = 0, best = -1;
    for (let offset = 0; ; offset += 1200) {
      const at = Math.min(offset, Math.max(0, content.length - width));
      const points = score(content.slice(at, at + width));
      if (points > best) { best = points; start = at; }
      if (at + width >= content.length || points === query.length) break;
    }
    return { record, start, score: best + 3 * score(record.title) };
  });
  return rank.filter(hit => hit.score > 0).sort((a,b) => b.score - a.score).slice(0, 5)
    .map(({record,start}) => ({ ...record, offset:start, content:record.content.slice(start,start + width) }));
}

function chapterContext(context, entry, item) {
  const { knowledgeBySection, ...common } = context;
  const knowledgeItems = (knowledgeBySection[item.id] || []).map(({title,content}) => ({title,content}));
  return { ...common, knowledgeItems, chapterPath:entry.path,
    siblings:entry.group.filter(other => other.id !== item.id).slice(0, 12).map(other => other.title) };
}

function weight(item, requirements) {
  if (/编制依据|名词|术语|概述|背景|参考文件/.test(item.title)) return 1;
  const core = /架构|实施|设计|技术|功能|性能|部署|验收|安全/.test(item.title);
  return (core ? 4 : 2) + (requirements.includes(item.title) ? 1 : 0) + Math.min(1, expansionWords(item.description) / 1000);
}

function allocate(ids, options, layout, phases, completed, deficit, sectionOptions, context) {
  const fresh = ids.filter(id => !completed.has(id) && phases[id]?.targetWords == null);
  if (options.allocation === 'manual') {
    for (const id of fresh) (phases[id] ||= {}).targetWords = sectionOptions[id].words;
    return;
  }
  const pending = new Set(fresh);
  const overviews = new Set(options.overviewIds);
  const roots = [], stack = [];
  // 只将选中的概述作为分配节点，未参与扩写的中间目录不占预算。
  for (const {item,level} of layout) {
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    if (!pending.has(item.id)) continue;
    const node = {item, level, children:[]};
    (stack.at(-1)?.children ?? roots).push(node);
    if (overviews.has(item.id)) stack.push(node);
  }
  const measure = node => {
    node.weight = node.children.length
      ? node.children.reduce((sum,child)=>sum + measure(child),0)
      : options.allocation === 'smart' ? weight(node.item,context.technicalRequirements) : 1;
    return node.weight;
  };
  roots.forEach(measure);
  const distribute = (nodes, budget) => {
    const sum = nodes.reduce((total,node)=>total + node.weight,0);
    let cumulative = 0, assigned = 0;
    for (const node of nodes) {
      cumulative += node.weight;
      const end = Math.round(budget * cumulative / sum);
      const share = end - assigned;
      assigned = end;
      const phase = phases[node.item.id] ||= {};
      phase.targetWords = node.children.length ? Math.round(share * 0.1) : share;
      if (node.children.length) distribute(node.children, share - phase.targetWords);
    }
  };
  distribute(roots,deficit);
}

function illustrationOrder(ids, available) {
  return ids.slice().sort((a,b) => {
    const score = id => /流程|部署|架构|拓扑|计划|进度|组织|数据流|交互/.test(available.get(id).title) ? 1 : 0;
    return score(b) - score(a);
  });
}
module.exports = { chapterContexts, chapterContext, chapterKnowledge, allocate, illustrationOrder };
