const crypto = require('node:crypto');
const { requireReportProjectId } = require('./feasibilityReportFigures.cjs');
const { createFeasibilityIllustrations } = require('./feasibilityReportIllustrations.cjs');
const { figureBlocks, inspectIllustrations } = require('../../src/shared/utils/figureDocument.mjs');
const { normalizeOutlineConfig, normalizeContentGenerationOptions } = require('./feasibilityReportStore.cjs');
const { analysisMessages, outlineMessages, adjustmentMessages, parametersMessages, contentMessages, humanWritingMessages } = require('./feasibilityReportPrompts.cjs');

const TASK_FIELDS = {
  'feasibility-analysis': 'analysisTask',
  'feasibility-outline': 'outlineTask',
  'feasibility-outline-adjustment': 'outlineAdjustmentTask',
  'feasibility-parameters': 'parametersTask',
  'feasibility-content': 'contentTask',
  'feasibility-human-writing': 'humanWritingTask',
};
const ACTIVE_STATUSES = new Set(['running', 'pausing', 'stopping']);

function timestamp() { return new Date().toISOString(); }
function taskKey(projectId, type) { return `${projectId}:${type}`; }
function normalizeMarkdown(value) {
  const source = String(value || '').trim();
  return source.match(/^```(?:markdown)?[ \t]*\r?\n([\s\S]*?)\n```$/i)?.[1]?.trim() ?? source;
}

function normalizeGeneratedContentHeadings(value) {
  const lines = normalizeMarkdown(value).replace(/\r\n?/g, '\n').split('\n');
  let fenceMarker = '';

  return lines.map((line) => {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1][0];
      if (!fenceMarker) fenceMarker = marker;
      else if (fenceMarker === marker) fenceMarker = '';
      return line;
    }
    if (fenceMarker) return line;

    return line.replace(
      /^(\s{0,3}#{1,6}[ \t]+)((?:\*{1,2}|_{1,2})?[ \t]*)(?:[（(][ \t]*[一二三四五六七八九十百千万]+[ \t]*[）)]|[一二三四五六七八九十百千万]+[、.．])[ \t]*/,
      '$1$2',
    );
  }).join('\n').trim();
}

async function runWithEstimatedProgress(operation, { update, from, to, intervalMs = 900 }) {
  let progress = from;
  const timer = setInterval(() => {
    if (progress >= to) return;
    progress = Math.min(to, progress + Math.max(1, Math.ceil((to - progress) * 0.14)));
    update(progress, null);
  }, intervalMs);
  try {
    return await operation();
  } finally {
    clearInterval(timer);
  }
}

function assertReviewPreservesProtectedContent(before, after) {
  const source = String(before || '');
  const result = String(after || '');
  const collect = (value, pattern, mapper = (match) => match[0]) => [...value.matchAll(pattern)].map(mapper);
  const mermaidBefore = collect(source, /```mermaid[\s\S]*?```/gi);
  const mermaidAfter = collect(result, /```mermaid[\s\S]*?```/gi);
  if (JSON.stringify(mermaidBefore) !== JSON.stringify(mermaidAfter)) throw new Error('审校结果改变了 Mermaid 图，已保留原正文');
  const imagesBefore = collect(source, /!\[[^\]]*]\(([^)]+)\)/g, (match) => match[1]);
  const imagesAfter = collect(result, /!\[[^\]]*]\(([^)]+)\)/g, (match) => match[1]);
  if (JSON.stringify(imagesBefore) !== JSON.stringify(imagesAfter)) throw new Error('审校结果改变了图片引用，已保留原正文');
  const assets = value => collect(value, /yibiao-asset:[^\s)>"']+/gi);
  if (JSON.stringify(assets(source)) !== JSON.stringify(assets(result))) throw new Error('审校结果改变了本地资源引用，已保留原正文');
  const figures = value => figureBlocks(value).map(block => value.slice(block.start, block.tableEnd));
  if (JSON.stringify(figures(source)) !== JSON.stringify(figures(result))) throw new Error('审校结果改变了原图、图题或配套表格，已保留原正文');
  const numbers = (value) => (value.match(/\d+(?:[.,]\d+)*(?:%|％)?/g) || []).sort();
  if (JSON.stringify(numbers(source)) !== JSON.stringify(numbers(result))) throw new Error('审校结果改变了数字参数，已保留原正文');
  const tableLines = (value) => value.split(/\r?\n/).filter((line) => /^\s*\|.*\|\s*$/.test(line));
  if (JSON.stringify(tableLines(source)) !== JSON.stringify(tableLines(result))) throw new Error('审校结果改变了 Markdown 表格，已保留原正文');
}

function analysisToMarkdown(value) {
  const data = value && typeof value === 'object' ? value : {};
  const section = (title, items) => {
    const values = (Array.isArray(items) ? items : []).map((item) => String(item || '').trim()).filter(Boolean);
    return `## ${title}\n\n${values.length ? values.map((item) => `- ${item}`).join('\n') : '- 暂无'}`;
  };
  return [`# 项目资料分析底稿`, `\n${String(data.summary || '暂无项目概况')}`, section('材料事实', data.facts), section('合理推导', data.inferences), section('待确认与缺失信息', data.missing_information), section('资料冲突', data.conflicts), section('政策与合规关注', data.policy_and_compliance), section('主要风险', data.risks), section('编制建议', data.recommendations)].join('\n\n');
}

function normalizeOutline(value, references = []) {
  const allowedIds = new Set((references.items || references).map(item => String(item.id)));
  const seen = new Set();
  const missing = [];
  const visit = (items, level = 1) => (Array.isArray(items) ? items : []).map((item) => {
    const id = String(item?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    const node = {
      id,
      title: String(item?.title || '').trim(),
      description: String(item?.description || '').trim(),
      knowledge_item_ids: [...new Set((Array.isArray(item?.knowledge_item_ids) ? item.knowledge_item_ids : []).map(String).filter(Boolean))],
    };
    if (!node.title) throw new Error('模型返回的目录包含空标题');
    if (id && !seen.has(id)) seen.add(id);
    else missing.push(node);
    if (node.knowledge_item_ids.some(key => !allowedIds.has(key))) throw new Error('报告目录引用了未选中的知识条目');
    if (item.children != null && !Array.isArray(item.children)) throw new Error('报告子目录必须为数组');
    if (level === 3 && item.children?.length) throw new Error('报告目录最多支持三级，请合并第四级目录');
    const children = visit(item.children, level + 1);
    if (children.length) node.children = children;
    return node;
  });
  const outline = visit(value?.outline);
  if (!outline.length) throw new Error('模型未返回有效目录');
  // 先保留整棵树中首次出现的有效编号，避免补号占用后续章节或子节点的编号。
  let sequence = 0;
  for (const node of missing) {
    do { node.id = `fr-node-${++sequence}`; } while (seen.has(node.id));
    seen.add(node.id);
  }
  return { project_name: String(value?.project_name || ''), project_overview: String(value?.project_overview || ''), outline };
}

function createFeasibilityReportTaskService({ aiService, technicalDiagramService, knowledgeBaseService, feasibilityReportStore }) {
  const activeTasks = new Map();
  const activeControls = new Map();
  const subscribers = new Set();

  function emit(task, state) {
    for (const webContents of subscribers) {
      if (webContents.isDestroyed?.()) { subscribers.delete(webContents); continue; }
      webContents.send('feasibility-report:task-event', { task, feasibilityReport: state });
    }
  }

  function references(documentIds) {
    if (!documentIds?.length || !knowledgeBaseService?.getOutlineReferences) return [];
    return knowledgeBaseService.getOutlineReferences(documentIds) || [];
  }

  function start(type, payload, runner, prepare) {
    const projectId = requireReportProjectId(payload);
    const existing = activeTasks.get(taskKey(projectId, type));
    if (existing) return existing;
    if ([...activeTasks.values()].some((task) => ACTIVE_STATUSES.has(task.status))) throw new Error('当前已有可研后台任务运行，请等待完成后再试');
    const startedAt = timestamp();
    const task = { task_id: crypto.randomUUID(), project_id: projectId, type, status: 'running', progress: 1, logs: ['任务已创建，正在准备上下文。'], started_at: startedAt, updated_at: startedAt };
    activeTasks.set(taskKey(projectId, type), task);
    let state;
    try {
      if (prepare) prepare(task);
      state = feasibilityReportStore.saveTask({ projectId, type, task });
    } catch (error) {
      activeTasks.delete(taskKey(projectId, type));
      throw error;
    }
    emit(task, state);

    const update = (progress, message, patch = {}) => {
      Object.assign(task, patch, { progress, updated_at: timestamp() });
      if (message) task.logs = [...task.logs, message];
      state = feasibilityReportStore.saveTask({ projectId, type, task });
      emit({ ...task }, state);
    };
    const control = { pauseRequested: false, update };
    activeControls.set(taskKey(projectId, type), control);
    void Promise.resolve().then(() => runner({ task, update, projectId, isPauseRequested: () => control.pauseRequested })).then((result) => {
      if (result?.status === 'paused') update(task.progress, result.message || '任务已暂停。', { status: 'paused', pause_requested: false, error: undefined, stats: result.stats });
      else if (result?.status === 'error') update(task.progress, result.message || '任务未全部完成。', { status: 'error', pause_requested: false, error: result.error || result.message, stats: result.stats });
      else update(100, result?.message || '任务完成。', { status: 'success', pause_requested: false, error: undefined, stats: result?.stats });
    }).catch((error) => {
      update(task.progress, `任务失败：${error.message || String(error)}`, { status: 'error', error: error.message || String(error) });
    }).finally(() => {
      activeTasks.delete(taskKey(projectId, type));
      activeControls.delete(taskKey(projectId, type));
    });
    return task;
  }

  async function collectJson(request) {
    return aiService.collectJsonResponse ? aiService.collectJsonResponse(request) : aiService.requestJson(request);
  }

  async function reviewChapter({ initial, path, content }) {
    // 本地资源地址、图题和逐线表不交给模型改写，图位必须逐一原序返回。
    const blocks = figureBlocks(content);
    const placeholders = blocks.map((_, index) => '【保留原图位置' + (index + 1) + '】');
    let prose = content;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const { start, tableEnd } = blocks[i];
      prose = prose.slice(0, start) + placeholders[i] + prose.slice(tableEnd);
    }
    let result = normalizeGeneratedContentHeadings(await aiService.chat({
      messages: humanWritingMessages({ projectInfo: initial.projectInfo, keyParametersMarkdown: initial.keyParametersMarkdown, sectionPath: path, content: prose }),
      temperature: 0.25,
    }));
    if (!result) throw new Error('模型未返回有效审校正文');
    if (blocks.length) {
      const returned = result.match(/【保留原图位置\d+】/g) || [];
      if (JSON.stringify(returned) !== JSON.stringify(placeholders)) throw Error('审校结果改变了图位，已保留原正文');
      let index = 0;
      result = result.replace(/【保留原图位置\d+】/g, () => {
        const { start, tableEnd } = blocks[index++];
        return content.slice(start, tableEnd);
      });
    }
    assertReviewPreservesProtectedContent(content, result);
    return result;
  }

  function collectLeafSections(items, parents = []) {
    return (Array.isArray(items) ? items : []).flatMap((item) => {
      const path = [...parents, String(item.title || '未命名章节')];
      return item.children?.length ? collectLeafSections(item.children, path) : [{ item, path }];
    });
  }

  function resolveContentTargets(state, payload = {}) {
    const allLeaves = collectLeafSections(state.outlineData?.outline);
    const requestedIds = new Set((Array.isArray(payload.sectionIds) ? payload.sectionIds : []).map(String));
    const regenerateAll = Boolean(payload.regenerateAll);
    const targets = allLeaves.filter(({ item }) => requestedIds.size
      ? requestedIds.has(item.id)
      : regenerateAll || !String(item.content || '').trim() || state.contentSections[item.id]?.status === 'error');
    return { allLeaves, targets };
  }

  function loadKnowledgeItems(referenceIds) {
    const groups = new Map();
    for (const referenceId of Array.isArray(referenceIds) ? referenceIds : []) {
      const [documentId, itemId] = String(referenceId).split('::');
      if (!documentId || !itemId) continue;
      if (!groups.has(documentId)) groups.set(documentId, new Set());
      groups.get(documentId).add(itemId);
    }
    const result = [];
    for (const [documentId, itemIds] of groups) {
      const items = knowledgeBaseService?.readItems ? knowledgeBaseService.readItems(documentId) : [];
      for (const item of items || []) if (itemIds.has(String(item.id))) result.push({ id: `${documentId}::${item.id}`, title: item.title, resume: item.resume, content: item.content });
    }
    return result;
  }

  return {
    hasActiveTask(projectId) {
      return [...activeTasks.values()].some(task => task.project_id === projectId);
    },

    subscribe(webContents) {
      subscribers.add(webContents);
      webContents.once?.('destroyed', () => subscribers.delete(webContents));
    },

    getActiveTasks(payload = {}) {
      const projectId = requireReportProjectId(payload);
      let state = feasibilityReportStore.loadState({ projectId });
      for (const [type, field] of Object.entries(TASK_FIELDS)) {
        const persisted = state[field];
        if (persisted && ACTIVE_STATUSES.has(persisted.status) && !activeTasks.has(taskKey(projectId, type))) {
          if (type === 'feasibility-content') state = feasibilityReportStore.recoverInterruptedContentSections({ projectId });
          const recovered = { ...persisted, project_id: projectId, status: 'error', error: '上次任务未完成，请重新执行', logs: [...(persisted.logs || []), '检测到客户端已重启，上次任务未完成，请重新执行。'], updated_at: timestamp() };
          state = feasibilityReportStore.saveTask({ projectId, type, task: recovered });
        }
      }
      [...activeTasks.values()].filter((task) => task.project_id === projectId).forEach((task) => emit(task, state));
      return { tasks: [...activeTasks.values()].filter((task) => task.project_id === projectId), state };
    },

    startAnalysis(payload = {}) {
      return start('feasibility-analysis', payload, async ({ update, projectId }) => {
        const state = feasibilityReportStore.loadState({ projectId });
        if (!state.projectInfo.projectName.trim()) throw new Error('请先完善项目基本信息');
        update(8, '正在读取项目资料。');
        const sourceMarkdown = feasibilityReportStore.readCombinedSourceMarkdown({ projectId });
        update(18, '正在分析项目事实、缺失信息与风险。');
        const result = await runWithEstimatedProgress(
          () => collectJson({ messages: analysisMessages({ projectInfo: state.projectInfo, sourceMarkdown }), temperature: 0.2, failureMessage: '项目分析结果格式无效' }),
          { update, from: 18, to: 82 },
        );
        update(85, '分析完成，正在保存底稿。');
        feasibilityReportStore.saveAnalysis({ projectId, markdown: analysisToMarkdown(result) });
      });
    },

    startOutline(payload = {}) {
      const config = normalizeOutlineConfig(payload);
      return start('feasibility-outline', payload, async ({ update, projectId }) => {
        const state = feasibilityReportStore.loadState({ projectId });
        if (!state.analysisMarkdown.trim()) throw new Error('请先完成项目分析');
        update(10, '正在整理模板和知识库参考。');
        const refs = references(config.referenceDocumentIds);
        const normalizer = value => normalizeOutline(value, refs);
        update(22, '正在生成最多三级的报告目录。');
        const result = await runWithEstimatedProgress(
          () => collectJson({ messages: outlineMessages({ ...state, ...config, references: refs }), temperature: 0.5, normalizer, fail_on_truncated_output: true, failureMessage: '目录结果无效或不完整，请重试' }),
          { update, from: 22, to: 82 },
        );
        update(85, '目录生成完成，正在保存。');
        feasibilityReportStore.saveOutline({ projectId, outlineData: normalizer(result) }, config);
      });
    },

    startOutlineAdjustment(payload = {}) {
      return start('feasibility-outline-adjustment', payload, async ({ update, projectId }) => {
        const state = feasibilityReportStore.loadState({ projectId });
        if (!state.outlineData) throw new Error('请先生成报告目录');
        const instruction = String(payload.instruction || '').trim();
        if (!instruction) throw new Error('请输入目录调整要求');
        update(18, '正在按要求调整目录。');
        const refs = references(state.referenceDocumentIds);
        const normalizer = value => normalizeOutline(value, refs);
        const result = await runWithEstimatedProgress(
          () => collectJson({ messages: adjustmentMessages({ outlineData: state.outlineData, instruction }), temperature: 0.4, normalizer, fail_on_truncated_output: true, failureMessage: '调整后的目录无效或不完整，请重试' }),
          { update, from: 18, to: 82 },
        );
        update(85, '调整完成，正在保存新目录。');
        feasibilityReportStore.saveOutline({ projectId, outlineData: normalizer(result) });
      });
    },

    startParameters(payload = {}) {
      return start('feasibility-parameters', payload, async ({ update, projectId }) => {
        const state = feasibilityReportStore.loadState({ projectId });
        if (!state.analysisMarkdown.trim() || !state.outlineData) throw new Error('请先完成项目分析和报告目录');
        update(12, '正在汇总项目口径与知识库参考。');
        const refs = references(state.referenceDocumentIds);
        update(24, '正在生成全文关键参数。');
        const markdown = await runWithEstimatedProgress(
          () => aiService.chat({ messages: parametersMessages({ ...state, references: refs }), temperature: 0.2 }),
          { update, from: 24, to: 82 },
        );
        if (!normalizeMarkdown(markdown)) throw new Error('模型未返回有效关键参数');
        update(85, '关键参数生成完成，正在保存。');
        feasibilityReportStore.saveKeyParameters({ projectId, markdown: normalizeMarkdown(markdown) });
      });
    },

    startContent(payload = {}) {
      return start('feasibility-content', payload, async ({ update, projectId, isPauseRequested }) => {
        const initial = feasibilityReportStore.loadState({ projectId });
        if (!initial.outlineData || !initial.keyParametersMarkdown.trim()) throw new Error('请先完成报告目录和关键参数');
        const { allLeaves, targets } = resolveContentTargets(initial, payload);
        if (!targets.length) throw new Error('没有需要生成或补写的正文小节');
        const wordsPerSection = Math.max(500, Math.round(initial.targetWords / Math.max(1, allLeaves.length)));
        const options = normalizeContentGenerationOptions({
          // 临时任务参数沿用仅启用显式选项的行为。项目配置已由 Store 补全默认值。
          useMermaidImages: false, useTechnicalDiagrams: false,
          ...(payload.contentGenerationOptions || initial.contentGenerationOptions),
        });
        const figures = createFeasibilityIllustrations({ aiService, technicalDiagramService, options, initial, allLeaves, isPauseRequested });
        let completed = 0;
        let failed = 0;
        let reviewed = 0;
        let reviewFailed = 0;
        const stats = (phase, currentNodeId) => ({
          total: targets.length, completed, failed, reviewed, reviewFailed, phase, currentNodeId, images: figures.stats,
        });
        const progress = (fraction = 0) => Math.max(5, Math.round(((completed + failed + fraction) / targets.length) * 95));
        update(3, '已确定 ' + targets.length + ' 个待生成小节。配图方式：' + figures.description, { stats: stats('generating') });
        for (const { item, path } of targets) {
          if (isPauseRequested()) return { status: 'paused', message: '任务已暂停，已完成 ' + completed + ' 个小节。' + figures.summary(), stats: stats('paused') };
          feasibilityReportStore.saveContentSection({ projectId, nodeId: item.id, status: 'running' });
          update(progress(), '正在生成“' + path.join(' / ') + '”。', { stats: stats('generating', item.id) });
          const previous = item.content;
          let markdown;
          let reviewedText = false;
          const save = (content, generatedFigureUrls) => {
            feasibilityReportStore.saveGeneratedChapterContent({ projectId, nodeId: item.id, content, reviewed: reviewedText, generatedFigureUrls });
            item.content = content;
          };
          try {
            markdown = normalizeGeneratedContentHeadings(await aiService.chat({
              messages: contentMessages({ projectInfo: initial.projectInfo, analysisMarkdown: initial.analysisMarkdown, keyParametersMarkdown: initial.keyParametersMarkdown, sectionPath: path, section: item, targetWords: wordsPerSection, knowledge: loadKnowledgeItems(item.knowledge_item_ids) }),
              temperature: 0.45,
            }));
            if (!markdown) throw new Error('模型未返回有效正文');
            // 配图只允许由受控的本地引擎写入，拒绝模型自行拼接的图片和跨项目资源路径。
            if (/yibiao-asset:|yibiao-illustration:/i.test(markdown) || inspectIllustrations(markdown).count)
              throw new Error('正文模型返回了未经编排的图片或图形引用，请重新生成本节');
            save(markdown);
          } catch (error) {
            failed++;
            feasibilityReportStore.saveContentSection({ projectId, nodeId: item.id, status: 'error', error: error.message || String(error) });
            update(progress(), '“' + item.title + '”生成失败，已保留原有成果。', { stats: stats('generating') });
            continue;
          }

          // 先审校再绘图，确保图稿校验、来源摘要和保存后的正文取材一致。
          if (options.autoReview && !isPauseRequested()) {
            update(progress(0.55), '正在审校“' + item.title + '”。', { stats: stats('reviewing', item.id) });
            try {
              const result = await reviewChapter({ initial, path, content: markdown });
              feasibilityReportStore.saveReviewedChapterContent({ projectId, nodeId: item.id, content: result });
              markdown = item.content = result;
              reviewedText = true;
              reviewed++;
            } catch {
              reviewFailed++;
              update(progress(0.65), '“' + item.title + '”审校失败，已保留原正文。', { stats: stats('reviewing', item.id) });
            }
          }
          if (!isPauseRequested()) {
            const log = message => update(progress(0.75), message, { stats: stats('illustrating', item.id) });
            try {
              await figures.illustrate({ item, path, markdown, previous, save, log });
            } catch {
              log('“' + item.title + '”配图编排失败，已保留正文及已生成的配图。');
            }
          }
          completed++;
          update(progress(), '“' + item.title + '”已生成并保存。', { stats: stats('generating') });
        }
        if (failed && !completed) return { status: 'error', message: '本轮正文生成失败，可点击补写失败小节重试。', error: '所有待生成小节均生成失败', stats: stats('done') };
        const reviewMessage = options.autoReview ? ' 自动审校成功 ' + reviewed + ' 节、失败 ' + reviewFailed + ' 节。' : '';
        const message = failed ? '正文生成结束，成功 ' + completed + ' 节、失败 ' + failed + ' 节。' : '已完成 ' + completed + ' 个正文小节。';
        return { message: message + reviewMessage + figures.summary(), stats: stats('done') };
      }, () => {
        const initial = feasibilityReportStore.loadState({ projectId: requireReportProjectId(payload) });
        if (!initial.outlineData || !initial.keyParametersMarkdown.trim()) throw new Error('请先完成报告目录和关键参数');
        if (!resolveContentTargets(initial, payload).targets.length) throw new Error('所有正文小节均已生成，无需补写');
      });
    },

    pauseContent(payload = {}) {
      const projectId = requireReportProjectId(payload);
      const key = taskKey(projectId, 'feasibility-content');
      const task = activeTasks.get(key);
      const control = activeControls.get(key);
      if (!task || !control) throw new Error('当前没有正在运行的正文任务');
      if (!control.pauseRequested) {
        control.pauseRequested = true;
        control.update(task.progress, '已请求暂停，将在当前小节生成完成后暂停。', { status: 'pausing', pause_requested: true });
      }
      return task;
    },

    startHumanWriting(payload = {}) {
      return start('feasibility-human-writing', payload, async ({ update, projectId }) => {
        const initial = feasibilityReportStore.loadState({ projectId });
        if (!initial.outlineData) throw new Error('请先生成报告正文');
        const requestedIds = new Set((Array.isArray(payload.sectionIds) ? payload.sectionIds : []).map(String));
        const targets = collectLeafSections(initial.outlineData.outline).filter(({ item }) => String(item.content || '').trim() && (!requestedIds.size || requestedIds.has(item.id)));
        if (!targets.length) throw new Error('没有可审校的正文小节');
        let completed = 0;
        let failed = 0;
        update(5, `已确定 ${targets.length} 个待审校小节。`, { stats: { total: targets.length, completed, failed } });
        for (const { item, path } of targets) {
          update(Math.max(8, Math.round(((completed + failed) / targets.length) * 95)), `正在审校“${path.join(' / ')}”。`, { stats: { total: targets.length, completed, failed, currentNodeId: item.id } });
          try {
            const markdown = await reviewChapter({ initial, path, content: item.content });
            feasibilityReportStore.saveReviewedChapterContent({ projectId, nodeId: item.id, content: markdown });
            completed += 1;
            update(Math.round(((completed + failed) / targets.length) * 95), `“${item.title}”审校完成并保存。`, { stats: { total: targets.length, completed, failed } });
          } catch (error) {
            failed += 1;
            update(Math.round(((completed + failed) / targets.length) * 95), `“${item.title}”审校失败，已保留原正文。`, { stats: { total: targets.length, completed, failed } });
          }
        }
        const stats = { total: targets.length, completed, failed };
        if (failed && !completed) return { status: 'error', message: '本轮自然化审校失败，原正文未受影响。', error: '所有待审校小节均处理失败', stats };
        return { message: failed ? `自然化审校结束，成功 ${completed} 节、失败 ${failed} 节。` : `已完成 ${completed} 个小节的自然化审校。`, stats };
      });
    },
  };
}

module.exports = { createFeasibilityReportTaskService, normalizeOutline, analysisToMarkdown, assertReviewPreservesProtectedContent, normalizeGeneratedContentHeadings };
