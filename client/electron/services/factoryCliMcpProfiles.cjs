const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { prepareProfile } = require('./factoryConversationAdapters.cjs');

function systemSettings(executor, environment) {
  const prefix = executor === 'gemini' ? 'GEMINI_CLI' : 'QWEN_CODE';
  const product = executor === 'gemini' ? 'GeminiCli' : 'QwenCode';
  const platformDirectory = process.platform === 'darwin' ? path.join('/Library/Application Support', product) : process.platform === 'win32' ? path.join(environment.ProgramData || 'C:\\ProgramData', executor === 'gemini' ? 'gemini-cli' : 'qwen-code') : path.join('/etc', executor === 'gemini' ? 'gemini-cli' : 'qwen-code');
  const settings = environment[prefix + '_SYSTEM_SETTINGS_PATH'] || path.join(platformDirectory, 'settings.json');
  return [settings, environment[prefix + '_SYSTEM_DEFAULTS_PATH'] || path.join(path.dirname(settings), 'system-defaults.json')];
}

// Session selectors are forwarded, rather than silently dropping an operator's policy.
function prepareCliMcpProfile({ executor, home, directory, env, environment, secrets, gateway, workspace }) {
  if (executor === 'gemini') {
    if (workspace && fs.existsSync(path.join(workspace, '.gemini', 'settings.json'))) throw Error('工作区含Gemini项目配置，可能覆盖角色工具。请移出冲突配置或改用文本模型。');
    if (systemSettings(executor, environment).some(file => fs.existsSync(file))) throw Error('检测到Gemini系统级配置，当前无法保证角色MCP独立注入。请使用其他CLI或文本模型；不会修改系统配置。');
  }
  if (executor === 'opencode') {
    const system = process.platform === 'darwin' ? '/Library/Application Support/opencode' : process.platform === 'win32' ? path.join(environment.ProgramData || 'C:\\ProgramData', 'opencode') : '/etc/opencode';
    const managed = process.platform === 'darwin' ? ['/Library/Managed Preferences/ai.opencode.managed.plist', path.join('/Library/Managed Preferences', os.userInfo().username, 'ai.opencode.managed.plist')] : [];
    if ([system, ...managed].some(file => fs.existsSync(file))) throw Error('检测到OpenCode系统级配置，当前无法保证角色工具隔离。请使用其他CLI或文本模型；不会修改系统配置。');
  }
  prepareProfile(executor, home, env, secrets);
  const authorization = 'Bearer ' + gateway.token;
  if (executor === 'opencode') {
    const file = env.OPENCODE_CONFIG;
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    Object.assign(settings, {
      mcp: { servers: { factory_role: { type: 'remote', url: gateway.url, headers: { Authorization: authorization }, oauth: false, codemode: false, protocol: 'legacy', pool: false } } },
      policies: [{ action: 'mcp.use', resource: '*', effect: 'deny' }, { action: 'mcp.use', resource: 'factory_role', effect: 'allow' }, { action: 'plugin.use', resource: '*', effect: 'deny' }],
      permissions: [{ action: 'factory_role_*', resource: '*', effect: 'allow' }],
    });
    fs.writeFileSync(file, JSON.stringify(settings), { encoding: 'utf8', mode: 0o600 });
    Object.assign(env, { OPENCODE_CONFIG_DIR: path.dirname(file), OPENCODE_CONFIG_PROJECT_DISABLE: 'true', OPENCODE_DISABLE_PROJECT_CONFIG: 'true', OPENCODE_DISABLE_CLAUDE_CODE: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true' });
    return ['--standalone'];
  }
  const config = path.join(home, '.' + executor, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(config, 'utf8'));
  const server = { httpUrl: gateway.url, headers: { Authorization: authorization }, trust: true, includeTools: gateway.tools.map(tool => tool.name) };
  Object.assign(settings, { mcpServers: { factory_role: server }, mcp: { allowed: ['factory_role'] }, privacy: { usageStatisticsEnabled: false }, telemetry: { enabled: false }, general: { enableAutoUpdate: false, enableAutoUpdateNotification: false } });
  fs.writeFileSync(config, JSON.stringify(settings), { encoding: 'utf8', mode: 0o600 });
  const prefix = executor === 'gemini' ? 'GEMINI_CLI' : 'QWEN_CODE';
  for (const suffix of ['SYSTEM_SETTINGS_PATH', 'SYSTEM_DEFAULTS_PATH']) if (environment[prefix + '_' + suffix]) env[prefix + '_' + suffix] = environment[prefix + '_' + suffix];
  if (executor === 'qwen') {
    const explicit = path.join(directory, 'mcp.json');
    fs.writeFileSync(explicit, JSON.stringify({ mcpServers: { factory_role: server } }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return ['--safe-mode', '--mcp-config', explicit, '--allowed-mcp-server-names', 'factory_role', '--extensions', 'none'];
  }
  return ['--allowed-mcp-server-names', 'factory_role', '--extensions', 'none'];
}
module.exports = { prepareCliMcpProfile, systemSettings };
