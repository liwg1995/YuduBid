const { createFactoryConversations } = require('./factoryConversations.cjs');
const { createFactoryRequirements } = require('./factoryRequirements.cjs');
const { createFactoryProjects } = require('./factoryProjects.cjs');
const { inspectSourceTrace, traceFindings } = require('./factoryDocumentTrace.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { describeTemplateFlow, reviewReturnTargets, softwareDesign, testDesign, requirementsSpec } = require('./factoryTemplates.cjs');

const { createFactoryBundleVerifier } = require('./factoryBundleVerifier.cjs');
const { createFactoryExecution, executionView } = require('./factoryExecution.cjs');
const { createFactoryReports } = require('./factoryReports.cjs');
const { checkCondition, checkConditionSet } = require('./factoryStageConditions.cjs');
const { createFactoryTemplateStore, templateOrigin } = require('./factoryTemplateStore.cjs');
const { generateFactoryTraceability } = require('./factoryTraceability.cjs');

const { createFactoryTaskDraftStore } = require('./factoryTaskDraftStore.cjs');

const { factoryStagePrompt } = require('./factoryPrompts.cjs');
const lifecycle = require('./factoryLifecycleDocuments.cjs');

const { documentProfileFor, inspectDocument } = require('./factoryDocumentProfiles.cjs');

const maxMaterialsLength = 80_000;
const lifecycleStages = new Map([
  [requirementsSpec.id, 'clarify'], [softwareDesign.id, 'design'], [testDesign.id, 'test_design'],
]);

function writeJson(file, data) {
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(temporary, file);
}

function required(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new Error(label + '须填写，且不超过 ' + limit + ' 字。');
  }
  return value.trim();
}

function stageGroupEnd(stages, start) {
  let end = start + 1;
  while (stages[end]?.parallelWith === stages[end - 1].id) end += 1;
  return end;
}

function createFactoryService({ app, aiService, fileService, exportService, dialog, shell }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory');
  const active = new Set();
  const pauseRequests = new Set();
  const importing = new Set();
  const exporting = new Set();
  const generatingTrace = new Set();
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const now = () => new Date().toISOString();
  function directory(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('任务编号无效。');
    return path.join(root, id);
  }
  function save(task) {
    if (task.status === 'running' && pauseRequests.has(task.id)) task.status = 'pausing';
    task.updatedAt = now();
    writeJson(path.join(directory(task.id), 'task.json'), task);
  }
  function read(id) {
    const task = JSON.parse(fs.readFileSync(path.join(directory(id), 'task.json'), 'utf-8'));
    let interrupted = false;
    if (['running', 'pausing'].includes(task.status) && !active.has(id)) {
      const requestedPause = task.status === 'pausing';
      task.status = requestedPause ? 'paused' : 'failed';
      if (!requestedPause) task.error = '上次运行已中断，可从当前步骤继续。';
      interrupted = true;
    }
    if (!active.has(id)) {
      for (const attempt of task.attempts || []) {
        if (attempt.status !== 'running') continue;
        attempt.status = 'interrupted';
        attempt.error = '客户端退出前此步骤尚未完成，可继续或重试。';
        interrupted = true;
      }
    }
    if (task.trace?.status === 'running' && !generatingTrace.has(task.trace.draftId)) {
      task.trace.status = 'failed';
      task.trace.error = '上次生成已中断，可重新生成需求追踪表。';
      interrupted = true;
    }
    if (interrupted) save(task);
    return task;
  }
  function readText(id, ref) {
    return fs.readFileSync(path.join(directory(id), ref + '.md'), 'utf-8');
  }
  function writeText(id, content) {
    const ref = randomUUID();
    fs.writeFileSync(path.join(directory(id), ref + '.md'), content, 'utf-8');
    return ref;
  }
  function acceptedDesign(task) {
    if (task.status !== 'completed' || templateOrigin(task.template) !== softwareDesign.id) return undefined;
    const approval = task.history.findLast((item) => item.stage === 'final-review' && item.decision === 'approve');
    if (!approval?.outputId || approval.outputId !== task.current.draft) return undefined;
    return { taskId: task.id, title: task.title, outputId: approval.outputId };
  }
  function acceptedRequirements(task) {
    if (task.status !== 'completed' || templateOrigin(task.template) !== requirementsSpec.id) return undefined;
    const approval = task.history.findLast((item) => item.stage === 'final-review' && item.decision === 'approve');
    if (!approval?.outputId || approval.outputId !== task.current.draft) return undefined;
    return { taskId: task.id, title: task.title, outputId: approval.outputId, kind: 'requirements' };
  }
  function canGenerateTrace(task) {
    const isTestTemplate = templateOrigin(task.template) === testDesign.id;
    const atFinalReview = task.status === 'waiting' && task.template.stages[task.cursor]?.id === 'final-review';
    return Boolean(isTestTemplate && task.current.draft && (atFinalReview || task.status === 'completed'));
  }
  function documentQuality(profile, content, { id: outputId, skillUsage }, materials) {
    const quality = inspectDocument(profile, content, outputId);
    if (!quality) return undefined;
    const sourceTrace = inspectSourceTrace(materials, content, outputId);
    return { ...quality, skillUsage, sourceTrace, findings: [...quality.findings, ...traceFindings(sourceTrace)] };
  }
  function get(id) {
    const task = read(id);
    const profile = task.documentProfile || documentProfileFor(templateOrigin(task.template));
    const outputs = Object.fromEntries(task.history.filter((item) => item.ref).map((item) => [item.id, readText(id, item.ref)]));
    const sourceMaterials = (task.materials || []).filter((item) => item.source).map((item) => ({ ...item, content: readText(id, item.ref) }));
    return {
      ...task,
      template: describeTemplateFlow(task.template),
      documentProfile: profile,
      documentProfilePinned: Boolean(task.documentProfile),
      documentQualities: Object.fromEntries(task.history.filter((item) => item.stage === 'draft' && item.ref).map((item) => [item.id, documentQuality(profile, outputs[item.id], item, sourceMaterials)])),
      brief: readText(id, 'brief'),
      importing: importing.has(id),
      acceptedDesign: acceptedDesign(task),
      acceptedRequirements: acceptedRequirements(task),
      traceAvailable: canGenerateTrace(task),
      execution: executionView(task, canGenerateTrace(task)),
      reports: task.reports || [],
      outputs,
    };
  }
  function list() {
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && uuid.test(entry.name) && fs.existsSync(path.join(root, entry.name, 'task.json')))
      .map((entry) => {
        const task = read(entry.name);
        const stages = task.template.stages;
        const groupSize = task.cursor < stages.length ? stageGroupEnd(stages, task.cursor) - task.cursor : 0;
        const bundleExportCount = (task.reports || []).reduce((total, report) => total + (report.bundleExports?.length || 0), 0);
        return {
          id: task.id, title: task.title, status: task.status, updatedAt: task.updatedAt,
          stage: groupSize > 1 ? groupSize + ' 个并行步骤' : stages[task.cursor]?.label, bundleExportCount,
        };
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
  const templates = createFactoryTemplateStore({ root, writeJson, now });
  const taskDrafts = createFactoryTaskDraftStore({ root, writeJson, now, templates });
  function designMaterial(id, source, template) {
    const sourceTask = read(source.taskId);
    const requirements = acceptedRequirements(sourceTask);
    const accepted = requirements || acceptedDesign(sourceTask);
    if (!accepted || accepted.outputId !== source.outputId) throw new Error('找不到指定的已验收来源版本。');
    if (requirements && templateOrigin(template) !== softwareDesign.id) throw new Error('已验收需求规格需通过软件设计模板引用。');
    if (!requirements && templateOrigin(template) !== testDesign.id) throw new Error('已验收设计说明需通过测试方案与用例评审模板引用。');
    const content = outputById(sourceTask, accepted.outputId);
    if (!content) throw new Error('已验收来源文档缺少正文。');
    if (content.length > maxMaterialsLength) throw new Error('来源文档超过 8 万字符，请精简后作为资料导入。');
    return { name: accepted.title, ref: writeText(id, content), length: content.length, source: accepted };
  }
  function create({ title, brief, templateId, templateVersion, source, draftId, draftRevision }) {
    const template = templates.get(templateId, templateVersion);
    title = required(title, 100, '任务名称');
    brief = required(brief, 12000, '交付要求');
    if (draftId !== undefined) taskDrafts.check(draftId, draftRevision);
    const id = randomUUID();
    fs.mkdirSync(directory(id), { recursive: true });
    try {
      const materials = source ? [designMaterial(id, source, template)] : [];
      fs.writeFileSync(path.join(directory(id), 'brief.md'), brief, 'utf-8');
      const origin = templateOrigin(template);
      // 仅当前交付要求明确点名才锁定版本。普通文档仍按内置规范执行。
      const requested = lifecycleStages.has(origin) && lifecycle.requestsLifecycle(brief);
      const skill = requested ? projects.roleAssets.lifecycleSkill() : undefined;
      if (requested && !skill) throw Error('请在技能管理中启用唯一的 software-lifecycle-docs 版本。');
      const documentSkill = skill && { id: skill.id, name: skill.name, revision: skill.revision, hash: skill.hash };
      save({ id, title, template, documentProfile: documentProfileFor(origin), documentSkill, cursor: 0, status: 'ready', history: [], current: {}, materials, exports: [], ...(draftId && { originDraft: { id: draftId, revision: draftRevision } }) });
    } catch (error) {
      fs.rmSync(directory(id), { recursive: true, force: true });
      throw error;
    }
    return id;
  }
  async function importMaterial(id) {
    const task = read(id);
    if (!['ready', 'failed'].includes(task.status) || task.history.length || importing.has(id) || active.has(id)) {
      throw new Error('请在首次运行前导入资料。');
    }
    importing.add(id);
    try {
      const result = await fileService.importDocument({ title: '选择交付资料', assetScope: 'factory/' + id });
      if (!result.success) {
        if (result.message === '已取消选择') return false;
        throw new Error(result.message);
      }
      const content = result.file_content;
      if (typeof content !== 'string' || !content.trim()) throw new Error('未解析到可用正文，请检查文件内容或更换文档。');
      if (task.materials.some((item) => readText(id, item.ref) === content)) throw new Error('相同正文的资料已经导入，无需重复添加。');
      if (task.materials.reduce((size, item) => size + item.length, 0) + content.length > maxMaterialsLength) {
        throw new Error('资料总量超过 8 万字符，请拆分任务或精简资料。');
      }
      const ref = writeText(id, content);
      task.materials.push({ ref, name: result.file_name, length: content.length });
      task.importResult = { status: 'success', name: result.file_name, message: '已解析并加入任务资料', at: now() };
      save(task);
      return true;
    } catch (error) {
      const latest = read(id);
      latest.importResult = { status: 'failed', message: error.message || String(error), at: now() };
      save(latest);
      throw error;
    } finally {
      importing.delete(id);
    }
  }
  function updateTask({ id, title, brief }) {
    const task = read(id);
    if (!['ready', 'failed'].includes(task.status) || task.history.length || active.has(id) || importing.has(id)) throw new Error('仅首次生成产物前可以修改任务要求。');
    title = required(title, 100, '任务名称');
    brief = required(brief, 12000, '交付要求');
    fs.writeFileSync(path.join(directory(id), 'brief.md'), brief, 'utf-8');
    task.title = title;
    save(task);
  }
  function copyTask(id) {
    const source = read(id);
    if (importing.has(id)) throw new Error('请等待资料导入完成后再复制任务。');
    const copyId = create({ title: source.title.slice(0, 97) + ' 副本', brief: readText(id, 'brief'), templateId: source.template.id, templateVersion: source.template.version });
    try {
      const task = read(copyId);
      if (source.documentProfile) task.documentProfile = source.documentProfile;
      task.materials = source.materials.map((item) => ({ ...item, ref: writeText(copyId, readText(id, item.ref)) }));
      save(task);
      return copyId;
    } catch (error) {
      fs.rmSync(directory(copyId), { recursive: true, force: true });
      throw error;
    }
  }
  function getMaterial({ taskId, ref }) {
    const task = read(taskId);
    const material = task.materials.find((item) => item.ref === ref);
    if (!material || !uuid.test(ref)) throw new Error('资料不存在或已移除。');
    return { name: material.name, content: readText(taskId, material.ref) };
  }
  function removeMaterial({ taskId, ref }) {
    const task = read(taskId);
    if (!['ready', 'failed'].includes(task.status) || task.history.length || importing.has(taskId) || active.has(taskId)) throw new Error('仅首次运行前可以移除资料。');
    if (!task.materials.some((item) => item.ref === ref)) throw new Error('资料不存在或已移除。');
    task.materials = task.materials.filter((item) => item.ref !== ref);
    save(task);
  }
  function outputById(task, outputId) {
    const attempt = task.history.find((item) => item.id === outputId);
    return attempt?.ref ? readText(task.id, attempt.ref) : '';
  }
  function output(task, stage) {
    return outputById(task, task.current[stage]);
  }
  function revisionInput(task, stageId) {
    const returned = task.history.findLast((entry) => entry.decision === 'return');
    if (!returned) return undefined;
    const wasFinalReview = returned.stage === 'final-review';
    const draftDependsOnReturnedOutline = wasFinalReview && returned.target === 'outline' && stageId === 'draft';
    if (returned.target !== stageId && !draftDependsOnReturnedOutline) return undefined;
    const sourceId = !wasFinalReview || stageId === 'draft' ? returned.outputId : returned.targetOutputId;
    return {
      note: returned.note,
      previousVersion: outputById(task, sourceId),
      reviewReport: outputById(task, returned.reportId),
    };
  }
  function checkStage(task, stage) {
    if (!stage.condition) return undefined;
    const sources = new Map();
    return checkConditionSet(stage.condition, (rule) => {
      let input = sources.get(rule.sourceStepId);
      if (!input) {
        const source = task.template.stages.find((item) => item.id === rule.sourceStepId);
        if (!source) throw new Error('执行条件引用的步骤不存在。');
        const outputId = task.current[source.id];
        input = { source, outputId, content: outputById(task, outputId) };
        sources.set(source.id, input);
      }
      return checkCondition(rule, input.source, input.outputId, input.content);
    });
  }
  function loadDocumentSkill(task) {
    // 旧任务和创建时未启用技能的任务保留原规范，返工也不切换技能版本。
    const pin = task.documentSkill;
    const nodeId = lifecycleStages.get(templateOrigin(task.template));
    if (!pin || !nodeId) return;
    const assets = projects.roleAssets;
    const skill = assets.get({ kind: 'skill', id: pin.id, revision: pin.revision });
    if (skill.hash !== pin.hash || skill.name !== pin.name || skill.revision !== pin.revision || !lifecycle.isLifecycleSkill(skill)) {
      throw Error('文档技能版本不一致，请检查任务创建时的技能版本。');
    }
    return lifecycle.load(skill, nodeId, assets, { standalone: true });
  }
  async function executeStage(task, stage, getContext) {
    const execution = { id: randomUUID(), stage: stage.id, status: 'running', startedAt: now() };
    task.attempts ||= [];
    task.attempts.push(execution);
    save(task);
    const started = performance.now();
    try {
      const conditionCheck = checkStage(task, stage);
      if (conditionCheck && !conditionCheck.passed) {
        task.skipped ||= {};
        task.skipped[stage.id] = conditionCheck.reason;
        task.history.push({ id: randomUUID(), stage: stage.id, at: now(), conditionCheck });
        execution.status = 'skipped';
        return;
      }
      const revision = revisionInput(task, stage.id);
      const documentSkill = loadDocumentSkill(task);
      const markdown = await aiService.chat({
        messages: [
          { role: 'system', content: factoryStagePrompt(task, stage, documentSkill) },
          { role: 'user', content: JSON.stringify({ ...getContext(), revision, documentSkill: documentSkill?.content }) },
        ],
        reject_truncated_output: true,
        temperature: 0.3,
        progressLabel: stage.label,
        logTitle: '软件工厂 · ' + stage.label,
      });
      if (typeof markdown !== 'string' || !markdown.trim()) throw new Error('模型没有返回有效内容。');
      const attempt = { id: randomUUID(), stage: stage.id, ref: writeText(task.id, markdown.trim()), at: now(), conditionCheck };
      if (documentSkill) attempt.skillUsage = { ...task.documentSkill, included: documentSkill.included };
      task.history.push(attempt);
      task.current[stage.id] = attempt.id;
      execution.status = 'completed';
      execution.outputId = attempt.id;
    } catch (error) {
      execution.status = 'failed';
      execution.error = error.message || String(error);
      throw error;
    } finally {
      execution.finishedAt = now();
      execution.durationMs = Math.max(0, Math.round(performance.now() - started));
      save(task);
    }
  }

  async function run(task) {
    const { stages } = task.template;
    try {
      while (task.cursor < stages.length) {
        if (pauseRequests.has(task.id)) {
          task.status = 'paused';
          save(task);
          return;
        }
        const stage = stages[task.cursor];
        if (stage.review) {
          task.status = 'waiting';
          task.reviewId = randomUUID();
          save(task);
          return;
        }

        const end = stageGroupEnd(stages, task.cursor);
        const group = stages.slice(task.cursor, end);
        const pending = group.filter((item) => !task.current[item.id] && task.skipped?.[item.id] === undefined);
        let context;
        const getContext = () => context ||= {
          title: task.title, brief: readText(task.id, 'brief'), requirements: task.template.instructions,
          reviewCriteria: stages.slice(end).find((item) => item.review)?.criteria || undefined,
          materials: task.materials.map((item) => ({ name: item.name, text: readText(task.id, item.ref), ...(item.source && { acceptedSource: item.source }) })),
          priorOutputs: Object.fromEntries(stages.slice(0, task.cursor)
            .filter((item) => task.current[item.id]).map((item) => [item.id, output(task, item.id)])),
        };

        if (group.length === 1) {
          if (pending.length) await executeStage(task, stage, getContext);
        } else {
          // 同批分支共享开始前的输入，各自落盘。汇合后才推进游标。
          const results = await Promise.allSettled(pending.map(async (branch) => {
            await executeStage(task, branch, getContext);
            save(task);
          }));
          const failures = results.flatMap((result, index) => result.status === 'rejected'
            ? ['「' + pending[index].label + '」' + (result.reason?.message || String(result.reason))]
            : []);
          if (failures.length) throw new Error(failures.join('；'));
        }
        task.cursor = end;
        save(task);
      }
    } catch (error) {
      task.status = 'failed';
      task.error = error.message || String(error);
      save(task);
    } finally {
      active.delete(task.id);
      pauseRequests.delete(task.id);
    }
  }
  function start(id) {
    const task = read(id);
    if (!['ready', 'failed', 'paused'].includes(task.status) || importing.has(id) || active.has(id)) {
      throw new Error('当前状态无法启动。');
    }
    task.status = 'running';
    delete task.error;
    save(task);
    active.add(id);
    void run(task).catch((error) => console.error('交付任务状态保存失败', error));
  }
  function pause(id) {
    const task = read(id);
    if (task.status === 'pausing' || task.status === 'paused') return;
    if (task.status !== 'running' || !active.has(id)) throw new Error('当前任务未在运行。');
    pauseRequests.add(id);
    try {
      task.status = 'pausing';
      save(task);
    } catch (error) {
      pauseRequests.delete(id);
      throw error;
    }
  }
  function saveReviewDraft({ id, reviewId, expectedRevision, note, target }) {
    const task = read(id);
    const gate = task.template.stages[task.cursor];
    if (task.status !== 'waiting' || task.reviewId !== reviewId || !gate?.review) throw new Error('复核节点已更新，请重新查看。');
    const revision = task.reviewDraft?.reviewId === reviewId ? task.reviewDraft.revision : 0;
    if (revision !== expectedRevision) throw new Error('复核草稿已被其他窗口更新，当前意见仍保留，请重新打开任务后核对。');
    if (typeof note !== 'string' || note.length > 4000 || !reviewReturnTargets(gate.id).includes(target)) throw new Error('复核意见或退回步骤无效。');
    task.reviewDraft = { reviewId, revision: revision + 1, note, target, updatedAt: now() };
    save(task);
    return task.reviewDraft;
  }
  function review({ id, reviewId, decision, target, note, draftRevision }) {
    const task = read(id);
    const gate = task.template.stages[task.cursor];
    if (task.status !== 'waiting' || !reviewId || task.reviewId !== reviewId || !gate?.review) {
      throw new Error('复核节点已更新，请重新查看。');
    }
    if (draftRevision !== undefined && (task.reviewDraft?.reviewId === reviewId ? task.reviewDraft.revision : 0) !== draftRevision) throw new Error('复核草稿已被其他窗口更新，请重新打开任务后核对。');
    if (!['approve', 'return'].includes(decision)) throw new Error('请选择复核处理方式。');
    const targets = reviewReturnTargets(gate.id);
    if (decision === 'return' && !targets.includes(target)) throw new Error('请选择有效的退回步骤。');
    const source = gate.id === 'outline-review' ? 'outline' : 'draft';
    const reviewNote = decision === 'return' ? required(note, 4000, '退回意见') : String(note || '').trim().slice(0, 4000);
    task.history.push({
      id: reviewId, stage: gate.id, decision, note: reviewNote, target: decision === 'return' ? target : undefined,
      outputId: task.current[source],
      targetOutputId: decision === 'return' ? task.current[target] : undefined,
      reportId: gate.id === 'final-review' ? task.current.check : undefined,
      at: now(),
    });
    delete task.reviewId;
    delete task.reviewDraft;
    if (decision === 'return') {
      delete task.trace;
      task.cursor = task.template.stages.findIndex((stage) => stage.id === target);
      for (const stage of task.template.stages.slice(task.cursor)) {
        delete task.current[stage.id];
        if (task.skipped) delete task.skipped[stage.id];
      }
      task.status = 'ready';
    } else {
      task.cursor += 1;
      task.status = task.cursor === task.template.stages.length ? 'completed' : 'ready';
    }
    save(task);
    if (task.status === 'ready') start(id);
  }
  async function runTrace(task, draftId) {
    let outcome;
    try {
      const basis = task.materials.map((material, index) => ({
        id: 'material-' + (index + 1),
        name: material.name,
        kind: 'material',
        text: readText(task.id, material.ref),
      }));
      basis.push({ id: 'brief', name: '交付要求', kind: 'brief', text: readText(task.id, 'brief') });
      const analysis = output(task, 'analysis');
      if (analysis) basis.push({ id: 'analysis', name: '测试依据分析', kind: 'analysis', text: analysis });
      const draft = { id: 'draft', name: '测试方案正文', text: outputById(task, draftId) };
      const table = await generateFactoryTraceability(aiService, basis, draft);
      outcome = { status: 'completed', table, at: now() };
    } catch (error) {
      outcome = { status: 'failed', error: error.message || String(error) };
    }

    try {
      const latest = read(task.id);
      if (latest.current.draft === draftId && latest.trace?.draftId === draftId) {
        latest.trace = { draftId, ...outcome };
        save(latest);
      }
    } finally {
      generatingTrace.delete(draftId);
    }
  }
  function startTrace(id) {
    const task = read(id);
    if (!canGenerateTrace(task)) throw new Error('请先生成测试方案正文并进入成稿验收。');
    const draftId = task.current.draft;
    if (generatingTrace.has(draftId)) throw new Error('当前版本的需求追踪表正在生成。');
    if (task.trace?.status === 'completed' && task.trace.draftId === draftId) return;
    generatingTrace.add(draftId);
    try {
      task.trace = { status: 'running', draftId };
      save(task);
    } catch (error) {
      generatingTrace.delete(draftId);
      throw error;
    }
    void runTrace(task, draftId).catch((error) => console.error('需求追踪表状态保存失败', error));
  }
  async function exportWord(id) {
    const task = read(id);
    if (task.status !== 'completed' || exporting.has(id)) throw new Error('仅可导出已验收的成稿。');
    exporting.add(id);
    try {
      const result = await exportService.exportWord({
        documentProfile: 'official-document', project_name: task.title,
        outline: [{ id: '', title: task.title, description: '', content: output(task, 'draft') }],
      }, undefined, undefined, { textOnly: true });
      if (!result.success) return false;
      const latest = read(id);
      latest.exports.push({ fileName: path.basename(result.filePath), outputId: task.current.draft, at: now() });
      save(latest);
      return true;
    } finally {
      exporting.delete(id);
    }
  }
  const execution = createFactoryExecution({ read, save, directory, now, dialog, shell, canGenerateTrace });
  const reports = createFactoryReports({ app, dialog, exportService, read, save, readText, writeText, directory, now, canGenerateTrace });
  const projects = createFactoryProjects({ app, dialog, aiService });
  const staticPreviews = require('./factoryStaticPreview.cjs').createFactoryStaticPreview({app});
  projects.workbench = require('./factoryWorkbench.cjs').createFactoryWorkbench({app,projects,staticPreviews});
  const requirements = createFactoryRequirements({ app, projects, staticPreviews });
  const formal = require('./factoryFormal.cjs').createFactoryFormal({ app, requirements, dialog, shell, aiService });
  const conversations=createFactoryConversations({ app, projects, requirements });
  const conversationDeliveries=require('./factoryConversationDeliveries.cjs').createFactoryConversationDeliveries({app,projects,conversations});
  const conversationRemoval=require('./factoryConversationRemoval.cjs').createFactoryConversationRemoval({app,projects,requirements,conversations,deliveries:conversationDeliveries,formal,shell});
  const deliverables=require('./factoryDeliverables.cjs').createFactoryDeliverables({app,dialog,projects,requirements,conversations,conversationDeliveries,shell});
  const schedules=require('./factorySchedules.cjs').createFactorySchedules({app,projects,requirements,conversations});
  return {
    list, get, taskDrafts, projects, requirements, formal, conversations, conversationDeliveries, conversationRemoval,deliverables, schedules,
    listTemplates: () => templates.list().map(describeTemplateFlow),
    listTemplateVersions: (id) => templates.versions(id).map(describeTemplateFlow),
    discardTemplateDraft: templates.discardDraft, loadTemplateDraft: templates.loadDraft, saveTemplateDraft: templates.saveDraft, listTemplateDrafts: templates.listDrafts,
    copyTemplate: (input) => describeTemplateFlow(templates.copy(input)),
    publishTemplate: (input) => describeTemplateFlow(templates.publish(input)),
    create, updateTask, copyTask, importMaterial, getMaterial, removeMaterial, start, pause, review, saveReviewDraft, startTrace, exportWord, execution, reports,
    verifyBundle: createFactoryBundleVerifier({ dialog }),
  };
}

module.exports = { createFactoryService };
