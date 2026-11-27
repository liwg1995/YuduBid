const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
// 协议依据：code.claude.com/docs/en/cli-reference、geminicli.com/docs/cli/headless/
// qwenlm.github.io/qwen-code-docs/en/users/features/headless/
const supported = ['codex', 'claude', 'gemini', 'qwen', 'opencode'];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const authEnv = {
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'CLAUDE_CODE_OAUTH_TOKEN'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_GENAI_USE_VERTEXAI'],
  qwen: ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL', 'DASHSCOPE_API_KEY'],
};
function validSession(executor, value) { return typeof value === 'string' && (executor === 'opencode' ? /^ses_[a-zA-Z0-9]{6,100}$/.test(value) : uuid.test(value)); }
function conversationArgs(executor, { writable, model, sessionId, permissions }) {
  const selected = model ? ['--model', model] : [];
  const resume = sessionId ? ['--resume', sessionId] : [];
  if (executor === 'opencode') return ['run', '--standalone', '--format', 'json', '--agent', writable ? 'build' : 'plan', ...(writable ? ['--auto'] : []), ...(sessionId ? ['--session', sessionId] : []), ...selected];
  if (executor === 'claude') return ['-p', '--output-format', 'json', '--permission-mode', writable ? (permissions==='full'?'bypassPermissions':'acceptEdits') : 'plan', '--tools', writable ? 'Read,Glob,Grep,Edit,Write,Bash' : '', ...(writable ? ['--allowedTools', 'Read,Glob,Grep,Edit,Write,Bash'] : []), ...resume, ...selected];
  if (executor === 'gemini' || executor === 'qwen') return ['--prompt', '执行标准输入中的当前任务', '--output-format', 'json', '--approval-mode', writable ? (permissions==='full'?'yolo':executor === 'gemini' ? 'auto_edit' : 'auto-edit') : 'default', ...(writable ? ['--allowed-tools', 'run_shell_command'] : []), ...resume, ...selected];
  throw Error('未接入该CLI的对话参数。');
}
function conversationResult(executor, output) {
  let content; let sessionId; let error; let terminal = false; const chunks = [];
  const consume = event => {
    if (Array.isArray(event)) { event.forEach(consume); return; }
    if (!event || typeof event !== 'object') return;
    if (validSession(executor, event.session_id || event.sessionID)) { const next = event.session_id || event.sessionID; if (sessionId && sessionId !== next) error = 'CLI输出包含不同会话编号，已停止本轮。'; sessionId = next; }
    if (executor === 'opencode') {
      if (event.type === 'step_start') { chunks.length = 0; terminal = false; }
      if (event.type === 'text' && typeof event.part?.text === 'string') chunks.push(event.part.text);
      if (event.type === 'step_finish') { terminal = ['stop', 'end_turn'].includes(event.part?.reason); if (['length', 'max_tokens', 'content-filter', 'content_filter'].includes(event.part?.reason)) error = 'OpenCode输出未完整结束，请调整模型输出限制后重试。'; }
      if (event.type === 'error') error = event.error?.message || event.error?.data?.message || 'OpenCode执行失败。';
    } else if (executor === 'gemini') {
      if (typeof event.response === 'string') { content = event.response; terminal = true; }
      if (event.error) error = event.error.message || 'Gemini执行失败。';
      if (event.type === 'message' && event.role === 'assistant' && typeof event.content === 'string') chunks.push(event.content);
      if (event.type === 'result') { terminal = true; if (event.status !== 'success') error = event.error?.message || 'Gemini未成功完成本轮。'; }
      if (event.type === 'error' && event.severity !== 'warning') error = event.message || event.error?.message || 'Gemini执行失败。';
    } else if (event.type === 'result') {
      terminal = true; content = event.result;
      if (event.is_error || (event.subtype && event.subtype !== 'success')) error = event.error?.message || event.result || (Array.isArray(event.errors) ? event.errors.join('\n') : '') || 'CLI未成功完成本轮。';
    }
  };
  try { consume(JSON.parse(output)); } catch { for (const line of output.split(/\r?\n/)) { try { consume(JSON.parse(line)); } catch { /* stderr不是协议事件 */ } } }
  if (['gemini', 'opencode'].includes(executor) && content === undefined) content = chunks.join('');
  if (!terminal && !error) error = 'CLI未返回完整结束事件，本轮未判为成功。';
  if (!sessionId && !error) error = 'CLI未返回可续接的会话编号，请升级CLI后重试。';
  return { result: content, sessionId, error };
}
function providerSettings(value) {
  const providers = {};
  for (const [name, rows] of Object.entries(value || {})) if (Array.isArray(rows)) providers[name] = rows.map(row => Object.fromEntries(Object.entries(row || {}).filter(([key, val]) => ['id', 'name', 'baseUrl', 'envKey', 'authType', 'apiKey'].includes(key) && typeof val === 'string')));
  return providers;
}
function prepareProfile(executor, home, env, secrets) {
  if (executor === 'opencode') return require('./factoryOpenCodeProfile.cjs').prepareOpenCodeProfile(home, env, secrets);
  const directory = '.' + (executor === 'claude' ? 'claude' : executor);
  const targetRoot = path.join(home, directory);
  const sourceRoot = executor === 'claude' ? process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), directory) : executor === 'gemini' ? path.join(process.env.GEMINI_CLI_HOME || os.homedir(), directory) : path.join(os.homedir(), directory);
  if (fs.existsSync(targetRoot) && (!fs.lstatSync(targetRoot).isDirectory() || fs.lstatSync(targetRoot).isSymbolicLink())) throw Error('CLI配置目录已变化，请新建对话。');
  fs.mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
  function jsonFile(name, transform = value => value) {
    const source = path.join(sourceRoot, name); const target = path.join(targetRoot, name);
    if (fs.existsSync(target) && (!fs.lstatSync(target).isFile() || fs.lstatSync(target).isSymbolicLink())) throw Error('CLI配置文件已变化，请新建对话。');
    if (!fs.existsSync(target) && fs.existsSync(source)) {
      // 不复制符号链接、插件、历史会话、MCP和可执行配置。
      if (!fs.lstatSync(source).isFile() || fs.lstatSync(source).isSymbolicLink()) throw Error('CLI登录配置必须是普通文件。');
      let data; try { data = JSON.parse(fs.readFileSync(source, 'utf8')); } catch { throw Error('CLI登录或模型配置格式无效，请先在终端检查。'); }
      fs.writeFileSync(target, JSON.stringify(transform(data)), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    }
    if (fs.existsSync(target)) {
      const collect = (value, key = '') => { if (typeof value === 'string' && value.length > 8 && /token|key|secret|password/i.test(key)) secrets.push(value); else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => collect(v, k)); };
      collect(JSON.parse(fs.readFileSync(target, 'utf8')));
    }
  }
  jsonFile(executor === 'claude' ? '.credentials.json' : 'oauth_creds.json');
  if (executor === 'gemini') jsonFile('google_accounts.json');
  jsonFile('settings.json', value => executor === 'claude' ? { model: value.model, env: Object.fromEntries(Object.entries(value.env || {}).filter(([key, val]) => authEnv.claude.includes(key) && typeof val === 'string')) } : { model: typeof value.model === 'string' ? value.model : { name: value.model?.name, baseUrl: value.model?.baseUrl }, ...(executor === 'qwen' ? { modelProviders: providerSettings(value.modelProviders), env: Object.fromEntries(Object.entries(value.env || {}).filter(([key, val]) => /^[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET)$/.test(key) && typeof val === 'string')) } : {}), security: { auth: Object.fromEntries(Object.entries(value.security?.auth || {}).filter(([key, val]) => ['selectedType', 'apiKey', 'baseUrl'].includes(key) && typeof val === 'string')) }, telemetry: { enabled: false } });
  if (executor !== 'claude' && !fs.existsSync(path.join(targetRoot, 'settings.json'))) fs.writeFileSync(path.join(targetRoot, 'settings.json'), JSON.stringify({ telemetry: { enabled: false } }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  for (const name of authEnv[executor]) if (process.env[name]) { env[name] = process.env[name]; if (/KEY|TOKEN/.test(name)) secrets.push(env[name]); }
  if (executor === 'qwen') {
    const settings = path.join(targetRoot, 'settings.json');
    if (fs.existsSync(settings)) {
      const data = JSON.parse(fs.readFileSync(settings, 'utf8'));
      for (const entries of Object.values(data.modelProviders || {})) for (const entry of Array.isArray(entries) ? entries : []) {
        const key = entry.envKey; if (typeof key === 'string' && /^[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET)$/.test(key)) { const value = process.env[key] || data.env?.[key]; if (typeof value === 'string' && value) { env[key] = value; secrets.push(value); } }
      }
    }
    env.QWEN_CODE_MODELS_DEV_REFRESH = 'off';
  }
  if (executor === 'claude') Object.assign(env, { CLAUDE_CONFIG_DIR: targetRoot, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1' });
  if (executor === 'gemini') env.GEMINI_CLI_HOME = home;
}
module.exports = { supported, validSession, conversationArgs, conversationResult, prepareProfile };
