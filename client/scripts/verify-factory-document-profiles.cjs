const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { documentProfileFor, profilePrompt, inspectDocument } = require('../electron/services/factoryDocumentProfiles.cjs');
const { createFactoryService } = require('../electron/services/factoryService.cjs');
const { setTimeout: delay } = require('node:timers/promises');
function complete(profile) {
  return profile.sections.map((item,index)=>`## ${index+1}. ${item.title}\n本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。`).join('\n\n');
}
async function checkDocumentSkills(root) {
  const calls = [];
  const service = createFactoryService({ app: { getPath: () => root }, aiService: { chat: async ({ messages }) => {
    calls.push({ system: messages[0].content, skill: JSON.parse(messages[1].content).documentSkill });
    return '# 分析与追踪\nREQ-01 对应 DES-01，TC-01 待执行。';
  } } });
  const create = (templateId, brief = '提交工单') => service.create({ title: '工单应用', brief, templateId });
  const explicit = templateId => create(templateId, '请使用 software-lifecycle-docs 编写工单应用文档');
  async function wait(id) {
    for (let i = 0; i < 100; i++) {
      const task = service.get(id);
      if (task.status === 'waiting') return task;
      if (task.status === 'failed') throw Error(task.error);
      await delay(10);
    }
    throw Error('等待文档评审超时');
  }
  const assets = service.projects.roleAssets;
  const old = create('requirements-spec');
  const files = ['analysis_rules', 'traceability_policy', 'test_policy', 'other'].map(name => {
    const content = '附件标记-' + name;
    return { path: 'references/' + name + '.md', content, hash: createHash('sha256').update(content).digest('hex') };
  });
  const input = { name: 'software-lifecycle-docs', description: '工单文档', content: '技能正文第一版', files };
  const skill = assets.skillSave(input);
  service.start(old);
  await wait(old);
  assert(calls.splice(0).every(call => !call.skill && !call.system.includes('documentSkill')));
  assert.equal(service.get(create('proposal')).documentSkill, undefined);
  const copy = service.copyTemplate({ sourceId: 'software-design', name: '定制设计' });
  assert.equal(service.get(create(copy.id)).documentSkill, undefined);
  assert.equal(service.get(explicit(copy.id)).documentSkill.id, skill.id);
  const ids = ['requirements-spec', 'software-design', 'test-design'].map(explicit);
  const updated = assets.skillSave({ ...input, id: skill.id, expectedRevision: skill.revision, content: '技能正文第二版' });
  const other = assets.skillSave({ ...input, name: input.name.toUpperCase() });
  assert.equal(service.get(create('software-design')).documentSkill, undefined);
  assets.skillState({ id: other.id, expectedRevision: other.revision, enabled: false });
  assert.equal(service.get(explicit('software-design')).documentSkill.revision, updated.revision);
  assert.equal(service.get(create('software-design', '不要使用 software-lifecycle-docs')).documentSkill, undefined);
  assets.skillState({ id: updated.id, expectedRevision: updated.revision, enabled: false });
  assert.equal(service.get(create('test-design')).documentSkill, undefined);
  for (const [index, id] of ids.entries()) {
    service.start(id);
    let task = await wait(id);
    service.review({ id, reviewId: task.reviewId, decision: 'approve' });
    task = await wait(id);
    const draft = task.current.draft;
    service.review({ id, reviewId: task.reviewId, decision: 'return', target: 'draft', note: '请补充编号' });
    task = await wait(id);
    const expected = [[0], [0, 1], [1, 2]][index].map(i => files[i]);
    const scopes = ['只输出依据', '只输出提纲', '编写本任务正文', '只输出对当前正文', '编写本任务正文', '只输出对当前正文'];
    assert.equal(calls.length, scopes.length);
    for (const [i, call] of calls.splice(0).entries()) {
      assert(call.system.includes(scopes[i]));
      if (i) assert(call.system.includes(task.documentProfile.name));
      assert(call.skill.includes(input.content) && !call.skill.includes('skillUsage'));
      assert.deepEqual(files.filter(item => call.skill.includes(item.content)), expected);
    }
    const used = task.history.filter(item => item.ref);
    assert.equal(used.length, scopes.length);
    for (const item of used) {
      assert.equal(item.skillUsage.revision, skill.revision);
      assert.deepEqual(item.skillUsage.included, expected.map(file => file.path));
    }
    assert.notEqual(task.current.draft, draft);
    for (const output of [draft, task.current.draft]) assert.equal(task.documentQualities[output].skillUsage.revision, skill.revision);
    assert(!fs.readFileSync(path.join(root, 'workspace', 'factory', id, 'task.json'), 'utf-8').includes(input.content));
  }
}
(async()=>{
 for (const origin of ['requirements-spec','software-design','test-design']) {
   const profile=documentProfileFor(origin);
   assert(profile.references.every((item)=>item.url.startsWith('https://')));
   assert(profilePrompt(profile,'draft').includes(profile.sections[0].title));
   assert.equal(profilePrompt(profile,'optional_example'),'');
   const good=inspectDocument(profile,complete(profile),'output-a');
   assert.equal(good.passed,true); assert.equal(good.outputId,'output-a');
   const missing=inspectDocument(profile,'# 普通正文\n存在REQ-001，不能冒充完整文档。','output-b');
   assert.equal(missing.passed,false); assert.equal(missing.checks.filter(item=>item.passed).length,0);
   assert.equal(inspectDocument(profile,'```markdown\n'+complete(profile)+'\n```','code').passed,false);
   assert.equal(inspectDocument(profile,'~~~\n'+complete(profile)+'\n~~~','tilde').passed,false);
   assert.equal(inspectDocument(profile,'<!--\n'+complete(profile)+'\n-->','comment').passed,false);
   const empty=complete(profile).replace('本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。','');
   assert.equal(inspectDocument(profile,empty,'empty').checks[0].passed,false);
   const altered=documentProfileFor(origin); altered.sections[0].title='被修改的副本';
   assert.notEqual(documentProfileFor(origin).sections[0].title,altered.sections[0].title);
 }
 const profile=documentProfileFor('requirements-spec');
 const noIds=complete(profile).replace(/REQ-001|TC-001/g,'自定义编号');
 assert(inspectDocument(profile,noIds,'custom').findings.some(item=>item.id==='requirement-ids' && item.severity==='warning'));
 const setext=complete(profile).replace('## 1. 文档控制','文档控制\n---');
 assert.equal(inspectDocument(profile,setext,'setext').passed,true);
 const emptySetext=setext.replace('本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。','');
 assert.equal(inspectDocument(profile,emptySetext,'empty-setext').checks[0].passed,false);
 assert.equal(inspectDocument(profile,complete(profile).replace('业务背景与系统边界','总体描述'),'alias').passed,true);
 const nested=complete(profile).replace('## 1. 文档控制\n','## 1. 文档控制\n### 修订说明\n');
 assert.equal(inspectDocument(profile,nested,'nested').passed,true);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'文档规范版本验证-'));
 try {
  let draftBody='# 不完整的正文\nREQ-001';
  const service=createFactoryService({app:{getPath:()=>root},aiService:{chat:async({progressLabel,messages})=>{
    if(progressLabel==='编制需求规格说明'){assert(messages[0].content.includes('需求规格说明书规范'));return draftBody;}return '# 中间产物';
  }}});
  const id=service.create({title:'规范基线',brief:'REQ-001 查询库存',templateId:'requirements-spec'});
  async function wait(){for(let n=0;n<120;n++){const task=service.get(id);if(task.status==='waiting')return task;if(task.status==='failed')throw Error(task.error);await delay(10);}throw Error('超时');}
  service.start(id); let task=await wait();
  service.review({id,reviewId:task.reviewId,decision:'approve'});task=await wait();
  const before=task.current.draft;
  assert.equal(task.documentQualities[before].passed,false);
  draftBody=complete(profile);
  service.review({id,reviewId:task.reviewId,decision:'return',target:'draft',note:'补全文档规范章节'});task=await wait();
  assert.equal(task.documentQualities[before].passed,false);
  assert.equal(task.documentQualities[task.current.draft].passed,true);
  assert.equal(task.documentProfile.version,1);
  assert.equal(task.documentProfilePinned,true);
  const saved=JSON.parse(fs.readFileSync(path.join(root,'workspace','factory',id,'task.json'),'utf-8'));
  assert.equal(saved.documentProfile.id,'srs');
  delete saved.documentProfile;
  fs.writeFileSync(path.join(root,'workspace','factory',id,'task.json'),JSON.stringify(saved),'utf-8');
  assert.equal(service.get(id).documentProfilePinned,false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'workspace','factory',id,'task.json'),'utf-8')).documentProfile,undefined);
  await checkDocumentSkills(root);
 } finally {fs.rmSync(root,{recursive:true,force:true});}
 console.log('三类文档规范、章节缺失、空正文、代码/注释伪装、别名层级、编号提醒、规范快照、历史版本隔离及返工复查通过。');
})().catch(error=>{console.error(error);process.exitCode=1;});
