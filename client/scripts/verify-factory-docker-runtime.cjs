const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
const { createFactoryDockerRuntime, dockerCreateArgs } = require('../electron/services/factoryDockerRuntime.cjs');
(async () => {
 const root = fs.mkdtempSync(path.join(os.tmpdir(), '可选Docker环境-'));
 const imageId = 'sha256:' + 'a'.repeat(64); const calls = []; let remote = false; let daemonDown = false; let missingImage = false;
 const previousPath = process.env.PATH; const previousCodexHome = process.env.CODEX_HOME; const previousFixtureRoot = process.env.FACTORY_DOCKER_FIXTURE_ROOT;
 const beforeHost = process.env.DOCKER_HOST; const beforeContext = process.env.DOCKER_CONTEXT;
 delete process.env.DOCKER_HOST; delete process.env.DOCKER_CONTEXT;
 const executeFile = async (command, args, options) => {
   calls.push({ command, args, env: options.env });
   if (args[0] === 'context' && args[1] === 'show') return { stdout: 'desktop-linux\n' };
   if (args[0] === 'context') return { stdout: remote ? 'tcp://remote:2375' : 'unix:///var/run/docker.sock' };
   if (args[0] === 'version') { if (daemonDown) throw Error('daemon'); return { stdout: '28.0.0' }; }
   if (args[0] === 'image') { if (missingImage) throw Error('missing'); return { stdout: JSON.stringify({ Id: imageId, Os: 'linux' }) }; }
   if (args[0] === 'run') return { stdout: args.at(-1) === '--version' ? 'codex fixture 1' : 'SESSION_ID --json' };
   return { stdout: 'container-fixture' };
 };
 try {
   const unavailable = createFactoryDockerRuntime({ locate: () => undefined, executeFile: async () => { throw Error('不应调用'); } });
   assert((await unavailable.status('local/codex:1')).message.includes('未安装Docker'));
   const runtime = createFactoryDockerRuntime({ locate: () => '/docker-fixture', executeFile });
   assert(!(await runtime.status('--privileged')).available); assert.equal(calls.length, 0);
   remote = true; assert((await runtime.status('local/codex:1')).message.includes('不是本地')); remote = false;
   daemonDown = true; assert((await runtime.status('local/codex:1')).message.includes('未启动')); daemonDown = false;
   missingImage = true; assert((await runtime.status('local/codex:1')).message.includes('本地没有')); missingImage = false;
   const detected = await runtime.status('local/codex:1'); assert(detected.available); assert.equal(detected.imageId, imageId);
   assert(calls.filter(call => call.args[0] === 'run').every(call => call.args.includes('none') && call.args.includes('never')));
   const home = path.join(root, '独立HOME'); const workspace = path.join(root, '源码'); fs.mkdirSync(home); fs.mkdirSync(workspace);
   const args = dockerCreateArgs({ imageId, name: 'factory-chat-1234', home, workspace, writable: false, args: ['exec', '-'], environment: { OPENAI_API_KEY: 'fixture-private-key' } });
   const fullArgs=dockerCreateArgs({imageId,name:'factory-chat-1234',home,workspace,writable:true,permissions:'full',args:[]});assert(!fullArgs.includes('--read-only'));assert(fullArgs.includes('--cap-drop'));assert(!fullArgs.includes('--privileged'));assert.equal(fullArgs.filter(arg=>arg==='--mount').length,2,'完全访问不扩大主机挂载');
   assert(args.includes('--read-only')); assert(args.includes('never')); assert(args.some(arg => arg.includes('target=/workspace,readonly')));
   assert(!args.join(' ').includes('fixture-private-key')); assert(!args.some(arg => arg.includes('docker.sock'))); assert(!args.includes('--privileged'));
   assert(args.includes('HOME=/home/agent')); assert(args.includes('OPENAI_API_KEY'));
   const sourceDir=path.join(workspace,'source');fs.mkdirSync(sourceDir);
   const restricted=dockerCreateArgs({imageId,name:'factory-chat-1234',home,workspace,writable:true,readOnlySource:true,args:[]});assert(restricted.some(arg=>arg.includes('target=/workspace/source,readonly')));
   if(process.platform!=='win32'){fs.rmdirSync(sourceDir);fs.symlinkSync(home,sourceDir,'dir');assert.throws(()=>dockerCreateArgs({imageId,name:'factory-chat-1234',home,workspace,writable:true,readOnlySource:true,args:[]}),/链接/);await assert.rejects(require('../electron/services/factorySourceFingerprint.cjs').factorySourceFingerprint(sourceDir),/链接/);fs.unlinkSync(sourceDir);fs.mkdirSync(sourceDir);}

   const controller = new AbortController();
   const command = await runtime.prepare({ detected, imageId, expectedEndpoint: detected.endpoint, home, workspace, writable: true, args: ['exec','-'], environment: { HOME: home, OPENAI_API_KEY: 'fixture-private-key' }, signal: controller.signal });
   const create = calls.findLast(call => call.args[0] === 'create');
   assert.equal(create.env.DOCKER_HOST, detected.endpoint); assert.equal(create.env.DOCKER_CONTEXT, undefined); assert.equal(create.env.HOME, process.env.HOME); assert.equal(create.env.OPENAI_API_KEY, 'fixture-private-key'); assert(create.args.includes(imageId));
   assert(!create.args.some(arg => arg.includes('target=/workspace,readonly'))); assert.equal(command.args[0], 'start');
   await command.cleanup(); assert(calls.at(-1).args.includes(command.dockerName));
   await assert.rejects(runtime.prepare({ detected, imageId, expectedEndpoint: 'unix:///changed', home, workspace, writable: true, args: [], signal: controller.signal }), /已变化/);
   controller.abort(); await assert.rejects(runtime.prepare({ detected, imageId, home, workspace, writable: true, args: [], signal: controller.signal }), /停止/);
   const duringCreate = new AbortController(); let cancelledCleanup = false;
   const cancellingRuntime = createFactoryDockerRuntime({ locate: () => '/docker-fixture', executeFile: async (_command, callArgs) => { if(callArgs[0] === 'create') duringCreate.abort(); if(callArgs[0] === 'rm') cancelledCleanup = true; return {stdout:'created'}; } });
   await assert.rejects(cancellingRuntime.prepare({detected,imageId,home,workspace,writable:true,args:[],signal:duringCreate.signal}),/停止/);assert(cancelledCleanup,'准备容器时停止也必须清理');

   if (process.platform !== 'win32') {
     const fixtureBin = path.join(root, 'bin'); fs.mkdirSync(fixtureBin);
     const source = fs.readFileSync(path.join(__dirname, 'fixtures', 'factory-docker-fixture.cjs'), 'utf8');
     fs.writeFileSync(path.join(fixtureBin,'docker'),'#!'+process.execPath+'\n'+source,{encoding:'utf8',mode:0o755});
     process.env.PATH = fixtureBin + path.delimiter + previousPath; process.env.FACTORY_DOCKER_FIXTURE_ROOT = root;
     const isolatedConfig = path.join(root,'测试认证'); fs.mkdirSync(isolatedConfig); process.env.CODEX_HOME = isolatedConfig;
     const app = { getPath: () => path.join(root,'应用数据') }; const projects = createFactoryProjects({ app }); const conversations = createFactoryConversations({ app, projects });
     const conversationId = await conversations.create({ executor:'codex', runtime:'docker', dockerImage:'local/fixture:1' });
     const wait = async () => { for(let n=0;n<600;n++){const value=conversations.get(conversationId);if(value.status!=='running')return value;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('对话等待超时'); };
     conversations.send({id:conversationId,text:'生成文件'}); let value=await wait(); assert.equal(value.status,'idle',value.error); assert.equal(value.runtime,'docker'); assert.equal(value.cliTurns.length,2); assert(value.cliTurns.every(turn=>turn.isolation==='docker'));
     assert.equal(fs.readFileSync(path.join(value.workspace.root,'source','docker-result.txt'),'utf8'),'协议替身实际写入');
     const projectId=value.projectId; conversations.send({id:conversationId,text:'继续修改'}); value=await wait(); assert.equal(value.status,'idle',value.error); assert.equal(value.projectId,projectId); assert(value.cliTurns.slice(-2).every(turn=>turn.resumed));
     assert(!fs.readdirSync(root).some(name=>/^factory-chat-.*\.json$/.test(name)),'各轮容器均执行清理');
   }
   console.log('Docker可选适配通过：缺失/停服/缺镜像分流、本地引擎限制、无自动拉取、镜像ID固定、受限挂载、凭据不入参数、容器准备与清理契约。本机无Docker，未实测真实容器。');
 } finally { process.env.PATH = previousPath; if(previousCodexHome===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=previousCodexHome; if(previousFixtureRoot===undefined)delete process.env.FACTORY_DOCKER_FIXTURE_ROOT;else process.env.FACTORY_DOCKER_FIXTURE_ROOT=previousFixtureRoot; if (beforeHost === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = beforeHost; if (beforeContext === undefined) delete process.env.DOCKER_CONTEXT; else process.env.DOCKER_CONTEXT = beforeContext; fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
