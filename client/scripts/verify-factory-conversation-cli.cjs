const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createFactoryConversationCli } = require('../electron/services/factoryConversationCli.cjs');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
const { nativeSandboxCommand, probeNativeSandbox } = require('../electron/services/factoryNativeSandbox.cjs');
(async () => {
 const root = fs.mkdtempSync(path.join(os.tmpdir(), 'CLI对话隔离-'));
 const previous = process.env.CODEX_HOME;
 try {
  const original = path.join(root, '原配置'); fs.mkdirSync(original); process.env.CODEX_HOME = original;
  fs.writeFileSync(path.join(original, 'auth.json'), JSON.stringify({ token: 'fixture-secret-token-123456' }), 'utf8');
  const outside = path.join(root, '禁止写入.txt');
  const fake = path.join(root, 'codex-fixture');
  fs.writeFileSync(fake, '#!' + process.execPath + '\n' + `const fs=require('node:fs');if(process.argv.includes('--version')){console.log('codex fixture 1');process.exit(0)}let input='';process.stdin.on('data',s=>input+=s);process.stdin.on('end',()=>{if(input==='full'){fs.writeFileSync(${JSON.stringify(outside)},'explicit-full-access');console.log(JSON.stringify({type:'thread.started',thread_id:'11111111-1111-4111-8111-111111111111'}));console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'full-access verified'}}));return;}if(input==='hang'){fs.writeFileSync(require('node:path').join(process.env.HOME,'hang-started'),'yes');return setInterval(()=>{},1000);}try{fs.writeFileSync(${JSON.stringify(outside)},'bad');process.exit(9)}catch(e){};if(input==='workspace')fs.writeFileSync('changed.txt','实际改动');console.log(JSON.stringify({type:'thread.started',thread_id:'11111111-1111-4111-8111-111111111111'}));console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:input.startsWith('当前处于只读讨论模式')?JSON.stringify({action:'workspace',task:'保存source/bridge.txt'}):input.startsWith('当前为可写工作区模式')&&!fs.existsSync('source/bridge.txt')?JSON.stringify({action:'ask',questions:[{id:'directory',question:'是否创建缺失的文件夹？'}]}):input.startsWith('当前为可写工作区模式')||input.startsWith('继续执行原任务。')?(fs.writeFileSync('source/bridge.txt','桥接实际写入'),'已保存文件'):'fixture-secret-token-123456 '+(process.argv.includes('resume')?'续接':'新建')}}));});`, { encoding: 'utf8', mode: 0o755 });
  const projects = { codingStatus: async executor => ({ executor, available: true, path: fake, version: 'fixture' }) };
  const lifecycle = new (require('node:events').EventEmitter)(); lifecycle.getPath = () => root;
  const cli = createFactoryConversationCli({ app: lifecycle, projects });
  if (!['darwin','linux'].includes(process.platform)) { assert.throws(() => nativeSandboxCommand({home:root,temporary:root,workspace:root,executable:fake}), /尚未/); console.log('当前系统明确拒绝未支持的隔离执行。'); return; }
  const probe = await probeNativeSandbox(path.join(root,'probe')); assert(probe.available, JSON.stringify(probe));
  assert.equal((await cli.status('unknown')).supported, false);
  const id = '22222222-2222-4222-8222-222222222222';
  const signal = new AbortController().signal;
  const first = await cli.run({ id, prompt:'discussion', signal }); assert(!first.resumed); assert(first.content.includes('[凭据已隐藏]')); assert(!first.content.includes('fixture-secret'));
  const second = await cli.run({ id, prompt:'discussion', sessionId:first.sessionId, signal }); assert(second.resumed); assert(second.content.includes('续接'));
  const workspace = path.join(root,'代码工作区'); fs.mkdirSync(workspace);
  const third = await cli.run({ id, prompt:'workspace', workspace, writable:true, signal }); assert.equal(third.exitCode,0); assert.equal(fs.readFileSync(path.join(workspace,'changed.txt'),'utf8'),'实际改动'); assert(!fs.existsSync(outside));
  await assert.rejects(cli.run({id,prompt:'workspace',workspace,writable:true,permissions:'read',signal:new AbortController().signal}),/只读/);const full=await cli.run({id,prompt:'full',workspace,writable:true,permissions:'full',signal:new AbortController().signal});assert.equal(full.isolation,'full-access');assert.equal(fs.readFileSync(outside,'utf8'),'explicit-full-access','完全访问真实允许本次明确授权的工作区外写入');fs.rmSync(outside);

  const controller = new AbortController(); const pending = cli.run({ id, prompt:'hang', signal:controller.signal }); const marker=path.join(root,'workspace','factory-conversation-cli',id,'home','hang-started');for(let n=0;n<200&&!fs.existsSync(marker);n++)await new Promise(resolve=>setTimeout(resolve,10));assert(fs.existsSync(marker),'已启动真实隔离进程');controller.abort();await assert.rejects(pending,/停止/);
  fs.rmSync(marker);
  const exiting = cli.run({ id, prompt:'hang', signal:new AbortController().signal });
  for(let n=0;n<200&&!fs.existsSync(marker);n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert(fs.existsSync(marker));lifecycle.emit('before-quit');await assert.rejects(exiting,/CLI执行未成功/);
  const app = { getPath: () => root };
  const realProjects = createFactoryProjects({ app, codingExecutable: fake });
  const conversations = createFactoryConversations({ app, projects: realProjects });
  const conversationId = conversations.create({ executor: 'codex' });
  async function waitConversation() { for(let n=0;n<600;n++){const value=conversations.get(conversationId);if(value.status!=='running')return value;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('等待CLI对话超时'); }
  conversations.send({ id: conversationId, text: '保存文件' }); let value = await waitConversation(); assert.equal(value.status,'idle',value.error); assert.equal(value.cliTurns.length,3); assert(value.cliTurns.at(-1).resumed);
  const workspaceId = value.projectId; assert.equal(fs.readFileSync(path.join(value.workspace.root,'source','bridge.txt'),'utf8'),'桥接实际写入');
  conversations.send({ id: conversationId, text: '继续核对' }); value = await waitConversation(); assert.equal(value.status,'idle',value.error); assert.equal(value.projectId,workspaceId); assert(value.cliTurns.slice(-2).every(turn=>turn.resumed));
  assert.equal(value.messages.length,4); assert.equal(createFactoryConversations({app,projects:realProjects}).get(conversationId).cliSessions.workspace,value.cliSessions.workspace);
  assert.equal(JSON.parse(fs.readFileSync(path.join(original,'auth.json'),'utf8')).token,'fixture-secret-token-123456');
  console.log('原生隔离实测通过：宿主写入拒绝、工作区真实写入、独立HOME、认证不回显、原生会话编号续接、进程停止及不支持执行器拦截。CLI使用协议替身。');
 } finally { if(previous===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=previous; fs.rmSync(root,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
