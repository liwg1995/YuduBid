const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { createFactorySchedules } = require('../electron/services/factorySchedules.cjs');
const { ordered } = require('../electron/services/factorySopTemplates.cjs');
const { factorySopModelReply } = require('./factory-sop-model-fixture.cjs');

// Exercise the actual renderer bridge and IPC registration without starting Electron or accessing userData.
function connect(sopTemplates) {
  const handlers = new Map(), globals = {};
  const electron = {
    app: { once() {} },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    ipcRenderer: { invoke: async (name, ...args) => handlers.get(name)({}, ...args) },
    contextBridge: { exposeInMainWorld: (key, value) => { globals[key] = value; } },
  };
  function load(filename) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve(filename), 'utf8'), {
      module, process: { platform: process.platform }, require: name => {
        assert.equal(name, 'electron');
        return electron;
      },
    });
    return module.exports;
  }
  const channel = { subscribe: () => () => {} };
  load('../electron/ipc/factoryIpc.cjs').registerFactoryIpc({
    requirements: { sopTemplates, assets: { reviews: channel } },
    conversations: channel,
    projects: { workbench: { preparation: channel } },
  });
  load('../electron/preload.cjs');
  return globals.yibiao.factory;
}

async function verify(root) {
  const app = { getPath: () => root };
  let release, called = false;
  const hold = new Promise(resolve => { release = resolve; });
  const aiService = { chat: async ({ messages }) => {
    called = true;
    await hold;
    return JSON.stringify(factorySopModelReply(messages));
  } };
  const projects = createFactoryProjects({ app, aiService });
  const requirements = createFactoryRequirements({ app, projects });
  const templates = requirements.sopTemplates;
  const api = connect(templates);
  const builtin = 'generic-backend-delivery';
  const original = templates.get(builtin);
  const draftId = await api.sopCopy({ id: builtin });
  const sibling = await api.sopCopy({ id: draftId });
  for (const id of [builtin, undefined, [draftId], '../' + draftId, 'custom-00000000-0000-0000-0000-000000000000']) {
    await assert.rejects(api.sopDelete({ id }), /不能删除|编号无效|不存在/);
  }
  assert.equal(await api.sopDelete({ id: draftId }), undefined);
  await assert.rejects(api.sopDelete({ id: draftId }), /不存在/);
  assert.deepEqual(templates.get(builtin), original);
  assert.equal(templates.get(sibling).baseId, builtin);
  assert(!requirements.workflows().some(item => item.id === draftId));

  const childId = templates.copy({ id: builtin });
  templates.publish({ id: childId, expectedRevision: 0 });
  const parent = templates.get(sibling);
  const draft = structuredClone(parent.draft), nodes = ordered(draft.workflow);
  draft.workflow.name = '交付父流程';
  nodes.splice(1, 0, {
    type: 'sop', name: '子流程', id: 'child_task', maxAttempts: 1, position: { x: 70, y: 140 },
    subflow: { workflowId: childId, version: 1, input: '', output: 'delivery.md' },
    artifactOutputs: [{ name: 'handoff', path: 'handoff.md', mediaType: 'text/markdown', required: true }],
  });
  draft.workflow.nodes = nodes;
  draft.workflow.edges = nodes.slice(1).map((node, i) => ({ id: 'e-' + i, source: nodes[i].id, target: node.id, when: 'success' }));
  const saved = templates.save({ id: sibling, expectedRevision: parent.revision, draft });
  await assert.rejects(api.sopDelete({ id: childId }), /交付父流程.*草稿/);
  const published = templates.publish({ id: sibling, expectedRevision: saved.revision });
  const task = workflowId => requirements.create({ title: '历史任务', description: '实现加法', sourceMode: 'new', workflowId });
  const frozenId = task(sibling);
  const restore = templates.save({ id: sibling, expectedRevision: published.revision, draft: parent.draft });
  templates.publish({ id: sibling, expectedRevision: restore.revision });
  await assert.rejects(api.sopDelete({ id: childId }), /交付父流程.*v1/);
  await api.sopDelete({ id: sibling });

  const jobs = createFactorySchedules({ app, projects, requirements, startTimer: false });
  const schedule = jobs.save({ kind: 'sop', workflowId: childId, name: '每日编译', text: '本地检查', repeat: 'daily', time: '09:00', enabled: false });
  const before = templates.get(childId);
  await assert.rejects(api.sopDelete({ id: childId }), /每日编译/);
  assert.deepEqual(templates.get(childId), before);
  const enabled = jobs.toggle({ id: schedule.id, expectedRevision: schedule.revision, enabled: true });
  await assert.rejects(api.sopDelete({ id: childId }), /每日编译/);
  assert.deepEqual(templates.get(childId), before);
  assert.deepEqual(jobs.list(), [enabled]);
  jobs.save({ ...enabled, expectedRevision: enabled.revision, workflowId: builtin });
  const reassigned = jobs.list();
  await api.sopDelete({ id: childId });
  assert.deepEqual(jobs.list(), reassigned);
  const reopened = createFactoryRequirements({ app, projects });
  const frozen = reopened.get(frozenId);
  assert.equal(frozen.workflow.id, sibling);
  assert.equal(frozen.workflow.nodes.find(node => node.id === 'child_task').sopSnapshot.workflow.id, childId);
  assert.equal(frozen.workflow.version, 1);
  assert(!reopened.workflows().some(item => [sibling, childId].includes(item.id)));

  const runningTemplate = templates.copy({ id: 'personal-full-delivery' });
  templates.publish({ id: runningTemplate, expectedRevision: 0 });
  const runningId = task(runningTemplate);
  requirements.start({ id: runningId });
  try {
    for (let i = 0; i < 150 && !called; i++) await delay(20);
    assert(called, requirements.get(runningId).error);
    await api.sopDelete({ id: runningTemplate });
    assert.equal(requirements.get(runningId).status, 'running');
  } finally { release(); }
  for (let i = 0; i < 300 && requirements.get(runningId).status === 'running'; i++) await delay(20);
  const result = requirements.get(runningId);
  assert.equal(result.status, 'waiting', result.error);
  assert(result.artifacts.some(item => item.path === 'requirement.md'));
  assert.equal(result.workflow.id, runningTemplate);
  assert.equal(templates.list().length, 0);
  console.log('个人流程模板删除通过。已检查 IPC、内置保护、非法编号、草稿与历史子流程、定时任务、运行中与重启后的任务快照。');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), '个人流程模板删除-'));
verify(root).catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
