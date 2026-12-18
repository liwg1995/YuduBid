const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const { nativeSandboxCommand, probeNativeSandbox } = require('./factoryNativeSandbox.cjs');
const { createFactoryDockerRuntime } = require('./factoryDockerRuntime.cjs');
const { executorResult } = require('./factoryCodingExecutors.cjs');
const { supported, validSession, conversationArgs, conversationResult, prepareProfile } = require('./factoryConversationAdapters.cjs');
const { promisify } = require('node:util');
const execute = promisify(require('node:child_process').execFile);
function createFactoryConversationCli({ app, projects }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-conversation-cli');
  const usage=require('./factoryUsage.cjs').createFactoryUsage({app});
  const children = new Set();
  const docker = createFactoryDockerRuntime();
  require('./factoryShutdown.cjs').onFactoryShutdown(app, () => { for (const child of children) { if (child.dockerCommand) { try { execFileSync(child.dockerCommand.command, ['rm', '--force', '--volumes', child.dockerCommand.dockerName], { env: child.dockerCommand.env, timeout: 3000, stdio: 'ignore' }); } catch { /* 继续清理客户端进程 */ } } try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); } } });
  const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
  async function status(executor = 'codex', { runtime = 'native', dockerImage, signal } = {}) {
    if (!['native', 'docker'].includes(runtime)) throw Error('运行环境无效。');
    if (runtime === 'docker') {
      if (executor !== 'codex') return { executor, available: false, supported: false, reason: '当前Docker对话环境只接入Codex。' };
      const isolation = await docker.status(dockerImage, { signal });
      return { executor, available: isolation.available, supported: true, isolation, version: isolation.version, installUrl: isolation.installUrl, reason: isolation.available ? undefined : isolation.message };
    }
    const cli = await projects.codingStatus(executor);
    if (!cli.available) return { ...cli, supported: supported.includes(executor) };
    if (!supported.includes(executor)) return { ...cli, available: false, supported: false, reason: '程序已检测到，但该CLI的对话续接与隔离适配尚未完成。请先使用其他执行方式。' };
    if (executor !== 'codex') {
      try { const help = await execute(cli.path, executor === 'opencode' ? ['run', '--help'] : ['--help'], { timeout: 10000, maxBuffer: 100000, encoding: 'utf8' });
        const required = ['--resume', '--output-format', '--permission-mode', '--tools', '--allowedTools'];
        if ((executor === 'opencode' ? ['--standalone', '--format', '--agent', '--session', '--auto'] : executor === 'claude' ? required : ['--resume', '--output-format', '--approval-mode', '--allowed-tools', '--prompt']).some(flag => !help.stdout.includes(flag))) return { ...cli, available: false, supported: true, reason: '当前CLI版本缺少对话续接所需参数，请升级后重新检测。' };
      } catch { return { ...cli, available: false, supported: true, reason: '无法读取CLI对话参数，请检查安装后重新检测。' }; }
    }
    const probeRoot = path.join(root, 'probe-' + require('node:crypto').randomUUID());
    try { const isolation = await probeNativeSandbox(probeRoot); return { ...cli, available: cli.available && isolation.available, supported: true, isolation, reason: isolation.available ? undefined : isolation.message }; }
    finally { fs.rmSync(probeRoot, { recursive: true, force: true }); }
  }
  async function run({ permissions='workspace',id, executor = 'codex', prompt, workspace, writable = false, model, sessionId, signal, runtime = 'native', dockerImageId, dockerEndpoint, script, readOnlySource = false, mcpProfile }) {
    require('./factoryConversationPermissions.cjs').permissionMode(permissions);require('./factoryConversationPermissions.cjs').assertPermissionEnvironment(permissions,runtime);if(writable)require('./factoryConversationPermissions.cjs').assertWritable(permissions);
    if (script !== undefined && (runtime !== 'docker' || typeof script !== 'string' || !/^[a-z\d][a-z\d:._-]{0,79}$/i.test(script))) throw Error('容器脚本名称无效。');
    if (!uuid.test(id) || (sessionId && !validSession(executor, sessionId))) throw Error('CLI会话编号无效。');
    if (model && !/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model)) throw Error('CLI模型标识格式无效。');
    if (!supported.includes(executor) || (runtime === 'docker' && executor !== 'codex')) throw Error('该CLI尚未接入所选对话环境。');
    const detected = await status(executor, { runtime, dockerImage: dockerImageId, signal }); if (signal.aborted) throw Error('回复已停止。'); if (!detected.available) throw Error(detected.reason);if(mcpProfile&&!detected.isolation?.mcp?.available)throw Error(detected.isolation?.mcp?.reason||'镜像角色MCP能力检测未通过。');
    const sessionRoot = path.join(root, id); const home = mcpProfile?.env.HOME || path.join(sessionRoot, script ? 'test-home' : 'home'); const temporary = path.join(sessionRoot, script ? 'test-tmp' : 'tmp'); const discussion = path.join(sessionRoot, 'discussion');
    for (const dir of [sessionRoot, home, temporary, discussion]) {
      if (fs.existsSync(dir) && (fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory())) throw Error('CLI运行目录已变化，请新建对话。');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const cliHome = path.join(home, '.codex');
    if (fs.existsSync(cliHome) && (fs.lstatSync(cliHome).isSymbolicLink() || !fs.lstatSync(cliHome).isDirectory())) throw Error('CLI配置目录已变化，请新建对话。');
    fs.mkdirSync(cliHome, { recursive: true, mode: 0o700 });
    const originalHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const secrets = [];
    for (const name of script || mcpProfile || executor !== 'codex' ? [] : ['auth.json', 'config.toml']) {
      const source = path.join(originalHome, name); const target = path.join(cliHome, name);
      try { const stat = fs.lstatSync(target); if (stat.isSymbolicLink() || !stat.isFile()) throw Error('CLI配置文件路径已变化，请新建对话。'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!fs.existsSync(target) && fs.existsSync(source) && fs.lstatSync(source).isFile()) fs.writeFileSync(target, fs.readFileSync(source, 'utf8'), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      if (name === 'auth.json' && fs.existsSync(target)) { try { const collect = value => { if (typeof value === 'string' && value.length > 12) secrets.push(value); else if (value && typeof value === 'object') Object.values(value).forEach(collect); }; collect(JSON.parse(fs.readFileSync(target, 'utf8'))); } catch { /* CLI自身报告认证格式错误 */ } }
    }
    const env = {};
    for (const name of ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) if (process.env[name]) env[name] = process.env[name];
    if (env.OPENAI_API_KEY) secrets.push(env.OPENAI_API_KEY);
    if (executor !== 'codex') { delete env.OPENAI_API_KEY; delete env.OPENAI_BASE_URL; prepareProfile(executor, home, env, secrets); }
    if (script) { delete env.OPENAI_API_KEY; delete env.OPENAI_BASE_URL; }
    const configPath = path.join(cliHome, 'config.toml');
    if (fs.existsSync(configPath)) for (const match of fs.readFileSync(configPath, 'utf8').matchAll(/(?:api_key|token|password|secret)\s*=\s*["']([^"']+)["']/gi)) if (match[1].length > 8) secrets.push(match[1]);
    const redact = value => mcpProfile?mcpProfile.redact(value):secrets.reduce((text, secret) => text.split(secret).join('[凭据已隐藏]'), value);
    Object.assign(env, { HOME: home, CODEX_HOME: cliHome, TMPDIR: temporary, TMP: temporary, TEMP: temporary, NO_COLOR: '1', CI: '1' });
    const cwd = workspace ? fs.realpathSync(workspace) : discussion;
    // Docker提供外层隔离；不要求容器额外授予bwrap/命名空间权限。原生执行仍保留原本的Codex沙箱模式。
    // https://learn.chatgpt.com/docs/agent-approvals-security#os-level-sandbox
    const sandboxMode = runtime === 'docker'||permissions==='full'&&writable ? 'danger-full-access' : writable ? 'workspace-write' : 'read-only';
    const args = script ? ['run', script] : executor !== 'codex' ? conversationArgs(executor, { writable, model, sessionId, permissions }) : ['exec', '-c', 'sandbox_mode=' + JSON.stringify(sandboxMode), ...(permissions==='full'&&writable?['-c','approval_policy="never"']:[]), ...(sessionId ? ['resume', sessionId] : []), '--json', '--skip-git-repo-check', ...(model ? ['--model', model] : []), '-'];
    const command = runtime === 'docker'
      ? await docker.prepare({ detected: detected.isolation, imageId: dockerImageId, expectedEndpoint: dockerEndpoint, home, workspace: cwd, writable, args, entrypoint: script ? 'npm' : 'codex', readOnlySource, permissions, environment: env, signal })
      : permissions==='full'&&writable?{command:detected.path,args,kind:'full-access'}:nativeSandboxCommand({ home, temporary, workspace: cwd, writable, executable: detected.path, args });
    if (signal.aborted) { await command.cleanup?.(); throw Error('回复已停止。'); }
    return new Promise((resolve, reject) => {
      let output = ''; let protocolOutput = ''; let overflow = false; let timedOut = false; let done = false; let forceTimer;
      const child = spawn(command.command, command.args, { cwd, env: command.env || env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      children.add(child); if (command.dockerName) child.dockerCommand = command;
      const stop = () => { void command.cleanup?.(); try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } forceTimer ||= setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已结束 */ } }, 3000); forceTimer.unref(); };
      const timer = setTimeout(() => { timedOut = true; stop(); }, 10 * 60 * 1000); timer.unref(); signal.addEventListener('abort', stop, { once: true });
      const finish = async (code, error) => {
        if (done) return; done = true; children.delete(child); clearTimeout(timer); clearTimeout(forceTimer); signal.removeEventListener('abort', stop); await command.cleanup?.();
        const safe = redact(output); const parsed = script ? { result: safe, error: undefined } : executor === 'codex' ? executorResult('codex', redact(protocolOutput)) : conversationResult(executor, redact(protocolOutput));
        try{if(!script)usage.record({executor,model,status:signal.aborted?'stopped':code===0&&!parsed.error?'completed':'failed',...usage.cliUsage(executor,redact(protocolOutput)),context:{conversationId:id},label:'软件工厂 · CLI对话'});}catch(error){console.error('[factory-usage]',error.message);}
        if (signal.aborted) return reject(Error('回复已停止。'));
        if (error || code !== 0 || overflow || timedOut || parsed.error || (!script && (typeof parsed.result !== 'string' || !parsed.result.trim()))) {
          const failure = Error(redact(parsed.error || error?.message || (timedOut ? 'CLI执行超过10分钟，已停止。' : overflow ? 'CLI输出超过256KB，本轮未判为成功。' : safe.slice(-2000) || 'CLI执行未成功，请检查登录、模型权限与隔离环境。')));
          failure.exitCode = code; failure.output = safe.slice(-8000); failure.isolation = command.kind; return reject(failure);
        }
        let nativeId = parsed.sessionId; for (const line of redact(protocolOutput).split(/\r?\n/)) { try { const event = JSON.parse(line); if (event.type === 'thread.started' && uuid.test(event.thread_id)) nativeId = event.thread_id; } catch { /* 非事件行 */ } }
        if (sessionId && nativeId && nativeId !== sessionId) return reject(Error('CLI续接返回了不同会话，已停止本轮，请核对后新建对话。'));
        resolve({ content: parsed.result, sessionId: nativeId || sessionId, isolation: command.kind, exitCode: code, resumed: Boolean(sessionId) });
      };
      const append = data => { if (output.length + data.length > 262144) { overflow = true; stop(); } else output += data; };
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data', data => { if (protocolOutput.length + data.length <= 262144) protocolOutput += data; append(data); }); child.stderr.on('data', append);
      child.on('error', error => finish(null, error)); child.on('close', code => finish(code)); child.stdin.on('error', () => {}); child.stdin.end(prompt);
      if (signal.aborted) stop();
    });
  }
  return { status, run };
}
module.exports = { createFactoryConversationCli };
