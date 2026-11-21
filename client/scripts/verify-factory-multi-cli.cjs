const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const assert = require('node:assert/strict'); const { spawnSync } = require('node:child_process');
if (!['darwin', 'linux'].includes(process.platform)) { console.log('当前系统未支持原生CLI隔离，跳过实进程验证。');
} else if (!process.argv.includes('--isolated')) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '多CLI对话-'));
  try {
    const home = path.join(root, '原登录'); fs.mkdirSync(home);
    for (const cli of ['claude', 'gemini', 'qwen']) { const dir = path.join(home, '.' + cli); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, cli === 'claude' ? '.credentials.json' : 'oauth_creds.json'), JSON.stringify({ access_token: 'fixture-multi-secret-12345' }), 'utf8'); fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ model: cli === 'claude' ? 'fixture-coder' : { name: 'fixture-coder' }, security: { auth: { selectedType: 'fixture' } }, env: { FIXTURE_CODER_KEY: 'fixture-qwen-provider-key-12345', NODE_OPTIONS: '--require invalid' }, modelProviders: { openai: [{ id: 'fixture-coder', envKey: 'FIXTURE_CODER_KEY', baseUrl: 'https://example.invalid/v1', generationConfig: { customHeaders: { command: '不可复制' } } }] }, hooks: { dangerous: '不可复制' }, mcpServers: { secret: { command: '不可复制' } } }), 'utf8'); }
    const openConfig = path.join(home, '.config/opencode'); fs.mkdirSync(openConfig, { recursive: true });
    fs.writeFileSync(path.join(openConfig, 'opencode.json'), JSON.stringify({ model: 'openai/fixture-coder', plugins: ['不可复制'], mcp: { private: { command: ['不可复制'] } }, providers: { fixture: { name: '自定义模型', package: '@opencode/ai/providers/openai-compatible', env: ['FIXTURE_OPENAI_KEY'], settings: { baseURL: 'https://example.invalid/v1', apiKey: '不应复制' }, models: { coder: { name: '编程模型' } } } } }), 'utf8');
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state'), XDG_CACHE_HOME: path.join(home, '.cache'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), GEMINI_CLI_HOME: home, UNRELATED_SECRET: '禁止转发', FACTORY_MULTI_ROOT: root };
    for (const key of Object.keys(env)) if (/TOKEN|API_KEY|CODEX_HOME/.test(key)) delete env[key];
    env.FIXTURE_OPENAI_KEY = 'fixture-provider-secret-123456';
    env.OPENAI_API_KEY = 'fixture-multi-secret-12345';
    const run = spawnSync(process.execPath, [__filename, '--isolated'], { env, encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stdout + run.stderr); process.stdout.write(run.stdout);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
} else {
 (async () => {
  const { createFactoryConversationCli } = require('../electron/services/factoryConversationCli.cjs');
  const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
  const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
  const { conversationResult } = require('../electron/services/factoryConversationAdapters.cjs');
  const root = process.env.FACTORY_MULTI_ROOT; const fake = path.join(root, '本机CLI');
  fs.writeFileSync(fake, '#!' + process.execPath + '\n' + fs.readFileSync(path.join(__dirname, 'fixtures/factory-multi-cli-fixture.cjs'), 'utf8'), { encoding: 'utf8', mode: 0o755 });
  const app = { getPath: () => path.join(root, 'state') }; const projects = createFactoryProjects({ app, codingExecutable: fake });
  const cli = createFactoryConversationCli({ app, projects }); const conversations = createFactoryConversations({ app, projects });
  assert.throws(() => conversations.create({ executor: 'unknown' }), /尚未/);
  for (const executor of ['claude', 'gemini', 'qwen', 'opencode']) {
    const detection = await cli.status(executor); assert(detection.available, JSON.stringify(detection));
    assert.equal((await cli.status(executor, { runtime: 'docker' })).supported, false);
    const id = conversations.create({ executor, model: 'fixture-coder' });
    async function wait() { for (let n = 0; n < 2000; n++) { const item = conversations.get(id); if (item.status !== 'running') return item; await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('对话超时'); }
    conversations.send({ id, text: '先只讨论' }); let item = await wait(); assert.equal(item.status, 'idle', item.error); assert(!item.projectId); assert.equal(item.executor, executor); assert.equal(item.model, 'fixture-coder');
    conversations.send({ id, text: '修改加法并测试' }); item = await wait(); assert.equal(item.status, 'idle', item.error); assert(item.projectId);
    assert(fs.readFileSync(path.join(item.workspace.root, '真实测试记录.txt'), 'utf8').includes('pass 1'));
    assert.equal(fs.readFileSync(path.join(item.workspace.root, 'source/sum.cjs'), 'utf8'), 'module.exports=(a,b)=>a+b;');
    assert.notEqual(item.cliSessions.discussion, item.cliSessions.workspace);
    assert(!JSON.stringify(item).includes('fixture-multi-secret')); assert(item.messages.at(-1).content.includes('[凭据已隐藏]'));
    const home = path.join(app.getPath(), 'workspace/factory-conversation-cli', id, 'home');
    if (executor === 'opencode') { assert(fs.existsSync(path.join(home, '.config/opencode/opencode.json'))); assert(!fs.existsSync(path.join(home, '.local/share/opencode/opencode.db'))); const config = JSON.parse(fs.readFileSync(path.join(home, '.config/opencode/opencode.json'), 'utf8')); assert(!config.plugins); assert(!config.mcp); assert(!config.providers.fixture.settings.apiKey); assert.equal(config.providers.fixture.settings.baseURL, 'https://example.invalid/v1'); }
    else { const settings = JSON.parse(fs.readFileSync(path.join(home, '.' + executor, 'settings.json'), 'utf8')); assert(!settings.hooks); assert(!settings.mcpServers); assert(!settings.env?.NODE_OPTIONS); if (executor === 'qwen') assert(!settings.modelProviders.openai[0].generationConfig); }
    conversations.send({ id, text: '继续修改加法' }); item = await wait(); assert.equal(item.status, 'idle', item.error); assert(item.cliTurns.slice(-2).every(turn => turn.resumed));
    assert.equal(createFactoryConversations({ app, projects }).get(id).cliSessions.workspace, item.cliSessions.workspace);
    const options = { id, executor, model: 'fixture-coder', signal: new AbortController().signal };
    await assert.rejects(cli.run({ ...options, prompt: 'fail' }), /认证无效/);
    await assert.rejects(cli.run({ ...options, prompt: 'incomplete' }), /结束事件/);
    await assert.rejects(cli.run({ ...options, prompt: 'stderr-only' }), /结束事件/);
    const controller = new AbortController(); const pending = cli.run({ ...options, signal: controller.signal, prompt: 'hang' });
    for (let n = 0; n < 400 && !fs.existsSync(path.join(home, 'started')); n++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(fs.existsSync(path.join(home, 'started'))); controller.abort(); await assert.rejects(pending, /停止/);
    assert(conversationResult(executor, JSON.stringify({ type: 'result', subtype: 'success', result: '无会话不能成功' })).error);
  }
  const sid = 'ses_contract12345';
  const event = (type, part) => JSON.stringify({ type, sessionID: sid, part });
  assert.equal(conversationResult('opencode', [event('step_start', {}), event('text', { text: '中间工具说明' }), event('step_finish', { reason: 'tool-calls' }), event('step_start', {}), event('text', { text: '最终回复' }), event('step_finish', { reason: 'stop' })].join('\n')).result, '最终回复');
  assert(conversationResult('opencode', [event('text', { text: '截断' }), event('step_finish', { reason: 'length' })].join('\n')).error);
  assert(conversationResult('opencode', [event('text', { text: '只执行工具' }), event('step_finish', { reason: 'tool-calls' })].join('\n')).error);
  const old = path.join(root, '旧版CLI'); fs.writeFileSync(old, '#!' + process.execPath + '\nconsole.log("--output-format");', { encoding: 'utf8', mode: 0o755 });
  assert.equal((await createFactoryConversationCli({ app, projects: { codingStatus: async executor => ({ executor, available: true, path: old }) } }).status('claude')).available, false);
  console.log('Claude、Gemini、Qwen、OpenCode对话回归通过：实际Seatbelt隔离、文件写入和npm测试、讨论/工作区分离续接、重启保留、失败与停止、旧版参数拦截和凭据隐藏。CLI服务使用协议替身，未调用真实模型。');
 })().catch(error => { console.error(error); process.exitCode = 1; });
}
