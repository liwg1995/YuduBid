const { contentChapters, contentFailureKind, isBookProtected } = require('../../src/shared/utils/planChapters.mjs');
const { bidScope } = require('./bidScopeWorkflow.cjs');
const crypto = require('node:crypto');
const { createSignature: createDuplicateCheckPayloadSignature } = require('./duplicateCheckFiles.cjs');
const { scheduleAction, runSchedule } = require('./industrySchedules.cjs');
const { revisionAction, runRevision } = require('./contentRevision.cjs');
const { runBidAnalysisTask } = require('./bidAnalysisTask.cjs');
const { runBidSectionExtractionTask } = require('./bidSectionExtractionTask.cjs');
const { runContentGenerationTask, assertGenerationSettingsMatch } = require('./contentGenerationTask.cjs');
const { runGlobalFactsTask } = require('./globalFactsTask.cjs');
const { runOutlineGenerationTask, getOutlineGenerationBlockReason } = require('./outlineGenerationTask.cjs');
const { reviewMismatch } = require('../../src/shared/utils/rejectionRelevance.mjs');
const { runRejectionCheckTask, runRejectionItemsExtractionTask } = require('./rejectionCheckTask.cjs');
const { runWithAiRequestActivity } = require('../utils/aiRequestActivity.cjs');

const taskDefinitions = {
  'bid-section-extraction': {
    label: '多标段识别', group: 'technical-plan', groupLabel: '技术方案', step: 2,
    lockPolicy: 'group-exclusive', stateKey: 'technicalPlan', field: 'bidSectionExtractionTask',
  },
  'bid-analysis': {
    label: '招标文件解析',
    group: 'technical-plan',
    groupLabel: '技术方案',
    step: 3,
    lockPolicy: 'group-exclusive',
    stateKey: 'technicalPlan',
    field: 'bidAnalysisTask',
  },
  'outline-generation': {
    label: '目录生成',
    group: 'technical-plan',
    groupLabel: '技术方案',
    step: 4,
    lockPolicy: 'group-exclusive',
    stateKey: 'technicalPlan',
    field: 'outlineGenerationTask',
  },
  'global-facts-generation': {
    label: '全局事实设定',
    group: 'technical-plan',
    groupLabel: '技术方案',
    step: 5,
    lockPolicy: 'group-exclusive',
    stateKey: 'technicalPlan',
    field: 'globalFactsTask',
  },
  'industry-schedule': {
    label: '专项附表生成', group: 'technical-plan', groupLabel: '技术方案', step: 6,
    lockPolicy: 'group-exclusive', stateKey: 'technicalPlan', field: 'scheduleTask',
  },
  'consistency-review': {
    label: '一致性复核', group: 'technical-plan', groupLabel: '技术方案', step: 6,
    lockPolicy: 'group-exclusive', stateKey: 'technicalPlan', field: 'consistencyTask',
  },
  'content-revision': {
    label: '全文调整', group: 'technical-plan', groupLabel: '技术方案', step: 6,
    lockPolicy: 'group-exclusive', stateKey: 'technicalPlan', field: 'revisionTask',
  },
  'content-generation': {
    label: '正文生成',
    group: 'technical-plan',
    groupLabel: '技术方案',
    step: 6,
    lockPolicy: 'group-exclusive',
    stateKey: 'technicalPlan',
    field: 'contentGenerationTask',
  },
  'rejection-items-extraction': {
    label: '无效与废标项解析',
    group: 'rejection-check',
    groupLabel: '废标项检查',
    step: 1,
    lockPolicy: 'group-exclusive',
    stateKey: 'rejectionCheck',
    field: 'extractionTask',
  },
  'rejection-check-run': {
    label: '废标项检查',
    group: 'rejection-check',
    groupLabel: '废标项检查',
    step: 2,
    lockPolicy: 'group-exclusive',
    stateKey: 'rejectionCheck',
    field: 'checkTask',
  },
  'duplicate-analysis': {
    label: '标书查重分析',
    group: 'duplicate-check',
    groupLabel: '标书查重',
    step: 2,
    lockPolicy: 'group-exclusive',
    stateKey: 'duplicateCheck',
    field: 'analysisTask',
  },
};

function now() {
  return new Date().toISOString();
}

function getTaskDefinition(type) {
  return taskDefinitions[type] || { label: type, stateKey: 'technicalPlan', field: undefined, lockPolicy: 'none' };
}

function getScopeId(payload) {
  const scopeId = payload?.scopeId ?? payload?.scope_id;
  return scopeId === undefined || scopeId === null ? '' : String(scopeId);
}

function normalizeWorkflowKind(value) {
  return value === 'existing-plan-expansion' ? 'existing-plan-expansion' : 'technical-plan';
}

function getWorkflowKind(payload) {
  return normalizeWorkflowKind(payload?.workflowKind || payload?.workflow_kind);
}

function getProjectId(payload) {
  const projectId = payload?.projectId ?? payload?.project_id;
  return projectId === undefined || projectId === null ? undefined : String(projectId);
}

function getPayloadSignature(type, payload) {
  if (type === 'duplicate-analysis') {
    return createDuplicateCheckPayloadSignature(payload);
  }
  return undefined;
}

function isActiveTaskStatus(status) {
  return status === 'running' || status === 'pausing' || status === 'stopping';
}

function isLiveTask(task) {
  return isActiveTaskStatus(task.status)
    || (['outline-generation', 'bid-analysis', 'rejection-check-run'].includes(task.type) && task.status === 'paused');
}

function hasOwn(value, field) {
  return Object.prototype.hasOwnProperty.call(value || {}, field);
}

function copyPatchFields(target, source, fields) {
  for (const field of fields) {
    if (hasOwn(source, field)) {
      target[field] = source[field];
    }
  }
}

const INTERRUPTED_SECTION_ERROR = '上次生成被中断，请继续生成。';

function normalizeInterruptedContentSections(technicalPlan) {
  const sections = technicalPlan?.contentGenerationSections || {};
  const interruptedIds = new Set();
  const originals = new Map(contentChapters(technicalPlan?.outlineData?.outline).map(item => [item.id, item.content]));
  const nextSections = { ...sections };

  for (const [itemId, section] of Object.entries(sections)) {
    if (section?.status !== 'running') {
      continue;
    }
    interruptedIds.add(itemId);
    // 重写期间 running 内保留的是先前正式版本。
    nextSections[itemId] = {
      ...section,
      status: 'error',
      content: originals.get(itemId) || section.content || '',
      error: INTERRUPTED_SECTION_ERROR,
      updated_at: now(),
    };
  }

  return { sections: nextSections, outlineData: technicalPlan?.outlineData, interruptedIds };

}

function inferContentGenerationPhase(technicalPlan) {
  const taskContent = technicalPlan?.contentGenerationTask?.stats?.content || {};
  const taskPhase = taskContent.phase;
  const runtimePhase = technicalPlan?.contentGenerationRuntime?.phase;
  if (['outline-expanding', 'expanding', 'auditing', 'illustrating'].includes(taskPhase)) {
    return taskPhase;
  }
  if (['planning', 'generating', 'outline-expanding', 'expanding', 'auditing', 'illustrating'].includes(runtimePhase)) {
    return runtimePhase;
  }

  const leaves = contentChapters(technicalPlan?.outlineData?.outline || []).filter(item=>!isBookProtected(item));
  const sections = technicalPlan?.contentGenerationSections || {};
  const completed = leaves.filter((item) => sections[item.id]?.status === 'success').length;
  const minimumWords = Number(taskContent.minimum_words ?? technicalPlan?.contentGenerationOptions?.minimumWords ?? 0) || 0;
  const currentWords = Number(taskContent.current_words ?? 0) || 0;

  if (leaves.length && completed >= leaves.length && technicalPlan?.contentGenerationOptions?.wordCountRepair === true && minimumWords > 0 && currentWords < minimumWords) {
    return 'expanding';
  }
  if (leaves.length && completed > 0) {
    return 'generating';
  }
  return taskPhase || 'planning';
}

function createTask(type, payload) {
  const definition = getTaskDefinition(type);
  const scopeId = getScopeId(payload);
  const payloadSignature = getPayloadSignature(type, payload);
  return {
    task_id: crypto.randomUUID(),
    type,
    ...(type === 'bid-analysis' && payload?.task_ids?.length === 1 && {
      label: ({deviationReview:'招标要求偏离检查',scoringCoverage:'评分正文覆盖检查',originalPlanMapping:'原方案章节映射'})[payload.task_ids[0]] || definition.label,
    }),
    group: definition.group,
    workflow_kind: definition.stateKey === 'technicalPlan' ? getWorkflowKind(payload) : undefined,
    project_id: definition.stateKey === 'technicalPlan' ? getProjectId(payload) : undefined,
    step: definition.step,
    lock_policy: definition.lockPolicy,
    scope_id: scopeId || undefined,
    payload_signature: payloadSignature,
    status: 'running',
    progress: 0,
    logs: [],
    started_at: now(),
    updated_at: now(),
  };
}

function createTaskService({ app, aiService, exportService, technicalDiagramService, technicalPlanStore, rejectionCheckStore, duplicateCheckStore, knowledgeBaseService, duplicateCheckService, configStore, templateStore, credentialLibraryService }) {
  const subscribers = new Set();
  const activeTasks = new Map();
  const activeTaskControls = new Map();
  const activeTaskRuns = new Map();

  // 在注册任务和清空旧结果之前拦截，插件入口也不能跳过。确认只对本次提交的文件组合生效。
  function assertReviewPair(confirmation) {
    const { tenderDocument, bidDocument } = rejectionCheckStore.loadRejectionCheck();
    if (confirmation) {
      if (confirmation.tender !== rejectionCheckStore.createDocumentSignature(tenderDocument) ||
          confirmation.bid !== rejectionCheckStore.createDocumentSignature(bidDocument)) {
        throw new Error('文件已变化，请重新核对招标文件和投标文件。');
      }
      return;
    }
    const reason = reviewMismatch(tenderDocument?.content, bidDocument?.content);
    if (reason) throw new Error(`招标文件和投标文件可能不属于同一项目。${reason}请在废标项检查页面核对后再启动。`);
  }

  function emit(task, snapshot) {
    const event = { task, ...snapshot };
    for (const webContents of subscribers) {
      if (!webContents.isDestroyed()) {
        webContents.send('tasks:event', event);
      }
    }
  }

  function buildTechnicalPlanSnapshot(task, state = {}, eventPatch = {}) {
    const patch = {
      workflowKind: normalizeWorkflowKind(state?.workflowKind || task?.workflow_kind),
      projectId: state?.projectId || task?.project_id,
      ...(eventPatch.technicalPlanPatch || {}),
    };
    const taskField = getTaskField(task.type);
    if (taskField) {
      patch[taskField] = state?.[taskField] || task;
    }

    if (task.type === 'bid-section-extraction') {
      copyPatchFields(patch, state, ['bidSections', 'selectedBidSectionId', 'bidSectionSource']);
      if (task.status === 'success') {
        copyPatchFields(patch, state, [
          'step', 'tenderFile', 'bidAnalysisTasks', 'bidAnalysisTask', 'outlineData', 'outlineGenerationTask',
          'globalFacts', 'globalFactsTask', 'contentGenerationTask', 'contentGenerationOptions',
          'contentGenerationSections', 'contentGenerationPlans', 'contentGenerationRuntime',
          'generationSettingsSnapshot',
        ]);
      }
    }

    if (task.type === 'bid-analysis') {
      copyPatchFields(patch, state, ['bidAnalysisMode', 'bidAnalysisProgress', 'projectOverview', 'techRequirements', 'responseFileRequirements', 'bidAnalysisTasks']);
      if (state.outlineData === null || eventPatch.basisReset) {
        copyPatchFields(patch, state, [
          'outlineData', 'technicalVolume', 'generationSettingsSnapshot',
          'outlineGenerationTask',
          'globalFactsTask',
          'globalFacts',
          'contentGenerationTask',
          'contentGenerationOptions',
          'contentGenerationSections',
          'contentGenerationPlans',
          'contentGenerationRuntime',
        ]);
      }
    }

    if (task.type === 'outline-generation') {
      copyPatchFields(patch, state, ['outlineMode', 'referenceKnowledgeDocumentIds']);
      if (task.status === 'success' || state.outlineData === null || hasOwn(eventPatch, 'outlineData')) {
        copyPatchFields(patch, state, [
          'outlineData', 'technicalVolume', 'generationSettingsSnapshot',
          'globalFactsTask',
          'globalFacts',
          'contentGenerationTask',
          'contentGenerationSections',
          'contentGenerationPlans',
          'contentGenerationRuntime',
        ]);
      }
    }

    if (task.type === 'global-facts-generation') {
      copyPatchFields(patch, state, ['globalFacts']);
      if (task.status === 'success') copyPatchFields(patch, state, ['outlineData']);
      if (!isActiveTaskStatus(task.status)) {
        copyPatchFields(patch, state, [
          'contentGenerationTask',
          'contentGenerationSections',
          'contentGenerationPlans',
          'contentGenerationRuntime',
        ]);
      }
    }

    if (task.type === 'content-generation') {
      copyPatchFields(patch, state, ['contentGenerationRuntime']);
      if (!isActiveTaskStatus(task.status)) {
        copyPatchFields(patch, state, [
          'outlineData',
          'contentGenerationSections',
          'contentGenerationPlans',
          'contentGenerationRuntime',
        ]);
      }
    }

    if (hasOwn(eventPatch, 'outlineData')) {
      patch.outlineData = eventPatch.outlineData;
    }
    if (hasOwn(eventPatch, 'contentRuntime')) {
      patch.contentGenerationRuntime = eventPatch.contentRuntime;
    }

    const event = { technicalPlanPatch: patch };
    if (hasOwn(eventPatch, 'bidItem')) event.bidItem = eventPatch.bidItem;
    if (hasOwn(eventPatch, 'outlineData')) event.outlineData = eventPatch.outlineData;
    if (hasOwn(eventPatch, 'contentSection')) event.contentSection = eventPatch.contentSection;
    if (hasOwn(eventPatch, 'contentPlan')) event.contentPlan = eventPatch.contentPlan;
    if (hasOwn(eventPatch, 'contentRuntime')) event.contentRuntime = eventPatch.contentRuntime;
    return event;
  }

  function buildSnapshot(definition, state, task, eventPatch) {
    if (definition.stateKey === 'technicalPlan') {
      return buildTechnicalPlanSnapshot(task, state, eventPatch);
    }
    if (definition.stateKey === 'rejectionCheck') {
      return { rejectionCheck: state };
    }
    if (definition.stateKey === 'duplicateCheck') {
      return { duplicateCheck: state };
    }
    return {};
  }

  function getSnapshotForTask(task) {
    const definition = getTaskDefinition(task.type);
    if (definition.stateKey === 'technicalPlan') {
      return buildSnapshot(definition, technicalPlanStore.loadTechnicalPlan({ workflowKind: task.workflow_kind, projectId: task.project_id }), task);
    }
    if (definition.stateKey === 'rejectionCheck') {
      return { rejectionCheck: rejectionCheckStore.loadRejectionCheck() };
    }
    if (definition.stateKey === 'duplicateCheck') {
      return { duplicateCheck: duplicateCheckStore.loadDuplicateCheck() };
    }
    return {};
  }

  function subscribe(webContents) {
    if (!webContents || webContents.isDestroyed()) return;
    const isNewSubscriber = !subscribers.has(webContents);
    subscribers.add(webContents);
    for (const task of activeTasks.values()) {
      if (!webContents.isDestroyed()) {
        webContents.send('tasks:event', { task, ...getSnapshotForTask(task) });
      }
    }
    if (isNewSubscriber) {
      webContents.once('destroyed', () => subscribers.delete(webContents));
    }
  }

  function getTaskField(type) {
    return getTaskDefinition(type).field;
  }

  function getActiveTaskConflict(type, payload) {
    const definition = getTaskDefinition(type);
    if (definition.lockPolicy === 'none' || !definition.group) {
      return null;
    }

    const nextScopeId = getScopeId(payload);
    for (const task of activeTasks.values()) {
      if (!isLiveTask(task) || task.type === type) {
        continue;
      }

      const activeDefinition = getTaskDefinition(task.type);
      if (activeDefinition.group !== definition.group) {
        continue;
      }

      if (definition.lockPolicy === 'group-exclusive' || activeDefinition.lockPolicy === 'group-exclusive') {
        return { task, definition: activeDefinition };
      }

      if (definition.lockPolicy === 'scope-exclusive' && nextScopeId && task.scope_id === nextScopeId) {
        return { task, definition: activeDefinition };
      }
    }

    return null;
  }

  function assertTaskCanStart(type, payload) {
    const conflict = getActiveTaskConflict(type, payload);
    if (!conflict) {
      const definition = getTaskDefinition(type);
      if (definition.group === 'technical-plan') {
        const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
        const bidTask = technicalPlan.bidAnalysisTask;
        if (type === 'bid-analysis' && bidTask?.stats?.bidReview && ['success', 'error'].includes(bidTask.status)
            && bidTask.task_id !== payload?.reviewTaskId) {
          throw new Error('请先在招标文件解析页应用新解析或保留原稿。');
        }
        const pausedContentTask = technicalPlan.contentGenerationTask;
        if (pausedContentTask?.status === 'paused') {
          if (type === 'content-generation' && payload?.resume) {
            return;
          }
          throw new Error('正文生成已暂停，请先继续或结束当前正文任务，再启动新的任务。');
        }
      }
      return;
    }

    const definition = getTaskDefinition(type);
    throw new Error(`当前${definition.groupLabel || '任务组'}正在执行“${conflict.definition.label || conflict.task.type}”，请完成后再启动“${definition.label || type}”。`);
  }

  function updateWorkspaceState(definition, partial, workflowKind, projectId) {
    if (definition.stateKey === 'technicalPlan') {
      return technicalPlanStore.updateTechnicalPlan({ ...partial, workflowKind, projectId });
    }
    if (definition.stateKey === 'rejectionCheck') {
      return rejectionCheckStore.updateRejectionCheck(partial);
    }
    if (definition.stateKey === 'duplicateCheck') {
      return duplicateCheckStore.updateDuplicateCheck(partial);
    }
    return technicalPlanStore.updateTechnicalPlan(partial);
  }

  function loadWorkspaceState(definition, workflowKind, projectId) {
    if (definition.stateKey === 'technicalPlan') {
      return technicalPlanStore.loadTechnicalPlan({ workflowKind, projectId });
    }
    if (definition.stateKey === 'rejectionCheck') {
      return rejectionCheckStore.loadRejectionCheck();
    }
    if (definition.stateKey === 'duplicateCheck') {
      return duplicateCheckStore.loadDuplicateCheck();
    }
    return technicalPlanStore.loadTechnicalPlan();
  }

  function checkReferences(payload, plan) {
    if (!['technical-plan','existing-plan-expansion'].includes(getWorkflowKind(payload))) return;
    if (payload.resume && plan.contentGenerationRuntime?.retryFiguresOnly) return;
    const skipped = payload.resume && !payload.applyChanges ? plan.contentGenerationRuntime?.skipReferenceIds : [];
    const ids = (plan.referenceKnowledgeDocumentIds || []).filter(id => !skipped?.includes(id));
    const missing = require('./generationReferences.cjs').missingReferences(knowledgeBaseService, ids, plan.referenceKnowledgeNames);
    if (!missing.length || missing.every(row=>payload.skipReferenceIds?.includes(row.id))) return;
    console.warn('[generation-references] 等待确认失效资料', { missing:missing.length, total:ids.length });
    if (!payload.checkReferences) throw Error('参考知识库中有不可用的文档，请到生成设置重新选择。');
    return { unavailableReferences:missing };
  }

  // 只从当前项目读取失败范围。恢复时只认主进程保存的断点，不能退回整篇生成。
  function startContentRetry(payload, plan, resume = false) {
    const task = plan.contentGenerationTask;
    const runtime = resume ? plan.contentGenerationRuntime : undefined;
    const request = resume ? runtime.failureRetry : payload;
    if (getWorkflowKind(payload) !== 'technical-plan' || plan.workflowKind === 'existing-plan-expansion'
        || !['text', 'figure'].includes(request?.mode) || !Array.isArray(request.items) || !request.items.length
        || (resume ? task?.status !== 'paused' : task?.status === 'paused' || isActiveTaskStatus(task?.status)
          || task?.task_id !== payload.sourceTaskId)) {
      throw Error('重试范围或任务状态已变化，请重新核对失败小节。');
    }
    const done = new Set(resume ? request.completed : []);
    const chapters = new Map(contentChapters(plan.outlineData?.outline).map(item => [item.id, item]));
    const items = request.items.map(row => {
      const item = chapters.get(row?.id);
      if (!item || isBookProtected(item)) throw Error('重试小节已变化或重复，请重新选择。');
      chapters.delete(item.id);
      const section = plan.contentGenerationSections?.[item.id];
      const kind = contentFailureKind(section, item.content ?? section?.content);
      if (!done.has(item.id) && (!kind || kind === 'validation' || kind !== row.kind ||
          (kind === 'text') !== (request.mode === 'text') || (!resume && row.updatedAt !== section.updated_at))) {
        throw Error(item.id + ' 的失败状态已变化，请重新核对。');
      }
      const svgMode = row.svgMode;
      if (row.kind === 'svg' && (typeof svgMode !== 'string' || !(['auto','info','diagram'].includes(svgMode)
          || Object.hasOwn(require('./bidFigureLayouts.cjs').layouts, svgMode)))) throw Error('请选择有效的 SVG 图型。');
      const visioMode = row.kind==='visio' ? row.visioMode ?? 'auto' : undefined;
      if (row.kind==='visio' && visioMode!=='auto' && !require('../../src/shared/utils/visioCatalog.mjs').visioType(visioMode))
        throw Error('请选择有效的 Visio 图型。');
      return { id:item.id, kind:row.kind, svgMode:row.kind === 'svg' ? svgMode : undefined, visioMode };
    });
    const input = { workflowKind:'technical-plan', projectId:getProjectId(payload), resume,
      checkReferences:payload.checkReferences, skipReferenceIds:payload.skipReferenceIds };
    if (request.mode === 'text') {
      if (!resume) assertGenerationSettingsMatch(plan.generationSettingsSnapshot, plan.contentGenerationOptions);
      const blocked = checkReferences(input, plan);
      if (blocked) return blocked;
    }
    const failureRetry = { mode:request.mode, items, completed:[...done] };
    const initial = { ...runtime, writingVersion:plan.tenderFile?.writing?.id, failureRetry };
    console.debug('[content-retry]', { mode:request.mode, selected:items.length, completed:done.size, resume });
    return startManagedTask('content-generation', input, context => runContentGenerationTask({
      ...context, app, technicalDiagramService, configStore, templateStore, failureRetry,
    }), { contentGenerationRuntime:initial });
  }

  function startManagedTask(type, payload, runner, initialPartial = {}) {
    const existingTask = activeTasks.get(type);
    if (existingTask && isLiveTask(existingTask)) {
      const nextWorkflowKind = getWorkflowKind(payload);
      const nextProjectId = getProjectId(payload);
      if (existingTask.workflow_kind && existingTask.workflow_kind !== nextWorkflowKind) {
        const definition = getTaskDefinition(type);
        throw new Error(`当前${definition.groupLabel || '任务组'}正在执行“${definition.label || type}”，请完成后再启动另一项任务。`);
      }
      if (existingTask.project_id && nextProjectId && existingTask.project_id !== nextProjectId) {
        const definition = getTaskDefinition(type);
        throw new Error(`当前${definition.groupLabel || '任务组'}正在执行“${definition.label || type}”，请完成后再启动另一项目任务。`);
      }
      const nextPayloadSignature = getPayloadSignature(type, payload);
      if (existingTask.payload_signature && nextPayloadSignature && existingTask.payload_signature !== nextPayloadSignature) {
        const definition = getTaskDefinition(type);
        throw new Error(`当前${definition.groupLabel || '任务组'}正在执行“${definition.label || type}”，请等待当前任务完成后再重新分析新的文件集合。`);
      }
      emit(existingTask, getSnapshotForTask(existingTask));
      return existingTask;
    }

    assertTaskCanStart(type, payload);
    if (type === 'bid-analysis' && getWorkflowKind(payload) === 'technical-plan'
        && (payload.force_rerun || payload.forceRerun) && !payload.task_ids && !payload.reviewTaskId) {
      const store = technicalPlanStore.forWorkflow?.('technical-plan', getProjectId(payload)) || technicalPlanStore;
      store.autoSnapshot?.('重新解析招标文件前');
    }
    if (!payload?.resume && ['outline-generation','global-facts-generation','content-generation'].includes(type)) {
      const label = type === 'content-generation' ? (getWorkflowKind(payload) === 'existing-plan-expansion' ? '扩写前' : '生成正文前')
        : type === 'outline-generation' ? '生成目录前' : '生成全局事实前';
      technicalPlanStore.forWorkflow?.(getWorkflowKind(payload),getProjectId(payload))?.autoSnapshot?.(label);
    }

    const definition = getTaskDefinition(type);
    const task = createTask(type, payload);
    const taskWorkflowKind = task.workflow_kind;
    const taskProjectId = task.project_id;
    activeTasks.set(type, task);
    const taskField = getTaskField(type);
    let currentTask = task;
    const canAbort = ['rejection-check-run', 'outline-generation', 'bid-analysis', 'duplicate-analysis', 'content-revision', 'industry-schedule', 'consistency-review'].includes(type)
      || (type === 'content-generation' && taskWorkflowKind === 'existing-plan-expansion');
    let abortController = canAbort ? new AbortController() : null;
    let resumeBarrier;
    let pendingAnswer = null;
    let meterWork;
    const taskControl = {
      // 模型活动更新也沿用最近一次工作量，不将内部队列写入工作区。
      setMeterWork(work) { meterWork = work; },
      pauseRequested: false,
      stopRequested: false,
      get signal() { return abortController?.signal; },
      isPauseRequested() {
        return this.pauseRequested;
      },
      isStopRequested() {
        return this.stopRequested;
      },
      requestPause() {
        if (this.pauseRequested) return currentTask;
        this.pauseRequested = true;
        const pausedLogs = [...(currentTask.logs || []).slice(-199), type === 'bid-analysis' ? '正在暂停解析并取消未完成的请求。' : '已请求暂停，正在等待当前 AI 请求完成。'];
        const pausingTask = updateTask({ status: 'pausing', pause_requested: true, logs: pausedLogs });
        const state = updateWorkspaceState(definition, { [taskField]: pausingTask }, taskWorkflowKind, taskProjectId);
        emit(pausingTask, buildSnapshot(definition, state, pausingTask));
        if (type === 'bid-analysis') abortController.abort();
        return pausingTask;
      },
      requestStop() {
        if (this.stopRequested) return currentTask;
        this.stopRequested = true;
        const stoppingMessage = type === 'duplicate-analysis' ? '正在取消查重并释放文件。' : abortController
          ? '已请求停止，正在取消当前 AI 请求。'
          : '已请求停止，等待当前 AI 请求完成。';
        const stoppingLogs = [...(currentTask.logs || []).slice(-199), stoppingMessage];
        const stoppingTask = updateTask({ status: 'stopping', stop_requested: true, logs: stoppingLogs,
          ...(pendingAnswer && {stats:{...currentTask.stats,outlineQuestion:undefined}}) });
        const state = updateWorkspaceState(definition, { [taskField]: stoppingTask }, taskWorkflowKind, taskProjectId);
        emit(stoppingTask, buildSnapshot(definition, state, stoppingTask));
        abortController?.abort();
        pendingAnswer?.resolve(null);
        pendingAnswer = null;
        resumeBarrier?.resolve();
        resumeBarrier = undefined;
        return stoppingTask;
      },
      async ask(question) {
        if (this.stopRequested) throw new Error('目录生成已停止');
        const answer = new Promise((resolve) => { pendingAnswer = { question, resolve }; });
        const waiting = updateTask({ stats: { ...currentTask.stats, outlineQuestion: question } });
        const state = updateWorkspaceState(definition, { [taskField]: waiting }, taskWorkflowKind, taskProjectId);
        emit(waiting, buildSnapshot(definition, state, waiting));
        const result = await answer;
        if (this.stopRequested) throw new Error('目录生成已停止');
        return result;
      },
      answer(questionId, answer) {
        if (!pendingAnswer || pendingAnswer.question.id !== questionId) throw new Error('该问题已处理，请刷新页面');
        const pending = pendingAnswer;
        let result;
        if (answer.action === 'stop') return this.requestStop();
        if (pending.question.book) {
          result = require('./bidBookOutline.cjs').bookAnswer(pending.question,answer);
        } else if (pending.question.documentStage) {
          result = require('./documentOutlineTask.cjs').documentAnswer(pending.question,answer);
        } else {
          if (pending.question.items || (pending.question.revisionItems && answer.action === 'revise')) {
            const allowed = pending.question.items || pending.question.revisionItems;
            const ids = answer.selectedIds;
            if (!Array.isArray(ids) || !ids.length || ids.length !== new Set(ids).size || ids.some(id => !allowed.some(item => item.id === id))) {
              throw new Error('请至少选择一个有效的一级目录');
            }
            if (answer.leafTargets && Object.entries(answer.leafTargets).some(([id, value]) =>
                !ids.includes(id) || !Number.isSafeInteger(value) || value < 1 || value > 1000)) {
              throw new Error('小节数必须是 1 到 1000 之间的整数');
            }
          }
          const selected = pending.question.items?.filter((item) => answer.selectedIds?.includes(item.id)).map((item) => {
            const edit = pending.question.editable && Array.isArray(answer.items) ? answer.items.find((value) => value.id === item.id) : null;
            if (!edit) return item;
            const title = String(edit.title || '').trim();
            if (!title || title.length > 200) throw new Error('目录标题不能为空且不能超过 200 字');
            return { ...item, title, description: String(edit.description || '').trim().slice(0, 4000) };
          });
          if (selected && !selected.length) throw new Error('请至少选择一个一级目录');
          if (selected && new Set(selected.map(item => item.title)).size !== selected.length) throw new Error('一级目录标题不能重复');
          if (!selected && !(pending.question.allowRevise ? ['continue', 'stop', 'revise'] : ['continue', 'stop']).includes(answer.action)) throw new Error('请选择处理方式');
          result = selected ? { ...answer, items: selected } : answer;
        }
        pendingAnswer = null;
        const next = updateTask({ stats: { ...currentTask.stats, outlineQuestion: undefined } });
        const state = updateWorkspaceState(definition, { [taskField]: next }, taskWorkflowKind, taskProjectId);
        emit(next, buildSnapshot(definition, state, next));
        pending.resolve(result);
        return next;
      },
      async checkpoint() {
        if (this.stopRequested) throw new Error(`${definition.label}已停止`);
        if (!canAbort || !this.pauseRequested) return;
        // 并行目录请求可同时到达检查点，共享一次暂停通知和恢复信号。
        if (!resumeBarrier) {
          let resolve;
          const promise = new Promise(done => { resolve = done; });
          resumeBarrier = { promise, resolve };
          const pausedTask = updateTask({
            status: 'paused',
            logs: [...(currentTask.logs || []).slice(-199), `${definition.label}已暂停，点击继续后接着执行。`],
          });
          const state = updateWorkspaceState(definition, { [taskField]: pausedTask }, taskWorkflowKind, taskProjectId);
          emit(pausedTask, buildSnapshot(definition, state, pausedTask));
        }
        await resumeBarrier.promise;
        if (this.stopRequested) throw new Error(`${definition.label}已停止`);
      },
      resume() {
        if (type === 'bid-analysis') abortController = new AbortController();
        this.pauseRequested = false;
        const runningTask = updateTask({
          status: 'running',
          pause_requested: false,
          logs: [...(currentTask.logs || []).slice(-199), `${definition.label}已继续。`],
        });
        const state = updateWorkspaceState(definition, { [taskField]: runningTask }, taskWorkflowKind, taskProjectId);
        emit(runningTask, buildSnapshot(definition, state, runningTask));
        resumeBarrier?.resolve();
        resumeBarrier = undefined;
        return runningTask;
      },
    };
    activeTaskControls.set(type, taskControl);

    const updateTask = (partial, workspaceState, eventPatch) => {
      const nextStatus = (['pausing', 'stopping'].includes(currentTask.status) || (['rejection-check-run', 'outline-generation'].includes(type) && currentTask.status === 'paused')) && partial.status === 'running' && partial.pause_requested !== false
        ? currentTask.status
        : partial.status || currentTask.status;
      currentTask = {
        ...currentTask,
        ...partial,
        status: nextStatus,
        pause_requested: partial.pause_requested === false ? false : taskControl.pauseRequested || partial.pause_requested,
        logs: partial.logs ? partial.logs : currentTask.logs,
        updated_at: now(),
      };
      const content = currentTask.stats?.content;
      if (content?.retry_total) currentTask.progress = Math.round(100 * content.retry_completed / content.retry_total);
      if (meter) currentTask.stats={...currentTask.stats,meter:meter.snapshot(currentTask.progress, currentTask.status, meterWork)};
      activeTasks.set(type, currentTask);
      if (workspaceState) {
        // 临时进度只更新订阅窗口。正文、断点及暂停/停止等状态仍走原有持久化路径。
        if (type === 'content-generation' && taskWorkflowKind === 'technical-plan'
            && currentTask.status === 'running' && eventPatch?.progressOnly === true) {
          emit(currentTask, buildTechnicalPlanSnapshot(currentTask));
          return currentTask;
        }
        if (type === 'duplicate-analysis') {
          duplicateCheckStore.saveAnalysisProgress({ analysisTask: currentTask });
          emit(currentTask, { duplicateCheck: { ...workspaceState, analysisTask: currentTask } });
          return currentTask;
        }
        // 检查点已将任务和结果一起写入，直接发送该快照，避免再次读取整份标书。
        if (type === 'rejection-check-run' && workspaceState.checkTask?.task_id === currentTask.task_id) {
          emit(currentTask, eventPatch?.rejectionCheckPatch ? eventPatch : buildSnapshot(definition, workspaceState, currentTask));
          return currentTask;
        }
        const persistedState = taskField ? updateWorkspaceState(definition, { [taskField]: currentTask }, taskWorkflowKind, taskProjectId) : workspaceState;
        emit(currentTask, buildSnapshot(definition, persistedState, currentTask, eventPatch));
      }
      return currentTask;
    };

    let lastActivityPersistedAt = 0;
    const recordAiActivity = (partial, force = false) => {
      if (!activeTasks.has(type) || activeTasks.get(type)?.task_id !== task.task_id || !isActiveTaskStatus(currentTask.status)) return;
      const nextTask = updateTask(partial);
      const timestamp = Date.now();
      if (!force && timestamp - lastActivityPersistedAt < 15000) return;
      lastActivityPersistedAt = timestamp;
      if (type === 'rejection-check-run' && rejectionCheckStore.saveReviewProgress) {
        const patch = { checkTask: nextTask };
        rejectionCheckStore.saveReviewProgress(patch);
        emit(nextTask, { rejectionCheckPatch: patch });
        return;
      }
      const nextState = updateWorkspaceState(definition, { [taskField]: nextTask }, taskWorkflowKind, taskProjectId);
      emit(nextTask, buildSnapshot(definition, nextState, nextTask));
    };
    const previousState = loadWorkspaceState(definition, taskWorkflowKind, taskProjectId) || {};
    if (type === 'content-generation' && taskWorkflowKind === 'technical-plan'
        && !payload.resume && !initialPartial.contentGenerationRuntime && previousState.contentGenerationRuntime?.failureRetry) {
      initialPartial = { ...initialPartial, contentGenerationRuntime:undefined };
    }
    if (type === 'content-generation' && taskWorkflowKind === 'existing-plan-expansion') {
      const runtime = previousState.contentGenerationRuntime;
      // 启动和清理旧断点必须是同一次写入。即使读取知识库失败，也不能把旧任务接到新任务上。
      initialPartial = { ...initialPartial, contentGenerationRuntime: payload.resume
        ? { ...runtime, expansionTaskId: task.task_id }
        : { review: runtime?.review, draft: payload.draft || runtime?.draft } };
    }
    const meter = definition.group === 'technical-plan' || type === 'rejection-check-run'
      ? require('./taskMeter.cjs').createTaskMeter(payload?.resume && type !== 'rejection-check-run' ? previousState[taskField] : null)
      : null;
    if (type === 'consistency-review') currentTask.stats = { consistency:previousState.consistencyTask?.stats?.consistency };
    if(meter) currentTask.stats={...currentTask.stats,meter:meter.snapshot()};
    const aiActivity = {
      bidTask: definition.group === 'technical-plan',
      onQueueWait: meter?.onQueueWait,
      onUsage: meter ? (usage, firstTextMs) => {
        meter.onUsage(usage, firstTextMs);
        recordAiActivity({});
      } : undefined,
      onRequestStart() {
        meter?.onRequestStart();
        recordAiActivity({ last_ai_request_at: now() }, !currentTask.last_ai_request_at);
      },
      onResponse() {
        recordAiActivity({ last_ai_response_at: now() }, !currentTask.last_ai_response_at);
      },
      onRetry(error, attempt, maxAttempts) {
        const noResponse = error?.name === 'AbortError' || /超时|timeout/i.test(String(error?.message || ''));
        const message = noResponse
          ? `模型请求长时间无响应，正在自动重试（${attempt + 1}/${maxAttempts}）。`
          : `模型请求失败，正在自动重试（${attempt + 1}/${maxAttempts}）。`;
        recordAiActivity({
          ai_retry_count: (currentTask.ai_retry_count || 0) + 1,
          last_ai_retry_at: now(),
          logs: [...(currentTask.logs || []).slice(-199), message],
        }, true);
      },
    };

    const state = updateWorkspaceState(definition, { ...initialPartial, [taskField]: currentTask }, taskWorkflowKind, taskProjectId);
    emit(currentTask, buildSnapshot(definition, state, currentTask));

    const runnerWorkspaceStore = definition.stateKey === 'technicalPlan'
      ? (technicalPlanStore.forWorkflow ? technicalPlanStore.forWorkflow(taskWorkflowKind, taskProjectId) : technicalPlanStore)
      : definition.stateKey === 'rejectionCheck'
        ? rejectionCheckStore
        : duplicateCheckStore;
    const runPromise = runWithAiRequestActivity(aiActivity, () => runner({ aiService, workspaceStore: runnerWorkspaceStore, knowledgeBaseService, updateTask, payload, taskControl, previousState })).catch((error) => {
      const stopped = canAbort && taskControl.stopRequested;
      if (type === 'duplicate-analysis') {
        const snapshot = duplicateCheckStore.loadDuplicateCheck();
        if (snapshot.analysisTask?.task_id !== task.task_id) return;
        const message = stopped ? '查重已取消，可重新查重。' : error.message || '查重中断，请重新查重。';
        const finalTask = updateTask({
          status: stopped ? 'stopped' : 'error', stop_requested: false,
          logs: [...(currentTask.logs || []).slice(-199), message],
          error: stopped ? undefined : message,
        });
        finishInterruptedDuplicateCheck(snapshot, finalTask, message);
        return;
      }
      const finalTask = updateTask(stopped
        ? { status: 'stopped', pause_requested: false, stop_requested: false, logs: [...(currentTask.logs || []).slice(-199), `${definition.label}已停止。`] }
        : { status: 'error', error: error.message || '任务执行失败' });
      const retainFacts = type === 'global-facts-generation' && previousState.globalFacts?.length
        && previousState.globalFactsTask?.status === 'success';
      const retained = retainFacts ? {
        ...previousState.globalFactsTask,
        stats: { ...previousState.globalFactsTask.stats, lastFactFailure: finalTask.error },
      } : finalTask;
      if (retainFacts) console.warn('[global-facts] 解析未完成，保留原有事实和正文', { projectId: taskProjectId });
      const nextState = updateWorkspaceState(definition, { [taskField]: retained }, taskWorkflowKind, taskProjectId);
      emit(finalTask, buildSnapshot(definition, nextState, finalTask));
    }).finally(() => {
      if (activeTasks.get(type)?.task_id === task.task_id) {
        activeTasks.delete(type);
        activeTaskControls.delete(type);
        activeTaskRuns.delete(type);
      }
    });
    activeTaskRuns.set(type, runPromise);

    return currentTask;
  }

  function recoverInterruptedPlanExpansionTasks() {
    const projects = technicalPlanStore.listProjects?.('existing-plan-expansion')?.projects || [];
    for (const project of projects) {
      const payload = { workflowKind: 'existing-plan-expansion', projectId: project.id };
      const task = technicalPlanStore.readPlanExpansionRecoveryTask(payload);
      const active = activeTasks.get('content-generation');
      if (!task || active?.task_id === task.task_id) continue;
      const pausedTask = { ...task, status: 'paused', pause_requested: false, logs: [...(task.logs || []).slice(-80), '上次方案扩写已中断，已完成段落保留，可继续未完成章节。'] };
      const recovered = technicalPlanStore.updateTechnicalPlan({ ...payload, contentGenerationTask: pausedTask });
      emit(pausedTask, buildSnapshot(getTaskDefinition('content-generation'), recovered, pausedTask));
    }
  }

  function recoverInterruptedContentGenerationTask(technicalPlan, projectId) {
    const active = activeTasks.get('content-generation');
    if (active && (active.task_id === technicalPlan.contentGenerationTask?.task_id || (active.workflow_kind === 'technical-plan' && active.project_id === projectId))) return;

    const contentTask = technicalPlan.contentGenerationTask;
    if (!isActiveTaskStatus(contentTask?.status)) {
      return;
    }

    const { sections, outlineData, interruptedIds } = normalizeInterruptedContentSections(technicalPlan);
    const normalizedPlan = interruptedIds.size
      ? { ...technicalPlan, contentGenerationSections: sections, outlineData }
      : technicalPlan;
    const phase = inferContentGenerationPhase(normalizedPlan);
    console.debug('[content-recovery]', { projectId, phase, interrupted: interruptedIds.size });
    const nextLogs = [
      ...(Array.isArray(contentTask.logs) ? contentTask.logs : []),
      '上次正文生成因应用关闭而暂停，可点击继续恢复。',
    ];
    const nextStats = {
      ...(contentTask.stats || {}),
      content: {
        ...(contentTask.stats?.content || {}),
        phase,
      },
    };
    const pausedTask = {
      ...contentTask,
      status: 'paused',
      pause_requested: false,
      logs: nextLogs,
      stats: nextStats,
      updated_at: now(),
    };
    const state = technicalPlanStore.updateTechnicalPlan({
      workflowKind: 'technical-plan', projectId,
      outlineData,
      contentGenerationSections: sections,
      contentGenerationTask: pausedTask,
      contentGenerationRuntime: {
        ...(normalizedPlan.contentGenerationRuntime || {}),
        phase,
        updated_at: now(),
      },
    });
    emit(pausedTask, buildSnapshot(getTaskDefinition('content-generation'), state, pausedTask));
  }

  function recoverInterruptedGlobalFactsTask(technicalPlan, projectId) {
    const active = activeTasks.get('global-facts-generation');
    if (active && (active.task_id === technicalPlan.globalFactsTask?.task_id || (active.workflow_kind === 'technical-plan' && active.project_id === projectId))) return;

    const globalFactsTask = technicalPlan.globalFactsTask;
    if (!isActiveTaskStatus(globalFactsTask?.status)) {
      return;
    }

    const message = '上次全局事实设定未完成，请重新解析';
    const recoveredTask = {
      ...globalFactsTask,
      status: 'error',
      progress: 100,
      error: message,
      logs: [...(Array.isArray(globalFactsTask.logs) ? globalFactsTask.logs : []), message],
      updated_at: now(),
    };
    const state = technicalPlanStore.updateTechnicalPlan({ workflowKind: 'technical-plan', projectId, globalFactsTask: recoveredTask });
    emit(recoveredTask, buildSnapshot(getTaskDefinition('global-facts-generation'), state, recoveredTask));
  }

  function recoverInterruptedProjectTasks() {
    for (const workflowKind of ['technical-plan', 'existing-plan-expansion']) {
      const projects = technicalPlanStore.listProjects?.(workflowKind)?.projects || [];
      const projectIds = new Set(['default', ...projects.map((project) => project.id)]);
      for (const projectId of projectIds) {
        const plan = technicalPlanStore.loadTechnicalPlan({ workflowKind, projectId }) || {};
        if (workflowKind === 'technical-plan') {
          recoverInterruptedContentGenerationTask(plan, projectId);
          recoverInterruptedGlobalFactsTask(plan, projectId);
        }
        for (const type of ['outline-generation', 'bid-analysis', 'content-revision', 'industry-schedule', 'consistency-review']) {
          const active = activeTasks.get(type);
          if (active && active.workflow_kind === workflowKind && (active.project_id || 'default') === projectId) continue;
          const definition = getTaskDefinition(type);
          const task = plan[definition.field];
          if (!task || !['running', 'pausing', 'stopping', 'paused'].includes(task.status)) continue;
          const message = type === 'bid-analysis'
            ? '上次招标文件解析因应用关闭而中断，可以继续解析未完成项。'
            : type === 'industry-schedule' ? '上次专项附表生成中断，草稿已保留。'
            : type === 'consistency-review' ? '上次一致性复核中断，已保留完成的检查。'
            : type === 'content-revision' ? '上次全文调整中断，正文未改动。请打开全文调整查看进度。'
            : '上次目录生成因应用关闭而中断，请重新生成目录。';
          const recovered = {
            ...task,
            status: type === 'bid-analysis' ? 'stopped' : 'error',
            error: type === 'bid-analysis' ? undefined : message,
            pause_requested: false,
            stop_requested: false,
            logs: [...(task.logs || []), message],
            updated_at: now(),
          };
          const bidItems = type === 'bid-analysis' ? {
            bidAnalysisTasks: Object.fromEntries(Object.entries(plan.bidAnalysisTasks || {}).map(([id, item]) =>
              [id, item.status === 'running' ? { ...item, status: 'idle' } : item])),
          } : {};
          const state = technicalPlanStore.updateTechnicalPlan({ workflowKind, projectId, ...bidItems, [definition.field]: recovered });
          emit(recovered, buildSnapshot(definition, state, recovered));
        }
      }
    }
  }

  function recoverInterruptedBidSectionExtractionTask() {
    const projects = technicalPlanStore.listProjects?.('technical-plan')?.projects || [];
    const projectIds = new Set(['default', ...projects.map((project) => project.id)]);
    for (const projectId of projectIds) {
      const active = activeTasks.get('bid-section-extraction');
      if (active && isActiveTaskStatus(active.status) && (active.project_id || 'default') === projectId) continue;
      const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: 'technical-plan', projectId }) || {};
      const task = technicalPlan.bidSectionExtractionTask;
      if (!isActiveTaskStatus(task?.status)) continue;
      const message = '上次多标段识别未完成，请重新识别';
      const recoveredTask = {
        ...task, status: 'error', progress: 100, error: message,
        logs: [...(Array.isArray(task.logs) ? task.logs : []), message], updated_at: now(),
      };
      const state = technicalPlanStore.updateTechnicalPlan({
        workflowKind: 'technical-plan', projectId,
        bidSectionExtractionTask: recoveredTask,
      });
      emit(recoveredTask, buildSnapshot(getTaskDefinition('bid-section-extraction'), state, recoveredTask));
    }
  }

  function recoverInterruptedRejectionCheckTasks() {
    const staleExtractionMessage = '上次解析未完成，请重新解析';
    const staleCheckMessage = '上次检查未完成，请重新检查';
    const state = rejectionCheckStore.loadRejectionCheck() || {};
    const partial = {};

    if (!activeTasks.has('rejection-items-extraction') && state.extractionTask?.status === 'running') {
      partial.invalidBidAndRejectionItems = state.invalidBidAndRejectionItems?.status === 'running'
        ? { ...state.invalidBidAndRejectionItems, status: 'error', error: staleExtractionMessage, updatedAt: now() }
        : state.invalidBidAndRejectionItems;
      partial.extractionTask = {
        ...state.extractionTask,
        status: 'error',
        progress: 100,
        error: staleExtractionMessage,
        logs: [staleExtractionMessage],
        updated_at: now(),
      };
    }

    if (!activeTasks.has('rejection-check-run') && ['running', 'pausing', 'paused', 'stopping'].includes(state.checkTask?.status)) {
      const stopped = state.checkTask.status === 'stopping';
      const markResult = (result) => result?.status === 'running' && stopped
        ? { ...result, status: 'stopped', progressMessage: '检查已停止，结果不完整。', updatedAt: now() }
        : result?.status === 'running'
        ? { ...result, status: 'error', error: staleCheckMessage, progressMessage: staleCheckMessage, updatedAt: now() }
        : result;
      partial.rejectionCheckResult = markResult(state.rejectionCheckResult);
      partial.typoCheckResult = markResult(state.typoCheckResult);
      partial.logicCheckResult = markResult(state.logicCheckResult);
      partial.checkTask = {
        ...state.checkTask,
        status: stopped ? 'stopped' : 'error',
        error: stopped ? undefined : staleCheckMessage,
        logs: [stopped ? '检查已停止，结果不完整。' : staleCheckMessage],
        updated_at: now(),
      };
    }

    if (Object.keys(partial).length) {
      rejectionCheckStore.updateRejectionCheck(partial);
    }
  }

  function recoverInterruptedDuplicateCheckTask() {
    if (activeTasks.has('duplicate-analysis')) {
      return;
    }
    const state = duplicateCheckStore.loadDuplicateCheck() || {};
    if (!['running', 'stopping'].includes(state.analysisTask?.status)) {
      return;
    }
    const stopped = state.analysisTask.status === 'stopping';
    const message = stopped ? '上次查重已取消，可重新查重。' : '上次标书查重分析未完成，请重新分析';
    const recoveredTask = {
      ...state.analysisTask,
      status: stopped ? 'stopped' : 'error',
      progress: 100,
      logs: [message],
      error: stopped ? undefined : message,
      updated_at: now(),
    };
    finishInterruptedDuplicateCheck(state, recoveredTask, message);
  }

  function finishInterruptedDuplicateCheck(state, recoveredTask, message) {
    const markAnalysis = analysis => {
      if (!['running', 'pending'].includes(analysis?.status)) return analysis;
      const status = recoveredTask.status === 'stopped' ? 'stopped' : 'error';
      const next = { ...analysis, status, message, updated_at: now() };
      for (const key of ['extraction', 'metadataExtraction', 'contentExtraction']) {
        if (['running', 'pending'].includes(next[key]?.status)) next[key] = { ...next[key], status };
      }
      return next;
    };
    const nextState = duplicateCheckStore.updateDuplicateCheck({
      analysisTask: recoveredTask,
      metadataAnalysis: markAnalysis(state.metadataAnalysis),
      outlineAnalysis: markAnalysis(state.outlineAnalysis),
      contentAnalysis: markAnalysis(state.contentAnalysis),
      imageAnalysis: markAnalysis(state.imageAnalysis),
    });
    emit(nextState.analysisTask || recoveredTask, { duplicateCheck: nextState });
  }

  function getMatchingTask(type, payload) {
    const task = activeTasks.get(type);
    if (!task) return null;
    const requested = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
    const requestedWorkflow = normalizeWorkflowKind(requested.workflowKind || getWorkflowKind(payload));
    const requestedProjectId = getProjectId(payload) || requested.projectId || 'default';
    return task.workflow_kind === requestedWorkflow && (task.project_id || 'default') === requestedProjectId ? task : null;
  }

  return {
    subscribe,
    reviewChangedContent(request) {
      if (getWorkflowKind(request) !== 'technical-plan') throw Error('请在方案生成项目中复核正文。');
      const scope = { workflowKind:'technical-plan', projectId:getProjectId(request) || 'default' };
      if (request.action === 'stop') {
        const task = getMatchingTask('consistency-review',scope);
        if (!task || task.task_id !== request.taskId || !isLiveTask(task)) throw Error('该复核已结束，请刷新。');
        return activeTaskControls.get('consistency-review').requestStop();
      }
      const existing = activeTasks.get('consistency-review');
      if (existing && isLiveTask(existing)) throw Error('已有一致性复核正在进行，请等待完成或先停止。');
      assertTaskCanStart('consistency-review',scope);
      const { manualReviewPlan, runManualReview } = require('./consistencyReview.cjs');
      const state = technicalPlanStore.loadTechnicalPlan(scope);
      const plan = manualReviewPlan(state, aiService, configStore, scope.projectId);
      if (request.action === 'preview') return plan.preview;
      if (request.action !== 'start' || !plan.preview.count || request.stamp !== plan.preview.stamp) {
        throw Error('正文、依据或待复核范围已变化，请刷新后重试。');
      }
      return startManagedTask('consistency-review',scope,context => runManualReview(context,plan));
    },
    originalPlanMaterials(request) {
      if (getWorkflowKind(request) !== 'technical-plan') throw Error('请在方案生成项目中核对原方案。');
      const store = technicalPlanStore.forWorkflow('technical-plan', getProjectId(request) || 'default');
      return require('./originalPlanMaterials.cjs').materialAction(store, request, aiService,
        () => [...activeTasks.values()].some(task => task.group === 'technical-plan' && isLiveTask(task)));
    },
    industrySchedules(request) {
      if (!request.projectId || getWorkflowKind(request) !== 'technical-plan') throw Error('请在方案生成项目中打开专项附表。');
      const scope = { workflowKind: 'technical-plan', projectId: getProjectId(request) };
      const store = technicalPlanStore.forWorkflow(scope.workflowKind, scope.projectId);
      return scheduleAction(store, request, {
        exporter: exportService,
        busy: () => [...activeTasks.values()].some(task => task.group === 'technical-plan' && isLiveTask(task)),
        start: input => ({ task: startManagedTask('industry-schedule', { ...scope, input }, runSchedule) }),
        stop: taskId => {
          const task = getMatchingTask('industry-schedule', scope);
          if (!task || task.task_id !== taskId || !isLiveTask(task)) throw Error('附表任务已结束。');
          return { task: activeTaskControls.get('industry-schedule').requestStop() };
        },
      });
    },
    contentRevision(request) {
      if (getWorkflowKind(request) !== 'technical-plan') throw Error('请在方案生成项目中打开全文调整。');
      const scope = { workflowKind: 'technical-plan', projectId: getProjectId(request) || 'default' };
      const store = technicalPlanStore.forWorkflow(scope.workflowKind, scope.projectId);
      return revisionAction(store, request, {
        busy: () => [...activeTasks.values()].some(task => task.group === 'technical-plan' && isLiveTask(task)),
        start: draft => ({ task: startManagedTask('content-revision', { ...scope, draft }, runRevision) }),
        stop: taskId => {
          const task = getMatchingTask('content-revision', scope);
          if (!task || task.task_id !== taskId || !isLiveTask(task)) throw Error('调整任务已结束。');
          return { task: activeTaskControls.get('content-revision').requestStop() };
        },
        reload: () => technicalPlanStore.loadTechnicalPlan(scope),
      });
    },
    startBidSectionExtraction(payload) {
      const plan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      const hasDownstream = Boolean(Object.keys(plan.bidAnalysisTasks || {}).length
        || plan.outlineData || (plan.globalFacts || []).length
        || Object.keys(plan.contentGenerationSections || {}).length);
      if (hasDownstream && payload?.confirmClearDownstream !== true) {
        throw new Error('重新识别标段会清空当前生成结果，请确认后再执行');
      }
      return startManagedTask('bid-section-extraction', payload, runBidSectionExtractionTask);
    },
    startBidAnalysis(payload) {
      if (payload.reviewTaskId) {
        const store = technicalPlanStore.forWorkflow?.(getWorkflowKind(payload),getProjectId(payload)) || technicalPlanStore;
        const plan = store.loadTechnicalPlan();
        const task = plan.bidAnalysisTask;
        const review = task?.stats?.bidReview;
        if (!review || getWorkflowKind(payload) !== 'technical-plan' || task.task_id !== payload.reviewTaskId
            || !['success','error'].includes(task.status) || activeTasks.has('bid-analysis')) {
          throw Error('待核对的解析任务已变化，请重新打开。');
        }
        assertTaskCanStart('bid-analysis', payload);
        if (payload.action !== 'discard' && review.scope !== bidScope(plan.contentGenerationOptions)) throw Error('生成范围已变更，请放弃旧结果并重新解析。');
        if (payload.action === 'retry') {
          return startManagedTask('bid-analysis', { ...payload, mode:review.mode, task_ids:undefined, force_rerun:true }, runBidAnalysisTask);
        }
        const apply = payload.action === 'apply';
        if (!apply && payload.action !== 'discard') throw Error('无效的解析操作。');
        if (apply && (task.status !== 'success' || Object.values(review.items).some(item=>item.status !== 'success'))) throw Error('请先重试失败项。');
        if (apply) store.autoSnapshot?.('应用新解析前');
        const done = { ...task, workflow_kind:'technical-plan', project_id:getProjectId(payload), status:apply ? 'success' : 'stopped',
          error:undefined, stats:{ meter:task.stats.meter }, updated_at:now(), logs:[apply ? '新解析已应用。' : '已放弃本次解析，原稿保留。'] };
        const saved = store.updateTechnicalPlan({ bidAnalysisTask:done, ...(apply && {
          bidAnalysisMode:review.mode, bidAnalysisTasks:review.items,
          ...(!plan.tenderFile?.writing && !plan.generationSettingsSnapshot?.preserveReviewedText && { outlineData:null, generationSettingsSnapshot:undefined }),
          globalFacts:[], globalFactsTask:undefined, outlineGenerationTask:undefined,
        }) });
        emit(done, buildSnapshot(getTaskDefinition('bid-analysis'), saved, done, { basisReset:apply }));
        return done;
      }
      return startManagedTask('bid-analysis', payload, runBidAnalysisTask);
    },
    pauseBidAnalysis(payload) {
      const task = getMatchingTask('bid-analysis', payload);
      if (task?.status !== 'running') throw new Error('当前没有正在运行的招标文件解析任务');
      return activeTaskControls.get('bid-analysis').requestPause();
    },
    resumeBidAnalysis(payload) {
      const task = getMatchingTask('bid-analysis', payload);
      if (task?.status !== 'paused') throw new Error('当前没有已暂停的招标文件解析任务');
      return activeTaskControls.get('bid-analysis').resume();
    },
    stopBidAnalysis(payload) {
      const task = getMatchingTask('bid-analysis', payload);
      if (task?.status === 'stopping') return task;
      if (!task || !['running', 'pausing', 'paused'].includes(task.status)) throw new Error('当前没有可停止的招标文件解析任务');
      return activeTaskControls.get('bid-analysis').requestStop();
    },
    startOutlineGeneration(payload) {
      if (getWorkflowKind(payload) === 'existing-plan-expansion') throw new Error('方案扩写目录从 DOCX 原稿自动提取，无需生成目录。');
      const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      const blocked = checkReferences(payload, payload.fromDocument || !Array.isArray(payload.reference_knowledge_document_ids)
        ? technicalPlan : {referenceKnowledgeDocumentIds:payload.reference_knowledge_document_ids, referenceKnowledgeNames:technicalPlan.referenceKnowledgeNames});
      if (blocked) return blocked;
      if (payload?.fromDocument === true) {
        // 文件路径仅来自本机文件选择器。识别和核对期间保留旧目录及其正文。
        return require('./outlineDocument.cjs').chooseOutlineDocument().then(file=>{
          if (!file) return null;
          return startManagedTask('outline-generation',payload,context=>
            runOutlineGenerationTask({...context, documentPath:file}));
        });
      }
      const scoreContent = technicalPlan.bidAnalysisTasks?.techRequirements?.content || technicalPlan.techRequirements;
      const scope = bidScope(technicalPlan.contentGenerationOptions);
      const responseRequirements = technicalPlan.responseFileRequirements || '';
      const blockReason = scope === 'technical'
        ? getOutlineGenerationBlockReason(payload?.mode, scoreContent, payload?.responseFileRequirements || responseRequirements)
        : responseRequirements.trim() ? '' : '请先解析当前成册范围的响应文件要求';
      if (blockReason) {
        console.warn('[outline-generation] 当前生成方式缺少依据，已阻止启动', { projectId: getProjectId(payload), mode: payload?.mode });
        throw new Error(blockReason);
      }
      return startManagedTask('outline-generation', payload, runOutlineGenerationTask);
    },
    pauseOutlineGeneration(payload) {
      const task = getMatchingTask('outline-generation', payload);
      const control = activeTaskControls.get('outline-generation');
      if (task?.status === 'paused' || task?.status === 'pausing') return task;
      if (task?.status !== 'running' || !control) throw new Error('当前没有正在生成的目录任务。');
      return control.requestPause();
    },
    answerOutlineQuestion(payload) {
      const task = activeTasks.get('outline-generation');
      const control = activeTaskControls.get('outline-generation');
      if (!task || task.task_id !== payload.taskId || !control) throw new Error('目录任务已结束，请重新生成');
      return control.answer(payload.questionId, payload.answer || {});
    },
    resumeOutlineGeneration(payload) {
      const task = getMatchingTask('outline-generation', payload);
      const control = activeTaskControls.get('outline-generation');
      if (task?.status === 'running') return task;
      if (!['paused', 'pausing'].includes(task?.status) || !control) throw new Error('当前没有已暂停的目录任务。');
      return control.resume();
    },
    stopOutlineGeneration(payload) {
      const task = getMatchingTask('outline-generation', payload);
      const control = activeTaskControls.get('outline-generation');
      if (task?.status === 'stopping') return task;
      if (!task || !['running', 'pausing', 'paused'].includes(task.status) || !control) throw new Error('当前没有可停止的目录任务。');
      return control.requestStop();
    },
    async prepareTechnicalPlanReset(payload) {
      const requested = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      const requestedWorkflow = normalizeWorkflowKind(requested.workflowKind || getWorkflowKind(payload));
      const requestedProjectId = requested.projectId || getProjectId(payload) || 'default';
      const matching = Array.from(activeTasks.values()).filter((task) => task.group === 'technical-plan'
        && task.workflow_kind === requestedWorkflow && (task.project_id || 'default') === requestedProjectId
        && isLiveTask(task));
      const unsupported = matching.find((task) => !['outline-generation', 'bid-analysis'].includes(task.type));
      if (unsupported) throw new Error(`请先结束“${getTaskDefinition(unsupported.type).label}”后台任务，再重置项目。`);
      for (const task of matching) {
        activeTaskControls.get(task.type)?.requestStop();
        await activeTaskRuns.get(task.type);
      }
    },
    startGlobalFactsGeneration(payload) {
      const blocked = checkReferences(payload, technicalPlanStore.loadTechnicalPlan(payload));
      if (blocked) return blocked;
      return startManagedTask('global-facts-generation', payload, (context) => runGlobalFactsTask({ ...context, credentialLibraryService }));
    },
    suggestExpansionDirection(payload) {
      return require('./planExpansionConfirmation.cjs').suggestExpansionDirection(aiService,payload);
    },
    previewPlanExpansion(payload) {
      if (getWorkflowKind(payload) !== 'existing-plan-expansion') throw Error('仅支持方案扩写。');
      const previousState = technicalPlanStore.loadTechnicalPlan(payload);
      return require('./planExpansionTask.cjs').runPlanExpansionTask({
        previousState, payload, aiService, configStore, knowledgeBaseService, previewOnly:true,
      });
    },
    retryContentGeneration(payload) {
      return startContentRetry(payload, technicalPlanStore.loadTechnicalPlan(payload) || {});
    },
    startContentGeneration(payload) {
      if (payload?.resume) {
        const state = technicalPlanStore.loadTechnicalPlan(payload);
        if (state?.contentGenerationRuntime?.writingVersion !== state?.tenderFile?.writing?.id)
          throw Error('写作依据已变化，请重新选择章节后开始。');
        if (getWorkflowKind(payload) === 'technical-plan' && (state?.contentGenerationRuntime?.failureRetry || state?.contentGenerationTask?.stats?.content?.retry_mode)) {
          if (!state.contentGenerationRuntime?.failureRetry) throw Error('缺少重试断点，请结束暂停任务后重新选择小节。');
          return startContentRetry(payload, state, true);
        }
      }
      if (getWorkflowKind(payload) === 'technical-plan' || (payload.checkReferences && !payload.retryFiguresOnly)) {
        const plan = technicalPlanStore.loadTechnicalPlan(payload);
        const targets = new Set([payload.targetItemId, ...(payload.targetItemIds || payload.target_item_ids || [])]);
        if (contentChapters(plan?.outlineData?.outline).some(item=>isBookProtected(item) && targets.has(item.id))) {
          throw Error('所选章节需按整册目录约定手工处理，不能自动生成或扩写。');
        }
        const blocked = checkReferences(payload, plan);
        if (blocked) return blocked;
      }
      if (payload?.resume && getWorkflowKind(payload) === 'existing-plan-expansion') {
        const plan = technicalPlanStore.loadTechnicalPlan(payload);
        const task = plan?.contentGenerationTask;
        const runtime = plan?.contentGenerationRuntime;
        const sameTask = runtime?.expansionTaskId ? runtime.expansionTaskId === task?.task_id
          : runtime?.format_preserving && task?.stats?.content?.expansion_total === runtime?.expand_target_item_ids?.length;
        if (!sameTask || !['paused','error'].includes(task?.status) || !runtime?.expand_target_item_ids?.length ||
            (payload.resumeTaskId && payload.resumeTaskId !== task.task_id)) {
          throw Error('当前任务没有匹配的扩写断点，请结束任务后重新选择章节。');
        }
      }
      if (!payload?.resume && !payload?.expandOnly && !payload?.expand_only && !payload?.targetItemId) {
        const plan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
        const options = payload?.generationOptions || payload?.generation_options || plan.contentGenerationOptions || {};
        assertGenerationSettingsMatch(plan.generationSettingsSnapshot, options);
      }
      return startManagedTask('content-generation', payload, (context) => runContentGenerationTask({ ...context, app, technicalDiagramService, configStore, templateStore }));
    },
    pauseContentGeneration(payload) {
      const task = activeTasks.get('content-generation');
      if (task && (task.workflow_kind !== getWorkflowKind(payload) || task.project_id !== getProjectId(payload))) throw new Error('当前运行任务属于其他项目。');
      const control = activeTaskControls.get('content-generation');
      if (task && isActiveTaskStatus(task.status) && control?.requestPause) {
        return control.requestPause();
      }

      const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      const contentTask = technicalPlan.contentGenerationTask;
      if (contentTask?.status === 'paused' || contentTask?.status === 'pausing') {
        return contentTask;
      }

      throw new Error('当前没有正在生成的正文任务。');
    },
    stopContentGeneration(payload) {
      const task = activeTasks.get('content-generation');
      if (task && (task.workflow_kind !== getWorkflowKind(payload) || task.project_id !== getProjectId(payload))) throw new Error('当前运行任务属于其他项目。');
      const control = activeTaskControls.get('content-generation');
      if (task && isActiveTaskStatus(task.status) && control?.requestStop) {
        if (payload?.taskId && task.task_id !== payload.taskId) throw Error('任务已变更，请刷新后重试。');
        return control.requestStop();
      }

      const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      if (getWorkflowKind(payload) === 'technical-plan' && technicalPlan.contentGenerationTask?.status === 'paused') {
        const task = technicalPlan.contentGenerationTask;
        if (payload?.taskId && task.task_id !== payload.taskId) throw Error('任务已变更，请刷新后重试。');
        const stopped = { ...task, workflow_kind:'technical-plan', project_id:getProjectId(payload), status:'stopped', pause_requested:false, stop_requested:false,
          logs:[...(task.logs || []).slice(-79),'已结束正文生成，保留已完成的章节。'], updated_at:now() };
        const state = technicalPlanStore.updateTechnicalPlan({ workflowKind:'technical-plan', projectId:getProjectId(payload),
          contentGenerationTask:stopped, contentGenerationRuntime:undefined });
        emit(stopped, buildSnapshot(getTaskDefinition('content-generation'), state, stopped));
        return stopped;
      }
      if (getWorkflowKind(payload) === 'existing-plan-expansion' && ['paused','error'].includes(technicalPlan.contentGenerationTask?.status)) {
        const task = { ...technicalPlan.contentGenerationTask, status:'stopped', error:undefined, pause_requested:false, stop_requested:false, logs:[...(technicalPlan.contentGenerationTask.logs || []).slice(-79),'已结束扩写任务，已保存的正文保留。'] };
        technicalPlanStore.updateTechnicalPlan({ workflowKind:getWorkflowKind(payload), projectId:getProjectId(payload), contentGenerationTask:task });
        return task;
      }
      if (technicalPlan.contentGenerationTask?.status === 'stopping') {
        return technicalPlan.contentGenerationTask;
      }

      throw new Error('当前没有正在生成的正文任务。');
    },
    startRejectionItemsExtraction(payload) {
      assertReviewPair(payload?.confirmedPair);
      return startManagedTask('rejection-items-extraction', payload, runRejectionItemsExtractionTask, payload?.workspaceState || {});
    },
    controlRejectionCheck(taskId, action) {
      const type = 'rejection-check-run';
      const task = activeTasks.get(type);
      const control = activeTaskControls.get(type);
      if (!task || !taskId || task.task_id !== taskId || !control || !isLiveTask(task)) {
        throw new Error('检查已结束或任务已变更，请查看当前进度。');
      }
      if (action === 'pause' && task.status === 'running') return control.requestPause();
      if (action === 'resume' && task.status === 'paused') return control.resume();
      if (action === 'stop') return control.requestStop();
      throw new Error('当前检查状态不支持此操作。');
    },
    startRejectionCheck(payload) {
      if (!payload?.runOptions || payload.runOptions.rejectionCheck) assertReviewPair(payload?.confirmedPair);
      return startManagedTask('rejection-check-run', payload, runRejectionCheckTask, payload?.workspaceState || {});
    },
    startDuplicateAnalysis(payload) {
      if (!duplicateCheckService?.runAnalysisTask) {
        throw new Error('标书查重任务服务尚未初始化');
      }
      return startManagedTask('duplicate-analysis', payload, duplicateCheckService.runAnalysisTask);
    },
    async stopDuplicateAnalysis(taskId) {
      const type = 'duplicate-analysis';
      const task = activeTasks.get(type);
      if (!task || !taskId || task.task_id !== taskId || !isActiveTaskStatus(task.status)) return false;
      activeTaskControls.get(type).requestStop();
      await activeTaskRuns.get(type);
      return true;
    },
    getActiveTasks() {
      recoverInterruptedPlanExpansionTasks();
      recoverInterruptedBidSectionExtractionTask();
      recoverInterruptedProjectTasks();
      recoverInterruptedRejectionCheckTasks();
      recoverInterruptedDuplicateCheckTask();
      return Array.from(activeTasks.values());
    },
    peekActiveTasks() {
      return Array.from(activeTasks.values());
    },
  };
}

module.exports = { createTaskService };
