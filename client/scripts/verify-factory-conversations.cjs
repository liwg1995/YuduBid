const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
(async () => {
 const root = fs.mkdtempSync(path.join(os.tmpdir(), '个人开发对话-'));
 let pause = false, routineRequested=false;
 const aiService = { chat: async ({ messages, signal }) => {
   if (pause) { await new Promise((resolve, reject) => { if (signal.aborted) reject(Error('已停止')); else signal.addEventListener('abort', () => reject(Error('已停止')), { once: true }); }); }
   if (messages[0].content.includes('你是个人软件工程工作台')) {
     if(messages.at(-1).content.startsWith('排查失败测试')&&!routineRequested){
       routineRequested=true;
       return JSON.stringify({action:'ask',mode:'workspace',task:'排查失败测试',questions:[{id:'retry',question:'是否重新运行失败的测试？'}]});
     }
     return JSON.stringify(messages.at(-1).content.startsWith('只讨论') ? { action: 'reply', content: '建议先明确加法接口。' } : { action: 'workspace', content: '我会先核对当前文件，再保存所需内容；完成后说明验证情况。', task: '保存source/note.txt，内容为已实现。' });
   }
   assert(service.get(service.list()[0].id).messages.at(-1).executionIntro?.includes('先核对当前文件'),'文件操作前已持久化工作说明');
   const actions = messages.filter(item => item.role === 'assistant').map(item => JSON.parse(item.content));
   if (!actions.length) return JSON.stringify({ action: 'read', path: 'source/note.txt' });
   if (!actions.some(item => item.action === 'write')) return JSON.stringify({ action: 'write', path: 'source/note.txt', content: '已实现', expectedHash: JSON.parse(messages.at(-1).content).toolResult.hash || null });
   return JSON.stringify({ action: 'finish', summary: '已保存source/note.txt；未运行测试。' });
 } };
 const app = { getPath: () => root }; const projects = createFactoryProjects({ app, aiService });
 const service = createFactoryConversations({ app, projects });
 const progress=[];const unsubscribe=service.subscribe(event=>{if(event.workspaceDelta)progress.push(JSON.parse(JSON.stringify(event.workspace)));});
 async function wait(id) { for (let n = 0; n < 200; n++) { const value = service.get(id); if (value.status !== 'running') return value; await delay(10); } throw Error('等待超时'); }
 try {
   const id = service.create(); service.draft({ id, text: '保留草稿' });
   assert.equal(createFactoryConversations({ app, projects }).get(id).draft, '保留草稿');
   const linked = [
     ...['attention', 'changed', 'local'].map(category => ({ status: 'completed', repository: { category } })),
     {status:'pausing'}, {status:'stopping'}, {status:'needs-input'},
   ].map((task, index) => ({...task, id: 'flow-' + index, title: '关联任务 ' + index, originConversation: {id}}));
   const withTasks = createFactoryConversations({ app, projects, requirements: { list: () => linked } });
   assert.equal(withTasks.get(id).requirements[1].repository.category, 'changed', '关联流程应带回交付状态');
   const counts = withTasks.list()[0].linkedTasks;
   assert.equal(counts.attention, 3, '交付异常、远程变化和待补充信息都应计入需处理');
   assert.equal(counts.running, 2, '正在暂停与正在停止仍属于执行中');
   service.send({ id, text: '只讨论，不改代码' }); let value = await wait(id);
   assert.equal(value.status, 'idle', value.error); assert(!value.workspace); assert.equal(value.messages.length, 2);
   service.send({ id, text: '排查失败测试' }); assert.throws(() => service.send({ id, text: '重复发送' }), /当前回复/);
   value = await wait(id); assert.equal(value.status, 'idle', value.error); assert(routineRequested&&!value.pendingQuestion);const projectId = value.workspace.id;assert(value.messages.at(-1).executionIntro?.includes('先核对当前文件'));assert(createFactoryConversations({app,projects}).get(id).messages.at(-1).executionIntro?.includes('先核对当前文件'),'重启后保留工作说明');
   assert.equal(fs.readFileSync(path.join(value.workspace.root, 'source/note.txt'), 'utf8'), '已实现');
   service.send({ id, text: '继续修改' }); value = await wait(id); assert.equal(value.workspace.id, projectId); assert.equal(value.status, 'idle', value.error);
   assert(value.workspace.runs[0].events.some(event=>event.action==='read'&&event.phase==='started'));assert(value.workspace.runs[0].events.some(event=>event.action==='write'&&event.phase==='completed'&&event.success));assert(progress.some(project=>project.runs.some(run=>run.events?.some(event=>event.action==='write'&&event.phase==='started'))),'实际文件操作开始时推送进度');
   assert(progress.every(project=>project.runs.length===1&&project.runs[0].events.length<=60),'进度只推送本次更新与最近操作');
   assert(progress.some(project=>project.runs[0].id===value.workspace.runs[1].id),'后续运行可获得进度推送');
   assert.equal(value.messages.length, 6); assert.equal(value.workspace.runs.length, 2);
   pause = true; service.send({ id, text: '等待停止' }); assert.throws(()=>service.remove({id}),/先停止/); service.stop({ id }); value = await wait(id); assert.equal(value.status, 'stopped'); assert.equal(value.messages.length, 7);
   assert.throws(() => service.get('../非法'), /编号/); assert.equal(service.list().length, 1);service.remove({id});assert.equal(service.list().length,0);assert(!fs.existsSync(path.join(root,'workspace/factory-conversations',id+'.json')));assert.throws(()=>service.get(id),/已删除/);assert.throws(()=>service.draft({id,text:'不能复活'}),/已删除/);assert(fs.existsSync(path.join(value.workspace.root,'source/note.txt')));assert.equal(createFactoryConversations({app,projects}).list().length,0);
   console.log('对话草稿落盘、普通讨论按需工作区、真实文件写入、连续轮次复用、重复发送拦截、停止与重启读取通过。');
 } finally { unsubscribe();fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
