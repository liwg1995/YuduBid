const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createFactoryRoleAssets } = require('../electron/services/factoryRoleAssets.cjs');
const { createFactoryMcpClient } = require('../electron/services/factoryMcpClient.cjs');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { factorySopModelReply, advanceDevelopmentFixture } = require('./factory-sop-model-fixture.cjs');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '角色技能与工具-'));
  const secret = 'private-mcp-fixture-token';
  const safeStorage = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test', encryptString: value => Buffer.from(value).reverse(), decryptString: value => Buffer.from(value).reverse().toString('utf8') };
  const schema = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false };
  let changed = false, remoteCalls = 0, sessionRequests = 0;
  const tool = () => ({ name: 'lookup', description: '只读中文规范', inputSchema: changed ? { type: 'object' } : schema, annotations: { readOnlyHint: true } });
  const server = http.createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    if (request.url === '/slow') return;
    if (body.method !== 'initialize') {
      assert.equal(request.headers['mcp-session-id'], 'fixture-session');
      assert.equal(request.headers['mcp-protocol-version'], '2025-06-18');
      sessionRequests++;
    }
    if (body.id === undefined) { response.writeHead(202); response.end(); return; }
    let result;
    if (body.method === 'initialize') result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
    else if (body.method === 'tools/list') result = body.params.cursor ? { tools: [{ name: 'mutate', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } }] } : { tools: [tool()], nextCursor: 'second' };
    else { assert.equal(body.method, 'tools/call'); remoteCalls++; result = { content: [{ type: 'text', text: '规范结果 ' + secret }], structuredContent: { token: secret } }; }
    response.setHeader('Mcp-Session-Id', 'fixture-session');
    const data = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
    if (body.method === 'tools/call') { response.setHeader('Content-Type', 'text/event-stream'); response.end('event: message\ndata: ' + data + '\n\n'); }
    else { response.setHeader('Content-Type', 'application/json'); response.end(data); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp';
  const file = path.join(root, '中文技能.md'); fs.writeFileSync(file, '# 编程规范\nSKILL_FROZEN_MARKER：输出必须可追踪。', 'utf8');
  const assets = createFactoryRoleAssets({ app: { getPath: () => root }, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) }, safeStorage });
  try {
    const skill = await assets.skillImport(); assert.equal(skill.name, '中文技能');
    let mcp = assets.mcpSave({ name: '本地规范查询', description: '', transport: 'http', url, headers: { Authorization: 'Bearer ' + secret }, timeoutMs: 1000 });
    assert(!JSON.stringify(mcp).includes(secret));
    assert.throws(() => assets.capture({ mcpToolRefs: [{ serverId: mcp.id, toolNames: ['lookup'] }] }), /检测/);
    mcp = await assets.mcpTest({ id: mcp.id, expectedRevision: 1 }); assert.equal(mcp.tools.length, 2);
    assert.equal(assets.capture({ mcpToolRefs: [{ serverId: mcp.id, toolNames: ['mutate'] }] }).mcpBindings[0].tools[0].readOnly,false);
    const frozen = assets.capture({ skillIds: [skill.id], mcpToolRefs: [{ serverId: mcp.id, toolNames: ['lookup'] }] });
    assert(!JSON.stringify(frozen).includes(secret));
    const active = assets.session(frozen.mcpBindings);
    try {
      await assert.rejects(active.call({ server: mcp.id, tool: 'mutate' }), /未绑定/); assert.equal(remoteCalls, 0);
      await assert.rejects(active.call({ server: mcp.id, tool: 'lookup', arguments: { query: 42 } }), /参数/); assert.equal(remoteCalls, 0);
      const value = await active.call({ server: mcp.id, tool: 'lookup', arguments: { query: '中文' } });
      assert(value.content.includes('规范结果')); assert(!JSON.stringify(value).includes(secret)); assert.equal(remoteCalls, 1);
      changed = true; await assert.rejects(active.call({ server: mcp.id, tool: 'lookup', arguments: {} }), /远端工具已变化/); assert.equal(remoteCalls, 1); changed = false;
    } finally { active.close(); }
    changed=true; const refreshed=await assets.mcpTest({id:mcp.id,expectedRevision:1}); assert.equal(refreshed.revision,2); assets.verify(frozen); assert.deepEqual(assets.get({kind:'mcp',id:mcp.id,revision:1}).tools.find(item=>item.name==='lookup').inputSchema,schema); changed=false; mcp=await assets.mcpTest({id:mcp.id,expectedRevision:2}); assert.equal(mcp.revision,3);
    assets.skillSave({ id: skill.id, expectedRevision: 1, name: skill.name, description: '', content: '# 新版技能' });
    assets.verify(frozen); assert(assets.instructions(frozen.skills).includes('SKILL_FROZEN_MARKER'));
    assert.throws(() => assets.verify({ ...frozen, skills: [{ ...skill, content: '伪造内容' }] }), /不匹配/);
    assets.remove({ kind: 'skill', id: skill.id, expectedRevision: 2 }); assets.verify(frozen);
    assert.throws(() => assets.capture({ skillIds: [skill.id] }), /移出/);

    const local = path.join(root, '本地服务.cjs'), pidFile = path.join(root, 'mcp.pid');
    fs.writeFileSync(local, `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(pidFile)},String(process.pid));require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(!m.id)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'stdio',version:'1'}}:m.method==='tools/list'?{tools:[{name:'echo',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]}:{content:[{type:'text',text:process.env.FIXTURE_TOKEN}]};console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));});`, 'utf8');
    const controller = new AbortController(), stdio = createFactoryMcpClient({ transport: 'stdio', command: process.execPath, args: [local], environment: { FIXTURE_TOKEN: secret } }, { signal: controller.signal, timeoutMs: 1000 });
    assert.equal((await stdio.listTools())[0].name, 'echo'); assert(!JSON.stringify(await stdio.callTool('echo', {})).includes(secret));
    const pid = Number(fs.readFileSync(pidFile, 'utf8')); controller.abort(); await new Promise(resolve => setTimeout(resolve, 400)); assert.throws(() => process.kill(pid, 0)); stdio.close();
    const timeout = createFactoryMcpClient({ transport: 'http', url: url.replace('/mcp', '/slow') }, { timeoutMs: 50 });
    try { await assert.rejects(timeout.listTools(), /超时/); } finally { timeout.close(); }
    const slow = assets.mcpSave({ name: '取消检测', description: '', transport: 'http', url: url.replace('/mcp', '/slow'), timeoutMs: 5000 });
    const detection = assets.mcpTest({ id: slow.id, expectedRevision: 1 }); setTimeout(() => assets.mcpTestStop({ id: slow.id }), 50); await assert.rejects(detection, /停止|关闭/);

    // Real project execution chain: role snapshots -> SOP -> model MCP action -> artifact -> npm test.
    const requests = [];
    const aiService = { chat: async ({ messages }) => {
      if (messages.length === 1) return 'OK';
      const task = JSON.parse(messages[1].content).task; requests.push({task,context:[messages[0],...messages.slice(2)].map(item=>item.content).join("\n")});
      const actions = messages.filter(item => item.role === 'assistant').map(item => JSON.parse(item.content));
      if((task.includes('MCP_PARALLEL_')||task.includes('当前节点：方案设计'))&&!actions.some(item=>item.action==='mcp_load'))return JSON.stringify({action:'mcp_load',server:mcp.id,tool:'lookup'});
      if(task.includes('MCP_PARALLEL_')&&!actions.some(item=>item.action==='mcp'))return JSON.stringify({action:'mcp',server:mcp.id,tool:'lookup',arguments:{query:'并行读取'}});
      if (task.includes('当前节点：方案设计') && !actions.some(item => item.action === 'mcp')) return JSON.stringify({ action: 'mcp', server: mcp.id, tool: 'lookup', arguments: { query: '设计规范' } });
      return JSON.stringify(factorySopModelReply(messages));
    } };
    const projects = createFactoryProjects({ app: { getPath: () => root }, aiService, modelStoreOptions: { safeStorage } });
    const requirements = createFactoryRequirements({ app: { getPath: () => root }, projects });
    const currentSkill = assets.skillSave({ name: '运行规范', description: '', content: '# 运行规范\nSKILL_EXECUTION_MARKER' });
    const role = requirements.roleLibrary.save({ name: 'MCP设计角色', description: '', kind: 'text', executor: 'model', artifactPath: 'design.md', prompt: '读取需求并写入{{artifact}}', skillIds: [currentSkill.id], mcpToolRefs: [{ serverId: mcp.id, toolNames: ['lookup'] }] });
    const templateId = requirements.sopTemplates.copy({ id: 'generic-backend-delivery' });
    const record = requirements.sopTemplates.get(templateId);
    const workflow = record.draft.workflow, roles = record.draft.roles;
    const node = workflow.nodes.find(node => node.id === 'design');
    roles[roles.findIndex(item => item.id === node.agentId)] = { ...role, id: node.agentId };
    requirements.sopTemplates.save({ id: templateId, expectedRevision: record.revision, draft: { ...record.draft, name: '工具实际运行SOP', workflow, roles } });
    const updated = requirements.sopTemplates.get(templateId);
    requirements.sopTemplates.publish({ id: templateId, expectedRevision: updated.revision });
    const id = requirements.create({ title: 'Skill与MCP实际执行', description: '实现加法并测试', sourceMode: 'new', workflowId: templateId });
    requirements.start({ id });
    async function wait(status) { for (let i = 0; i < 1500; i++) { const value = requirements.get(id); if (value.status !== 'running' && !advanceDevelopmentFixture(requirements,value)) { assert.equal(value.status, status, value.error); return value; } await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('SOP执行超时'); }
    let task = await wait('waiting'); assert(requests.some(value => value.task.includes('当前节点：方案设计') && value.context.includes('SKILL_EXECUTION_MARKER')));
    assert(task.workspace.runs.some(run => run.script === 'test' && run.exitCode === 0));
    assert(task.workspace.runs.some(run => run.output.split('\n').some(line=>{try{const step=JSON.parse(line);return step.action==='mcp'&&step.success;}catch{return false;}})),'实际MCP步骤必须成功'); assert(remoteCalls>=2);
    await requirements.review({ id, decision: 'approve' }); task = await wait('completed');
    assert(task.artifacts.some(item => item.nodeId === 'design')); assert(!JSON.stringify(task).includes(secret)); assert(sessionRequests > 4);
    const parent = projects.sop.createWorkspace(randomUUID()), owner = randomUUID();
    fs.mkdirSync(path.join(parent.root,'source')); fs.writeFileSync(path.join(parent.root,'requirement.md'),'共同前序需求','utf8'); projects.sop.acquire(parent.id,owner);
    const beforeCalls = remoteCalls;
    try {
      const result = await projects.sop.runParallelAuxiliary({projectId:parent.id,owner,nodes:[{id:'step_a',artifactPath:'step_a.md',request:'当前节点：辅助处理。MCP_PARALLEL_A 生成step_a.md',mcpBindings:frozen.mcpBindings},{id:'step_b',artifactPath:'step_b.md',request:'当前节点：辅助处理。MCP_PARALLEL_B 生成step_b.md',mcpBindings:[]}]});
      assert.equal(result.artifacts.length,2); assert.equal(remoteCalls-beforeCalls,1,'并行未绑定角色不能借用同组MCP');
      const noTools = projects.get(result.artifacts.find(item=>item.nodeId==='step_b').projectId).runs.find(item=>item.kind==='coding');
      assert(noTools.output.includes('"success":false'),'未绑定调用在本地被拒绝');
    } finally {projects.sop.release(parent.id,owner);}
    console.log('角色工具通过：Markdown导入、版本冻结/归档、MCP HTTP/SSE/stdio/分页、只读白名单、Schema、加密与脱敏、超时与取消清理、角色→SOP→MCP实际调用→产物→真实npm测试、并行角色工具隔离。');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
