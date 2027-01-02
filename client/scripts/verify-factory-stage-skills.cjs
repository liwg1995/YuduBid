const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
const { createFactoryDeliverables } = require('../electron/services/factoryDeliverables.cjs');
const { factorySopModelReply } = require('./factory-sop-model-fixture.cjs');

async function verify(root) {
  const { stageLayers } = require('../electron/services/factoryDevelopmentSkills.cjs');
  const workflow='通用后端交付 SOP';
  assert.deepEqual(stageLayers('开发加法工具，无需 UI', workflow), ['backend']);
  assert.deepEqual(stageLayers('工具不用做前端界面', workflow), ['backend']);
  assert.deepEqual(stageLayers('只写说明书，不需要后端', workflow), []);
  assert.deepEqual(stageLayers('新增接口，不需要设计界面', workflow), ['backend']);
  assert.deepEqual(stageLayers('新增接口，无需 UI', workflow, [{name:'输入校验'}]), ['backend']);
  assert.deepEqual(stageLayers('全栈开发', workflow, [{name:'页面适配'}]), ['frontend']);
  assert.deepEqual(stageLayers('全栈开发', workflow, [{name:'撰写文档',layers:[]}]), []);
  const app = { getPath: () => root };
  let challengedMissingDocument = false, checkedDesignInputs = false;
  const aiService = { chat: async ({ messages }) => {
    const next = factorySopModelReply(messages);
    if(next?.path==='design.md'&&next.action==='write'){
      const prompt=messages[0].content;
      assert.match(prompt,/已加载本轮默认技能/);
      assert.match(prompt,/UI UX Pro Max/);
      assert.doesNotMatch(prompt,/Design Taste Frontend/);
      const catalog=JSON.parse(prompt.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)[1]);
      const designSkill=catalog.find(item=>item.name==='UI UX Pro Max');
      if(!checkedDesignInputs){
        checkedDesignInputs=true;
        return JSON.stringify({action:'read',path:'requirement.md',skillUsage:[{id:designSkill.id,purpose:'检查界面需求'}]});
      }
      next.skillUsage=[...next.skillUsage.filter(item=>item.id!==designSkill.id),{id:designSkill.id,purpose:'设计登录页和表单反馈'},{id:'missing-skill',purpose:'错误引用'}];
    }
    if (!challengedMissingDocument && next?.path === 'unit-test-description.md' && next.action === 'write') {
      challengedMissingDocument = true;
      return JSON.stringify({ action: 'finish', summary: '提前结束的协议测试' });
    }
    return JSON.stringify(next);
  } };
  const projects = createFactoryProjects({ app, aiService });
  const requirements = createFactoryRequirements({ app, projects });
  const conversations = createFactoryConversations({ app, projects, requirements });
  const deliverables = createFactoryDeliverables({ app, projects, requirements, conversations });
  const assets=requirements.assets;
  const uiDesign=assets.skillSave({name:'UI UX Pro Max',description:'前端设计',content:'# UI UX Pro Max\n先完成后台界面设计。'});
  const names=(scope,stage,selected=[])=>assets.developmentSkills(selected,scope,undefined,stage).map(item=>item.name).sort();
  assert.deepEqual(names(['frontend','backend'],'design'),['UI UX Pro Max','backend-development']);
  assert.deepEqual(names(['frontend','backend'],'implement'),['Design Taste Frontend','backend-development']);
  assert.deepEqual(names(['backend'],'design'),['backend-development']);
  assert.deepEqual(names(['frontend'],'workspace'),['Design Taste Frontend','UI UX Pro Max']);
  const custom=assets.skillSave({name:'个人前端技能',description:'前端开发',content:'# 自定义前端'});
  assert.deepEqual(names(['frontend'],'design',[custom]),[custom.name]);
  assert.deepEqual(names(['frontend'],'implement',[custom]),[custom.name]);
  assets.skillState({id:uiDesign.id,expectedRevision:uiDesign.revision,enabled:false});
  assert.deepEqual(names(['frontend'],'design'),['Design Taste Frontend']);
  assets.skillState({id:uiDesign.id,expectedRevision:uiDesign.revision,enabled:true});
  const skill = requirements.assets.skillSave({ name: 'software-lifecycle-docs', description: '需求、设计及单元测试文档', content: '# 生命周期\n要求保留需求编号与测试用例的追踪关系。' });
  const extra = requirements.assets.skillSave({ name: '项目用例规范', description: '项目内测试用例要求', content: '# 项目用例规范\n每条用例须说明前置条件。' });
  const conversationId = conversations.create();
  const file = path.join(root, 'workspace', 'factory-conversations', conversationId + '.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const proposal = randomUUID();
  const at = new Date().toISOString();
  const followup = randomUUID();
  raw.messages = [
    { id: randomUUID(), role: 'user', at, content: '先厘清需求和文档。', references: [{ kind: 'skill', id: skill.id, data: skill }] },
    { id: followup, role: 'user', at, content: '整理为流程任务。', references: [{ kind: 'skill', id: extra.id, data: extra }] },
    { id: proposal, role: 'assistant', at, replyToId: followup, content: '已整理流程。' },
  ];
  fs.writeFileSync(file, JSON.stringify(raw), 'utf8');
  const taskId = await conversations.createRequirement({
    id: conversationId, title: '阶段文档验收', description: '仅开发前端登录页面并验证单元测试。',
    workflowId: 'personal-full-delivery', expectedMessageId: proposal, requestId: randomUUID(),
  });
  // 先选技能再取消，转流程应只继承未取消的引用。
  const cancelledId = conversations.create();
  const cancelledFile = path.join(root, 'workspace', 'factory-conversations', cancelledId + '.json');
  const cancelled = JSON.parse(fs.readFileSync(cancelledFile, 'utf8'));
  cancelled.messages = structuredClone(raw.messages);
  cancelled.messages[1].content = '取消使用 software-lifecycle-docs，按项目用例规范整理。';
  fs.writeFileSync(cancelledFile, JSON.stringify(cancelled), 'utf8');
  const converted = await conversations.createRequirement({
    id: cancelledId, title: '撤销技能验收', description: '仅整理需求。',
    workflowId: 'personal-full-delivery', expectedMessageId: proposal, requestId: randomUUID(),
  });
  const inherited = requirements.get(converted).roles.flatMap(role => role.inheritedSkillIds || []);
  assert(!inherited.includes(skill.id));
  assert(inherited.includes(extra.id));
  const source = { kind: 'conversation', id: conversationId };
  const initialDocs = await deliverables.list(source);
  assert.equal(initialDocs.find(doc => doc.file === 'unit-test-plan.md').status, 'pending');
  const taskAtGate = async (gate) => {
    for (let count = 0; count < 600; count++) {
      const task = requirements.get(taskId);
      if (task.status !== 'running') {
        assert.equal(task.status, 'waiting', task.error);
        assert.equal(task.nodes[task.cursor].id, gate);
        return task;
      }
      await delay(20);
    }
    throw Error('阶段流程等待超时');
  };
  requirements.start({ id: taskId });
  const clarify = await taskAtGate('requirements_check');
  await requirements.review({ id: taskId, decision: 'approve' });
  const design = await taskAtGate('design_check');
  await requirements.review({ id: taskId, decision: 'approve' });
  const testPlan = await taskAtGate('development_check');
  for (const [nodeId, task] of [['clarify', clarify], ['design', design], ['test_design', testPlan]]) {
    const attempt = task.attempts.find(item => item.nodeId === nodeId);
    const run = task.workspace.runs.find(item => item.id === attempt.runId);
    for (const expected of [skill, extra]) assert(run.loadedSkills.some(item => item.id === expected.id && item.revision === expected.revision));
  }
  const designAttempt=design.attempts.find(item=>item.nodeId==='design');
  const designRun=design.workspace.runs.find(item=>item.id===designAttempt.runId);
  assert.equal(designRun.loadedSkills.filter(skill=>['UI UX Pro Max','backend-development'].includes(skill.name)).length,1);
  assert.deepEqual(designRun.skillUsage.map(({name})=>name).sort(),[extra.name,skill.name,'UI UX Pro Max'].sort());
  assert.equal(designRun.skillUsage.find(item=>item.name==='UI UX Pro Max').purpose,'设计登录页和表单反馈');
  assert(designRun.loadedSkills.every(item=>item.mode==='preload'));
  assert(designRun.skillUsage.every(item=>item.evidence.action==='write'&&item.evidence.target==='design.md'));
  assert(designRun.events.some(event=>event.action==='skill-usage'&&event.skillEvidence.action==='read'));
  const usageIndex=designRun.events.findIndex(event=>event.action==='skill-usage'&&event.skillEvidence.action==='write');
  const writeIndex=phase=>designRun.events.findIndex(event=>event.action==='write'&&event.path==='design.md'&&event.phase===phase);
  assert(writeIndex('started')<usageIndex&&usageIndex<writeIndex('completed'));
  const summary=requirements.progress(taskId).workspace.runs.find(run=>run.id===designRun.id);
  assert.deepEqual(summary.skillUsage,designRun.skillUsage);
  assert.deepEqual(summary.loadedSkills,designRun.loadedSkills);
  assert(challengedMissingDocument, '测试模型实际经过了提前结束分支');
  const attempt = testPlan.attempts.find(item => item.nodeId === 'test_design');
  const testRun = testPlan.workspace.runs.find(item => item.id === attempt.runId);
  assert(testRun.events.some(item => item.action === 'delivery-check' && !item.success), '缺少单元测试说明时禁止进入复核');
  const docs = await deliverables.list(source);
  for (const file of ['requirement.md', 'design.md', 'test-cases.md', 'unit-test-plan.md', 'unit-test-description.md']) {
    const doc = docs.find(item => item.file === file);
    assert.equal(doc.status, 'current');
    assert((await deliverables.read({ source, documentId: doc.id, expectedHash: doc.hash })).content.trim().length > 4);
  }
  assert(!testPlan.attempts.some(item => item.nodeId === 'implement'));
  console.log('Skill继承与阶段产物通过：对话多轮快照、阶段加载回执、缺件拦截、五份真实文件、成果读取与编码前复核。');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工厂阶段文档-'));
verify(root).catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true }));
