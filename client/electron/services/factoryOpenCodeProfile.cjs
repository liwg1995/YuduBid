const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
// OpenCode 2：私有服务及会话协议以官方packages/cli/src/run为依据。
// 仅复用模型基础配置/API Key；不复制含历史对话的账号数据库。
function prepareOpenCodeProfile(home, env, secrets) {
  function ensureDirectory(suffix) { let current = home; for (const part of suffix.split('/')) { current = path.join(current, part); if (fs.existsSync(current)) { if (fs.lstatSync(current).isSymbolicLink() || !fs.lstatSync(current).isDirectory()) throw Error('OpenCode配置目录已变化，请新建对话。'); } else fs.mkdirSync(current, { mode: 0o700 }); } return current; }
  for (const [key, suffix] of Object.entries({ XDG_CONFIG_HOME: '.config', XDG_DATA_HOME: '.local/share', XDG_STATE_HOME: '.local/state', XDG_CACHE_HOME: '.cache' })) {
    env[key] = ensureDirectory(suffix);
  }
  const directory = ensureDirectory('.config/opencode');
  const target = path.join(directory, 'opencode.json');
  if (fs.existsSync(target) && (fs.lstatSync(target).isSymbolicLink() || !fs.lstatSync(target).isFile())) throw Error('OpenCode模型配置已变化，请新建对话。');
  if (!fs.existsSync(target)) {
    const source = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode', 'opencode.json');
    let original = {};
    if (fs.existsSync(source)) {
      if (fs.lstatSync(source).isSymbolicLink() || !fs.lstatSync(source).isFile()) throw Error('OpenCode模型配置必须是普通文件。');
      try { original = JSON.parse(fs.readFileSync(source, 'utf8')); } catch { throw Error('OpenCode配置解析失败；请使用有效的opencode.json，或直接填写模型并通过环境变量配置API Key。'); }
    }
    const providers = {};
    for (const [id, provider] of Object.entries(original.providers || {})) {
      providers[id] = { name: provider.name, package: provider.package, env: Array.isArray(provider.env) ? provider.env.filter(key => typeof key === 'string' && /^[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET)$/.test(key)) : [], settings: { baseURL: provider.settings?.baseURL }, models: Object.fromEntries(Object.entries(provider.models || {}).map(([name, value]) => [name, { name: value.name, limit: value.limit }])) };
    }
    fs.writeFileSync(target, JSON.stringify({ model: original.model, providers, autoupdate: false }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  }
  const config = JSON.parse(fs.readFileSync(target, 'utf8'));
  const keys = new Set(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'DEEPSEEK_API_KEY', 'DASHSCOPE_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY']);
  for (const provider of Object.values(config.providers || {})) for (const key of provider.env || []) keys.add(key);
  for (const key of keys) if (/^[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET)$/.test(key) && process.env[key]) { env[key] = process.env[key]; secrets.push(env[key]); }
  // 防止连接到宿主已有服务；--standalone为对话启动独立服务。
  env.OPENCODE_CONFIG = target; env.OPENCODE_DISABLE_AUTOUPDATE = 'true';
}
module.exports = { prepareOpenCodeProfile };
