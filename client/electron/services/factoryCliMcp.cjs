const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parse, stringify } = require('smol-toml');
const { prepareProfile } = require('./factoryConversationAdapters.cjs');
const { createFactoryMcpGateway } = require('./factoryMcpGateway.cjs');
const { assertCliMcp } = require('./factoryCliMcpPolicy.cjs');

function createFactoryCliMcp({ app, assets }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-cli-runtime');
  // Interrupted runs cannot reuse a capability or retain copied authentication.
  let cleanupBlocked=false;
  if(fs.existsSync(root)){if(fs.lstatSync(root).isSymbolicLink()||!fs.lstatSync(root).isDirectory())cleanupBlocked=true;else for(const id of fs.readdirSync(root))if(/^[a-f\d-]{36}$/i.test(id)){try{fs.rmSync(path.join(root,id),{recursive:true,force:true});}catch{cleanupBlocked=true;}}}
  async function prepare({ id, executor, bindings, signal, environment, onCall, workspace, context }) {
    assertCliMcp({ executor, bindings });
    if(cleanupBlocked)throw Error('上次CLI临时配置未能清理。请关闭遗留CLI进程并重启客户端；可先使用文本模型。');
    const directory = path.join(root, id), home = path.join(directory, 'home');
    if (!/^[a-f\d-]{36}$/i.test(id) || fs.existsSync(directory)) throw Error('CLI临时配置目录无效。');
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    let gateway;
    const secrets = [];let pending='';
    const redact = value => secrets.reduce((text, secret) => text.split(secret).join('[凭据已隐藏]'), String(value));
    function cleanup() { signal.removeEventListener('abort', cleanup); gateway?.close(); try{fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });return true;}catch{return false;} }
    signal.addEventListener('abort', cleanup, { once: true });
    function read(file) {
      if (!fs.existsSync(file)) return undefined;
      const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('CLI登录或模型配置须为1MB以内的普通文件。');
      return fs.readFileSync(file, 'utf8');
    }
    function write(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, value, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); }
    function collect(value, key = '') { if (value && typeof value==='object' && /headers/i.test(key)) { for(const item of Object.values(value)) if(typeof item==='string'&&item){secrets.push(item);const bearer=/^Bearer\s+(.+)$/i.exec(item);if(bearer)secrets.push(bearer[1]);}return; } if (typeof value === 'string' && value && /key|token|secret|password|authorization/i.test(key)) secrets.push(value); else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) collect(item, name); }
    const env = {};
    for (const key of ['PATH', 'Path', 'SystemRoot', 'ProgramData', 'WINDIR', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'TERM', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS']) if (environment[key]) env[key] = environment[key];
    Object.assign(env, { HOME: home, USERPROFILE: home, TMPDIR: path.join(directory, 'tmp'), TEMP: path.join(directory, 'tmp'), TMP: path.join(directory, 'tmp'), NO_COLOR: '1', CI: '1' });
    fs.mkdirSync(env.TMPDIR, { mode: 0o700 });
    try {
      gateway = await createFactoryMcpGateway({ assets, bindings, signal, context, onCall }); secrets.push(gateway.token);if(signal.aborted)throw Error('工具执行已停止。');
      let args = [];
      if (executor === 'codex') {
        const original = environment.CODEX_HOME || path.join(os.homedir(), '.codex');
        const raw = read(path.join(original, 'config.toml'));
        let parsed; try { parsed = raw ? parse(raw, { unsafeKeyBehaviour: 'throw' }) : {}; } catch { throw Error('Codex模型配置不是有效TOML，请先在终端检查。'); }
        const settings = {};
        for (const key of ['model', 'model_provider', 'model_providers', 'model_reasoning_effort', 'model_context_window', 'model_max_output_tokens', 'preferred_auth_method', 'chatgpt_base_url']) if (parsed[key] !== undefined) settings[key] = parsed[key];
        collect(settings);
        for (const provider of Object.values(settings.model_providers || {})) if (typeof provider.env_key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(provider.env_key) && environment[provider.env_key]) { env[provider.env_key] = environment[provider.env_key]; secrets.push(env[provider.env_key]); }
        for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL']) if (environment[key]) { env[key] = environment[key]; if (key.endsWith('KEY')) secrets.push(env[key]); }
        env.CODEX_HOME = path.join(home, '.codex'); env.FACTORY_ROLE_MCP_TOKEN = gateway.token;
        const auth = read(path.join(original, 'auth.json')); if (auth) { try { collect(JSON.parse(auth)); } catch { throw Error('Codex登录文件无效，请先在终端登录。'); } write(path.join(env.CODEX_HOME, 'auth.json'), auth); }
        settings.cli_auth_credentials_store = 'file';
        settings.mcp_servers = { factory_role: { url: gateway.url, bearer_token_env_var: 'FACTORY_ROLE_MCP_TOKEN', enabled_tools: gateway.tools.map(tool => tool.name), required: true } };
        write(path.join(env.CODEX_HOME, 'config.toml'), stringify(settings));
        args = ['--ephemeral'];
      } else if(executor==='claude') {
        prepareProfile('claude', home, env, secrets);
        const config = path.join(directory, 'mcp.json'); write(config, JSON.stringify({ mcpServers: { factory_role: { type: 'http', url: gateway.url, headers: { Authorization: 'Bearer ' + gateway.token } } } }));
        args = ['--strict-mcp-config', '--mcp-config', config, '--setting-sources', 'user', '--allowedTools', 'mcp__factory_role__*', '--no-session-persistence'];
      }
      if(!['codex','claude'].includes(executor))args=require('./factoryCliMcpProfiles.cjs').prepareCliMcpProfile({executor,home,directory,env,environment,secrets,gateway,workspace});
      if (signal.aborted) throw Error('工具执行已停止。');
      return { args, env, cleanup, redact, directory, redactChunk(chunk){pending=redact(pending+chunk);const length=Math.max(0,pending.length-Math.max(...secrets.map(value=>value.length),1));const output=pending.slice(0,length);pending=pending.slice(length);return output;},flush(){const output=redact(pending);pending='';return output;} };
    } catch (error) { cleanup(); throw Error(redact(error.message)); }
  }
  return { prepare };
}
module.exports = { createFactoryCliMcp };
