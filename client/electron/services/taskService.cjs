const { bidScope } = require('./bidScopeWorkflow.cjs');
const crypto = require('node:crypto');
const { runBidAnalysisTask } = require('./bidAnalysisTask.cjs');
const { runBidSectionExtractionTask } = require('./bidSectionExtractionTask.cjs');
const { runContentGenerationTask, assertGenerationSettingsMatch } = require('./contentGenerationTask.cjs');
const { runGlobalFactsTask } = require('./globalFactsTask.cjs');
const { runOutlineGenerationTask, getOutlineGenerationBlockReason } = require('./outlineGenerationTask.cjs');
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

function createDuplicateCheckPayloadSignature(payload = {}) {
  const files = [payload.tenderFile, ...(Array.isArray(payload.bidFiles) ? payload.bidFiles : [])]
    .filter(Boolean)
    .map((file) => `${file.file_path}|${file.size}|${file.modified_at}`);
  return crypto.createHash('sha1').update(files.join('\n')).digest('hex');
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
    || (['outline-generation', 'bid-analysis'].includes(task.type) && task.status === 'paused');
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

function collectLeafItems(items) {
  return (items || []).flatMap((item) => item?.children?.length ? collectLeafItems(item.children) : [item]);
}

function clearOutlineContentByIds(items, interruptedIds) {
  if (!(interruptedIds instanceof Set) || !interruptedIds.size) {
    return items;
  }

  return (items || []).map((item) => {
    const nextItem = interruptedIds.has(item.id) ? { ...item, content: '' } : { ...item };
    if (item?.children?.length) {
      nextItem.children = clearOutlineContentByIds(item.children, interruptedIds);
    }
    return nextItem;
  });
}

function normalizeInterruptedContentSections(technicalPlan) {
  const sections = technicalPlan?.contentGenerationSections || {};
  const interruptedIds = new Set();
  const nextSections = { ...sections };

  for (const [itemId, section] of Object.entries(sections)) {
    if (section?.status !== 'running') {
      continue;
    }
    interruptedIds.add(itemId);
    // 单小节重新生成时异常退出可能丢失旧正文；场景极窄，恢复优先保证可继续重跑，不额外保存旧正文。
    nextSections[itemId] = {
      ...section,
      status: 'error',
      content: '',
      error: INTERRUPTED_SECTION_ERROR,
      updated_at: now(),
    };
  }

  if (!interruptedIds.size) {
    return { sections, outlineData: technicalPlan?.outlineData, interruptedIds };
  }

  const outlineData = technicalPlan?.outlineData?.outline
    ? {
      ...technicalPlan.outlineData,
      outline: clearOutlineContentByIds(technicalPlan.outlineData.outline, interruptedIds),
    }
    : technicalPlan?.outlineData;

  return { sections: nextSections, outlineData, interruptedIds };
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

  const leaves = collectLeafItems(technicalPlan?.outlineData?.outline || []);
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

function createTaskService({ app, aiService, technicalDiagramService, technicalPlanStore, rejectionCheckStore, duplicateCheckStore, knowledgeBaseService, duplicateCheckService, configStore, templateStore, credentialLibraryService }) {
  const subscribers = new Set();
  const activeTasks = new Map();
  const activeTaskControls = new Map();
  const activeTaskRuns = new Map();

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
          'step', 'bidAnalysisTasks', 'bidAnalysisTask', 'outlineData', 'outlineGenerationTask',
          'globalFacts', 'globalFactsTask', 'contentGenerationTask', 'contentGenerationOptions',
          'contentGenerationSections', 'contentGenerationPlans', 'contentGenerationRuntime',
          'generationSettingsSnapshot',
        ]);
      }
    }

    if (task.type === 'bid-analysis') {
      copyPatchFields(patch, state, ['bidAnalysisMode', 'bidAnalysisProgress', 'projectOverview', 'techRequirements', 'responseFileRequirements', 'bidAnalysisTasks']);
      if (state.outlineData === null) {
        copyPatchFields(patch, state, [
          'outlineData',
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
          'outlineData', 'generationSettingsSnapshot',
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
        const pausedContentTask = technicalPlan.contentGenerationTask;
        if (pausedContentTask?.status === 'paused') {
          if (type === 'content-generation' && payload?.resume) {
            return;
          }
          throw new Error('正文生成已暂停，请先继续当前正文生成任务或重置技术方案后再启动新的任务。');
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

    const definition = getTaskDefinition(type);
    const task = createTask(type, payload);
    const taskWorkflowKind = task.workflow_kind;
    const taskProjectId = task.project_id;
    activeTasks.set(type, task);
    const taskField = getTaskField(type);
    let currentTask = task;
    const canAbort = ['outline-generation', 'bid-analysis'].includes(type);
    let abortController = canAbort ? new AbortController() : null;
    let releaseOutlinePause = null;
    let pendingAnswer = null;
    const taskControl = {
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
        const stoppingMessage = abortController
          ? '已请求停止，正在取消当前 AI 请求。'
          : '已请求停止，等待当前 AI 请求完成。';
        const stoppingLogs = [...(currentTask.logs || []).slice(-199), stoppingMessage];
        const stoppingTask = updateTask({ status: 'stopping', stop_requested: true, logs: stoppingLogs });
        const state = updateWorkspaceState(definition, { [taskField]: stoppingTask }, taskWorkflowKind, taskProjectId);
        emit(stoppingTask, buildSnapshot(definition, state, stoppingTask));
        abortController?.abort();
        pendingAnswer?.resolve(null);
        pendingAnswer = null;
        releaseOutlinePause?.();
        releaseOutlinePause = null;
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
        pendingAnswer = null;
        const next = updateTask({ stats: { ...currentTask.stats, outlineQuestion: undefined } });
        const state = updateWorkspaceState(definition, { [taskField]: next }, taskWorkflowKind, taskProjectId);
        emit(next, buildSnapshot(definition, state, next));
        pending.resolve(selected ? { ...answer, items: selected } : answer);
        return next;
      },
      async checkpoint() {
        if (this.stopRequested) throw new Error(`${definition.label}已停止`);
        if (!canAbort || !this.pauseRequested) return;
        const pausedTask = updateTask({
          status: 'paused',
          logs: [...(currentTask.logs || []).slice(-199), `${definition.label}已暂停，点击继续后接着执行。`],
        });
        const state = updateWorkspaceState(definition, { [taskField]: pausedTask }, taskWorkflowKind, taskProjectId);
        emit(pausedTask, buildSnapshot(definition, state, pausedTask));
        await new Promise((resolve) => { releaseOutlinePause = resolve; });
        releaseOutlinePause = null;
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
        releaseOutlinePause?.();
        releaseOutlinePause = null;
        return runningTask;
      },
    };
    activeTaskControls.set(type, taskControl);

    const updateTask = (partial, workspaceState, eventPatch) => {
      const nextStatus = ['pausing', 'stopping'].includes(currentTask.status) && partial.status === 'running' && partial.pause_requested !== false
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
      activeTasks.set(type, currentTask);
      if (workspaceState) {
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
      const nextState = updateWorkspaceState(definition, { [taskField]: nextTask }, taskWorkflowKind, taskProjectId);
      emit(nextTask, buildSnapshot(definition, nextState, nextTask));
    };
    const aiActivity = {
      onRequestStart() {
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

    const previousState = loadWorkspaceState(definition, taskWorkflowKind, taskProjectId) || {};
    const state = updateWorkspaceState(definition, { ...initialPartial, [taskField]: currentTask }, taskWorkflowKind, taskProjectId);
    emit(currentTask, buildSnapshot(definition, state, currentTask));

    const runnerWorkspaceStore = definition.stateKey === 'technicalPlan'
      ? (technicalPlanStore.forWorkflow ? technicalPlanStore.forWorkflow(taskWorkflowKind, taskProjectId) : technicalPlanStore)
      : definition.stateKey === 'rejectionCheck'
        ? rejectionCheckStore
        : duplicateCheckStore;
    const runPromise = runWithAiRequestActivity(aiActivity, () => runner({ aiService, workspaceStore: runnerWorkspaceStore, knowledgeBaseService, updateTask, payload, taskControl, previousState })).catch((error) => {
      const stopped = canAbort && taskControl.stopRequested;
      const finalTask = updateTask(stopped
        ? { status: 'stopped', pause_requested: false, stop_requested: false, logs: [...(currentTask.logs || []).slice(-199), `${definition.label}已停止。`] }
        : { status: 'error', error: error.message || '任务执行失败' });
      const nextState = updateWorkspaceState(definition, { [taskField]: finalTask }, taskWorkflowKind, taskProjectId);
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

  function recoverInterruptedContentGenerationTask() {
    if (activeTasks.has('content-generation')) {
      return;
    }

    const technicalPlan = technicalPlanStore.loadTechnicalPlan('technical-plan') || {};
    const contentTask = technicalPlan.contentGenerationTask;
    if (!isActiveTaskStatus(contentTask?.status)) {
      return;
    }

    const { sections, outlineData, interruptedIds } = normalizeInterruptedContentSections(technicalPlan);
    const normalizedPlan = interruptedIds.size
      ? { ...technicalPlan, contentGenerationSections: sections, outlineData }
      : technicalPlan;
    const phase = inferContentGenerationPhase(normalizedPlan);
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
      workflowKind: 'technical-plan',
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

  function recoverInterruptedGlobalFactsTask() {
    if (activeTasks.has('global-facts-generation')) {
      return;
    }

    const technicalPlan = technicalPlanStore.loadTechnicalPlan('technical-plan') || {};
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
    const state = technicalPlanStore.updateTechnicalPlan({ workflowKind: 'technical-plan', globalFactsTask: recoveredTask });
    emit(recoveredTask, buildSnapshot(getTaskDefinition('global-facts-generation'), state, recoveredTask));
  }

  function recoverInterruptedOutlineAndBidTasks() {
    for (const workflowKind of ['technical-plan', 'existing-plan-expansion']) {
      const projects = technicalPlanStore.listProjects?.(workflowKind)?.projects || [];
      const projectIds = new Set(['default', ...projects.map((project) => project.id)]);
      for (const projectId of projectIds) {
        const plan = technicalPlanStore.loadTechnicalPlan({ workflowKind, projectId }) || {};
        for (const type of ['outline-generation', 'bid-analysis']) {
          const active = activeTasks.get(type);
          if (active && active.workflow_kind === workflowKind && (active.project_id || 'default') === projectId) continue;
          const definition = getTaskDefinition(type);
          const task = plan[definition.field];
          if (!task || !['running', 'pausing', 'stopping', 'paused'].includes(task.status)) continue;
          const message = type === 'bid-analysis'
            ? '上次招标文件解析因应用关闭而中断，可以继续解析未完成项。'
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

    if (!activeTasks.has('rejection-check-run') && state.checkTask?.status === 'running') {
      const markResult = (result) => result?.status === 'running'
        ? { ...result, status: 'error', error: staleCheckMessage, progressMessage: staleCheckMessage, updatedAt: now() }
        : result;
      partial.rejectionCheckResult = markResult(state.rejectionCheckResult);
      partial.typoCheckResult = markResult(state.typoCheckResult);
      partial.logicCheckResult = markResult(state.logicCheckResult);
      partial.checkTask = {
        ...state.checkTask,
        status: 'error',
        progress: 100,
        error: staleCheckMessage,
        logs: [staleCheckMessage],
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
    if (state.analysisTask?.status !== 'running') {
      return;
    }
    const message = '上次标书查重分析未完成，请重新分析';
    const markAnalysis = (analysis) => analysis?.status === 'running'
      ? { ...analysis, status: 'error', progress: 100, message, updated_at: now() }
      : analysis;
    const recoveredTask = {
      ...state.analysisTask,
      status: 'error',
      progress: 100,
      logs: [message],
      error: message,
      updated_at: now(),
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
      return startManagedTask('outline-generation', payload, runOutlineGenerationTask, {
        outlineMode: scope === 'technical' ? payload?.mode : 'response-file',
        referenceKnowledgeDocumentIds: Array.isArray(payload?.reference_knowledge_document_ids) ? payload.reference_knowledge_document_ids : [],
        outlineData: null,
        globalFactsTask: undefined,
        globalFacts: [],
        contentGenerationTask: undefined,
        contentGenerationSections: {},
        contentGenerationPlans: {},
        contentGenerationRuntime: undefined,
      });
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
      return startManagedTask('global-facts-generation', payload, (context) => runGlobalFactsTask({ ...context, credentialLibraryService }), getWorkflowKind(payload) === 'existing-plan-expansion' ? { globalFacts: [] } : {
        globalFacts: [],
        contentGenerationTask: undefined,
        contentGenerationSections: {},
        contentGenerationPlans: {},
        contentGenerationRuntime: undefined,
      });
    },
    startContentGeneration(payload) {
      if (!payload?.resume && !payload?.expandOnly && !payload?.expand_only && !payload?.targetItemId) {
        const plan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
        const options = payload?.generationOptions || payload?.generation_options || plan.contentGenerationOptions || {};
        assertGenerationSettingsMatch(plan.generationSettingsSnapshot, options);
      }
      return startManagedTask('content-generation', payload, (context) => runContentGenerationTask({ ...context, app, technicalDiagramService, configStore, templateStore }));
    },
    pauseContentGeneration(payload) {
      const task = activeTasks.get('content-generation');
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
      const control = activeTaskControls.get('content-generation');
      if (task && isActiveTaskStatus(task.status) && control?.requestStop) {
        return control.requestStop();
      }

      const technicalPlan = technicalPlanStore.loadTechnicalPlan({ workflowKind: getWorkflowKind(payload), projectId: getProjectId(payload) }) || {};
      if (technicalPlan.contentGenerationTask?.status === 'stopping') {
        return technicalPlan.contentGenerationTask;
      }

      throw new Error('当前没有正在生成的正文任务。');
    },
    startRejectionItemsExtraction(payload) {
      return startManagedTask('rejection-items-extraction', payload, runRejectionItemsExtractionTask, payload?.workspaceState || {});
    },
    startRejectionCheck(payload) {
      return startManagedTask('rejection-check-run', payload, runRejectionCheckTask, payload?.workspaceState || {});
    },
    startDuplicateAnalysis(payload) {
      if (!duplicateCheckService?.runAnalysisTask) {
        throw new Error('标书查重任务服务尚未初始化');
      }
      return startManagedTask('duplicate-analysis', payload, duplicateCheckService.runAnalysisTask);
    },
    getActiveTasks() {
      recoverInterruptedPlanExpansionTasks();
      recoverInterruptedBidSectionExtractionTask();
      recoverInterruptedOutlineAndBidTasks();
      recoverInterruptedContentGenerationTask();
      recoverInterruptedGlobalFactsTask();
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
