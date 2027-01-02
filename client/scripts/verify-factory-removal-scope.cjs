// 不连接真实仓库，不访问用户数据，不使用系统废纸篓。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createFactoryProjects} = require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements} = require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations} = require('../electron/services/factoryConversations.cjs');
const {createFactoryConversationDeliveries} = require('../electron/services/factoryConversationDeliveries.cjs');
const {createFactoryConversationRemoval} = require('../electron/services/factoryConversationRemoval.cjs');
const {createFactoryDeliverables} = require('../electron/services/factoryDeliverables.cjs');

async function verify(root) {
  const app = {getPath: () => root};
  const file = (...parts) => path.join(root, 'workspace', ...parts);
  const save = (name, item) => {
    fs.mkdirSync(path.dirname(name), {recursive:true});
    fs.writeFileSync(name, JSON.stringify(item), 'utf8');
  };
  const update = (name, patch) => save(name, {...JSON.parse(fs.readFileSync(name,'utf8')), ...patch});
  const taskFile = id => file('factory-requirements',id+'.json');
  const chatFile = id => file('factory-conversations',id+'.json');
  const projects = createFactoryProjects({app});
  const requirements = createFactoryRequirements({app, projects});
  const conversations = createFactoryConversations({app, projects, requirements});
  const deliveries = createFactoryConversationDeliveries({app, projects, conversations});
  let fail = false, opened;
  const shell = {
    async trashItem(folder) {
      assert.equal(path.dirname(folder),file('factory-removal-staging'));
      assert(fs.existsSync(path.join(folder,'删除范围.json')));
      if (fail) throw Error('模拟移至废纸篓失败');
      fs.renameSync(folder,path.join(root,randomUUID()));
    },
    async openPath(folder) { opened = folder; return ''; },
  };
  const removal = createFactoryConversationRemoval({app, projects, requirements, conversations, deliveries, shell});
  const docs = createFactoryDeliverables({app, projects, requirements, conversations, conversationDeliveries:deliveries, shell});
  const input = {title:'中文项目交付',description:'测试交付与复核',workflowId:'generic-backend-delivery',sourceMode:'new'};
  const full = (id, info = removal.preview({id})) => removal.remove({id,mode:'all',expectedUpdatedAt:info.updatedAt,expectedScope:info.scope});
  const independent = requirements.create(input);
  const oversized = conversations.create();
  const large = await projects.sop.prepare(oversized);
  update(chatFile(oversized),{projectId:large.id});
  const big = path.join(large.root,'source','大型文档.bin');
  fs.writeFileSync(big,'','utf8');
  fs.truncateSync(big,64*1024*1024+1);
  await assert.rejects(conversations.checkpoint({id:oversized}),{code:'FACTORY_CHECKPOINT_LIMIT'});
  const result = await removal.remove({id:oversized,mode:'keep'});
  assert(result.workspaceOnly && !fs.existsSync(chatFile(oversized)) && fs.existsSync(big));
  assert.equal((await projects.checkpoints.list('conversation-delivery:'+oversized)).length,0);
  const latest = (await deliveries.get(oversized)).submissions.at(-1);
  assert(latest.workspaceOnly && !latest.checkpoint);
  const source = {kind:'submission', id:oversized, submissionId:latest.id};
  assert.equal((await docs.openFolder({source})).kind,'workspace');
  assert.equal(opened,large.root);
  console.log('通过 大工作区保留原件、档案入口、普通检查点限额及失败后的半成品清理');

  const manyId = conversations.create(), many = await projects.sop.prepare(manyId);
  update(chatFile(manyId),{projectId:many.id});
  for (let index = 0; index < 5001; index++)
    fs.writeFileSync(path.join(many.root, 'source', index + '.txt'), '', 'utf8');
  const limited = await removal.remove({id:manyId,mode:'keep'});
  assert(limited.workspaceOnly && !fs.existsSync(chatFile(manyId)));
  assert.equal(fs.readdirSync(path.join(many.root,'source')).length,5001);
  assert.equal((await projects.checkpoints.list('conversation-delivery:'+manyId)).length,0);
  console.log('通过 超过 5,000 个小文件时保留工作区，清理未完成的快照');

  const task = requirements.create(input);
  const work = await projects.sop.prepare(task);
  update(taskFile(task),{status:'paused',projectId:work.id});
  const chat = conversations.takeover({requirementId:task});
  const point = await requirements.checkpoint({id:task});
  const child = requirements.create(input);
  update(taskFile(child),{parentRequirementId:task,rootRequirementId:task,projectId:work.id,status:'completed'});
  const artifact = file('factory-acceptance',task,'验收图.jpg');
  const document = file('factory-formal',task,'state.json');
  const record = file('factory-repository-deliveries',task+'.json');
  for (const name of [artifact,document,record]) save(name,{id:task});
  const scope = removal.preview({id:chat});
  assert(scope.canDeleteAll,scope.reason);
  assert.deepEqual(new Set(scope.workflows.map(item=>item.id)),new Set([task,child]));
  assert(scope.workflows.find(item=>item.id===task).takeover);
  update(taskFile(child),{updatedAt:'2030-01-01T00:00:00Z'});
  await assert.rejects(full(chat,scope),/重新核对/);
  fail = true;
  await assert.rejects(full(chat),/废纸篓失败/);
  const removed = [taskFile(task),taskFile(child),chatFile(chat),work.root,artifact,document,record,file('factory-checkpoints',point.id)];
  assert(removed.every(name => fs.existsSync(name)));
  fail = false;
  await full(chat);
  assert(removed.every(name => !fs.existsSync(name)));
  assert.deepEqual(requirements.list().map(item=>item.id),[independent]);
  assert(!deliveries.list().some(item=>item.id===chat));
  assert(!projects.list().some(item=>item.id===work.id));
  assert(fs.existsSync(big));
  console.log('通过 接管流程与子流程一并删除、阶段与交付档案清理、独立流程保留、范围变化保护、废纸篓失败回滚');

  const origin = conversations.create();
  const original = await projects.sop.prepare(origin);
  update(chatFile(origin),{projectId:original.id});
  const snapshot = await projects.sop.prepare(randomUUID());
  const linked = requirements.createLinked({...input,sourceMode:'existing',sourceProjectId:snapshot.id},
    {id:origin,title:'来源',requestId:randomUUID()},snapshot.id);
  update(taskFile(linked),{status:'paused'});
  const another = conversations.takeover({requirementId:linked});
  for (const id of [origin,another]) {
    assert.equal(removal.preview({id}).canDeleteAll,false);
    await assert.rejects(full(id),/引用/);
  }
  assert(fs.existsSync(snapshot.root));
  conversations.remove({id:another});
  await full(origin);
  assert(!fs.existsSync(snapshot.root) && !fs.existsSync(taskFile(linked)));
  assert(fs.existsSync(taskFile(independent)));
  console.log('通过 对话转流程的独立源码副本清理、多人引用与接管保护');

  const retainedId = conversations.create(), prior = await projects.sop.prepare(retainedId);
  update(chatFile(retainedId),{projectId:prior.id});
  const copy = await projects.sop.prepare(randomUUID());
  const retainedTask = requirements.createLinked({...input,sourceMode:'existing',sourceProjectId:copy.id},
    {id:retainedId,title:'保留的来源对话',requestId:randomUUID()},copy.id);
  update(taskFile(retainedTask),{status:'paused'});
  const takeover = conversations.takeover({requirementId:retainedTask});
  await removal.remove({id:retainedId,mode:'keep'});
  assert.equal(removal.preview({id:takeover}).canDeleteAll,false);
  await assert.rejects(full(takeover),/引用/);
  assert(fs.existsSync(copy.root) && fs.existsSync(taskFile(retainedTask)));
  console.log('通过 其他对话档案仍引用流程时禁止一并删除');

  if (process.platform !== 'win32') {
    const id = conversations.create(), project = await projects.sop.prepare(id);
    update(chatFile(id),{projectId:project.id});
    fs.symlinkSync(root,path.join(project.root,'source','链接'));
    await assert.rejects(removal.remove({id,mode:'keep'}),/链接/);
    assert(fs.existsSync(chatFile(id)) && fs.existsSync(project.root));
    console.log('通过 无关的检查点错误中止删除');
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(),'删除关联流程-'));
verify(root).catch(error => { console.error(error); process.exitCode=1; })
  .finally(() => fs.rmSync(root,{recursive:true,force:true}));
