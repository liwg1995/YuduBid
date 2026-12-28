const { createHash, randomUUID } = require('node:crypto');
const { contentChapters, isBookProtected } = require('../../src/shared/utils/planChapters.mjs');
const { revisionMessages } = require('../../src/shared/prompts/contentRevision.cjs');

const stale = '目录、标段或正文已变化，请重新生成修改预览。';
const staleReview = '正文或质量核查依据已变化，请刷新综合质量报告再重写。';
const invalid = '建议无法唯一定位或会改变文档结构，请调整要求后重试。';
const live = task => ['running', 'pausing', 'stopping'].includes(task?.status);
const fingerprint = state => createHash('sha256').update(JSON.stringify([
  state.tenderFile?.contentHash, state.selectedBidSectionId,
  contentChapters(state.outlineData?.outline).map(c => [c.chapterKey, c.id, c.title, c.content]),
])).digest('hex');

async function markdownParser() {
  const [{ unified }, { default: parse }, { default: gfm }] = await Promise.all([import('unified'), import('remark-parse'), import('remark-gfm')]);
  return unified().use(parse).use(gfm);
}

// 只允许编辑 Markdown 正文文字和表格单元格。代码、插图、引用地址、标题及 HTML 保持原字节。
function textParts(parser, chapter) {
  const content = chapter.content;
  const parts = [];
  const structure = [];
  function visit(node) {
    const start = node.position.start.offset;
    const end = node.position.end.offset;
    if (node.type === 'text') {
      const raw = content.slice(start, end);
      for (const match of raw.matchAll(/[^\r\n]+/gu)) {
        if (match[0].trim()) parts.push({ nodeId: chapter.id, title: chapter.title, start: start + match.index, text: match[0] });
      }
      return;
    }
    if (!node.children || ['heading', 'link', 'linkReference', 'definition'].includes(node.type)) {
      structure.push([node.type, content.slice(start, end)]);
      return;
    }
    structure.push([node.type, node.align, node.start, node.checked]);
    node.children.forEach(visit);
    structure.push(null);
  }
  visit(parser.parse(content));
  return { parts, structure: JSON.stringify(structure) };
}

function batches(parts) {
  const groups = [];
  let group = [], size = 0;
  for (const part of parts) {
    let offset = 0;
    while (offset < part.text.length) {
      let end = Math.min(offset + 2000, part.text.length);
      if (end < part.text.length) {
        const split = part.text.lastIndexOf('。', end - 1);
        if (split > offset + 800) end = split + 1;
        if (/[\uD800-\uDBFF]/.test(part.text[end - 1])) end--;
      }
      const text = part.text.slice(offset, end);
      const cost = text.length + Math.min(part.title.length, 100) + 60;
      if (size + cost > 5500 && group.length) {
        groups.push(group);
        group = [];
        size = 0;
      }
      group.push({ ...part, text, start: part.start + offset });
      size += cost;
      offset = end;
    }
  }
  if (group.length) groups.push(group);
  return groups;
}

function plain(text) {
  return typeof text === 'string' && text.length <= 4000 && !/[\x00-\x1F\x7F]|<[/!?a-z]|!\[|\]\(|`|https?:\/\/|yibiao-asset:/i.test(text);
}

function modelEdits(data, group) {
  if (!Array.isArray(data?.edits) || !Array.isArray(data?.notes || [])) throw Error('模型返回的修改列表格式不正确。');
  const partFor = id => {
    if (!Number.isInteger(id) || !group[id - 1]) throw Error(invalid);
    return group[id - 1];
  };
  const notes = (data.notes || []).map(({ id, reason }) => {
    const part = partFor(id);
    if (typeof reason !== 'string' || !reason.trim()) throw Error(invalid);
    return { nodeId: part.nodeId, reason: reason.slice(0, 500) };
  });
  const edits = [];
  for (const { id, before, after, reason } of data.edits) {
    const part = partFor(id);
    if (!plain(after) || !after.trim() || typeof before !== 'string' || !before.trim()) throw Error(invalid);
    const offset = part.text.indexOf(before);
    if (offset < 0 || offset !== part.text.lastIndexOf(before)) throw Error(invalid);
    if (before === after) continue;
    const start = part.start + offset;
    if (edits.some(e => e.nodeId === part.nodeId && start < e.start + e.before.length && start + before.length > e.start)) throw Error(invalid);
    edits.push({ nodeId: part.nodeId, start, before, after, reason: typeof reason === 'string' ? reason.slice(0, 300) : '' });
  }
  return { edits, notes };
}

function replacements(parts, find, replace) {
  const edits = [];
  for (const { nodeId, start, text } of parts) {
    for (let pos = text.indexOf(find); pos >= 0; pos = text.indexOf(find, pos + find.length)) {
      if ((edits.length + 1) * (find.length + replace.length + 80) > 12000000) {
        throw Error('替换结果过大，请缩小章节范围或使用更精确的查找文字。');
      }
      edits.push({ nodeId, start: start + pos, before: find, after: replace });
    }
  }
  return edits;
}

// 只接收项目、报告签名和索引。模型依据由 Main 从当前报告重建，不接受 Renderer 拼接的证据。
async function currentReport(store, projectId, expected, options) {
  const { createQualityService } = require('./bidQuality.cjs');
  const report = await createQualityService(() => store).inspect(projectId, options);
  if (report.fingerprint !== expected) throw Error(staleReview);
  return report;
}

function currentEvidence(state, draft) {
  return !draft?.review || draft.review.version === require('./bidQuality.cjs').qualityInputVersion(state, draft.review.reportVersion || 1);
}

async function reviewDraft(store, request, state) {
  const { projectId, nodeId, indices, instruction } = request;
  if (!projectId || typeof nodeId !== 'string' || !Array.isArray(indices) || !indices.length ||
    indices.some(i => !Number.isSafeInteger(i) || i < 0)) throw Error('请选择本节需要处理的问题。');
  if (typeof instruction !== 'string' || instruction.length > 1000) throw Error('补充要求不能超过 1000 字。');
  const report = await currentReport(store, projectId, request.fingerprint);
  const issues = [...new Set(indices)].map(index => {
    const issue = report.issues[index];
    if (!issue || issue.category === 'figures' || issue.category === 'forms' || issue.level === 'pending') throw Error('所选问题不支持文字重写。');
    if (issue.evidence) throw Error('资质、业绩和产品参数需要核对原件，不能由模型补写证明。');
    const local = issue.places.filter(place => place.id === nodeId);
    if (!local.length) throw Error('所选问题不属于当前章节。');
    // 跨章冲突只带本节摘录及每个对照值的一处证据，不发送其他章节全文。
    const examples = new Map();
    for (const place of issue.places) {
      const key = place.value || place.quote;
      if (place.id !== nodeId && !examples.has(key)) examples.set(key, place);
    }
    return { ...issue, places: [...local, ...examples.values()] };
  });
  if (JSON.stringify(issues).length > 12000) throw Error('本次问题依据较长，请减少勾选的问题，分次处理。');
  const draft = prepare(state, {
    mode: 'ai', nodeIds: [nodeId], source: fingerprint(state),
    instruction: instruction.trim() || '根据选定问题和可核实的依据重写本节相关文字，逐项说明理由。',
  });
  draft.review = {
    nodeId, issues, reportVersion: 3, fingerprint: report.fingerprint, version: require('./bidQuality.cjs').qualityInputVersion(state),
  };
  return draft;
}

function prepare(state, request, draft) {
  const source = fingerprint(state);
  if (request.source !== source || (draft && draft.source !== source)) throw Error(stale);
  if (draft) {
    if (draft.id !== request.id || draft.mode !== 'ai' || draft.complete) throw Error('没有可继续的修改任务。');
    return draft;
  }
  const { nodeIds, mode, instruction, find, replace } = request;
  const ids = new Set(contentChapters(state.outlineData?.outline).filter(c => c.content?.trim() && !isBookProtected(c)).map(c => c.id));
  if (!Array.isArray(nodeIds) || !nodeIds.length || nodeIds.some(id => !ids.has(id))) throw Error('请选择有正文的章节。');
  if (mode === 'ai') {
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 2000) throw Error('请输入 2000 字以内的调整要求。');
  } else if (mode !== 'replace' || typeof find !== 'string' || !find.trim() || find.length > 500 ||
    !plain(replace) || find === replace || !replace.trim()) throw Error('请填写不同的查找和替换文字，替换内容须为单行纯文本。');
  return {
    id: randomUUID(), source, mode, nodeIds: [...new Set(nodeIds)], done: 0, complete: false, edits: [], notes: [],
    ...(mode === 'ai' ? { instruction: instruction.trim() } : { find, replace }),
  };
}

// 单独复核表达问题时，只发送所选原文所在的段落。重复摘录无法唯一定位时留给用户核对。
function writingParts(chapter, parts, draft) {
  const ranges = [];
  for (const issue of draft.review.issues) {
    for (const { id, quote } of issue.places) {
      if (id !== chapter.id || !quote) continue;
      const start = chapter.content.indexOf(quote);
      if (start < 0 || chapter.content.indexOf(quote, start + 1) >= 0) {
        const reason = '未能唯一定位“' + quote.slice(0, 36) + '”，请打开本节手动核对。';
        if (!draft.notes.some(n => n.reason === reason)) draft.notes.push({ nodeId: id, reason });
        continue;
      }
      const end = chapter.content.indexOf('\n', start);
      ranges.push([chapter.content.lastIndexOf('\n',start)+1, end < 0 ? chapter.content.length : end]);
    }
  }
  return parts.filter(part => ranges.some(([start, end]) => part.start >= start && part.start < end));
}

async function runRevision({ aiService, workspaceStore, payload, previousState, taskControl, updateTask }) {
  const draft = payload.draft;
  const current = () => {
    if (taskControl.signal.aborted) throw Error('已停止调整。');
    const state = workspaceStore.loadTechnicalPlan();
    if (fingerprint(state) !== draft.source) throw Error(stale);
    if (!currentEvidence(state, draft)) throw Error(staleReview);
  };
  function checkpoint(message) {
    current();
    workspaceStore.saveRevisionDraft(draft);
    updateTask({
      status: draft.complete ? 'success' : 'running',
      logs: [message], progress: draft.complete ? 100 : Math.floor(95 * draft.done / (draft.total || 1)),
    }, {});
  }
  checkpoint('正在提取可编辑正文…');
  const parser = await markdownParser();
  const parts = [];
  const writingOnly = draft.review?.issues.every(issue => issue.writing && issue.writing.kind !== 'duplicate');
  const ids = new Set(draft.nodeIds);
  for (const chapter of contentChapters(previousState.outlineData.outline)) {
    if (!ids.has(chapter.id) || isBookProtected(chapter)) continue;
    if (taskControl.signal.aborted) throw Error('已停止调整。');
    const parsed = textParts(parser, chapter).parts;
    for (const part of writingOnly ? writingParts(chapter, parsed, draft) : parsed) parts.push(part);
    await new Promise(resolve => setImmediate(resolve));
  }
  if (draft.mode === 'replace') {
    draft.edits = replacements(parts, draft.find, draft.replace);
    draft.done = draft.total = 1;
  } else {
    const groups = batches(parts);
    if (draft.done && draft.total !== groups.length) throw Error('分批范围已变化，请返回设置重新生成。');
    draft.total = groups.length;
    while (draft.done < groups.length) {
      const group = groups[draft.done];
      checkpoint(`正在核对第 ${draft.done + 1} / ${draft.total} 批 · 已发现 ${draft.edits.length} 处修改`);
      const passages = group.map((p, i) => ({ id: i + 1, chapter: p.nodeId, title: p.title.slice(0, 100), text: p.text }));
      const priorChanges = draft.edits.slice(-8).map(edit => ({
        chapter: edit.nodeId, before: edit.before.slice(0, 80), after: edit.after.slice(0, 80),
      }));
      const response = await aiService.collectJsonResponse({
        messages: revisionMessages(draft.instruction, passages, priorChanges,
          draft.review && { nodeId: draft.review.nodeId, issues: draft.review.issues }),
        interactive: !!draft.review && ids.size === 1 && groups.length === 1,
        temperature: 0.1, logTitle: draft.review ? '章节质量重写' : '全文 AI 调整',
        progressLabel: '调整建议', signal: taskControl.signal, fail_on_truncated_output: true, max_retries: 0,
        repair_syntax_only: true,
      });
      const { edits, notes } = modelEdits(response, group);
      for (const edit of edits) {
        if (writingOnly && changesConditions(edit, group)) {
          notes.push({ nodeId: edit.nodeId, reason: '建议可能改变指标、条件或承诺，已跳过。请核对原文“' + edit.before.slice(0, 50) + '”。' });
        } else draft.edits.push(edit);
      }
      draft.notes.push(...notes);
      draft.done++;
    }
  }
  draft.complete = true;
  checkpoint(`已完成 ${ids.size} 节，找到 ${draft.edits.length} 处修改、${draft.notes.length} 条核对提示。`);
}

function changesConditions(edit, group) {
  const { conditions } = require('./bidWriting.cjs');
  const part = group.find(p => p.start <= edit.start && p.start + p.text.length > edit.start);
  const offset = edit.start - part.start;
  return conditions(part.text) !== conditions(part.text.slice(0,offset) + edit.after + part.text.slice(offset + edit.before.length));
}

function patchChapter(parser, chapter, edits) {
  const { parts, structure } = textParts(parser, chapter);
  const chunks = [];
  let cursor = 0, partIndex = 0;
  for (const { start, before, after } of edits.sort((a, b) => a.start - b.start)) {
    while (parts[partIndex + 1]?.start <= start) partIndex++;
    const part = parts[partIndex];
    if (!part || start < cursor || !chapter.content.startsWith(before, start) || !plain(after) ||
        start < part.start || start + before.length > part.start + part.text.length) throw Error(invalid);
    chunks.push(chapter.content.slice(cursor, start), after);
    cursor = start + before.length;
  }
  const content = chunks.join('') + chapter.content.slice(cursor);
  if (!content.trim() || textParts(parser, { ...chapter, content }).structure !== structure) {
    throw Error(`第 ${chapter.id} 节的修改会影响正文结构，请取消相关修改后重试。`);
  }
  return content;
}

async function revisionAction(store, request, controls) {
  const { action } = request;
  const state = store.loadTechnicalPlan();
  const source = fingerprint(state);
  const { draft, undo } = store.readRevision();
  if (action === 'inspect') {
    return { source, draft, stale: !!draft && (draft.source !== source || !currentEvidence(state, draft)), task: state.revisionTask,
      undo: undo?.source === source ? { id: undo.id, count: undo.rows.length } : undefined };
  }
  if (action === 'stop') return controls.stop(request.taskId);
  if (controls.busy() || live(state.revisionTask) || state.contentGenerationTask?.status === 'paused') throw Error('请先结束正在进行的方案任务。');
  if (action === 'review') {
    if (draft) throw Error('已有待确认的修改，请先在「全文调整」处理原预览。');
    const next = await reviewDraft(store, request, state);
    const latest = store.loadTechnicalPlan();
    if (controls.busy() || live(latest.revisionTask) || latest.contentGenerationTask?.status === 'paused' ||
      store.readRevision().draft || fingerprint(latest) !== source || !currentEvidence(latest, next)) throw Error(staleReview);
    return controls.start(next);
  }
  if (draft?.review && (action === 'retry' || action === 'apply')) {
    if (!currentEvidence(state, draft)) throw Error(staleReview);
    // 升级前保存的预览按原报告结构重算签名，不能因为增加检查项而丢失或跳过校验。
    await currentReport(store, request.projectId, draft.review.fingerprint, {reportVersion: draft.review.reportVersion || 1});
    if (controls.busy() || store.readRevision().draft?.id !== draft.id) throw Error(staleReview);
  }
  if (action === 'start' || action === 'retry') {
    if ((action === 'retry' && !draft) || (action === 'start' && draft)) throw Error('预览已变化，请重新打开。');
    return controls.start(prepare(state, request, draft));
  }
  if (action === 'discard' && draft?.id && draft.id === request.id) {
    store.saveRevisionDraft(null);
    return {};
  }
  const reverting = action === 'undo';
  const pending = reverting ? undo : draft;
  if (!['apply', 'undo'].includes(action) || !pending || pending.id !== request.id || pending.source !== source) throw Error(stale);
  if (reverting && draft) throw Error('请先处理当前预览。');
  let rows;
  if (reverting) rows = undo.rows;
  else {
    if (!Array.isArray(request.indices)) throw Error('请选择要应用的修改。');
    const indices = new Set(request.indices);
    if (!indices.size || [...indices].some(i => !Number.isInteger(i) || !draft.edits[i])) throw Error('请选择有效的修改项。');
    const parser = await markdownParser();
    const grouped = new Map();
    for (const index of indices) {
      const edit = draft.edits[index];
      if (!grouped.has(edit.nodeId)) grouped.set(edit.nodeId, []);
      grouped.get(edit.nodeId).push(edit);
    }
    rows = contentChapters(state.outlineData.outline).filter(c => grouped.has(c.id) && !isBookProtected(c)).map(c => ({
      id: c.id, chapterKey: c.chapterKey, content: patchChapter(parser, c, grouped.get(c.id)),
    }));
    if (rows.length !== grouped.size) throw Error(stale);
  }
  if (controls.busy()) throw Error('请先结束正在进行的方案任务。');
  if (draft?.review && !currentEvidence(store.loadTechnicalPlan(), draft)) throw Error(staleReview);
  store.commitRevision({ rows, reverting, id: request.id, source, fingerprint });
  return { state: controls.reload() };
}

module.exports = { revisionAction, runRevision, markdownParser, textParts, patchChapter };
