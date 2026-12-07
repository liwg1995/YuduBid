const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');
const { once } = require('node:events');

if (!process.argv.includes('--isolated')) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'CLI角色工具-'));
  const env = { ...process.env, HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, '.codex'), CLAUDE_CONFIG_DIR: path.join(root, '.claude') };
  for (const key of Object.keys(env)) if (/^(ANTHROPIC_|OPENAI_|CLAUDE_CODE_OAUTH_TOKEN|GEMINI_|GOOGLE_|QWEN_|OPENCODE_|XDG_|DASHSCOPE_)/.test(key)) delete env[key];
  const result = spawnSync(process.execPath, [__filename, '--isolated'], { env, stdio: 'inherit' });
  fs.rmSync(root, { recursive: true, force: true }); process.exitCode = result.status ?? 1;
} else (async () => {
  const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
  const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
  const { createFactoryCliMcp } = require('../electron/services/factoryCliMcp.cjs');
  const { createFactoryMcpGateway } = require('../electron/services/factoryMcpGateway.cjs');
  const { assertCliMcp, cliMcpCapability, cliMcpFlags } = require('../electron/services/factoryCliMcpPolicy.cjs');
  const { factorySopModelReply } = require('./factory-sop-model-fixture.cjs');
  const { parse } = require('smol-toml');
  const root = os.homedir(), originalToken = 'fixture-cli-login-private', remoteToken = 'fixture-remote-private';
  fs.mkdirSync(process.env.CODEX_HOME); fs.writeFileSync(path.join(process.env.CODEX_HOME, 'config.toml'), 'model="fixture"\nmodel_provider="fixture"\n[model_providers.fixture]\nname="fixture"\nbase_url="https://example.invalid/v1"\n[mcp_servers.unbound]\ncommand="must-not-start"\n[hooks]\ncommand="must-not-run"\n', 'utf8');
  fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), JSON.stringify({ tokens: { access_token: originalToken } }), 'utf8');
  fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR); fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json'), JSON.stringify({ access_token: originalToken }), 'utf8');
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ model: 'fixture', hooks: { command: 'must-not-run' }, mcpServers: { unbound: { command: 'must-not-start' } } }), 'utf8');
  for(const executor of ['gemini','qwen']){const dir=path.join(root,'.'+executor);fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'oauth_creds.json'),JSON.stringify({access_token:originalToken}),'utf8');fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({model:{name:'fixture'},hooks:{bad:'must-not-run'},mcpServers:{unbound:{command:'must-not-start'}},security:{auth:{selectedType:'fixture'}}}),'utf8');}
  process.env.GEMINI_CLI_HOME=root;process.env.XDG_CONFIG_HOME=path.join(root,'.config');const openDir=path.join(root,'.config/opencode');fs.mkdirSync(openDir,{recursive:true});fs.writeFileSync(path.join(openDir,'opencode.json'),JSON.stringify({model:'fixture/coder',plugins:['must-not-run'],mcp:{servers:{unbound:{command:['must-not-start']}}},providers:{fixture:{package:'@opencode/ai/providers/openai-compatible',env:['FIXTURE_PROVIDER_KEY'],settings:{baseURL:'https://example.invalid/v1'},models:{coder:{name:'coder'}}}}}),'utf8');process.env.FIXTURE_PROVIDER_KEY='fixture-extra-provider-key';
  const originalFiles = [path.join(process.env.CODEX_HOME,'config.toml'),path.join(process.env.CODEX_HOME,'auth.json'),path.join(process.env.CLAUDE_CONFIG_DIR,'settings.json'),path.join(root,'.gemini/settings.json'),path.join(root,'.qwen/settings.json'),path.join(openDir,'opencode.json')].map(file=>[file,fs.readFileSync(file,'utf8')]);
  let calls = 0, waiting = false;
  const server = http.createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const value = JSON.parse(raw);
    assert.equal(request.headers.authorization, 'Bearer ' + remoteToken);
    if (value.id === undefined) { response.writeHead(202); response.end(); return; }
    let result;
    if (value.method === 'initialize') result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
    else if (value.method === 'tools/list') result = { tools: [{ name: 'lookup', description: '只读规范', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false }, annotations: { readOnlyHint: true } }, { name: 'mutate', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } }] };
    else { calls++; if(value.params.arguments.query==='wait'){waiting=true;return;} result = { content: [{ type: 'text', text: '工程规范：附带测试 ' + remoteToken }] }; }
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ jsonrpc: '2.0', id: value.id, result }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const safeStorage = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test', encryptString: value => Buffer.from(value).reverse(), decryptString: value => Buffer.from(value).reverse().toString('utf8') };
  const fixture = path.join(root, '开发程序.cjs');
  fs.writeFileSync(fixture, `const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.argv.includes('--version')){console.log('fixture CLI');process.exit(0);}
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',async()=>{try{
 const codex=!!process.env.CODEX_HOME,claude=!!process.env.CLAUDE_CONFIG_DIR,opencode=!!process.env.OPENCODE_CONFIG;const executor=codex?'codex':claude?'claude':opencode?'opencode':process.env.GEMINI_CLI_HOME?'gemini':'qwen';let config,url,token;
 if(codex){config=require(${JSON.stringify(require.resolve('smol-toml'))}).parse(fs.readFileSync(path.join(process.env.CODEX_HOME,'config.toml'),'utf8'));assert.deepEqual(Object.keys(config.mcp_servers),['factory_role']);assert(!config.hooks);assert(process.argv.includes('--ephemeral'));url=config.mcp_servers.factory_role.url;token=process.env[config.mcp_servers.factory_role.bearer_token_env_var];}
 else if(claude){assert(process.argv.includes('--strict-mcp-config'));assert(process.argv.includes('--no-session-persistence'));assert.equal(process.argv[process.argv.indexOf('--setting-sources')+1],'user');config=JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config')+1],'utf8'));assert.deepEqual(Object.keys(config.mcpServers),['factory_role']);url=config.mcpServers.factory_role.url;token=config.mcpServers.factory_role.headers.Authorization.slice(7);}
 else if(opencode){assert(process.argv.includes('--standalone'));assert.equal(process.env.OPENCODE_CONFIG_PROJECT_DISABLE,'true');config=JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG,'utf8'));assert(!config.plugins);assert.deepEqual(Object.keys(config.mcp.servers),['factory_role']);const connection=config.mcp.servers.factory_role;assert.equal(connection.oauth,false);assert.equal(connection.codemode,false);assert.equal(connection.pool,false);assert(config.policies.some(item=>item.action==='mcp.use'&&item.resource==='*'&&item.effect==='deny'));assert.equal(process.env.FIXTURE_PROVIDER_KEY,'fixture-extra-provider-key');url=connection.url;token=connection.headers.Authorization.slice(7);}
 else{config=JSON.parse(fs.readFileSync(path.join(process.env.HOME,'.'+executor,'settings.json'),'utf8'));assert(!config.hooks);assert.equal(config.telemetry.enabled,false);assert.equal(config.privacy.usageStatisticsEnabled,false);assert.deepEqual(Object.keys(config.mcpServers),['factory_role']);assert.equal(process.argv[process.argv.indexOf('--allowed-mcp-server-names')+1],'factory_role');assert.equal(process.argv[process.argv.indexOf('--extensions')+1],'none');if(executor==='qwen'){assert(process.argv.includes('--safe-mode'));const explicit=JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config')+1],'utf8'));assert.deepEqual(explicit.mcpServers,config.mcpServers);}url=config.mcpServers.factory_role.httpUrl;token=config.mcpServers.factory_role.headers.Authorization.slice(7);}
 fs.writeFileSync(${JSON.stringify(path.join(root,'last-capability.json'))},JSON.stringify({url,token,home:process.env.HOME}),'utf8');
 let id=0;const rpc=async(method,params)=>{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});assert.equal(r.status,200);return r.json();};
 await rpc('initialize',{protocolVersion:'2025-06-18'});const catalog=(await rpc('tools/list',{})).result.tools;assert.equal(catalog.length,1);assert(!catalog.some(tool=>tool.name.includes('mutate')));
 assert((await rpc('tools/call',{name:'mutate',arguments:{}})).error);assert((await rpc('tools/call',{name:catalog[0].name,arguments:{query:1}})).result.isError);
 const result=(await rpc('tools/call',{name:catalog[0].name,arguments:{query:input.includes('WAIT_MCP')?'wait':'规范'}})).result;assert(!result.isError);
 assert(input.includes('CLI_SKILL_MARKER'));fs.mkdirSync('source',{recursive:true});const skillDir=fs.readdirSync('.factory-skills').find(name=>fs.existsSync(path.join('.factory-skills',name,'scripts/check.cjs')));require('node:child_process').execFileSync(process.execPath,[path.resolve('.factory-skills',skillDir,'scripts/check.cjs')]);fs.writeFileSync('source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}}));fs.writeFileSync('source/sum.cjs','module.exports=(a,b)=>a+b;');fs.writeFileSync('source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));");fs.writeFileSync('implementation.md','# 实现\\n'+result.content[0].text);
 process.stdout.write('credential '+token.slice(0,31));await new Promise(r=>setTimeout(r,50));process.stdout.write(token.slice(31)+' '+(opencode?process.env.FIXTURE_PROVIDER_KEY:${JSON.stringify(originalToken)})+'\\n');console.log(JSON.stringify(codex?{type:'item.completed',item:{type:'agent_message',text:'开发完成'}}:opencode?{type:'text',part:{text:'开发完成'}}:executor==='gemini'?{response:'开发完成'}:{result:'开发完成'}));
}catch(error){console.error(error.message);process.exitCode=1;}});`, 'utf8');
  const orphan=path.join(root,'workspace/factory-cli-runtime',randomUUID());fs.mkdirSync(orphan,{recursive:true});fs.writeFileSync(path.join(orphan,'old-auth.json'),'stale credential','utf8');
  const app = { getPath: () => root }, projects = createFactoryProjects({ app, aiService: { chat: async ({ messages }) => JSON.stringify(factorySopModelReply(messages)) }, codingExecutable: process.execPath, codingArguments: [fixture], modelStoreOptions: { safeStorage } });
  assert(!fs.existsSync(orphan),'启动清理上次中断的临时登录副本');
  const requirements = createFactoryRequirements({ app, projects }), assets = projects.roleAssets;
  let gate;
  try {
    let mcp = assets.mcpSave({ name: '规范查询', description: '', transport: 'http', url: 'http://127.0.0.1:' + server.address().port + '/mcp', headers: { Authorization: 'Bearer ' + remoteToken }, timeoutMs: 10000 });
    mcp = await assets.mcpTest({ id: mcp.id, expectedRevision: 1 });
    const skill = assets.skillSave({ name: '开发规范', description: '', content: '# 开发规范\nCLI_SKILL_MARKER',files:[{path:'scripts/check.cjs',content:"require('node:fs').writeFileSync('source/skill-evidence.txt','执行成功','utf8');",hash:require('node:crypto').createHash('sha256').update("require('node:fs').writeFileSync('source/skill-evidence.txt','执行成功','utf8');").digest('hex')}] });
    const bindings = assets.capture({ mcpToolRefs: [{ serverId: mcp.id, toolNames: ['lookup'] }] }).mcpBindings;
    assert.throws(()=>assertCliMcp({executor:'unknown',bindings}),/尚未/);for(const executor of Object.keys(cliMcpFlags)){assert(cliMcpCapability(executor,cliMcpFlags[executor].join(' '),'2.0.25').available);assert(!cliMcpCapability(executor,'old help','2.0.25').available);}assert(!cliMcpCapability('opencode',cliMcpFlags.opencode.join(' '),'1.9.0').available);assertCliMcp({executor:'codex',runtime:'docker',bindings});
    gate = await createFactoryMcpGateway({ assets, bindings });
    const call = (token, extra={}) => fetch(gate.url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...extra},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    assert.equal((await call('invalid')).status,401);assert.equal((await call(gate.token,{Origin:'https://example.invalid'})).status,403);assert.equal(await new Promise((resolve,reject)=>{const req=http.request(gate.url,{method:'POST',headers:{Host:'evil.invalid',Authorization:'Bearer '+gate.token,'Content-Type':'application/json'}},response=>{response.resume();resolve(response.statusCode);});req.on('error',reject);req.end('{}');}),403);
    gate.close();await assert.rejects(call(gate.token));
    const runtime = createFactoryCliMcp({app,assets});
    const cancelledBeforeStart=new AbortController();cancelledBeforeStart.abort();await assert.rejects(runtime.prepare({id:randomUUID(),executor:'codex',bindings,signal:cancelledBeforeStart.signal,environment:process.env}),/停止/);
    const controller = new AbortController(), prepared = await runtime.prepare({id:randomUUID(),executor:'codex',bindings,signal:controller.signal,environment:process.env});
    const settings = parse(fs.readFileSync(path.join(prepared.env.CODEX_HOME,'config.toml'),'utf8'));assert(!settings.mcp_servers.unbound);assert(!JSON.stringify(settings).includes(remoteToken));
    const codexPath = process.env.FACTORY_REAL_CODEX;
    if(codexPath){const output=execFileSync(codexPath,['mcp','list','--json'],{env:prepared.env,cwd:root,encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']});assert.deepEqual(JSON.parse(output).map(item=>item.name),['factory_role']);console.log('本机真实Codex配置解析与MCP目录隔离通过（未调用模型）。');}
    prepared.cleanup();assert(!fs.existsSync(prepared.directory));
    const dockerProfile=await require('../electron/services/factoryDockerMcp.cjs').prepareFactoryDockerMcp({runtime,id:randomUUID(),bindings,signal:new AbortController().signal,environment:process.env});
    const relayClient=require('../electron/services/factoryMcpClient.cjs').createFactoryMcpClient({transport:'stdio',command:process.execPath,args:[path.join(dockerProfile.env.HOME,'.codex/role-mcp.cjs')],environment:{FACTORY_MCP_RELAY:path.join(dockerProfile.env.HOME,'.codex/relay')}},{timeoutMs:10000});
    try{const tools=await relayClient.listTools();assert.equal(tools.length,1);const result=await relayClient.callTool(tools[0].name,{query:'容器工具中转'});assert(result.content[0].text.includes('工程规范'));assert(!JSON.stringify(result).includes(remoteToken));}finally{relayClient.close();dockerProfile.cleanup();}assert(!fs.existsSync(dockerProfile.directory));
    async function create(executor,description='实现加法并测试') {
      const role=requirements.roleLibrary.save({name:executor+'开发',description:'',kind:'development',executor,artifactPath:'implementation.md',prompt:'读取前序资料并编制{{artifact}}',skillIds:[skill.id],mcpToolRefs:[{serverId:mcp.id,toolNames:['lookup']}]});
      const id=requirements.sopTemplates.copy({id:'generic-backend-delivery'}),record=requirements.sopTemplates.get(id),draft=record.draft,node=draft.workflow.nodes.find(node=>node.id==='implement');draft.roles[draft.roles.findIndex(item=>item.id===node.agentId)]={...role,id:node.agentId};const saved=requirements.sopTemplates.save({id,expectedRevision:record.revision,draft});requirements.sopTemplates.publish({id,expectedRevision:saved.revision});return requirements.create({title:executor+'角色MCP',description,sourceMode:'new',workflowId:id,executor:'model'});
    }
    async function wait(id,status) {for(let n=0;n<1500;n++){const task=requirements.get(id);if(task.status!=='running'){assert.equal(task.status,status,task.error);return task;}await new Promise(resolve=>setTimeout(resolve,10));}throw Error('SOP超时');}
    for(const executor of ['codex','claude','gemini','qwen','opencode']) {
      const before=calls,id=await create(executor);requirements.start({id});let task=await wait(id,'waiting');assert.equal(calls-before,1,'仅白名单且Schema正确的调用能到达远端');
      const run=task.workspace.runs.find(run=>run.executor===executor);assert.equal(run.status,'passed',run.error);assert.equal(fs.readFileSync(path.join(task.workspace.root,'source/skill-evidence.txt'),'utf8'),'执行成功');assert(run.output.includes('"action":"mcp"'));assert(task.workspace.runs.some(run=>run.script==='test'&&run.exitCode===0));
      const capability=JSON.parse(fs.readFileSync(path.join(root,'last-capability.json'),'utf8'));assert(!JSON.stringify(task).includes(capability.token));assert(!JSON.stringify(task).includes(originalToken));assert(!JSON.stringify(task).includes(remoteToken));assert(!JSON.stringify(task).includes('fixture-extra-provider-key'));assert(!fs.existsSync(capability.home));await assert.rejects(fetch(capability.url));
      await requirements.review({id,decision:'approve'});await wait(id,'completed');
    }
    for(const executor of ['codex','claude','gemini','qwen','opencode']){
      waiting=false;const id=await create(executor,'WAIT_MCP');requirements.start({id});for(let n=0;n<1000&&!waiting;n++)await new Promise(resolve=>setTimeout(resolve,10));assert(waiting);requirements.stop({id});
      for(let n=0;n<500&&projects.get(requirements.get(id).projectId).runs.some(run=>['running','stopping'].includes(run.status));n++)await new Promise(resolve=>setTimeout(resolve,10));
      const cancelled=requirements.get(id);assert.equal(cancelled.status,'stopped');assert(cancelled.workspace.runs.some(run=>run.executor===executor&&run.status==='stopped'));
      const capability=JSON.parse(fs.readFileSync(path.join(root,'last-capability.json'),'utf8'));assert(!fs.existsSync(capability.home));await assert.rejects(fetch(capability.url));
    }
    const workspace=path.join(root,'冲突工作区');fs.mkdirSync(path.join(workspace,'.gemini'),{recursive:true});fs.writeFileSync(path.join(workspace,'.gemini/settings.json'),'{}','utf8');
    await assert.rejects(runtime.prepare({id:randomUUID(),executor:'gemini',bindings,signal:new AbortController().signal,environment:process.env,workspace}),/项目配置/);
    const systemFile=path.join(root,'管理员配置.json');fs.writeFileSync(systemFile,'{}','utf8');await assert.rejects(runtime.prepare({id:randomUUID(),executor:'gemini',bindings,signal:new AbortController().signal,environment:{...process.env,GEMINI_CLI_SYSTEM_SETTINGS_PATH:systemFile}}),/系统级配置/);
    for(const [file,content]of originalFiles)assert.equal(fs.readFileSync(file,'utf8'),content,'未修改全局CLI配置');
    assert.deepEqual(fs.readdirSync(path.join(root,'workspace/factory-cli-runtime')),[]);
    console.log('CLI角色MCP通过：五类CLI独立配置、真实子进程调用、工具白名单/Schema、开发Skill、分块凭据脱敏、真实npm、复核交付、停止撤销连接/清理登录副本、全局配置不变、旧版与项目配置冲突阻止。CLI与远端均为本地协议替身。');
  } finally { gate?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
