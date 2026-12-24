const { readConfirmation, readSvgRetries, confirmedDirection, previewConfirmation, tableFor } = require('./planExpansionConfirmation.cjs');
const { expansionDirections, directionDetails } = require('../../src/shared/utils/expansionDirections.mjs');
const { isOverviewTitle, overviewWords, hasExpansionText } = require('../../src/shared/utils/expansionChapterLabels.mjs');
const { generateChildren } = require('./planExpansionChildren.cjs');
const { figureSource, originalFigures, expansionArtwork } = require('../../src/shared/utils/figureDocument.mjs');
const { expansionWords: wordCount } = require('../../src/shared/utils/expansionText.mjs');
const { chapterContexts, chapterContext, chapterKnowledge, allocate, illustrationOrder } = require('./planExpansionPlanning.cjs');
const { reviewState, prepareRebuilds, ownedChildren, snapshot, replaceChildren, success, clearPendingFigures } = require('./planExpansionReview.cjs');
const { planSubchapters, insertSubchapters } = require('./planExpansionSubchapters.cjs');
const {availableFigures,countFigures,normalizeExpansionOptions,confirmedFacts,tableMarkdown,augmentExpansion}=require('./planExpansionOptions.cjs');
const { inspectOriginalDocx, validateAdditions, planExpansionLayout, isNewExpansionChapter } = require('./planExpansion.cjs');
const { buildPlanExpansionPrompt } = require('../../src/shared/prompts/planExpansionPrompts.cjs');
const { validateOverview } = require('./planOverview.cjs');

async function runPlanExpansionTask({ app,technicalDiagramService,configStore,aiService, workspaceStore, knowledgeBaseService, updateTask, payload, taskControl, previousState, previewOnly = false }) {
  let state = previousState || workspaceStore.loadTechnicalPlan();
  const source = inspectOriginalDocx(state.originalPlanFile?.sourcePath);
  if (state.outlineData?.project_overview !== source.marker) throw new Error('原稿已变化，请重新导入 DOCX 原稿后扩写。');
  const outlineData = structuredClone(state.outlineData);
  const layout = planExpansionLayout(source, outlineData);
  const available = new Map(layout.map(({ item }) => [item.id, item]));
  const stored = state.contentGenerationRuntime;
  const runtime = payload.resume ? stored : null;
  const writingVersion = state.tenderFile?.writing?.id;
  if (payload.resume && runtime?.writingVersion !== writingVersion) throw Error('写作依据已变化，请重新选择扩写章节。');
  const review = reviewState(stored);
  const retryFiguresOnly = Boolean(runtime ? runtime.retryFiguresOnly : payload.retryFiguresOnly);
  const figureFailures = review.figureFailures ||= {};
  const figureDirections = review.figureDirections ||= {};
  if (payload.resume && !runtime?.expand_target_item_ids?.length) throw new Error('没有可恢复的扩写断点，请重新选择章节。');
  const paths = chapterContexts(layout);
  const draft = payload.draft || stored?.draft;
  const rewriteScope = runtime?.rewriteScope || payload.rewriteScope || 'current';
  const applyChanges = Boolean(runtime && payload.applyChanges);
  const requestedIds = [...new Set(runtime?.expand_target_item_ids || payload.targetItemIds || [])];
  const existingMode = runtime?.existingMode ?? payload.draft?.existingMode ?? (payload.replaceExisting ? 'replace' : 'auto');
  const skipWritten = !runtime && !retryFiguresOnly && payload.rewriteDirection === undefined && existingMode === 'skip';
  const alreadyWritten = new Set(skipWritten ? requestedIds.filter(id=>hasExpansionText(available.get(id)?.content)) : []);
  let ids = requestedIds.filter(id=>!alreadyWritten.has(id));
  if (!ids.length && alreadyWritten.size) throw Error('所选章节已有扩写正文，已全部跳过。');
  if (!ids.length || ids.some(id => !available.has(id))) throw new Error('请选择需要生成或扩写的章节。');
  const rewriteDirection = runtime ? runtime.rewriteDirection : payload.rewriteDirection;
  const replaceExisting = runtime ? !!runtime.replaceExisting : !retryFiguresOnly && existingMode === 'replace';
  const rewriteWords = runtime ? runtime.rewriteWords : payload.rewriteWords;
  if (rewriteWords != null && (!Number.isInteger(rewriteWords) || rewriteWords < 100 || rewriteWords > 200000)) throw new Error('重写字数应为 100–200000 的整数');
  const batchReplace = replaceExisting && rewriteDirection === undefined;
  const rewriting = rewriteDirection !== undefined || batchReplace;
  // 已暂停的旧任务不扩大原先确认的范围。新任务只替换所选标题到下一标题之间的内容。
  const replaceSource = runtime ? !!runtime.replaceSource : replaceExisting && rewriteScope === 'current';
  console.debug('[plan-expansion:policy]',{existingMode,replaceSource,skipped:alreadyWritten.size || payload.skippedIds?.length || 0,targets:ids.length});
  if (rewriteDirection !== undefined) {
    if (ids.length !== 1) throw new Error('单节扩写每次只能选择一个小节。');
    if (typeof rewriteDirection !== 'string' || !rewriteDirection.trim() || rewriteDirection.length > 4000) throw new Error('请填写重新扩写方向，最多 4000 字。');
  }
  // 原稿在 description 中。预览中第一次扩写时 content 可能为空，或只含手动插入的图片。
  const firstExpansion = rewriteDirection !== undefined && !figureSource(available.get(ids[0]).content || '').trim();
  if (rewriteDirection !== undefined) {
    console.debug('[plan-expansion:single]', { firstExpansion, scope:rewriteScope, target:rewriteWords, hasSource:!!available.get(ids[0]).description });
  }
  const completed = new Set(runtime?.completed_item_ids || []);
  const activeIds = new Set();
  const options = availableFigures(normalizeExpansionOptions((!applyChanges && runtime?.generation_options) || payload.generationOptions || state.contentGenerationOptions), aiService, configStore);
  const rebuilding = batchReplace && replaceSource && (runtime ? !!runtime.rebuildScopes : payload.generationOptions?.rebuildAutoSubchapters === true);
  if (rebuilding && !runtime && !previewOnly && !payload.confirmedPlan) throw Error('重新生成下级目录前，请先核对涉及的自动子节。');
  const {rebuilds,excluded,scopes} = rebuilding
    ? prepareRebuilds(layout,review,ids,options,runtime,completed)
    : {rebuilds:new Map(),excluded:new Set()};
  ids = ids.filter(id=>!excluded.has(id));
  // 断点恢复沿用启动时的概述范围，新插入的子节不改变原任务角色。
  const selectedIds = new Set(ids);
  const overviewIds = new Set((runtime ? runtime.generation_options?.overviewIds || [] : options.overviewIds).filter(id=>selectedIds.has(id)));
  // 自动识别的替换范围必须经过任务预览或由单节入口明确传入。旧调用不扩大原稿替换范围。
  if (!runtime && !retryFiguresOnly && rewriteScope === 'current' && (previewOnly || payload.confirmedPlan || payload.generationOptions?.overviewIds)) {
    for (const {item,added,anchor} of layout) {
      if (!selectedIds.has(item.id) || (!added && !anchor.headingXml)) continue;
      if (isOverviewTitle(item.title) || paths.get(item.id).childTitles.length) overviewIds.add(item.id);
    }
  }
  if (rewriteDirection && rewriteScope !== 'current') overviewIds.clear();
  for (const id of rebuilds.keys()) overviewIds.delete(id);
  options.overviewIds = [...overviewIds];
  if (retryFiguresOnly) {
    options.minimumWords = 0;
    options.autoSubchapters = false;
    options.enableConsistencyAudit = false;
    if (rewriting || ids.some(id => !completed.has(id) && !figureFailures[id]?.length)) throw Error('没有可重试的失败配图。');
  }
  const svgRetries = retryFiguresOnly ? runtime?.svgRetries ?? readSvgRetries(ids, review, options,
    state.contentGenerationOptions?.svgMode, runtime ? undefined : payload.svgRetries) : undefined;
  if (options.allocation === 'manual') options.minimumWords = 0;
  // 整节重写的篇幅从零开始，普通追加从已有内容开始。
  let replaceToTarget = batchReplace && options.minimumWords > 0;
  const createChildren = options.autoSubchapters && (!rewriting || batchReplace || rewriteScope === 'tree');
  const phases=structuredClone(runtime?.section_phases || {});
  // 不复用旧图型或旧配色的 SVG。其他已完成阶段保留，尤其避免重复请求付费图片。
  if (applyChanges && ['svgMode','visioMode','figureTheme','figureStyle','useSvgImages','useVisioImages','visio','visioChapters','vectorAppearance']
    .some(key => JSON.stringify(runtime.generation_options?.[key]) !== JSON.stringify(options[key]))) {
    for (const phase of Object.values(phases)) if (phase.illustrations) {
      delete phase.illustrations.svg;
      delete phase.illustrations.visio;
    }
  }
  const requirement = String((applyChanges ? payload.requirement : runtime?.requirement) ?? payload.requirement ?? '').trim().slice(0, 4000);
  // 未显式指定分配方式的旧调用仍可提交逐节参数。
  const manualOptions = options.allocation === 'manual' || (!applyChanges && runtime ? runtime.manualOptions : !payload.generationOptions?.allocation);
  const sectionOptions = manualOptions ? structuredClone((!applyChanges && runtime?.sectionOptions) || payload.sectionOptions || {}) : {};
  for (const id of ids) {
    const option = sectionOptions[id] || { words: overviewIds.has(id) ? overviewWords : 600, direction: '' };
    if (!Number.isInteger(option.words) || option.words < 100 || option.words > 5000 || typeof option.direction !== 'string' || option.direction.length > 4000) throw new Error('章节新增字数须为 100–5000 的整数，扩写方向不超过 4000 字。');
    const item = available.get(id);
    sectionOptions[id] = isNewExpansionChapter(item) && (!runtime || applyChanges)
      ? { ...option, direction: [item.description, option.direction !== item.description && option.direction].filter(Boolean).join('。').slice(0,4000) }
      : option;
  }
  const selected = layout.filter(({item})=>selectedIds.has(item.id));
  // 旧版断点只保存了扣减后的目标，调整参数时从当次草稿还原跳过的范围。
  const previousSelection = runtime?.draft?.existingMode === 'skip' ? runtime.draft.selected : [];
  const skippedIds = new Set(runtime ? previousSelection : [...alreadyWritten,...(payload.skippedIds || [])]);
  const skippedWords = runtime?.skippedWords ?? layout.reduce((sum,{item,added}) => {
    if (!skippedIds.has(item.id) || selectedIds.has(item.id) || !item.content?.trim()) return sum;
    return sum + (added || item.sourceReplaced ? 0 : Math.max(0,wordCount(item.description)-(item.summarySourceWords || 0))) + wordCount(item.content);
  },0);
  if (runtime && runtime.skippedWords == null && !applyChanges && options.minimumWords) options.minimumWords += skippedWords;
  const confirmed = !applyChanges && runtime ? runtime.confirmedRows : readConfirmation(payload.confirmedPlan,selected,completed,options,rebuilds);
  const confirmedRows = {...runtime?.confirmedRows,...confirmed};
  for (const row of Object.values(confirmedRows)) delete row.modelPresetId;
  if (!previewOnly) aiService = require('./planWritingAi.cjs').planWritingAi(aiService, configStore);
  const legacy = runtime && runtime.existingMode == null;
  if (!legacy) for (const [id,row] of Object.entries(confirmedRows)) {
    if (row.summary === false) overviewIds.delete(id);
  }
  options.overviewIds = [...overviewIds];
  const directions = expansionDirections(selected.map(({item,numberedTitle})=>({id:item.id,title:numberedTitle})), requirement, sectionOptions);
  const summaryIds = new Set(runtime ? runtime.summaryIds : payload.summaryIds);
  const summaries = new Map();
  const preservedTables = new Map();
  const preservedFigures = new Map();
  for (const {item,anchor,added} of selected) {
    const {id} = item;
    let instruction = directions.get(id);
    if (retryFiguresOnly) {
      instruction = directionDetails(figureDirections[id] ?? review.records[id]?.direction ?? '');
      // 重试不改动已保存的扩写要求，SVG 的逐节调整只用于本次绘图。
      instruction.flowTable = !!review.flowTableFailures?.[id];
      instruction.noFigure = false;
    }
    else if (confirmed?.[id]) instruction = confirmedDirection(confirmed[id]);
    else if (rewriteDirection) instruction = directionDetails([instruction.direction,rewriteDirection].filter(Boolean).join('。'));
    else if (applyChanges && runtime.confirmedRows?.[id] && (completed.has(id) ||
      (requirement === runtime.requirement && options.allocation === runtime.generation_options?.allocation &&
        sectionOptions[id].direction === runtime.sectionOptions?.[id]?.direction))) {
      const previous = confirmedDirection(runtime.confirmedRows[id]);
      instruction = {...previous,summaryWords:previous.summaryWords || instruction.summaryWords};
      const before = runtime.generation_options || {};
      const changed = ['imageQuantity','illustrateEverySection','useSvgImages','useVisioImages','useMermaidImages','useTechnicalDiagrams',
        'useAiImages','useHtmlImages','maxAiImages','maxHtmlImages','maxFiguresPerSection'].some(key=>options[key]!==before[key]);
      if (changed && !['svg','flow','visio'].includes(runtime.confirmedRows[id].figure)) {
        instruction = {...directionDetails(previous.direction),summaryWords:instruction.summaryWords};
      } else if (runtime.confirmedRows[id].figure !== 'none') preservedFigures.set(id,runtime.confirmedRows[id]);
      if (options.tableRequirement === runtime.generation_options?.tableRequirement)
        preservedTables.set(id,runtime.confirmedRows[id].table);
      else instruction.noTable = directionDetails(previous.direction).noTable;
    }
    // 逐线表和独立 SVG 可以使用同一图型，但不能复用对方的图片及表格。
    if (applyChanges && phases[id]?.illustrations) {
      const before=runtime.confirmedRows?.[id], next=confirmed?.[id];
      if (next && (next.svgMode!==before?.svgMode || next.visioMode!==before?.visioMode || next.figure!==before?.figure || next.direction!==before?.direction)) {
        delete phases[id].illustrations.svg;
        delete phases[id].illustrations.visio;
      }
    }
    directions.set(id,instruction);
    // 旧断点只替换普通段落，不能因升级而扩大已经确认的替换范围。
    if (!retryFiguresOnly && overviewIds.has(id) && (added || anchor.headingXml) && (!legacy || summaryIds.has(id))) {
      const manual = manualOptions && (options.allocation === 'manual' || payload.sectionOptions?.[id]);
      const words = confirmed?.[id]?.words ?? rewriteWords ?? (manual ? sectionOptions[id].words : instruction.summaryWords)
        ?? (runtime && !applyChanges ? phases[id]?.targetWords : undefined) ?? overviewWords;
      const replaceBody = !legacy && (rewriting || existingMode === 'auto');
      const removed = added ? 0 : replaceBody ? wordCount(item.description)
        : legacy ? Math.max(0,wordCount(anchor.description)-wordCount(anchor.retainedText)) : 0;
      // 追加模式写完正文后就已保存到 item.content。恢复时原有字数只算到本轮开始的位置。
      const appended = !rewriting && !replaceBody && phases[id]?.prose && phases[id]?.startWords != null
        ? Math.max(0,wordCount(item.content)-phases[id].startWords) : 0;
      summaries.set(id,{words,removed,replaceBody,appended});
      summaryIds.add(id);
    }
  }
  const replacing = id => rewriting || !!summaries.get(id)?.replaceBody;
  const atLimit = new Set(!retryFiguresOnly && !rewriting ? ids.filter(id=>
    !summaries.get(id)?.replaceBody && countFigures(available.get(id).content || '')>=options.maxFiguresPerSection) : []);
  const chosenVisio = id => options.useVisioImages && options.visio?.priority === 'chapter' &&
    options.visioChapters?.[id] === available.get(id).title;
  const ranking = illustrationOrder(ids, available).filter(id=>{
    const rule = directions.get(id);
    return !atLimit.has(id) && !rule.noFigure && (confirmed?.[id]?.figure === 'auto' || preservedFigures.has(id) || !summaries.has(id) || (rule.overviewFigure ?? rule.wantsFigure));
  }).sort((a,b)=>Number(directions.get(b).wantsFigure || chosenVisio(b))-Number(directions.get(a).wantsFigure || chosenVisio(a)));
  const figureSlots = (retryFiguresOnly || options.illustrateEverySection) && options.imageQuantity ? ranking.length : require('./bidFigure.cjs').slots(ranking.length,options.imageQuantity);
  const figureIds = new Set(confirmed
    ? ranking.filter(id=>options.imageQuantity && confirmedRows[id]?.figure !== 'none')
    : ranking.slice(0, figureSlots));
  if (!confirmed && options.imageQuantity) for (const id of preservedFigures.keys()) if (!atLimit.has(id)) figureIds.add(id);
  // 指定矢量图的章节不消耗 AI 生图或 HTML 图的名额。
  const otherRank = new Map([...figureIds].filter(id=>!['svg','flow','visio'].includes(confirmedRows[id]?.figure))
    .map((id,index)=>[id,index]));
  // 只在可补表的普通章节之间分配比例，概述、禁表和逐线表不占用名额。
  const tableIds = ids.filter(id=>!summaries.has(id) && !directions.get(id).noTable &&
    !(directions.get(id).flowTable && options.useSvgImages && figureIds.has(id)));
  const tables = new Map(tableIds.map((id,index)=>[id,tableFor(options,index,tableIds.length)]));
  for (const [id,table] of preservedTables) tables.set(id,table);
  const layoutPlan = options.useSvgImages
    ? require('./bidFigureLayouts.cjs').createLayoutPlan(layout.map(({item})=>item.id).filter(id=>figureIds.has(id)))
    : undefined;
  const savedContext = !applyChanges && runtime?.context;
  const skipReferenceIds = [...new Set([...(payload.skipReferenceIds || []), ...(!applyChanges && runtime?.skipReferenceIds || [])])];
  const idsToRead = retryFiguresOnly ? [] : (state.referenceKnowledgeDocumentIds || []).filter(id => !skipReferenceIds.includes(id));
  const { missing:unavailable, records } = require('./generationReferences.cjs').inspectReferences(
    knowledgeBaseService, idsToRead, state.referenceKnowledgeNames);
  if (unavailable.length) {
    if (previewOnly && payload.checkReferences) return { unavailableReferences: unavailable };
    throw Error('参考知识库文档不存在或不可用，请重新选择。' + unavailable.map(row => row.name).join('、'));
  }
  const context = savedContext ? { ...savedContext } : {
    technicalRequirements: state.techRequirements || workspaceStore?.readTenderMarkdownForGeneration?.() || '',
    projectOverview: state.projectOverview || '',
    deliveryRequirements: state.bidAnalysisTasks?.deliveryAndServiceRequirements?.content || '',
    globalFacts: confirmedFacts(state.globalFacts || []),
  };
  context.globalFacts = confirmedFacts(context.globalFacts || []);
  // 旧版断点含全部原文。只为未完成章节冻结命中片段，取消选中的资料不再进入请求。
  const knowledgeBySection = {};
  if (!previewOnly && !retryFiguresOnly) {
    const oldItems = savedContext?.knowledgeItems?.filter(row => idsToRead.includes(row.documentId));
    for (const {item} of selected) {
      if (completed.has(item.id)) continue;
      const prior = savedContext?.knowledgeBySection?.[item.id];
      knowledgeBySection[item.id] = prior ? prior.filter(row => idsToRead.includes(row.documentId))
        : chapterKnowledge(oldItems || records, paths.get(item.id), item, directions.get(item.id).direction);
    }
  }
  delete context.knowledgeItems;
  context.knowledgeBySection = knowledgeBySection;
  const baseWords = id => {
    const item = available.get(id);
    if (replaceSource || item.sourceReplaced) return 0;
    const removed = batchReplace || summaries.get(id)?.replaceBody ? summaries.get(id)?.removed : item.summarySourceWords;
    return isNewExpansionChapter(item) ? 0 : Math.max(0,wordCount(item.description)-(removed || 0));
  };
  const sections = { ...(state.contentGenerationSections || {}) };
  let task;
  let logs = runtime ? (state.contentGenerationTask?.logs || []) : [];

  const persist = (status, message, { phase = 'expanding', contentSection } = {}) => {
    logs = [...logs.slice(-80), message];
    const work = ids.reduce((sum, id) => sum + (completed.has(id) ? 1 : phases[id]?.prose ? 0.65 : phases[id]?.proseSaved ? 0.35 + 0.3 * (phases[id].proseFraction || 0) : 0), 0);
    // 同时运行的小节可能处在不同阶段，保持已有的按小节加权口径，不随回调切换阶段。
    taskControl?.setMeterWork?.([{ stage: 'expansion', completed: work, total: ids.length, concurrency: options.contentConcurrency, fractional: true }]);
    const progress = status === 'success' ? 100 : Math.min(99, Math.floor(work / ids.length * 100));
    task = updateTask({ status, progress, logs, stats: { content: {
      phase, current_words:totalWords(), minimum_words:rewriting && !replaceToTarget ? undefined : options.minimumWords,
      expansion_total: ids.length, expansion_completed: completed.size, expansion_failed: failed.length, expansion_active_item_ids: [...activeIds],
    } } });
    state = workspaceStore.updateTechnicalPlan({
      contentGenerationOptions: retryFiguresOnly ? state.contentGenerationOptions : options,
      outlineData, contentGenerationSections:sections, contentGenerationTask:task,
      contentGenerationRuntime:{
        writingVersion,
        expansionTaskId:task.task_id, skippedWords, manualOptions, rebuildScopes:scopes, confirmedRows:confirmed ? confirmedRows : undefined,
        existingMode:legacy ? undefined : existingMode, replaceSource,
        summaryIds:[...summaryIds], review, draft, retryFiguresOnly, svgRetries, rewriteScope, replaceExisting, rewriteWords,
        expand_only:true, expand_target_item_ids:ids, completed_item_ids:[...completed], rewriteDirection,
        requirement, sectionOptions, skipReferenceIds,
        context: status === 'success' || status === 'stopped' ? undefined : context,
        generation_options:options, section_phases:phases,
        phase:'expanding', format_preserving:true,
      },
    });
    updateTask({}, state, contentSection && (replaceSource || phases[contentSection.id]?.childCount || summaries.has(contentSection.id) || (batchReplace && overviewIds.has(contentSection.id)))
      ? { contentSection, outlineData } : contentSection ? { contentSection } : undefined);
  };
  const stopped = () => taskControl?.isStopRequested?.();
  const paused = () => taskControl?.isPauseRequested?.();

  const totalWords = () => ids.reduce((sum, id) => {
    const item = available.get(id);
    return sum + baseWords(id)
      + wordCount((batchReplace || summaries.get(id)?.replaceBody) && !completed.has(id) ? phases[id]?.draft || '' : item.content) + (phases[id]?.childWords || 0);
  }, skippedWords);
  let nextIndex = 0;
  const failed = [];
  const limitedFigures = [];
  let routingBlocked = false;
  if (payload.confirmedPlan && confirmed && options.allocation !== 'manual') {
    // 编辑的逐节字数是本次写作量。追加模式按已写正文计底数，重写模式仅计保留的原文。
    const allSpecified = Object.values(confirmed).every(row=>row.words>0);
    if (options.minimumWords || allSpecified) {
      options.minimumWords = skippedWords + ids.reduce((sum,id)=>{
        const item = available.get(id);
        if (completed.has(id)) return sum + baseWords(id) + wordCount(item.content) + (phases[id]?.childWords || 0);
        return sum + baseWords(id) + (replacing(id) ? 0 : wordCount(item.content) - (summaries.get(id)?.appended || 0)) + confirmed[id].words;
      },0);
      replaceToTarget = batchReplace && options.minimumWords > 0;
    }
  }
  const deficit = Math.max(0, options.minimumWords - totalWords());
  // 已提交的章节只补差额，不能从头覆盖。已完成的子节、配图及概述保持不动。
  if (deficit && completed.size === ids.length && (!rewriting || replaceToTarget)) {
    const id = ids.findLast(key=>!summaries.has(key) && !scopes?.[key]);
    if (id) {
      completed.delete(id);
      const item = available.get(id);
      phases[id] = { childWords:phases[id]?.childWords, childIds:phases[id]?.childIds, supplement:true,
        ...(batchReplace && {draft:item.content || ''}) };
    }
  }
  if (applyChanges) {
    for (const id of ids) {
      if (completed.has(id) || summaries.has(id)) continue;
      const phase = phases[id] ||= {};
      const needsMore = confirmed?.[id] ? confirmed[id].words > (batchReplace ? wordCount(phase.draft) : 0)
        : deficit && options.minimumWords > (runtime.generation_options?.minimumWords || 0);
      if (phase.prose && needsMore && !phase.plan) {
        phase.prose = false;
        delete phase.split;
      }
      if (!phase.prose) {
        delete phase.targetWords;
        delete phase.startWords;
      }
    }
  }
  let flexibleWords = deficit;
  for (const [id,summary] of summaries) {
    const phase = phases[id] ||= {};
    phase.targetWords = summary.words;
    if (!completed.has(id)) {
      if (applyChanges && phase.draft && Math.abs(wordCount(phase.draft)-summary.words)>summary.words*.1) {
        delete phase.draft;
        phase.prose = false;
      }
      flexibleWords -= Math.max(0,summary.words-wordCount(phase.draft)-summary.appended);
    }
  }
  allocate(ids, options, layout, phases, completed, Math.max(0,flexibleWords), sectionOptions, context);
  if (replaceToTarget && (applyChanges || ids.some(id=>phases[id]?.supplement))) {
    for (const id of ids) {
      const phase = phases[id];
      if (!summaries.has(id) && !completed.has(id) && !phase.prose && phase.draft) phase.targetWords += wordCount(phase.draft);
    }
  }
  if (previewOnly) {
    // 单节重新扩写沿用该节字数，不分摊整批目标。
    if (rewriteDirection !== undefined && !summaries.has(ids[0]) && !runtime) {
      const id=ids[0];
      const previousWords=wordCount(figureSource(available.get(id).content || ''));
      phases[id].targetWords = rewriteWords ?? (options.allocation==='manual' ? sectionOptions[id].words : previousWords || sectionOptions[id].words);
    }
    return previewConfirmation({selected,completed,confirmedRows,options,summaries,phases,directions,figureIds,atLimit,preservedFigures,tables,batchReplace,replaceSource,rewriting,skippedWords,rebuilds});
  }
  const evidence = require('./tenderWritingBasis.cjs').chapterEvidence(workspaceStore.readWritingBasis?.());
  if (payload.confirmedPlan && confirmed) {
    for (const id of ids) {
      if (!confirmed[id] || completed.has(id)) continue;
      const phase = phases[id];
      phase.targetWords = confirmed[id].words;
      // 调低目标后，已经达到本节篇幅的草稿可直接进入配图和检查。
      if (applyChanges && batchReplace && phase.draft && phase.targetWords &&
        wordCount(phase.draft) >= phase.targetWords && !summaries.has(id)) phase.prose = true;
    }
  }
  const workerCount = Math.min(options.contentConcurrency, ids.length - completed.size);
  console.debug('[plan-expansion:start]', { concurrency:options.contentConcurrency, workerCount, minimumWords:options.minimumWords, replaceToTarget, resume: Boolean(runtime), total: ids.length, completed: completed.size, deficit });
  persist('running', runtime ? `继续扩写，已跳过 ${completed.size} 个完成的小节。` : `已锁定 DOCX 原稿格式，准备扩写 ${ids.length} 个小节。`);
  async function runSection(id,index) {
    if(completed.has(id)||stopped()||paused())return;
    const item=available.get(id);
    const added=isNewExpansionChapter(item);
    if(!item)throw new Error('原稿章节不匹配，已保留此前结果。');
    activeIds.add(id);
    const phase = (phases[id] ||= {});
    if (retryFiguresOnly) {
      if (!item.content?.trim()) throw Error('正文已变化，请重新检查配图。');
      phase.prose = true;
    }
    const instruction = directions.get(id);
    const {direction} = instruction;
    const summary = summaries.get(id);
    const scoped = chapterContext(context, paths.get(id), item);
    if (writingVersion) scoped.technicalRequirements = evidence(item,scoped.chapterPath);
    const references = (knowledgeBySection[id] || []).map(({document,title,offset,content}) => ({
      document, title, start:(offset || 0) + 1, end:(offset || 0) + content.length,
    }));
    const overview = overviewIds.has(id);
    if (overview) scoped.overviewChildren = paths.get(id).childTitles;
    const keep = !batchReplace && rewriting && rewriteScope === 'keep';
    const rebuild = rebuilds.get(id);
    const replaceTree = !!rebuild || (!batchReplace && rewriting && (rewriteScope === 'tree' || keep));
    const parent = layout.find(entry=>entry.item===item);
    const existing = ownedChildren(layout,review,id);
    const canSplit = parent.level < 9 && (parent.added || !!parent.anchor.headingXml);
    if (replaceTree && !canSplit) throw new Error('本节无法创建下级目录。');
    // 批量重建只处理确认页列出的自动子节，全部写完后才替换原目录。
    const allowSplit = !overview && (replaceTree || (createChildren && !(batchReplace && existing.length))) && !phase.supplement;
    const planned = allowSplit && canSplit && (rebuild || phase.plan || keep || (options.planFirst && options.subchapterCount));
    console.debug('[plan-expansion:settings]', { section:index+1, batchReplace, allowSplit, canSplit,
      planFirst:Boolean(planned), directionLength:direction.length, audit:options.enableConsistencyAudit });
    const previousContent = String(item.content || '').trim();
    if (allowSplit) phase.originalLength ??= rewriting ? 0 : previousContent.length;
    // 整节重写不带入旧素材，追加和仅修改扩写稿仍保留手工素材。
    const previous = originalFigures(previousContent);
    const retained = rewriting && !replaceSource && !phase.supplement && !summary?.replaceBody ? expansionArtwork(previousContent).retained : '';
    const previousText = rewriting && !replaceSource && !batchReplace && !firstExpansion ? previous.content.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() : '';
    const replaceSection = replacing(id);
    let content = retryFiguresOnly ? item.content : replaceSection ? (phase.draft || '') : previousContent;
    if (!replaceSection && !phase.versionSaved && previousContent && !phase.proseSaved && !phase.prose) {
      snapshot(layout,review,item,sections);
      phase.versionSaved = true;
    }
    const fixedWords = confirmedRows[id]?.words > 0 && !phase.supplement;
    if (rewriting && !replaceToTarget && !summary && !fixedWords) {
      phase.targetWords = rewriteWords || (options.allocation === 'manual' ? sectionOptions[id].words :
        (wordCount(previousText) + (replaceTree ? existing.reduce((total,child)=>total+wordCount(child.content),0) : 0)) || sectionOptions[id].words);
    }
    const svgMode = svgRetries?.[id]?.svgMode ?? confirmedRows[id]?.svgMode ?? options.svgMode ?? 'auto';
    const svgDirection = svgRetries?.[id]?.direction ?? direction;
    const onlyVisio = confirmedRows[id]?.figure === 'visio';
    const visioMode = (retryFiguresOnly ? review.failedVisioModes?.[id] : confirmedRows[id]?.visioMode) ?? options.visioMode ?? 'auto';
    const onlySvg = confirmedRows[id]?.figure === 'svg';
    const paired = instruction.flowTable && options.imageQuantity > 0 && options.useSvgImages && figureIds.has(id);
    console.debug('[plan-expansion:assignment]', { section:index+1, overview, summaryWords:summary?.words,
      original:added?0:wordCount(item.description), previous:wordCount(previousContent), target:phase.targetWords, paired });
    const tableRequirement = paired || instruction.noTable ? 'none' : confirmedRows[id]?.table ?? tables.get(id) ?? 'none';
    console.debug('[plan-expansion:effective]', {section:index+1, replaceBody:replaceSource || !!summary?.replaceBody,
      removedSourceWords:replaceSource && !added ? wordCount(item.description) : summary?.removed || 0, words:phase.targetWords, figure:figureIds.has(id), svgMode, onlySvg, visioMode, onlyVisio, tableRequirement});
    let split;
    if (planned) {
      const start = layout.indexOf(parent);
      const excluded = [item.title];
      for (let i=start+1;i<layout.length && layout[i].level>parent.level;i++) {
        if (!replaceTree || !existing.includes(layout[i].item)) excluded.push(layout[i].item.title);
      }
      split = await generateChildren({item,level:parent.level,existing,excluded,count:rebuild?.count ?? options.subchapterCount,
        rebuild:!!rebuild,
        phase,scoped,aiService,signal:taskControl?.signal,interrupt:()=>stopped()||paused(),keep,
        report:message=>persist('running',message),direction,
        words:phase.targetWords,tableRequirement,prefix:rewriting?'':previousContent});
      if (!split || stopped() || paused()) return;
      content = [split.intro,...split.children.map(child=>child.content)].join('\n\n');
      phase.prose = true;
    } else if(!phase.prose) {
      // 每个小节只补自己的份额，避免并发中的前几节反复追赶整批字数目标。
      phase.startWords ??= replaceSection ? 0 : wordCount(content);
      const manual = options.allocation === 'manual' || fixedWords;
      let rounds = 0;
      do {
        const before=content.length;
        const remaining = Math.max(0, phase.targetWords - (wordCount(content) - phase.startWords));
        // 单节重写参考原扩写篇幅，不把整批字数目标套用到一个小节。
        const target = summary && summary.words <= 5000 ? summary.words : fixedWords && remaining ? Math.min(2500,remaining) : overview
          ? Math.min(2500, Math.max(1, remaining || 150))
          : rewriting ? Math.min(2500, Math.max(100, remaining || sectionOptions[id].words)) : (options.minimumWords || manual)?Math.max(200,Math.min(2500,remaining)):sectionOptions[id].words;
        const round = (phase.rounds || 0) + 1;
        const label = `所选第 ${index + 1} 节「${item.title}」第 ${round} 轮`;
        const progressCallback = message => persist('running', `${label} · ${message}`);
        console.debug('[plan-expansion:request]', { section: index + 1, round, completed: completed.size, active: activeIds.size, target });
        persist('running', `正在扩写${label}`);
        let result,paragraphs;
        const reference = rewriting && !batchReplace && !content ? previousText.slice(0,4000) +
          (previousText.length > 4000 ? previousText.slice(-Math.min(4000,previousText.length-4000)) : '') : content;
        let correction;
        for (let attempt=0;attempt<2;attempt++) {
          const messages = buildPlanExpansionPrompt({...item,description:added?'':item.description,added,content:reference},direction,{
            ...scoped, direction, replaceSource, freshReplacement:(replaceSource || batchReplace || summary?.replaceBody) && !content, summaryWords:summary?.words,
            rewriteDirection:rewriting && !firstExpansion && !content ? (direction || '重新组织本节正文') : undefined,
            autoSubchapters:allowSplit, subchapterCount:allowSplit ? options.subchapterCount : undefined,
            words:target, tableRequirement, paired, participants:instruction.participants, correction,
          });
          result=await aiService.collectJsonResponse({messages,temperature:.2,logTitle:'方案扩写',
            fail_on_truncated_output:true,progressLabel:'扩写正文',
            onExpansionModel:model=>{if(model) phase.model=model;},progressCallback,signal:taskControl?.signal});
          try {
            paragraphs=validateAdditions(result).filter(text=>!content.includes(text)&&(added||summary||!item.description?.includes(text)));
            if (summary) {
              const words = wordCount(paragraphs.join(''));
              console.debug('[plan-expansion:overview]', {section:index+1,attempt:attempt+1,paragraphs:paragraphs.length,words});
              validateOverview(paragraphs, summary.words, words);
            }
            if (paired && !content && instruction.participants?.some(name=>!paragraphs.join('').includes(name)))
              throw Error('正文未覆盖绘图要求中的全部参与方，请逐一写明完整名称及数据流向。');
            break;
          } catch(error) {
            if(attempt) throw error;
            correction=error.message;
            persist('running',correction+' 正在重试一次。');
          }
        }
        if(stopped())return;
        if(inspectOriginalDocx(state.originalPlanFile.sourcePath).marker!==source.marker)throw new Error('原稿在扩写期间发生变化，本次响应未写入。');
        if(!paragraphs.length)throw new Error('模型仅返回重复原文，没有可保存的新增段落，请调整扩写方向后重试。');
        const tables=tableMarkdown(result.tables,tableRequirement,progressCallback);
        content=[content,...paragraphs,tables].filter(Boolean).join('\n\n');
        if (replaceSection) {
          phase.rounds = round;
          // 暂停时只保存草稿，配图和核验完成后再替换可预览、导出的正文。
          phase.draft = content;
          phase.proseSaved = true;
          phase.proseFraction = phase.targetWords ? Math.min(1,wordCount(content)/phase.targetWords) : 1;
          persist('running',`已保存 ${item.title} 的重写草稿。`);
          if ((summary && summary.words<=5000) || (!replaceToTarget && batchReplace && !manual)) break;
          if (!replaceToTarget && !rewriteWords && !manual && phase.targetWords <= 2500) break;
          rounds++;
          continue;
        }
        item.content=content;
        sections[id]={id,title:item.title,status:'success',content,updated_at:new Date().toISOString()};
        phase.rounds = round;
        phase.proseFraction = phase.targetWords ? Math.min(1, (wordCount(content) - phase.startWords) / phase.targetWords) : 1;
        phase.proseSaved = true;
        persist('running',`已保存 ${item.title} 的扩写段落。`, { contentSection: sections[id] });
        if (summary) break;
        rounds++;
        if(content.length<=before)throw new Error('扩写字数没有增长，已保留当前结果。');
      } while (phase.proseFraction < 1 && (rewriting || manual || totalWords() < options.minimumWords) && rounds < 8 && !stopped() && !paused());
      if (!summary && (!rewriting || replaceToTarget || rewriteWords || manual || phase.targetWords > 2500) && phase.proseFraction < 1 && (rewriting || manual || totalWords() < options.minimumWords)) {
        if (stopped() || paused()) return;
        throw new Error('本节已扩写 8 轮，仍未达到分配字数，可继续未完成章节。');
      }
      phase.prose = true;
      persist('running', rewriting ? `已保存 ${item.title} 的重写草稿。` : `已保存 ${item.title} 的扩写正文。`);
    }
    if(stopped())return;
    if(paused())return;
    if (allowSplit && phase.split) split = phase.split;
    if (allowSplit && !split) {
      try {
        split = await planSubchapters({
          aiService, signal: taskControl?.signal, layout: replaceTree ? layout.filter(entry => !existing.includes(entry.item)) : layout, item, content, offset: phase.originalLength, count: options.subchapterCount, direction,
          onStart: () => persist('running', `正在按主题整理下级目录：${item.title}`),
        });
      } catch (error) {
        if (stopped()) return;
        phase.warning = error.message;
        persist('running', `未能整理「${item.title}」的下级目录，保留完整正文：${error.message}`);
      }
      if (split) phase.split = split;
      if (stopped() || paused()) return;
    }
    if (replaceTree && !split) throw new Error('未生成有效下级目录，旧版已保留。请调整目录数量或仅重写正文。');
    if (split) delete phase.warning;
    if (allowSplit && !split) phase.warning ||= '未拆分下级目录，正文已保留。';
    const figureErrors = new Set(replaceSection && !phase.supplement ? [] : figureFailures[id] || []);
    const reasons = {...review.figureFailureReasons?.[id]};
    let failedDirection = figureDirections[id];
    let failedSvgDirection = review.failedSvgDirections?.[id];
    let failedFlowTable = !!review.flowTableFailures?.[id];
    let failedSvgMode = review.failedSvgModes?.[id];
    const rank = otherRank.get(id) ?? ranking.indexOf(id);
    const enabled = figureIds.has(id);
    const sectionFigures = {
      ...options,svgMode,visioMode,useSvgImages:enabled && !onlyVisio && options.useSvgImages,
      useVisioImages:enabled && !onlySvg && options.useVisioImages,
      useMermaidImages:enabled && !onlyVisio && !onlySvg && options.useMermaidImages,
      useHtmlImages:enabled && !onlyVisio && !onlySvg && options.useHtmlImages,
      useTechnicalDiagrams:enabled && !onlyVisio && !onlySvg && options.useTechnicalDiagrams,
      useAiImages:enabled && !onlyVisio && !onlySvg && options.useAiImages,
    };
    if (retained) content += '\n\n' + retained;
    const enriched = await augmentExpansion({
      outline: outlineData.outline,
      vectorContext:{item, parentChapters:paths.get(id).parentChapters, siblingChapters:paths.get(id).group},
      forceFigure:instruction.wantsFigure,
      layoutPlan, direction, svgDirection, preferSvg:onlySvg, flowTable:paired, onlyFigures: retryFiguresOnly ? figureFailures[id] : undefined,
      onFigureFailure: (key, reason) => {
        figureErrors.add(key);
        reasons[key] = reason;
        logs = [...logs.slice(-80), `「${item.title}」配图失败，${reason}`];
        if (key === 'svg') {
          failedFlowTable = paired;
          failedSvgMode = svgMode;
          failedSvgDirection = svgDirection;
        } else failedDirection = direction;
      },
      onFigureSuccess: key => { figureErrors.delete(key); delete reasons[key]; },
      onFigureLimit: () => {
        if (!limitedFigures.includes(id)) limitedFigures.push(id);
        logs.push('「' + item.title + '」已达到每节配图上限，请提高上限或移除多余配图后重试。');
      },
      checkpoint:phase.illustrations ||= {}, paused,
      onCheckpoint:()=>persist('running',`已保存 ${item.title} 的配图进度。`,{phase:'illustrating'}),
      app, aiService, technicalDiagramService, configStore, item, content, options:sectionFigures, index:rank, context:scoped, stopped, signal:taskControl?.signal,
      onStage: (phase, label) => persist('running', `正在处理 ${item.title}：${label}。`, { phase }),
      onFigureProgress: label => {
        // 细分阶段只更新任务日志，避免每轮绘图重复写入整份方案。
        logs = [...logs.slice(-80), `${label} · ${item.title}`];
        task = updateTask({ logs }, state);
      },
    });
    if(stopped())return;
    if (options.enableConsistencyAudit) phase.auditConflicts = enriched.conflicts.length;
    if (inspectOriginalDocx(state.originalPlanFile.sourcePath).marker !== source.marker) throw new Error('原稿在扩写期间发生变化，本次结果未写入。');
    if (rebuild && (paused() || stopped())) return;
    if (rebuild) {
      const current = ownedChildren(layout,review,id);
      if (current.length!==rebuild.children.length || current.some((child,i)=>child!==rebuild.children[i]))
        throw Error('自动下级已变动，本组未替换，请重新核对。');
    }
    if (replaceSection || (retryFiguresOnly && enriched.content !== item.content)) snapshot(layout,review,item,sections);
    if (replaceSource || batchReplace || summary?.replaceBody) {
      item.sourceReplaced = replaceSource && !summary && !added ? true : undefined;
      item.summarySourceWords = summary?.removed || undefined;
      item.summaryOnly = summary?.replaceBody && !added ? true : undefined;
    }
    let figureOwner = item;
    clearPendingFigures(review,id);
    delete phase.draft;
    delete phase.plan;
    delete phase.split;
    delete phase.illustrations;
    if (split) {
      const { children, intro } = split;
      item.content = retained ? intro + '\n\n' + retained : intro;
      const illustrations = enriched.content.slice(content.length);
      if (illustrations) {
        const target = children.find(child => /流程|架构|计划|部署|拓扑|数据流/.test(child.title));
        if (target || rebuild) { figureOwner = target || children[0]; figureOwner.content += illustrations; }
        else item.content += illustrations;
      }
      if (keep) {
        for (const child of children) {
          const prior = available.get(child.id);
          snapshot(layout,review,prior,sections);
          Object.assign(prior,child);
        }
      } else if (replaceTree) replaceChildren(layout,outlineData.outline,review,item,children,sections);
      else insertSubchapters(layout, outlineData.outline, item, children);
      phase.childIds = children.map(child => child.id);
      for (const child of children) {
        clearPendingFigures(review,child.id);
        review.owners[child.id] = id;
        sections[child.id] = success(child);
        review.records[child.id] = { model:phase.model, direction, references };
      }
      phase.childWords = children.reduce((sum, child) => sum + wordCount(child.content), 0);
      phase.childCount = children.length;
    } else {
      item.content = enriched.content;
    }
    if (figureErrors.size) {
      figureFailures[figureOwner.id] = [...figureErrors];
      (review.figureFailureReasons ||= {})[figureOwner.id] = Object.fromEntries(
        [...figureErrors].filter(key=>reasons[key]).map(key=>[key,reasons[key]]));
      figureDirections[figureOwner.id] = failedDirection ?? direction;
      if (figureErrors.has('visio')) (review.failedVisioModes ||= {})[figureOwner.id] = visioMode;
      if (figureErrors.has('svg')) {
        (review.failedSvgModes ||= {})[figureOwner.id] = failedSvgMode;
        if (failedFlowTable) (review.flowTableFailures ||= {})[figureOwner.id] = true;
        // 单独调整 SVG 失败后再重试，其他类型的配图仍使用原章节要求。
        if (failedSvgDirection != null && failedSvgDirection !== figureDirections[figureOwner.id])
          (review.failedSvgDirections ||= {})[figureOwner.id] = failedSvgDirection;
      }
    }
    if (!retryFiguresOnly) review.records[id] = { model:phase.model, direction, summarySourceWords:item.summarySourceWords, summaryOnly:item.summaryOnly, sourceReplaced:item.sourceReplaced, references };
    delete knowledgeBySection[id];
    sections[id]={id,title:item.title,status:'success',content:item.content,error:retryFiguresOnly ? sections[id]?.error : enriched.conflicts.length?`待核验：${enriched.conflicts.join('；')}`:undefined,updated_at:new Date().toISOString()};
    completed.add(id);phase.finished=true;
    console.debug('[plan-expansion:complete]', { section: index + 1, rounds: phase.rounds || 1, completed: completed.size, total: ids.length });
    activeIds.delete(id);
    persist('running',`已保存 ${item.title} 的扩写结果。`, { contentSection: sections[id] });
  }
  async function worker() {
    while (nextIndex < ids.length && !routingBlocked && !stopped() && !paused()) {
      const index = nextIndex++;
      const id = ids[index];
      try {
        await runSection(id, index);
      } catch (error) {
        activeIds.delete(id);
        if (stopped() || paused()) return;
        if (['MODEL_ROUTING_EXHAUSTED', 'MODEL_ROUTING_COOLDOWN'].includes(error.code)) routingBlocked = true;
        const reason = error.code === 'JSON_OUTPUT_TRUNCATED'
          ? '模型输出达到上限被截断，未采用本次结果。请缩短单节篇幅或提高模型输出上限后重试。'
          : error.message;
        const message = `所选第 ${index + 1} 节「${available.get(id).title}」：${reason}`;
        failed.push(message);
        sections[id] = { ...sections[id], id, status: 'error', error: reason };
        persist('running', `章节处理失败，正文已保留：${message}`);
      } finally {
        activeIds.delete(id);
      }
    }
  }
  await Promise.all(Array.from({length:workerCount},worker));
  if(stopped()||paused()){persist(stopped() ? 'stopped' : 'paused',stopped()?'扩写已停止，已完成内容保留。':'扩写已暂停，已完成内容保留。');return;}
  if (failed.length) throw new Error(`${failed[0]} 已完成 ${completed.size}/${ids.length} 节，正文已保留，可继续未完成章节。`);
  const summaryTolerance = [...summaries.values()].reduce((sum,v)=>sum+v.words*.1,0);
  if ((!rewriting || replaceToTarget) && options.minimumWords && summaries.size !== ids.length &&
      totalWords()+summaryTolerance < options.minimumWords)throw new Error(`已保留扩写内容，当前 ${totalWords()} 字，未达到 ${options.minimumWords} 字目标。可继续扩写。`);
  const childCount = ids.reduce((sum, id) => sum + (phases[id]?.childCount || 0), 0);
  const incomplete = outlineData.outline.filter(item=>figureFailures[item.id]?.length).length;
  const figureMessage = limitedFigures.length ? ` ${limitedFigures.length} 节已达到每节配图上限，未重试的配图仍保留，请提高上限或移除多余配图。` : incomplete ? ` ${incomplete} 节配图未完成，正文已保留，可单独重试配图。` : '';
  const audited = ids.filter(id => phases[id]?.auditConflicts != null).length;
  const auditMessage = audited ? ` 一致性审计完成 ${audited} 节。` : '';
  const replacedSummaries = [...summaries.values()].filter(entry=>entry.replaceBody).length;
  const message = retryFiguresOnly ? '配图重试结束。'
    : rebuilding ? `已重新生成 ${ids.length} 节并重建 ${Object.keys(scopes).length} 组自动下级目录，原文件和手动目录保留。`
    : replaceSource ? `已重新生成 ${ids.length} 节，仅使用本次正文和图表。原文件和未选章节不变。`
    : replacedSummaries && !legacy ? `已完成 ${ids.length} 节，其中 ${replacedSummaries} 节重写为概述，未带入原图表。原文件和下级目录保留。`
    : batchReplace ? `已重新生成 ${ids.length} 节，替换原扩写内容，${summaries.size ? `其中 ${summaries.size} 节按指定篇幅重写概述，源文件未修改。` : '保留导入原稿。'}` : firstExpansion ? '本节扩写完成，已保留原稿。' : rewriting ? '本节重新扩写完成，已替换原扩写内容。' : '方案扩写完成，原稿内容保持不变。';
  const splitIds = createChildren ? ids.filter(id => !overviewIds.has(id) && (phases[id]?.childCount || phases[id]?.warning)) : [];
  const missing = splitIds.filter(id => !phases[id]?.childCount).length;
  const summary = missing
    ? `已创建 ${childCount} 个下级目录。${missing} 个小节${options.subchapterCount ? '未能按指定数量拆分' : '未拆分'}，已保留完整正文，详见检查与日志。`
    : childCount ? `已创建 ${childCount} 个下级目录。` : '未拆分下级目录，正文已保留。';
  const warnings = ids.filter(id => sections[id]?.error).length;
  persist('success', message + figureMessage + auditMessage + ((splitIds.length || rebuilding || rewriteScope === 'tree') ? summary : '') + (warnings ? ` ${warnings} 节待核验，请查看检查结果。` : ''), { phase: 'done' });
}
module.exports = { runPlanExpansionTask };
