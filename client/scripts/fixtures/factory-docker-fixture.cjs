// Docker协议替身：只用于隔离临时目录内的契约验证，不提供真实容器隔离。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const args = process.argv.slice(2);
const root = process.env.FACTORY_DOCKER_FIXTURE_ROOT;
if (!root) throw Error('仅允许验证脚本调用');
const imageId = 'sha256:' + 'b'.repeat(64);
const output = value => process.stdout.write(value + '\n');
if (args[0] === 'context') output(args[1] === 'show' ? 'fixture-local' : 'unix:///fixture/docker.sock');
else if (args[0] === 'version') output('28.0.0');
else if (args[0] === 'image') output(JSON.stringify({ Id: imageId, Os: 'linux' }));
else if (args[0] === 'run') output(args.includes('node')?'v22.0.0':args.at(-1) === '--version' ? 'codex fixture 1' : 'SESSION_ID --json');
else if (args[0] === 'create') {
  const name = args[args.indexOf('--name') + 1];
  if ((args[args.indexOf('--entrypoint') + 1] === 'codex' && !args.includes('sandbox_mode="danger-full-access"')) || !args.includes('--read-only')) throw Error('Codex必须使用容器外层隔离约定');
  fs.writeFileSync(path.join(root, name + '.json'), JSON.stringify(args), 'utf8'); output(name);
} else if (args[0] === 'start') {
  const stored = JSON.parse(fs.readFileSync(path.join(root, args.at(-1) + '.json'), 'utf8'));
  let prompt = ''; process.stdin.on('data', chunk => prompt += chunk);
  process.stdin.on('end', async () => {
    const resume = stored.indexOf('resume');
    const sessionId = resume >= 0 ? stored[resume + 1] : randomUUID();
    const mount = stored.find(arg => arg.startsWith('type=bind,') && arg.includes('target=/workspace'));
    const workspace = mount.slice('type=bind,source='.length).split(',target=')[0];
    if (stored[stored.indexOf('--entrypoint') + 1] === 'npm') {
      const homeMount=stored.find(arg=>arg.startsWith('type=bind,')&&arg.includes('target=/home/agent'));
      const testHome=homeMount.slice('type=bind,source='.length).split(',target=')[0];
      if(fs.existsSync(path.join(testHome,'.codex','auth.json'))||stored.includes('OPENAI_API_KEY'))throw Error('项目测试不能继承编程模型凭据');
      const script = stored.at(-1);
      const result = require('node:child_process').spawnSync('npm', ['run', script], { cwd: path.join(workspace,'source'), encoding:'utf8' });
      process.stdout.write(result.stdout || '');process.stderr.write(result.stderr || '');process.exitCode = result.status ?? 1;return;
    }
    const homeMount=stored.find(arg=>arg.startsWith('type=bind,')&&arg.includes('target=/home/agent'));
    const home=homeMount.slice('type=bind,source='.length).split(',target=')[0];
    if(fs.existsSync(path.join(home,'.codex/role-mcp.cjs'))){const client=require(process.env.FACTORY_DOCKER_MCP_CLIENT).createFactoryMcpClient({transport:'stdio',command:process.execPath,args:[path.join(home,'.codex/role-mcp.cjs')],environment:{FACTORY_MCP_RELAY:path.join(home,'.codex/relay')}},{timeoutMs:10000});try{const tools=await client.listTools();const result=await client.callTool(tools[0].name,{});if(!result.content[0].text.includes('工具规范'))throw Error('工具未执行');fs.writeFileSync(path.join(root,'mcp-used'),'yes','utf8');}finally{client.close();}}
    let content;
    const phase = prompt.match(/^当前节点：([^。]+)/)?.[1];
    if (phase) {
      if(prompt.includes('hold-stage')){fs.writeFileSync(path.join(root,'sop-held'),'ready');setInterval(()=>{},1000);return;}
      const names = {需求定型:'requirement.md',方案设计:'design.md',开发实现:'implementation.md',独立评审:'review.md',测试验证:'test-report.md',交付汇总:'delivery.md'};
      if (['需求定型','方案设计','独立评审'].includes(phase) && !stored.some(arg=>arg.includes('target=/workspace/source,readonly'))) throw Error('阶段源码必须只读挂载');
      if (stored.includes('resume')) throw Error('SOP角色不得继承前一角色的原生会话');
      if(phase==='开发实现'){
        const skillRoot=path.join(workspace,'.factory-skills');if(fs.existsSync(skillRoot))for(const id of fs.readdirSync(skillRoot)){const file=path.join(skillRoot,id,'scripts/check.cjs');if(fs.existsSync(file))require('node:child_process').execFileSync(process.execPath,[file],{cwd:workspace});}
        fs.writeFileSync(path.join(workspace,'source','package.json'),JSON.stringify({scripts:{test:'node --test sum.test.cjs'}}),'utf8');
        fs.writeFileSync(path.join(workspace,'source','sum.cjs'),prompt.includes('force-test-failure')?'module.exports=(a,b)=>a-b':'module.exports=(a,b)=>a+b','utf8');
        fs.writeFileSync(path.join(workspace,'source','sum.test.cjs'),"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5))",'utf8');
      }
      fs.writeFileSync(path.join(workspace,names[phase]),'# '+phase+'\n当前角色实际产物已保存。','utf8');
      content=phase==='独立评审'?JSON.stringify({decision:'approve',issues:[]}):'当前节点完成';
    } else if (prompt.startsWith('当前处于只读讨论模式')) content = JSON.stringify({ action: 'workspace', task: '保存source/docker-result.txt' });
    else {
      const mount = stored.find(arg => arg.startsWith('type=bind,') && arg.includes('target=/workspace'));
      if (mount.endsWith(',readonly')) throw Error('工作区不能只读');
      const workspace = mount.slice('type=bind,source='.length).split(',target=')[0];
      fs.writeFileSync(path.join(workspace, 'source', 'docker-result.txt'), '协议替身实际写入', 'utf8'); content = '已保存工作区文件，未运行真实容器。';
    }
    output(JSON.stringify({ type: 'thread.started', thread_id: sessionId }));
    output(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: content } }));
  });
} else if (args[0] === 'rm') {
  const file = path.join(root, args.at(-1) + '.json'); fs.rmSync(file, { force: true });
} else process.exitCode = 1;
