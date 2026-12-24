const { randomUUID } = require('node:crypto');
const { automaticChildren } = require('../../src/shared/utils/expansionChapterLabels.mjs');
const { inspectOriginalDocx, planExpansionLayout, isNewExpansionChapter } = require('./planExpansion.cjs');
const { insertSubchapters } = require('./planExpansionSubchapters.cjs');

function reviewState(runtime) {
  return structuredClone(runtime?.review || { owners: {}, versions: {}, records: {} });
}

function childEnd(layout, index) {
  let end = index + 1;
  while (end < layout.length && layout[end].level > layout[index].level) end++;
  return end;
}

// 只接管来源可验证且没有人工后代的自动目录。旧项目缺少来源时一律保守保留。
function ownedChildren(layout, review, id) {
  return automaticChildren(layout.map(entry=>entry.item),layout,review.owners).get(id) || [];
}

// 父节与它要替换的自动下级合并为一个工作项，断点仅恢复已确认的范围。
function prepareRebuilds(layout, review, selectedIds, options, runtime, completed) {
  const groups = automaticChildren(layout.map(entry=>entry.item),layout,review.owners);
  const rebuilds = new Map();
  const excluded = new Set();
  const scopes = {...runtime?.rebuildScopes};
  for (const id of selectedIds) {
    if (completed.has(id)) continue;
    const saved = scopes[id];
    if (runtime && !saved) continue;
    const children = groups.get(id) || [];
    if (saved && (saved.ids.length!==children.length || children.some((item,i)=>item.id!==saved.ids[i])))
      throw Error('自动下级目录已变化，请结束旧任务后重新选择章节。');
    if (!children.length) continue;
    const count = saved?.count ?? options.subchapterCount ?? children.length;
    scopes[id] = {count,ids:children.map(child=>child.id)};
    rebuilds.set(id,{children,count});
    children.forEach(child=>excluded.add(child.id));
  }
  if (!runtime && !rebuilds.size) throw Error('请勾选含可重建自动下级的上级目录。');
  console.debug('[plan-expansion:rebuild]', {parents:rebuilds.size, children:excluded.size, resume:!!runtime});
  return {rebuilds,excluded,scopes};
}

function snapshot(layout, review, item, sections) {
  const children = ownedChildren(layout, review, item.id);
  if (!item.content?.trim() && !children.length) return;
  const previous = review.versions[item.id] || [];
  const version = {
    key:randomUUID(), date:sections[item.id]?.updated_at || new Date().toISOString(),
    summarySourceWords:item.summarySourceWords, summaryOnly:item.summaryOnly, sourceReplaced:item.sourceReplaced, content:item.content || '', error:sections[item.id]?.error, children:structuredClone(children),
    ...review.records[item.id],
  };
  review.versions[item.id] = [version, ...previous].slice(0, 3);
}

function clearPendingFigures(review,id) {
  delete review.figureFailures?.[id];
  delete review.figureFailureReasons?.[id];
  delete review.figureDirections?.[id];
  delete review.flowTableFailures?.[id];
  delete review.failedSvgModes?.[id];
  delete review.failedVisioModes?.[id];
  delete review.failedSvgDirections?.[id];
}

function replaceChildren(layout, outline, review, item, children, sections) {
  const old = ownedChildren(layout, review, item.id);
  for (const child of old) {
    const index = layout.findIndex(entry => entry.item === child);
    outline.splice(index, 1);
    layout.splice(index, 1);
    delete sections[child.id];
    delete review.owners[child.id];
    delete review.records[child.id];
    delete review.versions[child.id];
    clearPendingFigures(review,child.id);
  }
  insertSubchapters(layout, outline, item, children);
  for (const child of children) {
    review.owners[child.id] = item.id;
    sections[child.id] = success(child);
  }
}

function success(item) {
  return { id:item.id, title:item.title, content:item.content || '', status:'success', updated_at:new Date().toISOString() };
}

function manageExpansion(state, input) {
  const { action, id } = input;
  const outlineData = structuredClone(state.outlineData);
  const source = inspectOriginalDocx(state.originalPlanFile?.sourcePath);
  const layout = planExpansionLayout(source, outlineData);
  const outline = outlineData.outline;
  const index = outline.findIndex(item => item.id === id);
  if (index < 0) throw new Error('章节已变更，请重新打开项目。');
  const item = outline[index];
  const runtime = structuredClone(state.contentGenerationRuntime || {});
  const review = reviewState(runtime);
  const sections = { ...state.contentGenerationSections };
  if (state.contentGenerationTask?.status === 'error' && action !== 'accept') {
    throw new Error('请先继续未完成章节或结束失败任务，再调整目录或恢复版本。');
  }
  let activeId = id;
  if (action === 'figure') {
    if (typeof input.content !== 'string' || (item.content || '') !== input.expected) throw new Error('章节已变化，请重新打开');
    snapshot(layout,review,item,sections);
    item.content=input.content;
    sections[id]={...success(item),error:sections[id]?.error};
  } else if (action === 'dismissFigures') {
    if (!review.figureFailures?.[id]?.length) throw Error('本节没有待重试的配图。');
    clearPendingFigures(review,id);
  } else if (action === 'accept') {
    if (!sections[id]?.error?.startsWith('待核验')) throw new Error('该章节没有待核验内容。');
    sections[id] = success(item);
  } else if (action === 'restore') {
    const version = review.versions[id]?.find(entry => entry.key === input.key);
    if (!version) throw new Error('找不到该历史版本。');
    snapshot(layout, review, item, sections);
    clearPendingFigures(review,id);
    item.content = version.content;
    item.summarySourceWords = version.summarySourceWords;
    item.summaryOnly = version.summaryOnly;
    item.sourceReplaced = version.sourceReplaced;
    sections[id] = { ...success(item), error:version.error };
    review.records[id] = { model:version.model, direction:version.direction, references:version.references, summarySourceWords:item.summarySourceWords, summaryOnly:item.summaryOnly, sourceReplaced:item.sourceReplaced };
    if (input.includeChildren) {
      const children = structuredClone(version.children || []);
      const owned = new Set(ownedChildren(layout, review, id).map(child => child.id));
      if (children.some(child => outline.some(other => other.id === child.id && !owned.has(other.id)))) {
        throw new Error('对应目录已手动修改，请仅恢复正文。');
      }
      replaceChildren(layout, outline, review, item, children, sections);
    }
  } else {
    if (!isNewExpansionChapter(item)) throw new Error('原稿目录不可删除或移动。');
    const end = childEnd(layout, index);
    const level = layout[index].level;
    if (action === 'up' || action === 'down') {
      const other = action === 'up' ? layout.slice(0,index).findLastIndex(entry => entry.level <= level) : end;
      if (!layout[other]?.added || layout[other].level !== level) throw new Error('只能与相邻的同级新增目录交换位置。');
      const destination = action === 'up' ? other : childEnd(layout, other) - (end - index);
      const group = outline.splice(index,end-index);
      outline.splice(destination,0,...group);
      delete review.owners[id];
      delete review.owners[layout[other].item.id];
    } else if (['delete','merge','join'].includes(action)) {
      if (end !== index + 1) throw new Error('请先处理本节下的子目录。');
      if (action !== 'delete') {
        const target = action === 'join' ? index - 1 : layout.slice(0,index).findLastIndex(entry => entry.level < level);
        if (!layout[target] || (action === 'join' && layout[target].level !== level)) throw new Error('找不到可合并的上节或父章节。');
        const parent = outline[target];
        snapshot(layout, review, parent, sections);
        parent.content = [parent.content, item.content].filter(Boolean).join('\n\n');
        sections[parent.id] = { ...success(parent), error:sections[parent.id]?.error || sections[id]?.error };
        activeId = parent.id;
        delete review.owners[parent.id];
      } else activeId = outline[index-1]?.id || outline[0].id;
      outline.splice(index,1);
      delete sections[id];
      delete review.owners[id];
      delete review.records[id];
      delete review.versions[id];
      clearPendingFigures(review,id);
    } else throw new Error('不支持的目录操作。');
  }
  planExpansionLayout(source, outlineData);
  runtime.review = review;
  return { activeId, patch:{ outlineData, contentGenerationSections:sections, contentGenerationRuntime:runtime } };
}
module.exports = { reviewState, prepareRebuilds, ownedChildren, snapshot, replaceChildren, manageExpansion, success, clearPendingFigures };
