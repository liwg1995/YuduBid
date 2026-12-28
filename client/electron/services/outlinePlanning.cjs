const { contentChapters, isOverviewChapter, outlineBudget, overviewWords } = require('../../src/shared/utils/planChapters.mjs');
const { batchIndicators } = require('./documentIndicators.cjs');

const key = text => String(text || '').replace(/[\s\p{P}]/gu, '').toLowerCase();

function planRoots(roots, groups, points) {
  const owners = new Map();
  const names = roots.map(root => ({ id:root.id, title:key(root.title) }));
  const weights = new Map();
  for (const point of points) {
    const label = key(point.group || point.title);
    if (!label) continue;
    const exact = names.filter(name => name.title === label);
    const candidates = exact.length ? exact : names.filter(name => label.length >= 2 && name.title.includes(label));
    if (candidates.length !== 1) continue;
    const id = candidates[0].id;
    owners.set(point.id, id);
    weights.set(id, (weights.get(id) || 0) + (point.weight || 1));
  }
  const items = roots.map(root => {
    const group = groups.find(group => group.requirement_id === root.source_requirement_id);
    return { ...root, weight: weights.get(root.id) || group?.detail_points?.length || 1 };
  });
  return { items, owners };
}

function confirmPlan(payload, items, owners, answer) {
  const edits = new Map(answer.items.map(root => [root.id, root]));
  const selected = items.filter(root => edits.has(root.id));
  if (!selected.length) throw new Error('请至少保留一个一级目录');
  // 保留原始细项和确认前的归属。已选章沿用新编号与新标题，未选章只保留原名供报告核对。
  const branches = new Map(items.map(root => [root.id, {title:root.title}]));
  const budget = outlineBudget(selected, payload, answer.leafTargets);
  payload.targets = new Map();
  const confirmed = selected.map((root, i) => {
    const id = String(i + 1);
    const edit = edits.get(root.id);
    branches.set(root.id, {id, title:edit.title});
    if (budget) payload.targets.set(id, budget.targets[root.id]);
    const item = { id, title: edit.title, description: edit.description };
    if (root.source_requirement_id) {
      item.source_requirement_id = root.source_requirement_id;
      item.source_requirement_title = root.source_requirement_title;
    }
    return item;
  });
  payload.pointOwners = new Map([...owners].map(([pointId, rootId]) => [pointId, branches.get(rootId)]));
  payload.wrongByRoot = new Map();
  return confirmed;
}

// 未能唯一定位的细项仍允许跨章安排。旧任务没有确认映射，沿用原有编号关联。
function belongsToRoot(payload, id, rootId) {
  const owner = payload?.pointOwners?.get(id);
  return !owner || owner.id === rootId;
}

function branchInstructions(payload, root, group) {
  const target = payload.targets?.get(root.id);
  const clauses = payload.points.filter(point => belongsToRoot(payload, point.id, root.id));
  const points = batchIndicators({ scores: [], clauses }, [{
    title: root.title, parents: [root.description || ''], children: group?.detail_points || [],
  }]);
  const lines = [];
  if (target) lines.push(`本章建议约 ${target} 个普通末级小节，不含概述。材料不足时少写，禁止凑数、重复拆分或编造事实。`);
  if (root.children?.length) lines.push('在此章原目录上按意见修订，保留其他有效内容：' + JSON.stringify(root.children));
  if (points.length) lines.push('请在实际承接细项的末级小节上增加 indicatorIds 字符串数组，仅可引用以下编号，可跨小节承接。不相关的留空。',
    ...points.map(point => `${point.id} ${point.group || ''} ${point.standard}`));
  return { points, messages: lines.length ? [{role:'user', content:lines.join('\n')}] : [] };
}

function bindChildren(children, points, payload, rootId) {
  const allowed = new Map(points.map(point => [point.id, point]));
  const wrong = new Set();
  for (const item of contentChapters(children)) {
    const ids = new Set();
    if (!item.children?.length) {
      for (const id of (item.source_requirement_id || '').split(',').map(x => x.trim()).filter(Boolean)) {
        if (!belongsToRoot(payload, id, rootId)) wrong.add(id);
        else if (allowed.has(id)) ids.add(id);
      }
    }
    delete item.source_requirement_id;
    delete item.source_requirement_title;
    delete item.content;
    if (ids.size) {
      item.source_requirement_id = [...ids].join(',');
      item.source_requirement_title = [...ids].map(id => allowed.get(id).title).join('、');
    }
  }
  // 错章编号不写入正文取材依据。局部修订时只替换当前章的错配记录。
  payload?.wrongByRoot?.set(rootId, wrong);
}

function planReport(payload, roots, { selectedOnly = false } = {}) {
  const linked = new Map();
  const wrong = new Set();
  const chapters = roots.map(root => {
    for (const id of payload.wrongByRoot?.get(root.id) || []) wrong.add(id);
    const entries = contentChapters([root]);
    for (const item of entries) {
      if (item.children?.length) continue;
      for (const id of (item.source_requirement_id || '').split(',').map(x => x.trim()).filter(Boolean)) {
        if (!belongsToRoot(payload, id, root.id)) {
          wrong.add(id);
          continue;
        }
        if (!linked.has(id)) linked.set(id, []);
        linked.get(id).push(item.id + ' ' + item.title);
      }
    }
    const actual = entries.filter(item => !isOverviewChapter(item)).length;
    const target = payload.targets?.get(root.id);
    return { title: root.title, target, actual, overviewWords: (entries.length - actual) * overviewWords };
  });
  const points = [];
  for (const {id, title, source} of payload.points) {
    const owner = payload.pointOwners?.get(id);
    const point = {id, title, source, chapters:linked.get(id) || []};
    if (owner && !owner.id) {
      if (selectedOnly) continue;
      point.excludedRoot = owner.title;
    } else if (owner && !point.chapters.length && wrong.has(id)) {
      point.wrongRoot = owner.title;
    }
    points.push(point);
  }
  return { points, chapters };
}

function reviewItems(roots, review) {
  const notes = new Map(roots.map(root => [root.id, []]));
  for (const entry of review.issues || []) {
    if (notes.has(entry.id)) notes.get(entry.id).push(entry.text);
    else if (!entry.id) {
      const numbers = [...entry.text.matchAll(/第\s*(\d+)\s*章/g)].map(match => match[1]);
      const hits = roots.filter(root => entry.text.includes(root.title) || numbers.includes(root.id));
      if (hits.length === 1) notes.get(hits[0].id).push(entry.text);
    }
  }
  return roots.map(({ id, title }) => ({
    id, title, reason: notes.get(id).join('；'), recommended: roots.length === 1 || notes.get(id).length > 0,
  }));
}

module.exports = { planRoots, confirmPlan, branchInstructions, bindChildren, planReport, reviewItems };
