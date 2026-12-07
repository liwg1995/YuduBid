const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 if(!['darwin','linux'].includes(process.platform)){console.log('当前平台不支持原生隔离，CLI队列未验收。');return;}
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'原生CLI队列-')),fake=path.join(root,'codex-fixture'),previous=process.env.CODEX_HOME;let chat,id;
 try{
  process.env.CODEX_HOME=path.join(root,'原配置');fs.mkdirSync(process.env.CODEX_HOME);
  fs.writeFileSync(fake,'#!'+process.execPath+'\n'+String.raw`const fs=require('node:fs'),path=require('node:path');if(process.argv.includes('--version')){console.log('codex fixture');process.exit(0);}let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{const marker='完整对话上下文：\n';const messages=JSON.parse(input.slice(input.indexOf(marker)+marker.length));const text=messages.filter(item=>item.role==='user').at(-1).content;if(text==='CLI_QUEUE_HOLD'){fs.writeFileSync(path.join(process.env.HOME,'queue-ready'),'yes');setInterval(()=>{},1000);return;}console.log(JSON.stringify({type:'thread.started',thread_id:'11111111-1111-4111-8111-111111111111'}));console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({action:'reply',content:'CLI完成 '+text})}}));});`,{encoding:'utf8',mode:0o755});
  const app={getPath:()=>root},projects=createFactoryProjects({app,codingExecutable:fake});chat=createFactoryConversations({app,projects});id=chat.create({executor:'codex'});
  async function until(check,label){for(let n=0;n<600;n++){if(check())return;await delay(10);}throw Error('CLI队列等待超时 '+label);}
  const ready=path.join(root,'workspace/factory-conversation-cli',id,'home/queue-ready');
  chat.send({id,text:'CLI_QUEUE_HOLD'});await until(()=>fs.existsSync(ready),'原生进程启动');chat.send({id,text:'CLI_QUEUE_FIRST',mode:'queue'});chat.send({id,text:'CLI_QUEUE_SECOND',mode:'queue'});const generation=chat.get(id).activeMessageId;chat.send({id,text:'CLI_QUEUE_STEER',mode:'steer',expectedMessageId:generation});await until(()=>chat.get(id).status==='idle'&&chat.get(id).messages.length===7,'原生转向并排空');let value=chat.get(id);assert.deepEqual(value.messages.filter(item=>item.role==='user').map(item=>item.content),['CLI_QUEUE_HOLD','CLI_QUEUE_STEER','CLI_QUEUE_FIRST','CLI_QUEUE_SECOND']);assert.equal(value.messages[0].status,'stopped');assert.equal(value.cliTurns.length,3);assert(value.cliTurns.slice(1).every(item=>item.resumed));
  fs.rmSync(ready);chat.send({id,text:'CLI_QUEUE_HOLD'});await until(()=>fs.existsSync(ready),'第二次原生进程');chat.send({id,text:'CLI_QUEUE_PAUSED',mode:'queue'});chat.stop({id});await until(()=>chat.get(id).status==='stopped','原生停止');assert(chat.get(id).queuePaused);assert(!chat.get(id).messages.some(item=>item.content==='CLI_QUEUE_PAUSED'));chat.queueAction({id,action:'resume'});await until(()=>chat.get(id).status==='idle','原生继续');assert(chat.get(id).messages.some(item=>item.content==='CLI完成 CLI_QUEUE_PAUSED'));
  console.log('CLI队列通过：真实隔离子进程停止后优先转向、FIFO排空、原生会话续接、手动停止暂停与继续。使用CLI协议替身，不代表真实模型服务验收。');
 }finally{
  if(chat&&chat.get(id).status==='running'){chat.stop({id});for(let n=0;n<200&&chat.get(id).status==='running';n++)await delay(10);}
  if(previous===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=previous;fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
