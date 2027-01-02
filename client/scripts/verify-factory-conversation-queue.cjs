const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs'),{createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'对话排队转向-')),app={getPath:()=>root};const waiting=new Map(),seen=[];let live=0,maxLive=0,late;
 const aiService={chat:async({messages,signal})=>{
  // 本脚本的单行指令后会附加引用及运行资料。保留完整消息供执行状态断言使用。
  const text=messages.filter(item=>item.role==='user').at(-1).content.split('\n',1)[0];seen.push({text,messages});live++;maxLive=Math.max(maxLive,live);
  try{
   if(text.startsWith('FAIL'))throw Error('回归模拟失败');
   if(text.startsWith('HOLD'))return await new Promise((resolve,reject)=>{waiting.set(text,()=>resolve(JSON.stringify({action:'reply',content:'完成 '+text})));if(signal.aborted)reject(Error('停止'));else signal.addEventListener('abort',()=>reject(Error('停止')),{once:true});});
   if(text==='IGNORE_ABORT')return await new Promise(resolve=>{late=()=>resolve(JSON.stringify({action:'reply',content:'迟到回复不得落盘'}));});
   return JSON.stringify({action:'reply',content:'完成 '+text});
  }finally{live--;}
 }};
 const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects}),chat=createFactoryConversations({app,projects,requirements});
 async function until(check,label){for(let n=0;n<300;n++){if(check())return;await delay(10);}throw Error('等待超时：'+label);}
 const input=(id,text,extra={})=>({id,text,requestId:randomUUID(),...extra});
 const queue=(id,text)=>chat.send(input(id,text,{mode:'queue'}));
 try{
  const id=chat.create(),initial=input(id,'HOLD_FIFO');const first=chat.send(initial);assert.equal(chat.send(initial).id,first.id);assert.throws(()=>chat.send({...initial,text:'不同内容'}),/不同内容/);
  await until(()=>waiting.has('HOLD_FIFO'),'开始');
  const one=queue(id,'排队一'),two=queue(id,'排队二'),three=queue(id,'排队三');assert.equal(chat.get(id).queue.length,3);assert.equal(chat.get(id).messages.length,1);
  let item=chat.get(id).queue.find(item=>item.id===two.id);chat.queueAction({id,action:'edit',itemId:two.id,expectedRevision:item.revision,text:'修改后的第二条'});assert.throws(()=>chat.queueAction({id,action:'cancel',itemId:two.id,expectedRevision:1}),/已变化/);
  chat.queueAction({id,action:'cancel',itemId:three.id,expectedRevision:1});waiting.get('HOLD_FIFO')();await until(()=>chat.get(id).messages.length===6&&chat.get(id).status==='idle','FIFO排空');
  assert.deepEqual(chat.get(id).messages.filter(item=>item.role==='user').map(item=>item.content),['HOLD_FIFO','排队一','修改后的第二条']);assert(!seen.some(item=>item.text==='排队三'));assert.equal(maxLive,1);
  const held=chat.create();chat.send(input(held,'HOLD_STOP'));await until(()=>waiting.has('HOLD_STOP'),'停止前');const heldItem=queue(held,'停止后待发');chat.stop({id:held});await until(()=>chat.get(held).status==='stopped','停止');assert(chat.get(held).queuePaused);assert(!seen.some(item=>item.text==='停止后待发'));chat.queueAction({id:held,action:'resume'});await until(()=>chat.get(held).status==='idle','手动继续');assert(chat.get(held).messages.some(item=>item.id===heldItem.id));
  chat.send(input(held,'HOLD_FRESH'));await until(()=>waiting.has('HOLD_FRESH'),'新一轮');queue(held,'新一轮自动发送');waiting.get('HOLD_FRESH')();await until(()=>chat.get(held).status==='idle','新一轮队列');assert(seen.some(item=>item.text==='新一轮自动发送'));
  const failed=chat.create();chat.send(input(failed,'HOLD_FAIL'));await until(()=>waiting.has('HOLD_FAIL'),'失败前');queue(failed,'FAIL_NEXT');queue(failed,'失败后不能自动发送');waiting.get('HOLD_FAIL')();await until(()=>chat.get(failed).status==='failed','失败');assert(chat.get(failed).queuePaused);assert(!seen.some(item=>item.text==='失败后不能自动发送'));
  const steer=chat.create();chat.send(input(steer,'HOLD_STEER'));await until(()=>waiting.has('HOLD_STEER'),'转向前');queue(steer,'原队列后续');const turn=chat.get(steer).activeMessageId;
  assert.throws(()=>chat.send(input(steer,'过期转向',{mode:'steer',expectedMessageId:randomUUID()})),/已变化/);
  const redirected=input(steer,'优先转向',{mode:'steer',expectedMessageId:turn});chat.send(redirected);assert.throws(()=>chat.send(input(steer,'第二个转向',{mode:'steer',expectedMessageId:turn})),/已有待处理/);assert.equal(chat.send(redirected).id,redirected.requestId);
  await until(()=>chat.get(steer).status==='idle'&&chat.get(steer).messages.length===5,'转向后排空');const turns=chat.get(steer).messages.filter(item=>item.role==='user');assert.deepEqual(turns.map(item=>item.content),['HOLD_STEER','优先转向','原队列后续']);assert.equal(turns[0].status,'stopped');assert.equal(turns[1].trigger,'steer');assert(seen.find(item=>item.text==='优先转向').messages.some(item=>item.content.includes('本轮执行状态：stopped')));
  const picked=chat.create();chat.send(input(picked,'HOLD_PICK'));await until(()=>waiting.has('HOLD_PICK'),'指定排队');queue(picked,'保持顺序一');const pick=queue(picked,'提升的队列消息');chat.queueAction({id:picked,action:'steer',itemId:pick.id,expectedRevision:1,expectedMessageId:chat.get(picked).activeMessageId});await until(()=>chat.get(picked).messages.length===5&&chat.get(picked).status==='idle','指定转向');assert.deepEqual(chat.get(picked).messages.filter(item=>item.role==='user').map(item=>item.content),['HOLD_PICK','提升的队列消息','保持顺序一']);
  const capped=chat.create();chat.send(input(capped,'HOLD_CAP'));await until(()=>waiting.has('HOLD_CAP'),'队列上限');for(let n=0;n<10;n++)queue(capped,'队列 '+n);assert.throws(()=>queue(capped,'超限'),/最多排队10/);chat.stop({id:capped});await until(()=>chat.get(capped).status==='stopped','上限停止');
  const snapshot=chat.create();chat.send(input(snapshot,'HOLD_SNAPSHOT'));await until(()=>waiting.has('HOLD_SNAPSHOT'),'快照');const base=requirements.roleLibrary.list().find(item=>item.kind==='text'),role=requirements.roleLibrary.save({...base,id:undefined,builtin:undefined,name:'队列快照角色',executor:'model',skillIds:[],mcpToolRefs:[]}),ref=chat.referenceCatalog().find(item=>item.id===role.id);const frozen=chat.send(input(snapshot,'引用冻结',{mode:'queue',references:[ref]}));const prompt=chat.get(snapshot).queue.find(item=>item.id===frozen.id).references[0].data.prompt;requirements.roleLibrary.save({...role,prompt:'改版后不应进入已排队消息',expectedRevision:role.revision});waiting.get('HOLD_SNAPSHOT')();await until(()=>chat.get(snapshot).messages.length===4,'冻结完成');assert.equal(chat.get(snapshot).messages.find(item=>item.id===frozen.id).references[0].data.prompt,prompt);
  const restart=chat.create();chat.send(input(restart,'HOLD_RESTART'));await until(()=>waiting.has('HOLD_RESTART'),'重启前');queue(restart,'重启后待确认');chat.stop({id:restart});await until(()=>chat.get(restart).status==='stopped','重启停止');const file=path.join(root,'workspace/factory-conversations',restart+'.json'),stored=JSON.parse(fs.readFileSync(file,'utf8'));stored.status='running';stored.queuePaused=false;stored.messages.at(-1).status='running';fs.writeFileSync(file,JSON.stringify(stored),'utf8');const restored=createFactoryConversations({app,projects,requirements});assert.equal(restored.get(restart).status,'interrupted');assert(restored.get(restart).queuePaused);await delay(20);assert(!seen.some(item=>item.text==='重启后待确认'));restored.queueAction({id:restart,action:'resume'});await until(()=>restored.get(restart).status==='idle','重启手动恢复');
  const ignored=chat.create();chat.send(input(ignored,'IGNORE_ABORT'));await until(()=>Boolean(late),'不响应停止');const target=chat.get(ignored).activeMessageId;chat.send(input(ignored,'忽略取消后的新指令',{mode:'steer',expectedMessageId:target}));await until(()=>chat.get(ignored).status==='idle','忽略取消转向');late();await delay(20);assert(!chat.get(ignored).messages.some(item=>item.content==='迟到回复不得落盘'));
  console.log('队列通过：FIFO、编辑版本冲突、取消、请求幂等、队列上限、停止/失败暂停、手动恢复、过期/重复转向、指定消息优先、旧结果不可覆盖、引用冻结、重启不自动重放与会话隔离。');
 }finally{for(const item of chat.list())if(item.status==='running')chat.stop({id:item.id});await delay(30);fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
