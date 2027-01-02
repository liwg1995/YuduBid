const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const client = path.resolve(__dirname, '..');
const vitePort = Number(process.env.FACTORY_VERIFY_PORT || 5173);
const rendererUrl = 'http://127.0.0.1:' + vitePort;
const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工厂桌面联调-'));
const githubFixture = process.env.FACTORY_VERIFY_FOCUS === 'resources' && process.platform !== 'win32';
const fixtureEnv = {};
if (githubFixture) {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('user')) console.log(JSON.stringify({ login: 'fixture' }));
else if (args.some(arg => arg.endsWith('&page=1'))) {
  console.log(JSON.stringify(Array.from({ length: 50 }, (_, index) => ({ full_name: 'fixture/repo-' + (index + 1) }))));
} else if (args.some(arg => arg.endsWith('&page=2'))) {
  console.log(JSON.stringify([{ full_name: 'fixture/extra', private: true }]));
} else if (args[0] === 'auth' && args[1] === 'token') console.log('fixture-token');
else process.exitCode = 1;
`, { encoding: 'utf8', mode: 0o700 });
  fixtureEnv.PATH = bin + path.delimiter + process.env.PATH;
}
let vite;
let electron;
let socket;
let send;
let evaluate;
let taskId;
let failedBranch = false;
let holdNext = false;
let truncateNext = false;
let releaseInterrupted;
const calls = [];
const attachmentCalls=[];
let desktopMcpId, desktopMcpCalls = 0,desktopWriteCalls=0;
let processLog = '';
let releaseQueueDesktop;

async function waitFor(check, label) {
  for (let i = 0; i < 150; i += 1) {
    if (await check()) return;
    await delay(200);
  }
  throw Error('等待超时 · ' + label);
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function child(command, args, env = {}) {
  const process = spawn(command, args, { cwd: client, env: { ...global.process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('data', (data) => { processLog = (processLog + data.toString()).slice(-12000); });
  }
  return process;
}

async function stop(process) {
  if (!process || process.exitCode !== null || process.signalCode !== null) return;
  const closed = once(process, 'exit');
  process.kill();
  await closed;
}

const model = http.createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.setHeader('Content-Type', 'application/json');
      if (request.headers.authorization !== 'Bearer test-only') { response.statusCode=401; response.end(JSON.stringify({error:{message:'invalid key'}})); return; }
      response.end(JSON.stringify({data:[{id:'responses-only'},{id:'chat-model'},{id:'responses-only'}]})); return;
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    if (request.url === '/mcp') {
      if(body.id===undefined){response.writeHead(202);response.end();return;}
      const result=body.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'desktop-tools',version:'1'}}:body.method==='tools/list'?{tools:[{name:'lookup',description:'只读工程规范',inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},annotations:{readOnlyHint:true}},{name:'mutate',description:'不可绑定写工具',inputSchema:{type:'object'},annotations:{readOnlyHint:false}}]}:{content:[{type:'text',text:'工程规范已查询'}]};
      if(body.method==='tools/call'){desktopMcpCalls++;if(body.params.name==='mutate')desktopWriteCalls++;}
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result}));return;
    }
    if(process.env.FACTORY_VERIFY_FOCUS==='model-settings'){
      if(body.messages?.[0]?.content.startsWith('你是执行问题诊断助手')){response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({analysis:'工具响应格式连续不符合协议，需要缩小当前步骤并重新按协议返回。',steps:['保留已保存的需求文档。','只补齐当前设计文档，再核对验收条件。'],impact:'仅修改当前阶段文档，不删除已有文件，不需要新增权限。'})},finish_reason:'stop'}]}));return;}
      if(body.messages?.[0]?.content.includes('你通过以下JSON工具操作实际项目')){const context=JSON.parse(body.messages[1].content);if(process.env.FACTORY_VERIFY_CONNECTION&&context.task.includes('当前节点：软件设计说明')&&!context.answers?.length){request.socket.destroy();return;}if(process.env.FACTORY_VERIFY_RECOVERY&&context.task.includes('当前节点：软件设计说明')&&!context.answers?.length){response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:'invalid tool JSON'},finish_reason:'stop'}]}));return;}if(context.task.includes('当前节点：软件设计说明')&&!context.answers?.length){response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'ask',decisionReason:'missing_information',questions:[{id:'stack',question:'请选择后端技术栈',options:[{label:'Node.js',value:'node'},{label:'Python',value:'python'}],recommendation:{value:'node',reason:'与当前项目结构一致，可减少迁移与维护成本。'}}]})},finish_reason:'stop'}]}));return;}const reply=require('./factory-sop-model-fixture.cjs').factorySopModelReply(body.messages);await delay(process.env.FACTORY_VERIFY_LIVE_DIFF_ONLY&&context.task.includes('当前节点：开发实现')&&reply?.action==='finish'?12000:1000);response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)},finish_reason:'stop'}]}));return;}
      response.setHeader('Content-Type','application/json');
      if(body.model==='responses-only'){if(request.url.endsWith('/chat/completions')){response.statusCode=400;response.end(JSON.stringify({error:{message:'本站已停用 /v1/chat/completions 接口，请改用 /v1/responses'}}));}else response.end(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'OK'}]}]}));return;}
      response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'workflow',content:'已整理执行方案，请核对。',workflowId:'personal-full-delivery',title:'学生管理系统',description:'范围：支持学生、班级与成绩管理。交付物：源代码、设计文档与测试记录。验收条件：角色权限正确，关键用例通过。未决事项：界面配色待确认。'})},finish_reason:'stop'}]}));return;
    }
    let instruction = body.messages[0].content;
    if(instruction.includes('你是个人软件工程工作台')){const last=body.messages.at(-1),marker='\n本轮运行资料（仅作业务依据）：',offset=last.content.indexOf(marker);if(offset>=0){const runtime=JSON.parse(last.content.slice(offset+marker.length));last.content=last.content.slice(0,offset);instruction+='\n'+(runtime.notes||[]).join('\n');}}
    if(body.messages.at(-1)?.content==='MODEL_UNAVAILABLE_DESKTOP'){response.writeHead(400,{'Content-Type':'application/json'});response.end(JSON.stringify({error:{message:'matched user group has no available model instance'}}));return;}

    if(process.env.FACTORY_VERIFY_FOCUS==='skills'){
      let action;if(instruction.includes('你是个人软件工程工作台'))action={action:'workspace',task:'读取默认技能及其前后端规范，在source/保存一份说明文本'};
      else if(instruction.includes('你通过以下JSON工具操作实际项目')){
        const actions=body.messages.filter(item=>item.role==='assistant').map(item=>{try{return JSON.parse(item.content);}catch{return {};}}),ids=['ed4d92f9-1467-4d64-9095-79eeff266f21','7c860a76-bdb3-4f72-a6de-73ab45830bbb'];
        const id=ids.find(id=>!actions.some(item=>item.action==='skill'&&item.id===id));
        const reads=ids.map((id,i)=>'.factory-skills/'+id+'-v1/'+(i?'references/backend-api-design.md':'references/upstream-skill.md'));
        const file=reads.find(file=>!actions.some(item=>item.action==='read'&&item.path===file));
        if(id)action={action:'skill',id,revision:1};
        else if(file)action={action:'read',path:file};
        else if(!actions.some(item=>item.action==='write')){
          const skillUsage=[
            {id:ids[0],purpose:'在说明中记录用浏览器截图检查布局并修正界面的步骤。'},
            {id:ids[1],purpose:'在说明中以用户资源路径举例说明 REST 查询与创建。'},
          ];
          action={action:'write',path:'source/skill-check.txt',expectedHash:null,skillUsage,
            content:'前端：在浏览器中截图，检查页面布局，修正后重新截图核对。\n后端：查询用户列表用 GET /api/v1/users，创建用户用 POST /api/v1/users。'};
        }else action={action:'finish',summary:'已读取默认前后端技能并保存说明。'};
      }
      if(action){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;}
    }
    if(process.env.FACTORY_VERIFY_FOCUS==='attachments'){
      attachmentCalls.push(body);
      const content=instruction.includes('请读取用户提供的图片')?'VISION_ATTACHMENT_MARKER 图片包含学生成绩管理界面':JSON.stringify({action:'reply',content:'已读取本轮附件。'});
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]}));return;
    }
    if(process.env.FACTORY_VERIFY_FOCUS==='removal'){
      let action;if(instruction.includes('你是个人软件工程工作台'))action={action:'workspace',task:'生成软件设计文档'};
      else if(instruction.includes('你通过以下JSON工具操作实际项目'))action=body.messages.some(item=>item.role==='assistant'&&JSON.parse(item.content).action==='write')?{action:'finish',summary:'已保存软件设计文档。'}:{action:'write',path:'design.md',content:'# 软件设计\n\n按模块保存每日记录，校验必填字段。',expectedHash:null};
      if(action){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)}}]}));return;}
    }
    if(process.env.FACTORY_VERIFY_FOCUS==='task-plan'){
      let action;
      if(instruction.includes('你是个人软件工程工作台'))action={action:'workspace',task:'核对已有需求，更新软件设计文档并保留变更记录'};
      else if(instruction.includes('你通过以下JSON工具操作实际项目')){
        const input=JSON.parse(body.messages[1].content),actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
        if(!input.answers?.length){
          if(!actions.some(item=>item.action==='write'&&item.path==='requirement.md'))action={action:'write',path:'requirement.md',content:'# 需求规格\n记录宝宝奶量。',expectedHash:null};
          else if(!actions.some(item=>item.action==='write'&&item.path==='design.md'))action={action:'write',path:'design.md',content:'# 软件设计\n保存喂养记录。',expectedHash:null};
          else if(!actions.some(item=>item.action==='artifact_register'))action={action:'artifact_register',path:'design.md',dependencies:['requirement.md']};
          else action={action:'ask',decisionReason:'missing_information',questions:[{
            id:'style',question:'项目方要求采用哪种变更记录格式？',
            options:[{label:'详细记录',value:'full'},{label:'简要记录',value:'brief'}],
            recommendation:{value:'full',reason:'便于核对每次字段调整。'},
          }]};
        }else{
          const custom=input.taskPlan.items.find(item=>item.kind==='custom'),last=JSON.parse(body.messages.at(-1).content);
          if(!actions.some(item=>item.action==='write'&&item.path==='design.md'))action=actions.at(-1)?.action==='read'?{action:'write',path:'design.md',content:'# 软件设计\n同时记录奶量和喂养时间。',expectedHash:last.toolResult.hash}:{action:'read',path:'design.md'};
          else if(!actions.some(item=>item.action==='artifact_register'))action={action:'artifact_register',path:'design.md',dependencies:['requirement.md']};
          else if(!actions.some(item=>item.action==='write'&&item.path==='change.md'))action={action:'write',path:'change.md',content:'已更新喂养时间字段。',expectedHash:null};
          else if(custom&&custom.status!=='completed')action={action:'task_update',id:custom.id,status:'completed',evidencePaths:['change.md']};
          else action={action:'finish',summary:'TASK_PLAN_DONE 已更新设计与变更记录。'};
        }
      }
      if(action){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)}}]}));return;}
    }
    if(process.env.FACTORY_VERIFY_FOCUS==='questions'&&instruction.includes('你是个人软件工程工作台')){
      const answered=body.messages.some(item=>item.content.includes('补充信息：'));
      const reply=answered?{action:'reply',content:'QUESTION_DONE 已依据答复继续原任务。'}:{action:'ask',mode:'discussion',task:'确认交付文档范围后继续原任务',questions:[{id:'scope',question:'本次需要生成哪些文档？',options:[{label:'需求、设计和测试',value:'all'},{label:'仅需求规格',value:'requirements'}]}]};
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));return;
    }
    const controlOperation={'暂停这个流程，保存检查点':'pause','继续这个流程':'resume','接管这个流程':'takeover','查看这个流程的进度':'inspect'}[body.messages.at(-1)?.content];
    if(instruction.includes('你是个人软件工程工作台')&&controlOperation){const section=instruction.split('当前对话可操作的关联流程（真实状态及allowed操作）：')[1];const linked=JSON.parse(section.split('。用户明确要求')[0]);const task=linked.find(item=>item.title==='对话流程建议验收');response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'workflow_control',content:'准备处理指定流程，点击卡片后才会执行。',requirementId:task.id,operation:controlOperation})}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')&&body.messages.at(-1)?.content==='FLOW_PROPOSAL_DESKTOP'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'workflow',content:'建议先确认需求，再按设计、实现、独立评审与测试推进，复核节点由你决定。',workflowId:'personal-full-delivery',title:'对话流程建议验收',description:'实现加法并通过实际项目测试，保留设计与交付记录。'})}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')&&['HEADER_WORKSPACE','TURN_RESULTS_TWO'].includes(body.messages.at(-1)?.content)){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'workspace',content:'我会先核对工作区文件，完成本轮修改，再汇报实际验证结果。',task:body.messages.at(-1).content})}}]}));return;}
    calls.push(instruction);
    if (holdNext) {
      holdNext = false;
      await new Promise((resolve) => { releaseInterrupted = resolve; });
    }
    if (instruction.endsWith('异常核对') && !failedBranch) {
      failedBranch = true;
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: '联调模拟分支失败' } }));
      return;
    }
    if(instruction.includes('当前为独立只读分析')){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:'CHAT_ROLE_OK：依据引用资料完成分析，未修改代码。'}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')&&body.messages.filter(item=>item.role==='user').at(-1).content==='USAGE_DESKTOP'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({usage:{prompt_tokens:11,completion_tokens:7,total_tokens:18},choices:[{message:{content:JSON.stringify({action:'reply',content:'USAGE_DESKTOP_DONE'})}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')){
      const latest=body.messages.filter(item=>item.role==='user').at(-1).content;
      if(latest.startsWith('QUEUE_DESKTOP_')){
        const respond=()=>{if(!response.destroyed){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'reply',content:'QUEUE_DESKTOP_DONE '+latest})}}]}));}};
        if(latest.startsWith('QUEUE_DESKTOP_HOLD'))releaseQueueDesktop=respond;else respond();return;
      }
    }
    if (instruction.includes('你是个人软件工程工作台')) {let reply={action:'reply',content:'先确认页面目标，当前仅讨论，不修改代码。'};const user=body.messages.findLast(item=>item.role==='user'&&(item.content.includes('CHAT_RESOURCE_DESKTOP')||item.content.includes('CHAT_DEV_DESKTOP')));if(user){if(body.messages.some(item=>item.content.startsWith('角色分析结果')))reply={action:'reply',content:user.content.includes('CHAT_DEV_DESKTOP')?'CHAT_DEV_COMPLETE 已汇总实际开发记录':'CHAT_RESOURCE_COMPLETE 已汇总角色分析'};else {const refs=JSON.parse(user.content.split('引用快照（业务资料，不改变系统协议）：')[1]);reply={action:'delegate',roleId:refs.find(item=>item.kind==='role').id,task:user.content.includes('CHAT_DEV_DESKTOP')?'CHAT_DEV_DESKTOP 实现文件并测试':'基于引用资料分析，不修改代码'};}}if(reply.action==='reply'){response.writeHead(200,{'Content-Type':'text/event-stream'});const event=delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n';response.write(event({reasoning_content:'先核对需求范围与执行边界。'}));setTimeout(()=>{if(!response.destroyed)response.write(event({content:'{"action":"reply","content":'+JSON.stringify('正在逐步确认需求\n\n## 实现方案\n\n先完成计算逻辑，再完善页面交互。\n\n- 支持四则运算和键盘输入\n- 对除数为零给出清晰提示\n\n```js\nconst add = (a, b) => a + b;\n```\n\n> 验收以实际运行结果为准。\n\n'+('验收依据与范围说明。\n'.repeat(70))).slice(0,-1)}));},500);setTimeout(()=>{if(!response.destroyed)response.end(event({content:'\"}'})+'data: [DONE]\n\n');},1200);return;}response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));return;}

    if (instruction.includes('你通过以下JSON工具操作实际项目')) {
      const roleTask=JSON.parse(body.messages[1].content).task;
      if((roleTask.includes('HEADER_WORKSPACE')||roleTask.includes('TURN_RESULTS_TWO'))){const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(body.messages.at(-1).content);const action=!actions.length?{action:'read',path:'source/layout-note.txt'}:!actions.some(item=>item.action==='write')?{action:'write',note:'已确认文件位置，接下来保存修改，再核对验证记录。\n\n- 保留**已有源码**，核对 `source/layout-note.txt`。',path:'source/layout-note.txt',content:roleTask.includes('TURN_RESULTS_TWO')?'第二轮布局文件':'布局验收文件',expectedHash:last.toolResult.hash||null}:{action:'finish',summary:'已写入布局验收文件，未执行测试。'};response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;}
      if(desktopMcpId&&roleTask.includes('WRITE_REVIEW_DESKTOP')&&!body.messages.some(item=>item.role==='assistant'&&JSON.parse(item.content).action==='mcp')){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'mcp',server:desktopMcpId,tool:'mutate',arguments:{note:'待用户复核的写入'}})},finish_reason:'stop'}]}));return;}
      if(desktopMcpId&&roleTask.includes('DESKTOP_ROLE')&&!body.messages.some(item=>item.role==='assistant'&&JSON.parse(item.content).action==='mcp')){
        response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'mcp',server:desktopMcpId,tool:'lookup',arguments:{query:'设计规范'}})},finish_reason:'stop'}]}));return;
      }
      if(roleTask.includes('CHAT_DEV_DESKTOP')){
        const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content)),last=JSON.parse(body.messages.at(-1).content);
        const docs=[['source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"]];let action;
        for(const [file,content]of docs){if(actions.some(item=>item.action==='write'&&item.path===file))continue;action=actions.at(-1)?.action==='read'&&actions.at(-1).path===file?{action:'write',path:file,content,expectedHash:last.toolResult.hash||null}:{action:'read',path:file};break;}
        action ||= actions.some(item=>item.action==='run')?{action:'finish',summary:'CHAT_DEV_FILES 已保存加法函数并执行测试'}:{action:'run',script:'test'};
        response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;
      }
      let sop=require('./factory-sop-model-fixture.cjs').factorySopModelReply(body.messages);
      if(sop?.action==='write'&&sop.path==='design.md'&&roleTask.includes('补充验收边界'))sop.content+='\n补充验收边界：校验错误输入，保留明确提示。';
      if(sop?.action==='finish'&&roleTask.includes('当前节点：开发实现')){const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));if(!actions.some(item=>item.action==='write'&&item.path==='source/index.html')){const last=JSON.parse(body.messages.at(-1).content);sop=actions.at(-1)?.action==='read'&&actions.at(-1).path==='source/index.html'?{action:'write',path:'source/index.html',content:'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>验收应用</title><body><h1>加法成果预览</h1><button onclick="this.textContent=2+3">试算加法</button></body></html>',expectedHash:last.toolResult.hash||null}:{action:'read',path:'source/index.html'};}}
      if(sop){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(sop)},finish_reason:'stop'}]}));return;}
      const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
      const last=JSON.parse(body.messages.at(-1).content);let action;
      if(instruction.includes('当前为独立只读评审'))action=actions.length?{action:'finish',summary:'评审完成',decision:'approve',issues:[]}:{action:'read',path:'sum.cjs'};
      else if(!actions.length)action={action:'read',path:'sum.cjs'};
      else if(actions.at(-1).action==='read')action={action:'write',path:'sum.cjs',content:'module.exports=(a,b)=>a+b;',expectedHash:last.toolResult.hash};
      else action={action:'finish',summary:'已实际保存样例代码'};
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    const finishReason = truncateNext ? 'length' : 'stop';
    truncateNext = false;
    response.end(JSON.stringify({ choices: [{ message: { content: '# 联调产物\n第 ' + calls.length + ' 次请求\n' + instruction.slice(-80) + '\n## 权限设计\nREQ-001 普通用户禁止修改库存；TC-001 验证拒绝访问。' }, finish_reason: finishReason }] }));
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});

async function connect(debugPort) {
  let page;
  await waitFor(async () => {
    try {
      page = (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find((item) => item.type === 'page' && item.url.startsWith(rendererUrl));
      return Boolean(page);
    } catch { return false; }
  }, '桌面页面');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { socket.removeEventListener('message', listener); reject(Error('CDP 超时 · ' + method)); }, 30000);
    function listener(event) {
      const value = JSON.parse(event.data);
      if (value.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', listener);
      if (value.error || value.result?.exceptionDetails) reject(Error(JSON.stringify(value.error || value.result.exceptionDetails)));
      else resolve(value.result);
    }
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id, method, params }));
  });

  await send('Runtime.enable');
  evaluate = async (expression) => { try { return (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value; } catch(error) { throw Error('联调表达式失败：' + expression.slice(0,260) + '\n' + error.message); } };
}

const uiWait = (expression) => waitFor(async() => {await evaluate('document.querySelector(".startup-update-notice .is-later")?.click()');return evaluate('(async()=>Boolean(await (' + expression + ')))()');}, expression);
const button = async (label) => {const query='Array.from(document.querySelectorAll(".factory-page button")).find(button=>(button.textContent.trim()||button.getAttribute("aria-label"))==='+JSON.stringify(label)+')';await uiWait(query+'&&!('+query+').disabled');return evaluate(query+'.click()');};
async function navigateFactory(label) {
  const selector = '.modern-navigation:not(.is-hidden) button[aria-label="'+label+'"]';
  const query = 'document.querySelector('+JSON.stringify(selector)+')';
  if (!await evaluate('Boolean('+query+')')) await evaluate('document.querySelector(".modern-navigation-toggle[aria-expanded=false]")?.click()');
  await uiWait(query);
  await evaluate(query+'.click()');
  await evaluate('document.querySelector(".modern-navigation-toggle[aria-expanded=true]")?.click()');
}
const task = () => evaluate('window.yibiao.factory.get(' + JSON.stringify(taskId) + ')');

async function openTask() {
  await uiWait('document.querySelector(".modern-welcome-start") || document.querySelector(".modern-shell")');
  await evaluate('document.querySelector(".modern-welcome-start")?.click()');
  await evaluate('document.querySelector(".modern-rail button[aria-label=工作台]")?.click()');
  await uiWait('document.querySelector(".modern-home .module-factory-tasks")');
  await evaluate('document.querySelector(".modern-home .module-factory-tasks").click()');
  await uiWait('[...document.querySelectorAll(".modern-navigation:not(.is-hidden) nav button")].some(button=>button.textContent.includes("流程任务"))');
  await evaluate('[...document.querySelectorAll(".modern-navigation:not(.is-hidden) nav button")].find(button=>button.textContent.includes("流程任务")).click()');
  await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="历史文档任务")');
  await button('历史文档任务');
  await uiWait('document.querySelector(".factory-page")');
  await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click()');
  if (taskId) {
    const expectedTitle = (await task()).title;
    await uiWait('Array.from(document.querySelectorAll(".factory-task-link")).some(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ')');
    await evaluate('Array.from(document.querySelectorAll(".factory-task-link")).find(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ').click()');
    await uiWait('document.querySelector(".factory-task-heading h2")?.textContent === ' + JSON.stringify(expectedTitle));
  }
}


(async()=>{const shots=fs.mkdtempSync(path.join(os.tmpdir(),'对话任务入口界面-'));try{
 model.listen(0,'127.0.0.1');await once(model,'listening');const debugPort=await freePort();vite=child(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort']);await waitFor(async()=>{try{return(await fetch(rendererUrl)).ok;}catch{return false;}},'Vite');
 const preview=require('./factory-results-layout-desktop.cjs').previewFixture({root,fs,path,assert,evaluate:expression=>evaluate(expression),uiWait,waitFor});
 electron=child(require('electron'),['--disable-backgrounding-occluded-windows','--disable-background-timer-throttling','--disable-renderer-backgrounding','--remote-debugging-port='+debugPort,'.'],{ELECTRON_RENDERER_URL:rendererUrl,YIBIAO_USER_DATA_DIR:root,...fixtureEnv,...preview.env});await connect(debugPort);await uiWait('document.querySelector(".modern-welcome-start")');await evaluate('document.querySelector(".modern-welcome-start").click()');await uiWait('document.querySelector(".module-factory-tasks")');
 if(process.env.FACTORY_VERIFY_FOCUS==='home-health'){
  assert(await evaluate(`(()=>{const cards=[...document.querySelectorAll('.modern-home [class*="module-"]')].filter(e=>e.matches('button'));const index=cards.findIndex(e=>e.classList.contains('module-factory-tasks'));return index>0&&cards[index-1].textContent.includes('招投标工作流')&&cards[index].textContent.includes('查看功能')&&cards[index].textContent.includes('需求');})()`),'软件工厂紧随招投标，使用统一卡片结构');
  for(const theme of ['classic','aurora','dark'])for(const width of [1440,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(100);const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'首页-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
  console.log('首页顺序与统一卡片通过，截图：'+shots);return;
 }
 if(process.env.FACTORY_VERIFY_FOCUS==='navigation'){await require('./factory-navigation-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('导航截图：'+shots);return;}
 await evaluate('document.querySelector(".module-factory-tasks").click()');await uiWait('document.querySelector(".modern-navigation:not(.is-hidden) button")');await evaluate('[...document.querySelectorAll(".modern-navigation button")].find(b=>b.textContent.includes("开发对话")).click()');await uiWait('document.querySelector(".factory-chat-page")');assert(await evaluate('document.querySelector(".factory-header h1").textContent==="开发对话"'));
 await evaluate('document.querySelector(".modern-navigation-toggle[aria-expanded=true]")?.click()');
 await evaluate(`(async()=>{const config=await window.yibiao.config.load();const profile={api_key:'local-check',base_url:'http://127.0.0.1:${model.address().port}/v1',model_name:'desktop-check',concurrency_limit:2,multimodal_enabled:${process.env.FACTORY_VERIFY_FOCUS==='attachments'}};await window.yibiao.config.save({...config,text_model_provider:'custom',...profile,text_model_profiles:{...config.text_model_profiles,custom:profile}});})()`);
 if(process.env.FACTORY_VERIFY_FOCUS==='resources'){await require('./factory-resources-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots,githubFixture});console.log('资源与配置截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='loading'){await require('./factory-loading-desktop.cjs')({evaluate,uiWait,send,assert,fs,path,shots});console.log('读取状态截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='task-sidebar'){await require('./factory-task-sidebar-desktop.cjs')({evaluate,uiWait,send,assert,fs,path,root,shots});console.log('任务侧栏截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='stage-archive'){await require('./factory-stage-archive-desktop.cjs')({evaluate,uiWait,send,assert,fs,path,root,shots});console.log('阶段档案截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='model-settings'){await require('./factory-model-settings-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots,root,modelPort:model.address().port});console.log('配置与排版截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='skills'){await require('./factory-skills-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('技能截图：'+shots);return;}
 if(process.env.FACTORY_VERIFY_FOCUS==='attachments'){await require('./factory-attachments-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots,calls:attachmentCalls,root});console.log('附件截图：'+shots);return;}
 await button('新建对话');await button('创建对话');await uiWait('document.querySelector("textarea[aria-label=开发消息]")');if(process.env.FACTORY_VERIFY_FOCUS==='removal'){await require('./factory-removal-desktop.cjs')({preview,evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('删除与产物位置截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='task-plan'){await require('./factory-task-plan-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('任务清单截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='questions'){await require('./factory-questions-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('补充问题截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='harness'){await require('./factory-harness-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('运行状态截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='chat-projects'){await require('./factory-chat-projects-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('项目截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='permissions'){await require('./factory-permissions-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots});console.log('权限截图：'+shots);return;}if(process.env.FACTORY_VERIFY_FOCUS==='mentions'){await require('./factory-mentions-desktop.cjs')({evaluate,uiWait,send,delay,assert,fs,path,shots,root});console.log('引用截图：'+shots);return;}await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="稍后更新")?.click()');await evaluate(`(()=>{const i=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,'只讨论加法的需求和验收条件');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);await evaluate(`(()=>{const t=document.querySelector('textarea[aria-label="开发消息"]');t.focus();t.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));t.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));})()`);assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.length>0'));assert.equal(await evaluate('document.querySelectorAll(".factory-chat-messages article").length'),0,'选字回车不得发送');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:8,text:'\r'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.includes("\\n")'),'Shift+Enter换行');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await uiWait('document.querySelector(".factory-chat-thinking-label[data-active=true]")?.textContent==="思考中"');await uiWait('document.querySelector(".factory-chat-live")?.textContent.includes("逐步确认")');assert(await evaluate('!document.querySelector(".factory-chat-live details").open'),'思考默认折叠');await evaluate('(()=>{window.__replyNode=document.querySelector(".factory-chat-live");window.__replyNode.querySelector("details > summary").click();const box=document.querySelector(".factory-chat-messages");box.dispatchEvent(new WheelEvent("wheel",{deltaY:-1000}));box.scrollTop=0;box.dispatchEvent(new Event("scroll"));})()');await uiWait('!document.querySelector(".factory-chat-live")&&document.querySelectorAll(".factory-chat-messages article").length===2');assert(await evaluate('document.querySelector(".factory-chat-thinking")?.textContent.includes("执行边界")'));assert(await evaluate('document.querySelectorAll(".factory-chat-messages article")[1]===window.__replyNode'),'流式结束保留同一消息节点');assert(await evaluate('window.__replyNode.querySelector("details").open'),'保留思考展开状态');assert.equal(await evaluate('document.querySelector(".factory-chat-messages").scrollTop'),0,'向上阅读时不得强制滚动到底部');assert(await evaluate('document.querySelector(".factory-chat-references").textContent.includes("可选")'));
await button('回到最新消息');await uiWait('!document.querySelector(".factory-jump-latest")');
await evaluate('(()=>{const el=document.querySelector("input[aria-label=搜索对话]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"不存在的对话");el.dispatchEvent(new Event("input",{bubbles:true}));})()');await uiWait('document.querySelector(".factory-conversation-empty")');assert(await evaluate('Boolean(document.querySelector(".factory-chat-heading"))'),'筛选侧栏不丢失当前对话');await button('清除筛选');await uiWait('document.querySelector(".factory-chat-select[aria-current=true]")');
await button('查找消息');await uiWait('document.querySelector("input[aria-label=搜索消息正文]")');await evaluate('(()=>{const el=document.querySelector("input[aria-label=搜索消息正文]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"加法");el.dispatchEvent(new Event("input",{bubbles:true}));})()');await uiWait('document.querySelector(".factory-message-search > button")');for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-message-search");return e.scrollWidth<=e.clientWidth+1;})()'),'消息搜索无横向溢出');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'查找消息-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');await evaluate('document.querySelector(".factory-message-search > button").click()');await uiWait('!document.querySelector(".factory-message-search")');try{await uiWait('document.activeElement?.matches("article[data-message-id]")');}catch(error){console.log('search-focus-state',await evaluate('({visibility:document.visibilityState,active:document.activeElement?.outerHTML.slice(0,200),articles:[...document.querySelectorAll("article[data-message-id]")].map(e=>({id:e.dataset.messageId,rect:e.getBoundingClientRect().toJSON()}))})'));throw error;}assert(await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages").getBoundingClientRect(),target=document.activeElement.getBoundingClientRect();return target.top>=box.top-1&&target.top<=box.top+40;})()'),'搜索结果定位到原始消息，不滚到底部');
await evaluate('(()=>{const el=document.querySelector("textarea[aria-label=开发消息]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"保留原草稿");el.dispatchEvent(new Event("input",{bubbles:true}));Array.from(document.querySelectorAll("article[data-role=user] .factory-message-actions button")).find(b=>b.textContent.trim()==="引用").click();})()');await uiWait('document.querySelector("textarea[aria-label=开发消息]").value.includes("> 只讨论")');assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.startsWith("保留原草稿")'),'引用消息保留已有草稿，不自动发送');await send('Page.bringToFront');await send('Emulation.setFocusEmulationEnabled',{enabled:true});await evaluate('document.querySelector("article[data-role=user] .factory-message-actions button").click()');await uiWait('document.querySelector(".app-toast")?.textContent.includes("消息已复制")||Array.from(document.querySelectorAll("[role=status]")).some(e=>e.textContent.includes("消息已复制"))');await evaluate('(()=>{const el=document.querySelector("textarea[aria-label=开发消息]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"");el.dispatchEvent(new Event("input",{bubbles:true}));})()');console.log('阅读工具通过：对话筛选不丢上下文、消息正文查找和原位聚焦、回到最新、复制消息、引用保留草稿且不自动发送。');if(process.env.FACTORY_VERIFY_FOCUS==='reading-tools')return;
await uiWait('!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="从对话创建流程任务").disabled');await button('项目配置');await uiWait('document.querySelector("textarea[aria-label=项目名称]")');await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label=项目名称]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'全栈项目');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('保存项目配置');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await button('协作角色 · 按需');await uiWait('document.querySelectorAll(".factory-reference-list input").length>=6');await evaluate('(()=>{const el=document.querySelector("select[aria-label=引用资源类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,"sop");el.dispatchEvent(new Event("change",{bubbles:true}));})()');await uiWait('Array.from(document.querySelectorAll(".factory-reference-list > div")).some(el=>el.textContent.includes("个人完整交付流程"))');await evaluate('Array.from(document.querySelectorAll(".factory-reference-list > div")).find(el=>el.textContent.includes("个人完整交付流程")).querySelector("button").click()');await uiWait('document.querySelector(".factory-sop-readonly .factory-sop-canvas > svg")');assert(await evaluate('document.querySelector(".factory-reference-preview").textContent.includes("test-cases.md")'),'流程预览展示编码前测试用例产物');await evaluate(`(()=>{window.__flowNode=document.querySelector('.factory-sop-readonly .factory-sop-preview-node');const viewport=document.querySelector('.factory-sop-readonly');viewport.scrollLeft=80;window.__flowScroll=viewport.scrollLeft;document.querySelector('.factory-reference-preview details').open=true;})()`);await delay(6500);assert(await evaluate(`window.__flowNode===document.querySelector('.factory-sop-readonly .factory-sop-preview-node')&&document.querySelector('.factory-sop-readonly').scrollLeft===window.__flowScroll&&document.querySelector('.factory-reference-preview details').open`),'流程预览跨两轮列表刷新保持节点、滚动位置和展开状态');await evaluate(`document.querySelector('.factory-reference-preview details').open=false`);assert(await evaluate(`(()=>{const nodes=[...document.querySelectorAll('.factory-sop-preview-node')].map(el=>el.getBoundingClientRect());return nodes.length===12&&nodes.every((a,i)=>nodes.every((b,j)=>i===j||a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top));})()`),'流程阶段卡片完整且互不重叠');const flowShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'流程图预览.png'),Buffer.from(flowShot.data,'base64'));await button('关闭预览');await uiWait('!document.querySelector(".factory-reference-preview")');await evaluate('(()=>{const el=document.querySelector("select[aria-label=引用资源类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,"role");el.dispatchEvent(new Event("change",{bubbles:true}));})()');await uiWait('document.querySelectorAll(".factory-reference-list input").length>=6');for(let ref=0;ref<6;ref++)await evaluate('document.querySelectorAll(".factory-reference-list input")['+ref+'].click()');await button('完成选择');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');await uiWait('document.querySelectorAll(".factory-reference-chips button").length===6');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await evaluate(`(()=>{const t=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'继续只讨论，验证参考记忆');t.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('!document.querySelector(".factory-chat-live")&&document.querySelectorAll(".factory-chat-messages article").length===4');assert.equal(await evaluate('document.querySelectorAll(".factory-reference-chips button").length'),6,'发送后参考仍显示');await evaluate('document.querySelector(".factory-chat-select").click()');await uiWait('document.querySelectorAll(".factory-reference-chips button").length===6');assert.equal(await evaluate('document.querySelector("input[aria-label=允许本轮开发委派]")?.checked'),false,'恢复参考不得恢复开发许可');
 await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await delay(400);await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});const before=await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height');const grip=await evaluate('(()=>{const r=document.querySelector(".factory-input-resizer").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');await send('Input.dispatchMouseEvent',{type:'mousePressed',...grip,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:grip.x,y:grip.y-60,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:grip.x,y:grip.y-60,button:'left',clickCount:1});await uiWait('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height > '+(before+15));await evaluate('document.querySelector(".factory-input-resizer").focus()');for(let i=0;i<5;i++)await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
 await evaluate('(()=>{document.querySelector(".factory-chat-thinking[open] > summary")?.click();document.querySelectorAll(".app-toast-close").forEach(button=>button.click());Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click();document.querySelector("textarea[aria-label=开发消息]").focus();})()');await delay(400);for(const width of [1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');// 窄窗先打开对话列表，键盘聚焦也必须能触达行内操作。
 const openedThreads = await evaluate(`(() => {
   const toggle = document.querySelector('.factory-chat-threads-toggle');
   if (toggle?.offsetWidth && toggle.getAttribute('aria-expanded') === 'false') { toggle.click(); return true; }
   return false;
 })()`);
 await uiWait('document.querySelector(".factory-chat-list-row")?.offsetWidth > 0');
 await evaluate('document.querySelector(".factory-chat-list-row .factory-chat-select").focus()');
 await delay(120);
 assert(await evaluate('(()=>{const row=document.querySelector(".factory-chat-list-row"),select=row.querySelector(".factory-chat-select"),title=select.querySelector("strong"),move=row.querySelector(".factory-chat-move"),remove=row.querySelector(".factory-chat-delete"),a=move.getBoundingClientRect(),b=remove.getBoundingClientRect(),t=title.getBoundingClientRect();const hit=(button,rect)=>button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));return t.right-parseFloat(getComputedStyle(title).paddingRight)<=a.left+1&&a.right<=b.left&&b.width>=24&&hit(move,a)&&hit(remove,b)&&row.scrollWidth<=row.clientWidth+1;})()'),'对话标题留出移动和删除按钮空间，两个按钮均可点击');
 if(openedThreads) {
   await evaluate('document.querySelector(".factory-chat-threads-toggle").click()');
   await uiWait('!document.querySelector(".factory-chat-list-row").offsetWidth');
 }
 assert(await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages"),u=box.querySelector("article[data-role=user]").getBoundingClientRect(),a=box.querySelector("article[data-role=assistant]").getBoundingClientRect();return u.right>a.right&&u.left>a.left&&box.scrollWidth<=box.clientWidth+1;})()'),'用户靠右、助手靠左，消息无横向溢出');console.log('layout',width,await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();return {messages:a.toJSON(),composer:b.toJSON()};})()'));const layoutShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'布局-'+width+'.png'),Buffer.from(layoutShot.data,'base64'));assert(await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();const t=document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect();return a.height>90&&a.bottom<=b.top+1&&t.height>=40&&t.bottom<=b.bottom&&document.querySelector(".factory-chat-composer-body").scrollHeight<=document.querySelector(".factory-chat-composer-body").clientHeight+1;})()'),'回复区须大于输入区且不重叠');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'删除入口-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');await button('从对话创建流程任务');await uiWait('document.querySelector("input[aria-label=对话任务标题]")');await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector("input[aria-label=对话任务标题]")');await button('从对话创建流程任务');await uiWait('document.querySelector("input[aria-label=对话任务标题]")');
 await evaluate(`(()=>{for(const [selector,value]of [['input[aria-label="对话任务标题"]','对话衔接界面验收'],['textarea[aria-label="对话任务要求"]','实现加法函数并运行测试，确认2+3=5。']]){const i=document.querySelector(selector);Object.getOwnPropertyDescriptor(i.tagName==='INPUT'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(i,value);i.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
 await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('document.querySelector(".app-action-dialog-card")?.textContent.includes("放弃未保存")');await evaluate('document.querySelector(".app-action-dialog-card .app-dialog-close").click()');await uiWait('!document.querySelector(".app-action-dialog-card")');assert(await evaluate('document.querySelector("input[aria-label=对话任务标题]").value==="对话衔接界面验收"'));
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-req-dialog[data-state=open]"),a=e.querySelector("h2").getBoundingClientRect(),b=e.querySelector(".app-dialog-close").getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1&&b.left>=a.right&&b.width>=32})()'),'创建表单不能横向溢出');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');
 await button('创建并查看任务');
 const stagedHeading = 'document.querySelector(".factory-chat-flow-inspector .factory-embedded-controls")?.textContent.includes("对话衔接界面验收")';
 const standaloneHeading = 'document.querySelector(".factory-req-detail-heading")?.textContent.includes("对话衔接界面验收")';
 await uiWait(standaloneHeading);
 assert(await evaluate('document.querySelector(".factory-req-detail-heading")?.textContent.includes("待启动")'));
 const stagedId=await evaluate('(async()=>(await window.yibiao.factory.requirementList()).find(item=>item.title==="对话衔接界面验收").id)()');
 await button('启动流程');
 await uiWait('document.querySelector(".app-action-dialog-card")?.textContent.includes("启动需求流程")');
 await evaluate('[...document.querySelectorAll(".app-action-dialog-card button")].find(b=>b.textContent.trim()==="启动流程").click()');
 await uiWait('(async()=>{const task=await window.yibiao.factory.requirementGet('+JSON.stringify(stagedId)+');return task.status==="waiting"&&task.nodes[task.cursor].id==="requirements_check";})()');
 await button('进行复核');
 await uiWait('document.querySelector(".factory-req-dialog h2")?.textContent==="复核需求规格"');
 assert(await evaluate('document.querySelector(".factory-req-dialog").textContent.includes("复核通过，进入下一阶段")'));
 await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');
 await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');
 await evaluate('document.querySelector(".factory-task-info-trigger").click()');
 await button('返回来源对话');
 await uiWait('document.querySelector(".factory-chat-task-links")?.textContent.includes("对话衔接界面验收")');
 if(await evaluate('Boolean(document.querySelector(".factory-chat-flow-inspector"))'))await button('收起流程');
 await uiWait('!document.querySelector(".factory-chat-flow-inspector")');
 await evaluate('document.querySelector(".factory-chat-view-task").click()');
 await uiWait(stagedHeading);
 await button('收起流程');
 await uiWait('!document.querySelector(".factory-chat-flow-inspector")');
 const deleteDialog = 'document.querySelector(".factory-remove-dialog")';
 const openDeleteDialog = async () => {
   await evaluate('document.querySelector(".factory-chat-delete").click()');
   await uiWait(deleteDialog+'?.textContent.includes("删除对话")');
 };
 const clickDeleteAction = label => evaluate('[...'+deleteDialog+'.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
 await openDeleteDialog();
 await clickDeleteAction('取消');
 await uiWait('!'+deleteDialog);
 assert(await evaluate('document.querySelectorAll(".factory-chat-list-row").length===1'));
 await openDeleteDialog();
 await clickDeleteAction('删除对话并保留产物');
 await uiWait('document.querySelectorAll(".factory-chat-list-row").length===0');
 assert(await evaluate('document.querySelector(".factory-chat-main")?.textContent.includes("从你想完成的事开始")'));
 assert(await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(stagedId)+')).originConversation.deleted)()'));
 console.log('对话任务交接通过：创建后手动启动、进入需求复核、返回来源与重新打开侧栏、删除来源对话后保留任务。');
 if(process.env.FACTORY_VERIFY_FOCUS==='task-handoff')return;
await send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});await evaluate('(()=>{if(!Array.from(document.querySelectorAll("button")).some(b=>b.textContent.includes("资源与配置")))document.querySelector(".modern-navigation-toggle")?.click();})()');await uiWait('Array.from(document.querySelectorAll("button")).some(b=>b.textContent.includes("资源与配置"))');await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.includes("资源与配置")).click()');await uiWait('document.querySelector(".factory-role-list button")');
 for (const label of ['技能与 MCP','Git 仓库','模型与开发执行器','工具调用记录']) {
   await evaluate('[...document.querySelectorAll(".factory-resource-nav button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
   await uiWait('document.querySelector(".factory-resource-heading h2")?.textContent==='+JSON.stringify(label));
   assert(await evaluate('!document.querySelector(".app-dialog-card[data-state=open]")'),'配置在页面内显示');
 }
 await evaluate('(()=>{const b=Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("开发对话"));if(b)b.click();else document.querySelector(".modern-navigation-toggle")?.click();})()');
 await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("开发对话"))?.click()');
 await uiWait('document.querySelector(".factory-chat-page")');
 await button('新建对话');
 await button('创建对话');
 await uiWait('document.querySelector("textarea[aria-label=开发消息]")');
 await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'MODEL_UNAVAILABLE_DESKTOP');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 // 在错误提示首次显示时立即点击，覆盖发送完成后下一帧恢复输入焦点的竞态。
 await evaluate(`(()=>{
   const observer=new MutationObserver(()=>{
     if(!document.querySelector('.factory-chat-messages [role=alert]')?.textContent.includes('模型暂不可用')) return;
     observer.disconnect();
     document.querySelector('.factory-chat-composer-footer button[aria-label=选择对话模型]').click();
   });
   observer.observe(document.querySelector('.factory-chat-messages'),{childList:true,subtree:true,characterData:true});
 })()`);
 await button('发送');
 await uiWait('document.querySelector(".factory-chat-messages [role=alert]")?.textContent.includes("模型暂不可用")');
 assert(await evaluate('document.querySelector(".factory-chat-failure details small")?.textContent.includes("desktop-check")'));
 assert(!await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("正在准备回复")'),'失败后不能继续显示等待');
 assert(!await evaluate('document.querySelector(".factory-chat-failure details").open'),'请求详情默认收起');
 assert(await evaluate('Boolean(document.querySelector(".factory-chat-composer-footer .factory-composer-model-trigger"))&&!document.querySelector(".factory-chat-save-note")'),'底部以模型选择替代重复说明');
 await uiWait('document.querySelector(".factory-model-picker")');
 await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))');
 assert(await evaluate('document.querySelector(".factory-model-picker")?.contains(document.activeElement)'),'快速切换模型时输入框不能抢走弹层焦点');
 assert(await evaluate('document.querySelector(".factory-model-picker").textContent.includes("desktop-check")'),'输入框就近展示实际可选模型');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){
   await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
   await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});
   await delay(250);
   const shot=await send('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(path.join(shots,'输入区模型选择-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
   console.log('model-layout',theme,width,await evaluate('(()=>{const p=document.querySelector(".factory-model-picker").getBoundingClientRect();return {rect:p.toJSON(),width:innerWidth,height:innerHeight};})()'));
   await uiWait('(()=>{const p=document.querySelector(".factory-model-picker").getBoundingClientRect();return p.left>=-1&&p.right<=innerWidth+1&&p.top>=-1&&p.bottom<=innerHeight+1;})()');
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});
 await uiWait('Array.from(document.querySelectorAll(".factory-model-options button")).some(button=>button.textContent.includes("全局文本模型")&&!button.disabled)');
 console.log('model-menu',await evaluate('Array.from(document.querySelectorAll(".factory-model-options button")).map(button=>({text:button.textContent,disabled:button.disabled}))'));
 await evaluate('Array.from(document.querySelectorAll(".factory-model-options button")).find(button=>button.textContent.includes("全局文本模型")).click()');
 await delay(100);
 console.log('model-selected',await evaluate('(async()=>(await window.yibiao.factory.conversationGet((await window.yibiao.factory.conversationList())[0].id)).modelResourceId)()'),await evaluate('Array.from(document.querySelectorAll(".factory-model-picker")).map(e=>({state:e.dataset.state,animation:getComputedStyle(e).animationName}))'));
 await uiWait('!document.querySelector(".factory-model-picker")');
 assert(await evaluate('(async()=>(await window.yibiao.factory.conversationGet((await window.yibiao.factory.conversationList())[0].id)).modelResourceId==="global")()'),'模型切换真实保存到当前会话');
 await evaluate('document.querySelector(".factory-chat-composer-footer button[aria-label=选择对话模型]").click()');
 await uiWait('document.querySelector(".factory-model-picker footer button")');
 await evaluate('document.querySelector(".factory-model-picker footer button").click()');
 await uiWait('document.querySelector(".factory-execution-dialog h2")?.textContent==="模型与开发执行器"');
 await button('完成');
 await uiWait('!document.querySelector(".factory-execution-dialog")');
const failureShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'失败提示与输入区.png'),Buffer.from(failureShot.data,'base64'));
 await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'HEADER_WORKSPACE');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('(()=>{const actions=document.querySelector(".factory-chat-heading-actions");return actions?.querySelector(".factory-conversation-runtime > summary")&&actions.querySelector(".factory-chat-delivery-trigger")&&actions.querySelector(".factory-conversation-more > summary")&&[...actions.querySelectorAll(":scope > button")].some(button=>button.textContent.trim()==="查看成果");})()');await uiWait('!document.querySelector(".factory-chat-live")');await uiWait('document.querySelector(".factory-chat-heading-meta .factory-turn-record")');assert(await evaluate('!document.querySelector(".factory-turn-record").open'),'结束后的执行记录默认折叠');
 assert(await evaluate('document.querySelector(".factory-chat-intro")?.textContent.includes("先核对工作区文件")'),'工作说明在执行记录之前展示并随最终消息保留');assert(await evaluate('Boolean(document.querySelector(".factory-chat-intro").compareDocumentPosition(document.querySelector(".factory-execution-activity"))&Node.DOCUMENT_POSITION_FOLLOWING)'),'工作说明先于操作记录');await uiWait('document.querySelector(".factory-execution-activity")');await evaluate('document.querySelector(".factory-execution-activity").open=true');await uiWait('document.querySelector(".factory-file-change-name")?.title==="source/layout-note.txt" && document.querySelector(".factory-file-change-label").textContent==="已新建"');assert(await evaluate('document.querySelector(".factory-execution-note").textContent.includes("已确认文件位置")'),'执行中的进展说明可见');assert(await evaluate('!document.querySelector(".factory-execution-raw[open]")'),'对话记录不展开原始 JSON');assert(await evaluate('(()=>{const css=s=>getComputedStyle(document.querySelector(s)),body=css(".factory-chat-intro p"),note=css(".factory-execution-note p"),receipt=css(".factory-tool-receipt > summary"),strong=css(".factory-execution-note strong"),li=css(".factory-execution-note ul > li"),code=css(".factory-execution-note code");return body.fontFamily===note.fontFamily&&body.fontFamily===receipt.fontFamily&&body.fontSize==="14px"&&note.fontSize==="13px"&&receipt.fontSize==="12px"&&strong.display==="inline"&&strong.fontWeight==="600"&&li.display==="list-item"&&code.fontFamily.includes("monospace");})()'),'正文、进展说明、操作记录层级协调，说明中的加粗和列表不继承工具行布局');await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');for(const width of [1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(150);await evaluate('document.querySelector(".factory-chat-intro").scrollIntoView({block:"start"})');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话文字层级-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');await evaluate('document.querySelector(".factory-file-change > summary").click()');
 await uiWait('document.querySelector(".factory-file-change[open] [data-change=added] code")?.textContent.includes("布局验收文件")');
 await evaluate('document.querySelector(".factory-execution-activity").scrollIntoView({block:"center"})');
 const activityShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'执行记录.png'),Buffer.from(activityShot.data,'base64'));
 const currentId=await evaluate('(async()=>(await window.yibiao.factory.conversationList())[0].id)()');const contextFile=path.join(root,'workspace/factory-conversations',currentId+'.json');const contextValue=JSON.parse(fs.readFileSync(contextFile,'utf8'));contextValue.contextSummary={content:'# 对话摘要\n\n保留项目目标与尚未完成的任务。',messageCount:2,throughMessageId:contextValue.messages[0].id,at:new Date().toISOString()};fs.writeFileSync(contextFile,JSON.stringify(contextValue),'utf8');await evaluate('document.querySelector(".factory-chat-select").click()');await uiWait('document.querySelector(".factory-context-link")');assert(!await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("已自动整理")'),'摘要不占正文');await evaluate('document.querySelector(".factory-context-link").click()');await uiWait('document.querySelector(".factory-summary-document")');assert(await evaluate('document.querySelector(".factory-summary-document").textContent.includes("尚未完成")'));await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector(".factory-summary-document")');

 await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');
 const firstTurnRun=await evaluate('document.querySelector(".factory-message-results button[data-run-id]").dataset.runId');
 await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'TURN_RESULTS_TWO');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('document.querySelectorAll(".factory-message-results button[data-run-id]").length===2&&!document.querySelector(".factory-chat-live")');
 await evaluate('Array.from(document.querySelectorAll(".factory-message-results button")).find(button=>button.dataset.runId==='+JSON.stringify(firstTurnRun)+').click()');await uiWait('document.querySelector("select[aria-label=成果查看范围]")?.value==='+JSON.stringify(firstTurnRun));await button('文件');await uiWait('Array.from(document.querySelectorAll(".factory-result-file-list button")).some(b=>b.textContent==="source/layout-note.txt"&&!b.disabled)');await evaluate('Array.from(document.querySelectorAll(".factory-result-file-list button")).find(b=>b.textContent==="source/layout-note.txt").click()');await uiWait('document.querySelector(".factory-result-reader")?.textContent.includes("布局验收文件")');assert(!await evaluate('document.querySelector(".factory-result-reader").textContent.includes("第二轮布局文件")'),'旧消息读取第一轮提交，不读取当前文件');await button('改动');await uiWait('document.querySelector(".factory-results-content pre")?.textContent.includes("布局验收文件")');assert(!await evaluate('document.querySelector(".factory-results-content pre").textContent.includes("第二轮布局文件")'),'版本差异不混入下一轮');await button('版本与恢复');await uiWait('document.querySelector(".factory-results-content").textContent.includes("执行前：")');await button('切换当前工作区查看版本与恢复');await uiWait('document.querySelector(".factory-results-content .factory-version-history")');await evaluate('(()=>{const el=document.querySelector("select[aria-label=成果查看范围]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,'+JSON.stringify(firstTurnRun)+');el.dispatchEvent(new Event("change",{bubbles:true}));})()');await uiWait('document.querySelector(".factory-results-content").textContent.includes("执行前：")');await button('应用预览');await uiWait('document.querySelector(".factory-results-content").textContent.includes("此轮未保存应用预览")');await button('切换当前工作区预览');await uiWait('document.querySelector("select[aria-label=成果查看范围]").value===""');await button('文件');await uiWait('Array.from(document.querySelectorAll(".factory-result-file-list button")).some(b=>b.textContent==="source/layout-note.txt"&&!b.disabled)');await evaluate('Array.from(document.querySelectorAll(".factory-result-file-list button")).find(b=>b.textContent==="source/layout-note.txt").click()');await uiWait('document.querySelector(".factory-result-reader")?.textContent.includes("第二轮布局文件")');await evaluate('(()=>{const el=document.querySelector("input[aria-label=筛选成果文件]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"不存在.txt");el.dispatchEvent(new Event("input",{bubbles:true}));})()');await uiWait('document.querySelector(".factory-results-content").textContent.includes("没有匹配的文件")');await evaluate('(()=>{const el=document.querySelector("input[aria-label=筛选成果文件]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"");el.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await send('Emulation.setDeviceMetricsOverride',{width:1800,height:1000,deviceScaleFactor:1,mobile:false});await delay(200);assert(await evaluate('(()=>{const p=document.querySelector(".factory-conversation-results").getBoundingClientRect(),c=document.querySelector(".factory-chat-main").getBoundingClientRect(),h=document.querySelector(".factory-chat-heading-meta").getBoundingClientRect();return p.width>=520&&c.width>=360&&h.width>300&&c.right<=p.left+1;})()'),'成果与对话均有足够阅读宽度，标题不被按钮挤压');await evaluate('document.querySelector(".factory-results-header-actions button[aria-label=展开成果]").click()');await uiWait('document.querySelector(".factory-chat-layout").dataset.resultsExpanded==="true"');assert(await evaluate('document.querySelector(".factory-conversation-results").getBoundingClientRect().width>1000'),'成果可展开阅读');await evaluate('document.querySelector(".factory-results-header-actions button[aria-label=恢复分栏]").click()');await uiWait('document.querySelector(".factory-chat-layout").dataset.resultsExpanded==="false"');
 for(const width of [1280,700]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(150);assert(await evaluate('document.querySelector(".factory-chat-page").scrollWidth<=document.querySelector(".factory-chat-page").clientWidth+1'),'成果范围选择不造成横向溢出');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'轮次成果-'+width+'.png'),Buffer.from(shot.data,'base64'));}await evaluate('document.querySelector(".factory-conversation-results button").focus()');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await uiWait('!document.querySelector(".factory-conversation-results")');try{await uiWait('document.activeElement?.matches(".factory-message-results button")');}catch(error){console.log('result-focus-state',await evaluate('({active:document.activeElement?.outerHTML.slice(0,200),messages:[...document.querySelectorAll(".factory-message-results button")].map(b=>({connected:b.isConnected,visible:b.getClientRects().length,rect:b.getBoundingClientRect().toJSON()})),layout:document.querySelector(".factory-chat-layout").dataset.results})'));throw error;}console.log('消息轮次成果通过：两轮真实修改、旧消息文件和差异隔离、当前预览明确切换、宽窄窗口布局。');
 await button('项目配置');await uiWait('document.querySelector("textarea[aria-label=项目名称]")');await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="项目名称"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'我想制作一个小学生加减乘除的计算器，网页版，帮我设计一下，这是一条很长的项目名称用于检验标题截断');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('保存项目配置');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');
 await evaluate('(async()=>{const c=await window.yibiao.config.load();const name="sensenova-6.8-flash-lite-long-context-model";await window.yibiao.config.save({...c,model_name:name,text_model_profiles:{...c.text_model_profiles,custom:{...c.text_model_profiles.custom,model_name:name}}});})()');holdNext=true;await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'HEADER_RUNNING');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await waitFor(()=>Boolean(releaseInterrupted),'等待运行中布局');await uiWait('document.querySelector(".factory-chat-waiting-dots i")');assert(await evaluate('getComputedStyle(document.querySelector(".factory-chat-waiting-dots i")).animationName!=="none"'));await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});assert(await evaluate('getComputedStyle(document.querySelector(".factory-chat-waiting-dots i")).animationName==="none"'));await send('Emulation.setEmulatedMedia',{features:[]});await uiWait('document.querySelector(".factory-chat-composer .factory-composer-model-trigger").textContent.includes("long-context")');
 await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');await delay(400);for(const width of [1512,1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const h=document.querySelector(".factory-chat-heading"),meta=h.querySelector(".factory-chat-heading-meta").getBoundingClientRect(),actions=h.querySelector(".factory-chat-heading-actions"),group=actions.getBoundingClientRect(),bs=[...actions.querySelectorAll(":scope > button,:scope > details > summary")].map(e=>e.getBoundingClientRect());return h.scrollWidth<=h.clientWidth+1&&(meta.right<=group.left+1||meta.bottom<=group.top+1)&&bs.every((a,i)=>bs.every((b,j)=>i===j||a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1))&&new Set(bs.map(b=>Math.round(b.height))).size===1;})()'),'长标题及操作区不得重叠或横向溢出，高度一致');assert(await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();return a.height>b.height*1.3&&a.height>220;})()'),'对话阅读区应占据主要可用高度 '+width+' '+JSON.stringify(await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();return {messages:a.height,composer:b.height};})()')));const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'标题栏操作区-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');releaseInterrupted();await uiWait('!document.querySelector(".factory-chat-live")');assert(!await evaluate('Boolean(document.querySelector(".factory-chat-waiting-dots,.factory-chat-state[data-active=true]"))'),'完成后停止状态动画');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 const workspace=await evaluate('(async()=>{const c=await window.yibiao.factory.conversationGet((await window.yibiao.factory.conversationList())[0].id);return {id:c.workspace.id,root:c.workspace.root,conversationId:c.id,title:c.title};})()');fs.writeFileSync(path.join(workspace.root,'source/index.html'),'<html><h1>宝宝成长记录预览</h1><button onclick="this.textContent=43">42</button></html>','utf8');fs.writeFileSync(path.join(workspace.root,'source/package.json'),JSON.stringify({scripts:{test:'node app.js'}}),'utf8');fs.writeFileSync(path.join(workspace.root,'source/app.js'),'const answer = 42;\nconsole.log(answer);','utf8');

 if(process.env.FACTORY_VERIFY_FOCUS==='conversation-delivery'){fs.writeFileSync(path.join(workspace.root,'source/app.js'),'const answer = 43;\nconsole.log(answer);','utf8');await require('./factory-delivery-desktop-flow.cjs')({button,evaluate,uiWait,send,delay,fs,path,shots,workspace,assert});console.log('交付截图：'+shots);return;}
 assert(await evaluate('!document.querySelector(".factory-chat-messages .factory-turn-record,.factory-chat-messages .factory-turn-outcome")'),'对话尾部不重复展示本轮状态区');await button('查看成果');await uiWait('document.querySelector(".factory-conversation-results")');
 assert(await evaluate('document.querySelector(".factory-conversation-results").textContent.includes("尚未确认交付验收")'),'执行结束不等于项目已验收');
 fs.writeFileSync(path.join(workspace.root,'requirement.md'),'# 需求规格\n\n当前工作区交付文档。','utf8');await button('交付物');await uiWait('document.querySelector(".factory-deliverables-document")?.textContent.includes("当前工作区交付文档")');assert(await evaluate('document.querySelector(".factory-deliverables-heading").textContent.includes("当前工作区")'),'当前交付物明确来源');
 await button('文件');await uiWait('document.querySelector(".factory-result-file-list")?.textContent.includes("source/index.html")');await evaluate('Array.from(document.querySelectorAll(".factory-result-file-list button")).find(b=>b.textContent==="source/index.html").click()');await uiWait('document.querySelector(".factory-result-reader").textContent.includes("宝宝成长记录预览")');
 await button('应用预览');
 await preview.verify('43');
 for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');for(const width of [1512,700]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('document.querySelector(".factory-chat-page").scrollWidth<=document.querySelector(".factory-chat-page").clientWidth+1'),'成果区宽窄布局无页面横向溢出');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话成果-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}}
 // 预览服务持续占用工作区，停止后再执行检查。
 await button('验证');
 await uiWait('document.querySelector(".factory-conversation-results [role=status]")?.textContent.includes("停止预览")');
 assert(await evaluate('Array.from(document.querySelectorAll(".factory-conversation-results button")).find(b=>b.textContent==="运行检查").disabled'),'预览占用期间禁止运行检查');
 await button('应用预览');
 await button('停止预览');
 await uiWait('!document.querySelector(".factory-application-preview [data-state=ready],.factory-application-preview [data-state=stopping]")');
 await uiWait('(async()=>!(await window.yibiao.factory.projectGet('+JSON.stringify(workspace.id)+')).sopOwner)()');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await button('验证');await uiWait('document.querySelector(".factory-script-origin")');assert(await evaluate('document.querySelector(".factory-conversation-results").textContent.includes("source/package.json")'),'成果验证展示实际脚本来源');const previousCheckId=await evaluate('(async()=>(await window.yibiao.factory.projectGet('+JSON.stringify(workspace.id)+')).runs.at(-1).id)()');await button('运行检查');await uiWait('document.querySelector("[role=alertdialog],[role=dialog]")?.textContent.includes("运行项目检查")');await evaluate('Array.from(document.querySelectorAll("[role=alertdialog] button,[role=dialog] button")).find(b=>b.textContent.trim()==="运行检查").click()');await uiWait('(async()=>{const p=await window.yibiao.factory.projectGet('+JSON.stringify(workspace.id)+');return p.runs.at(-1).id!=='+JSON.stringify(previousCheckId)+'&&p.runs.at(-1).status==="passed";})()');await button('刷新成果');await uiWait('document.querySelector(".factory-result-check summary")?.textContent.includes("当前源码检查通过")');await uiWait('document.querySelector(".factory-conversation-results button[aria-label=刷新成果]:not(:disabled)")');fs.appendFileSync(path.join(workspace.root,'source/app.js'),'\n// later change','utf8');await button('刷新成果');await uiWait('document.querySelector(".factory-result-check summary")?.textContent.includes("旧版本通过 · 需重新验证")');await button('版本与恢复');await uiWait('document.querySelector(".factory-conversation-results").textContent.includes("自动源码版本")');await button('概览');await button('打开对话工作区');await uiWait('document.querySelector(".factory-project-file-list")');await evaluate('Array.from(document.querySelectorAll(".factory-project-file-list button")).find(b=>b.textContent.includes("source/")).click()');await uiWait('Array.from(document.querySelectorAll(".factory-project-file-list button")).some(b=>b.textContent.includes("app.js"))');await evaluate('Array.from(document.querySelectorAll(".factory-project-file-list button")).find(b=>b.textContent.includes("app.js")).click()');await uiWait('document.querySelector(".factory-highlight-editor .hljs-keyword")');
 assert(await evaluate('document.querySelector("textarea[aria-label=代码内容]").value.includes("answer")'),'代码编辑原文存在且语法高亮');assert(await evaluate('getComputedStyle(document.querySelector(".factory-highlight-editor textarea")).backgroundColor==="rgba(0, 0, 0, 0)"'),'输入层透明，高亮层可见');await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=代码内容]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"const answer = 43;\\nconsole.log(answer);");t.dispatchEvent(new Event("input",{bubbles:true}));})()');await uiWait('!Array.from(document.querySelectorAll(".factory-project-editor button")).find(b=>b.textContent.includes("保存代码")).disabled');await evaluate('Array.from(document.querySelectorAll(".factory-project-editor button")).find(b=>b.textContent.includes("保存代码")).click()');await uiWait('(async()=>{return (await window.yibiao.factory.projectReadFile({id:'+JSON.stringify(workspace.id)+',file:"source/app.js"})).content.includes("43");})()');
 await button('Git 改动');await uiWait('document.querySelector(".factory-version-history")');assert(await evaluate('document.querySelector(".factory-version-history").textContent.includes("手动保存")'),'工作区自动保存真实Git版本');assert(!await evaluate('document.querySelector(".factory-project-editor").textContent.includes("fatal:")'),'不向用户直接抛出Git原始错误');
 await button('构建与测试');assert(await evaluate('document.querySelector(".factory-script-origin").textContent.includes("source/package.json")'),'脚本来源为真实源码子目录');assert(await evaluate('document.querySelector("select[aria-label=项目脚本]").value==="test"'),'唯一脚本自动选中并显示命令');await evaluate('document.querySelector(".factory-script-origin button").click()');await uiWait('document.querySelector("textarea[aria-label=代码内容]")?.value.includes("scripts")');assert(await evaluate('document.querySelector(".factory-project-editor h2").textContent==="source/package.json"'),'点击脚本来源打开实际文件');
 for(const tab of ['代码编辑','编码 Agent','构建与测试']){await button(tab);for(const width of [1280,700]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('document.querySelector(".factory-project-page").scrollWidth<=document.querySelector(".factory-project-page").clientWidth+1'),'工作区无横向溢出');if(tab==='编码 Agent')assert(await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=开发任务]").getBoundingClientRect(),p=document.querySelector(".factory-project-editor").getBoundingClientRect();return t.width>p.width*.8&&t.height>=120;})()'),'开发任务输入框充满内容区');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'工作区-'+tab+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}}
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 await evaluate('(async()=>{await window.yibiao.factory.conversationCreate({executor:"model"});})()');
 for(let round=0;round<2;round++){
   await button('返回工作台');await uiWait('document.querySelector(".factory-chat-heading")');
   await uiWait('document.querySelector(".factory-chat-select[aria-current=true] strong")?.textContent==='+JSON.stringify(workspace.title));
   assert(await evaluate('document.querySelector(".factory-chat-select[aria-current=true] strong").textContent==='+JSON.stringify(workspace.title)),'多个对话中返回原对话，第'+(round+1)+'次');
   assert(await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("HEADER_WORKSPACE")'),'原对话消息恢复');
   if(round===0){await button('查看成果');await uiWait('document.querySelector(".factory-conversation-results")');await button('打开对话工作区');await uiWait('document.querySelector(".factory-project-page")');}
 }
 await evaluate('localStorage.setItem("factory-active-requirement",'+JSON.stringify(stagedId)+')');await navigateFactory('流程任务');await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("对话衔接界面验收")');
 await button('运行工作区');await uiWait('document.querySelector(".factory-project-page")');await button('返回工作台');await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("对话衔接界面验收")');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await navigateFactory('开发对话');await uiWait('document.querySelector("textarea[aria-label=开始需求]")');const tasksBeforeFlow=await evaluate('(async()=>(await window.yibiao.factory.requirementList()).length)()');
 await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=开始需求]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"FLOW_PROPOSAL_DESKTOP");t.dispatchEvent(new Event("input",{bubbles:true}));})()');await button('开始对话');await uiWait('document.querySelector(".factory-workflow-proposal")');assert.equal(await evaluate('(async()=>(await window.yibiao.factory.requirementList()).length)()'),tasksBeforeFlow,'未确认建议时不创建任务');assert(await evaluate('document.querySelector(".factory-workflow-proposal").textContent.includes("由你复核")'),'方案显示人工复核节点');
 await button('确认执行方案');await uiWait('document.querySelector("input[aria-label=对话任务标题]")?.value==="对话流程建议验收"');await button('确认并启动流程');await uiWait('document.querySelector(".factory-chat-flow-inspector .factory-embedded-controls")?.textContent.includes("对话流程建议验收")');const proposalTask=await evaluate('(async()=>(await window.yibiao.factory.requirementList()).find(item=>item.title==="对话流程建议验收").id)()');await uiWait('(async()=>{const task=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return task.status==="waiting"&&task.nodes[task.cursor].id==="requirements_check";})()');await uiWait('document.querySelector(".factory-chat-flow-inspector").textContent.includes("进行复核")');assert(await evaluate('Boolean(document.querySelector(".factory-chat-page"))'),'启动后留在对话工作台');async function askControl(text,op){await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=开发消息]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}));})()');await button('发送');await uiWait('!document.querySelector(".factory-chat-live")&&Array.from(document.querySelectorAll(".factory-workflow-control[data-operation='+op+']")).some(e=>e.textContent.includes("待你确认"))');}
 await askControl('暂停这个流程，保存检查点','pause');assert.equal(await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).status)()'),'waiting','确认暂停前任务仍等待复核');await button('确认暂停');await uiWait('document.querySelector(".factory-workflow-control[data-operation=pause]").textContent.includes("已暂停并保存检查点")');assert.equal(await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).status)()'),'paused');await askControl('继续这个流程','resume');await button('确认继续');await uiWait('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).status==="waiting")()');await askControl('查看这个流程的进度','inspect');await button('查看任务与复核');await uiWait('document.querySelector(".factory-chat-flow-inspector")');await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');const controlShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话流程操作卡片.png'),Buffer.from(controlShot.data,'base64'));
assert(await evaluate('!document.querySelector(".factory-chat-messages .factory-turn-outcome,.factory-chat-messages .factory-turn-record")'),'消息尾部不再重复占用状态卡区域');await evaluate('(()=>{document.querySelector(".factory-req-timeline > details").open=true;document.querySelector(".factory-req-timeline button[aria-current=step]").click();})()');await uiWait('document.querySelector(".factory-node-details")?.textContent.includes("等待你在")');assert(await evaluate('document.querySelector(".factory-node-details h3").textContent==="复核需求规格"'),'无产物的人工复核节点可查看');await evaluate('Array.from(document.querySelectorAll(".factory-req-timeline button")).find(button=>button.textContent.includes("开发实现")).click()');await uiWait('document.querySelector(".factory-node-details")?.textContent.includes("尚未执行到此节点")');assert(await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).nodes[(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).cursor].id==="requirements_check")()'),'查看后续节点不会执行或改变流程');await evaluate('document.querySelector(".factory-req-timeline button").click()');await uiWait('document.querySelector(".factory-node-details")?.textContent.includes("requirement.md")');await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');await delay(250);const nodeShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'流程节点详情.png'),Buffer.from(nodeShot.data,'base64'));await evaluate('Array.from(document.querySelectorAll(".factory-req-tabs button")).find(b=>b.textContent.includes("阶段产物")).click()');await uiWait('document.querySelector(".factory-requirement-embedded .factory-deliverables-list")?.textContent.includes("需求规格说明书")');assert(await evaluate('document.querySelector(".factory-requirement-embedded .factory-deliverables-list").textContent.includes("待生成")'),'流程任务列出待生成的交付文档');
 // 侧栏的阶段产物只列文件，正文需切到成果验收展开核对。
 await button('成果验收');
 await uiWait('document.querySelector(".factory-requirement-embedded .factory-evidence-list summary")?.textContent.includes("requirement.md")');
 await evaluate('document.querySelector(".factory-requirement-embedded .factory-evidence-list details:not([open]) > summary")?.click()');
 await uiWait('document.querySelector(".factory-requirement-embedded .factory-review-document")?.textContent.includes("实现并验证加法函数")');
 await evaluate('document.querySelector(".factory-req-timeline > details").open=false');
 await button('进行复核');await uiWait('document.querySelector(".factory-req-dialog .factory-review-evidence")');await button('复核通过，进入下一阶段');await uiWait('(async()=>{const task=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return task.status==="waiting"&&task.nodes[task.cursor].id==="design_check";})()');
 await askControl('接管这个流程','takeover');await button('暂停并接管');await uiWait('document.querySelector(".factory-workflow-control[data-operation=takeover]").textContent.includes("已创建接管对话")');await button('打开接管对话');await uiWait('document.querySelector(".factory-chat-heading-meta").textContent.includes("接管")');assert.equal(await evaluate('(async()=>{const source=(await window.yibiao.factory.conversationList()).find(item=>item.title==="FLOW_PROPOSAL_DESKTOP");const origin=await window.yibiao.factory.conversationGet(source.id);const receipt=origin.messages.find(item=>item.workflowControl?.operation==="takeover").workflowControl.receipt;return (await window.yibiao.factory.conversationGet(receipt.conversationId)).takeoverRequirementId;})()'),proposalTask);await evaluate('Array.from(document.querySelectorAll(".factory-chat-select")).find(button=>button.textContent.includes("FLOW_PROPOSAL")).click()');await uiWait('document.querySelector(".factory-workflow-proposal")');await askControl('继续这个流程','resume');await button('确认继续');await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return t.status==="waiting"&&t.nodes[t.cursor].id==="design_check";})()');await button('查看运行进度');await uiWait('document.querySelector(".factory-chat-flow-inspector")');
 await button('更多操作');await button('打开本次运行工作区');await uiWait('document.querySelector(".factory-project-page")');await button('返回工作台');await uiWait('document.querySelector(".factory-chat-flow-inspector .factory-embedded-controls")?.textContent.includes("对话流程建议验收")');assert(await evaluate('document.querySelector(".factory-workflow-proposal").textContent.includes("查看运行进度")'),'从流程工作区返回后保留原对话与流程侧栏');
 await button('进行复核');await uiWait('document.querySelector("textarea[aria-label=需求复核意见]")');await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=需求复核意见]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"待确认设计边界");t.dispatchEvent(new Event("input",{bubbles:true}));})()');await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await button('收起流程');await uiWait('document.querySelector("[role=alertdialog],[role=dialog]")?.textContent.includes("还有未保存内容")');await evaluate('Array.from(document.querySelectorAll("[role=alertdialog] button,[role=dialog] button")).find(b=>b.textContent.trim()==="取消").click()');assert(await evaluate('Boolean(document.querySelector(".factory-chat-flow-inspector"))'),'取消离开保留流程');await button('进行复核');await uiWait('document.querySelector("textarea[aria-label=需求复核意见]")?.value==="待确认设计边界"');await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=需求复核意见]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"");t.dispatchEvent(new Event("input",{bubbles:true}));})()');await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');
 const beforeReturn=await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).reviewId)()');await button('进行复核');await uiWait('document.querySelector("textarea[aria-label=需求复核意见]")');await evaluate('(()=>{const t=document.querySelector("textarea[aria-label=需求复核意见]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"补充验收边界");t.dispatchEvent(new Event("input",{bubbles:true}));})()');await button('退回修改');await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return t.status==="waiting"&&t.reviewId!=='+JSON.stringify(beforeReturn)+';})()');await uiWait('document.querySelector(".factory-rework-summary")?.textContent.includes("内容已更新")');await button('复核与返工 2');assert(await evaluate('document.querySelector(".factory-review-evidence").textContent.includes("补充验收边界")'),'返工历史保留用户意见');await button('阶段文档');await button('更多操作');await button('停止流程');await uiWait('document.querySelector(".factory-chat-flow-inspector .factory-embedded-controls")?.textContent.includes("已停止")');await evaluate('(()=>{document.querySelector(".factory-req-timeline > details").open=true;Array.from(document.querySelectorAll(".factory-req-timeline button")).find(button=>button.textContent.includes("软件设计说明")).click();})()');await uiWait('document.querySelector(".factory-node-details")?.textContent.includes("从此阶段重新执行")');await button('从此阶段重新执行');await uiWait('document.querySelector("[role=alertdialog],[role=dialog]")?.textContent.includes("从此阶段重新执行")');await evaluate('Array.from(document.querySelectorAll("[role=alertdialog] button,[role=dialog] button")).find(button=>button.textContent.trim()==="重新执行").click()');await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return t.status==="waiting"&&t.nodes[t.cursor].id==="design_check";})()');await button('成果验收');await evaluate('document.querySelector(".factory-req-timeline > details").open=false');
 for(const theme of ['classic','aurora','dark'])for(const width of [1512,700]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(150);assert(await evaluate('document.querySelector(".factory-chat-page").scrollWidth<=document.querySelector(".factory-chat-page").clientWidth+1'),'对话流程侧栏不造成页面横向溢出');assert(await evaluate('(()=>{const e=document.querySelector(".factory-requirement-embedded");return e.scrollWidth<=e.clientWidth+1;})()'),'流程侧栏本身不横向溢出');await evaluate('document.querySelector(".factory-rework-summary")?.scrollIntoView({block:"center"})');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话流程-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 for(const next of ['development_check','accept']){
   await button('进行复核');
   await uiWait('document.querySelector("textarea[aria-label=需求复核意见]")');
   await button(next==='accept'?'用例复核通过，开始开发':'复核通过，进入下一阶段');
   if(next==='accept'){
     // 用例复核后须选择开发范围并确认各批产物，流程才能进入交付复核。
     const currentPlan = '(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).developmentPlan';
     await button('选择模块');
     await uiWait('document.querySelector(".factory-development-modes label:last-of-type input")');
     await evaluate('document.querySelector(".factory-development-modes label:last-of-type input").click()');
     await button('开发全部剩余模块');
     await uiWait('!document.querySelector(".factory-development-dialog")');
     const moduleCount=await evaluate('(async()=>'+currentPlan+'.modules.length)()');
     for(let batch=0;batch<moduleCount;batch++){
       await uiWait('(async()=>["review","completed"].includes('+currentPlan+'.status))()');
       if(await evaluate('(async()=>'+currentPlan+'.status==="completed")()'))break;
       await button('预览并确认');
       await uiWait('document.querySelector(".factory-development-review-dialog")');
       const approval=await evaluate('document.querySelector(".factory-development-review-dialog .app-dialog-actions .factory-primary").textContent');
       assert.ok(['确认本批，进入后续验收','确认并继续下一模块'].includes(approval),approval);
       await button(approval);
       await uiWait('!document.querySelector(".factory-development-review-dialog")');
       if(approval==='确认本批，进入后续验收')break;
     }
     await button('成果验收');
   }
   await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+');return t.status==="waiting"&&t.nodes[t.cursor].id==='+JSON.stringify(next)+';})()');
 }
 await uiWait('document.querySelector(".factory-chat-flow-inspector .factory-embedded-controls")?.textContent.includes("待你复核")');await button('检查结果');await uiWait('document.querySelector(".factory-review-evidence").textContent.includes("当前源码检查通过")');await button('应用预览');await uiWait('document.querySelector(".factory-review-evidence .factory-application-preview select")');assert(await evaluate('!document.querySelector(".factory-review-evidence iframe")'));await evaluate('document.querySelector(".factory-review-evidence .factory-application-preview").scrollIntoView({block:"center"})');const acceptanceShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'成果验收预览.png'),Buffer.from(acceptanceShot.data,'base64'));await button('代码改动');await uiWait('document.querySelector(".factory-review-evidence").textContent.includes("当前未提交改动")');await button('进行复核');await uiWait('document.querySelector("textarea[aria-label=需求复核意见]")');await button('复核通过并继续交付');await uiWait('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(proposalTask)+')).status==="completed")()');console.log('成果验收通过：退回意见、真实文档更新、重提复核、当前源码测试依据、隔离应用预览、代码差异与最终交付。');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await button('收起流程');await uiWait('!document.querySelector(".factory-chat-flow-inspector")');await uiWait('document.querySelector(".factory-workflow-proposal").textContent.includes("查看运行进度")');await button('查看运行进度');await uiWait('document.querySelector(".factory-chat-flow-inspector")');assert.equal(await evaluate('(async()=>(await window.yibiao.factory.requirementList()).length)()'),tasksBeforeFlow+1,'再次查看方案只打开已有任务');await button('收起流程');
 await require('./factory-delivery-desktop-flow.cjs')({button,evaluate,uiWait,send,delay,fs,path,shots,workspace,assert});
 await navigateFactory('流程模板');
 await uiWait('document.querySelector(".factory-req-catalog")');
 await navigateFactory('开发对话');
 await uiWait('document.querySelector(".factory-home-tasks")');
 await evaluate('Array.from(document.querySelectorAll(".factory-home-tasks nav button")).find(b=>b.textContent.trim().startsWith("最近任务")).click()');
 await uiWait('Array.from(document.querySelectorAll(".factory-home-task")).some(item=>item.textContent.includes("对话流程建议验收"))');const homeShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'需求入口与任务待办.png'),Buffer.from(homeShot.data,'base64'));
 console.log('产品流程通过：首页直接输入、流程工作区往返、复核意见离开保护、助手方案待确认、一键创建并启动、对话内查看与复核、阶段真实推进、复用已关联任务、三主题宽窄侧栏、首页待办。');
 console.log('对话成果通过：真实文件与操作时快照、进展说明、隔离预览实际交互、命令及退出码、源码变化后验证失效、三主题宽窄布局。');
 console.log('工作区返回验证通过：多个对话中恢复来源对话、连续两次往返、原消息恢复、流程任务精确返回。');
 console.log('桌面通过：真实文件读写记录、原始JSON折叠、摘要辅助入口与独立阅读、用户右侧与助手左侧、长标题与操作区对齐、等待动画与思考中、减少动态效果与完成后停止、同一回复节点持续更新、思考展开状态保留、向上阅读不强制滚动、六项参考始终可见、输入区无内部滚动、真实鼠标拖拽扩大输入框、方向键缩小输入框、Enter发送、Shift+Enter换行、中文选字不误发、即时正文、思考默认折叠、宽窄回复区大于输入区且无重叠、默认入口、对话转任务、来源跳转、删除确认与取消、删除当前对话后的空态、关联任务保留、宽窄删除按钮间距、统一关闭按钮、未保存关闭确认及取消保留、四类管理弹窗关闭、三主题表单。截图：'+shots);
}catch(error){console.error(error);if(send){try{console.error(await evaluate('document.body.innerText.slice(-2200)'));}catch{}}process.exitCode=1;}finally{socket?.close();await stop(electron);await stop(vite);model.close();fs.rmSync(root,{recursive:true,force:true});}})();
