const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
(async()=>{
 if(process.platform==='win32'){console.log('Docker SOP协议替身进程验证需在macOS/Linux运行。');return;}
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'Docker需求交付-'));
 const keys=['PATH','CODEX_HOME','DOCKER_HOST','DOCKER_CONTEXT','FACTORY_DOCKER_FIXTURE_ROOT','FACTORY_DOCKER_MCP_CLIENT'];const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 try{
  const bin=path.join(root,'bin');fs.mkdirSync(bin);fs.writeFileSync(path.join(bin,'docker'),'#!'+process.execPath+'\n'+fs.readFileSync(path.join(__dirname,'fixtures/factory-docker-fixture.cjs'),'utf8'),{encoding:'utf8',mode:0o755});
  process.env.PATH=bin+path.delimiter+previous.PATH;process.env.CODEX_HOME=path.join(root,'认证');fs.mkdirSync(process.env.CODEX_HOME);fs.writeFileSync(path.join(process.env.CODEX_HOME,'auth.json'),JSON.stringify({token:'fixture-sop-credential-123456'}),'utf8');delete process.env.DOCKER_HOST;delete process.env.DOCKER_CONTEXT;process.env.FACTORY_DOCKER_FIXTURE_ROOT=root;
  const app={getPath:()=>path.join(root,'应用数据')};const projects=createFactoryProjects({app,aiService:{chat:async({messages})=>JSON.stringify(require('./factory-sop-model-fixture.cjs').factorySopModelReply(messages))}});const requirements=createFactoryRequirements({app,projects});
  process.env.FACTORY_DOCKER_MCP_CLIENT=path.join(__dirname,'../electron/services/factoryMcpClient.cjs');
  const toolScript=path.join(root,'tool.cjs');fs.writeFileSync(toolScript,`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'lookup',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]}:{content:[{type:'text',text:'工具规范'}]};console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));});`,'utf8');
  const asset=projects.roleAssets.mcpSave({name:'Docker工具',description:'',transport:'stdio',command:process.execPath,args:[toolScript],timeoutMs:5000});await projects.roleAssets.mcpTest({id:asset.id,expectedRevision:1});
  const sopId=requirements.sopTemplates.copy({id:'generic-backend-delivery'}),record=requirements.sopTemplates.get(sopId);const role=record.draft.roles.find(role=>role.id===record.draft.workflow.nodes.find(node=>node.id==='implement').agentId);Object.assign(role,projects.roleAssets.capture({mcpToolRefs:[{serverId:asset.id,toolNames:['lookup']}]}));const draft=requirements.sopTemplates.save({id:sopId,expectedRevision:record.revision,draft:record.draft});requirements.sopTemplates.publish({id:sopId,expectedRevision:draft.revision});
  const create=(description,workflowId='generic-backend-delivery')=>requirements.create({title:description,description,workflowId,sourceMode:'new',executor:'codex',runtime:'docker',dockerImage:'local/fixture:1'});
  const wait=async(id, predicate=value=>value.status!=='running')=>{for(let n=0;n<1800;n++){const value=requirements.get(id);if(predicate(value))return value;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('等待SOP超时');};
  assert.throws(()=>requirements.create({title:'无效',description:'无效',workflowId:'generic-backend-delivery',sourceMode:'new',executor:'model',runtime:'docker'}),/不支持/);
  const id=await create('实现加法',sopId);assert(!requirements.get(id).workspace);requirements.start({id});let value=await wait(id);assert.equal(value.status,'waiting',value.error);assert.equal(value.runtime,'docker');assert(fs.existsSync(path.join(root,'mcp-used')),'容器协议链实际调用角色MCP');
  assert.equal(value.workspace.runs.filter(run=>run.isolation==='docker').length,1);assert.equal(value.attempts.find(item=>item.nodeId==='implement').runId,value.workspace.runs.find(run=>run.isolation==='docker').id);assert(value.workspace.runs.some(run=>run.script==='test'&&run.exitCode===0));assert(value.workspace.runs.filter(run=>run.review).every(run=>run.executor==='model'));
  assert.deepEqual(value.artifacts.map(item=>item.nodeId),['clarify','design','implement','review','test']);
  await requirements.review({id,decision:'return',note:'重新核对'});value=await wait(id);assert.equal(value.status,'waiting',value.error);assert.equal(value.attempts.filter(item=>item.nodeId==='clarify').length,1);
  await requirements.review({id,decision:'approve'});value=await wait(id);assert.equal(value.status,'completed',value.error);assert.equal(value.artifacts.at(-1).path,'delivery.md');
  const failed=await create('force-test-failure');requirements.start({id:failed});value=await wait(failed);assert.equal(value.status,'failed');assert.equal(value.nodes[value.cursor].id,'test');assert(value.workspace.runs.some(run=>run.script==='test'&&run.exitCode!==0));
  const product=await create('产品方案','generic-product-delivery');requirements.start({id:product});value=await wait(product);assert.equal(value.status,'waiting',value.error);assert(!value.attempts.some(item=>item.nodeId==='test'));requirements.stop({id:product});
  const held=await create('hold-stage',sopId);requirements.start({id:held});await wait(held,value=>Boolean(value.workspace&&fs.existsSync(path.join(root,'sop-held'))));requirements.stop({id:held});value=await wait(held,value=>value.workspace?.runs.at(-1)?.status==='stopped');assert.equal(value.status,'stopped');assert.deepEqual(fs.readdirSync(path.join(app.getPath(),'workspace/factory-cli-runtime')),[],'停止后清理角色MCP配置');
  console.log('Docker SOP契约通过：仅开发节点使用容器CLI、其他阶段使用文本模型、真实npm成功及失败退出码、复核返工与交付、停止清理。Docker/Codex为协议替身，文件和npm执行为真实操作。');
 }finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
