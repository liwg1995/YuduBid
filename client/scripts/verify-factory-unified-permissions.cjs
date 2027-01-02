const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createFullAccessTools}=require('../electron/services/factoryFullAccessTools.cjs');
const {conversationArgs}=require('../electron/services/factoryConversationAdapters.cjs');
const {executorArgs}=require('../electron/services/factoryCodingExecutors.cjs');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
(async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'统一权限-')),root=path.join(base,'workspace');fs.mkdirSync(root);
  try {
    const controller=new AbortController(),written=[];
    const tools=createFullAccessTools({root,signal:controller.signal,onWrite:file=>written.push(file)}),outside=path.join(base,'外部文档.md');
    tools.write({path:outside,content:'已授权的外部文档',expectedHash:null});assert.equal(tools.read(outside).content,'已授权的外部文档');
    assert.throws(()=>tools.write({path:outside,content:'错误覆盖',expectedHash:'stale'}),/变化/);
    tools.write({path:outside,content:'更新',expectedHash:tools.read(outside).hash});assert(written.includes(outside));
    const executable=JSON.stringify(process.execPath),command=executable+' -e '+JSON.stringify("require('node:fs').writeFileSync("+JSON.stringify(path.join(base,'命令产物.txt'))+",'实际产物')");
    const receipt=await tools.command({command});assert.equal(receipt.status,'passed');assert.equal(fs.readFileSync(path.join(base,'命令产物.txt'),'utf8'),'实际产物');
    const isolated=createFullAccessTools({root,signal:controller.signal,sandbox:{home:path.join(base,'home'),temporary:path.join(base,'tmp')}});
    for(const command of ['pkill -0 -f unavailable_test_name','echo test; /usr/bin/killall -0 unavailable_test_name']){
      await assert.rejects(isolated.command({command}),/不能按名称批量停止进程/);
    }
    const stopped=new AbortController(),stopping=createFullAccessTools({root,signal:stopped.signal,onWrite:()=>{}});
    const pending=stopping.command({command:executable+' -e '+JSON.stringify('setInterval(()=>{},1000)')});setTimeout(()=>stopped.abort(),100);assert.match((await pending).error,/停止/);
    for(const executor of ['claude','gemini','qwen','opencode']){
      const args=conversationArgs(executor,{writable:true,permissions:'full'});
      assert(args.includes(executor==='claude'?'bypassPermissions':executor==='opencode'?'--auto':'yolo'));
      const dev=executorArgs(executor,{permissions:'full'});assert(dev.includes(executor==='claude'?'bypassPermissions':executor==='opencode'?'--auto':'yolo'));
      assert(!conversationArgs(executor,{writable:false,permissions:'full'}).includes('yolo'));
    }
    assert(executorArgs('codex',{permissions:'full'}).includes('danger-full-access'));
    assert(executorArgs('codex',{permissions:'full',review:true}).includes('read-only'));
    let attempts=0,invoked=false;
    await runFactoryModelCoding({aiService:{chat:async({messages})=>{if(!attempts++)return JSON.stringify({action:'command',command:'ignored'});assert.match(messages.at(-1).content,/不支持/);return JSON.stringify({action:'finish',summary:'工作区拒绝任意命令'});}},tools:{command:()=>{invoked=true;}},signal:controller.signal,onStep:()=>{},request:'测试'});assert(!invoked);
    const app={getPath:()=>path.join(base,'app')};let step=0;
    const projects=createFactoryProjects({app,aiService:{chat:async()=>JSON.stringify(step++===0?{action:'command',command}:{action:'finish',summary:'命令已完成'})}});
    const project=await projects.sop.prepare(require('node:crypto').randomUUID());
    assert.throws(()=>projects.sop.startCoding({id:project.id,request:'拒绝写入',permissions:'read',executor:'model'}),/只读/);
    fs.rmSync(path.join(base,'命令产物.txt'));
    const id=projects.sop.startCoding({id:project.id,request:'明确授权的完全访问命令',permissions:'full',executor:'model'});
    const run=await projects.sop.waitRun(project.id,id);assert.equal(run.status,'passed',run.error);assert(fs.existsSync(path.join(base,'命令产物.txt')));assert(run.events.some(event=>event.action==='command'&&event.success));
    console.log('统一权限通过：API模型实际执行外部文件及命令、hash冲突保护、命令停止、工作区拒绝任意命令、只读拒绝写入、四种CLI参数、评审限制、实际项目执行记录。');
  } finally {fs.rmSync(base,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
