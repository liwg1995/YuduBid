const cliMcpFlags = {
  codex: ['--config', '--ephemeral'],
  claude: ['--mcp-config', '--strict-mcp-config', '--setting-sources', '--allowedTools', '--no-session-persistence'],
  gemini: ['--allowed-mcp-server-names', '--extensions', '--approval-mode', '--output-format'],
  qwen: ['--mcp-config', '--safe-mode', '--allowed-mcp-server-names', '--extensions', '--approval-mode', '--output-format'],
  opencode: ['--standalone', '--format', '--agent'],
};
const cliMcpExecutors = Object.keys(cliMcpFlags);
function cliMcpCapability(executor, help, version) {
  if (!cliMcpFlags[executor]) return { available: false, reason: '此CLI尚未接入角色MCP。' };
  if (executor === 'opencode' && !/\b2\.\d+\.\d+\b/.test(version)) return { available: false, reason: '角色MCP需要OpenCode 2；请升级后重新检测。' };
  const available = cliMcpFlags[executor].every(flag => help.includes(flag));
  return { available, reason: available ? undefined : '当前版本缺少角色MCP隔离参数，请升级后重新检测。' };
}
function assertCliMcp({ executor, runtime = 'native', bindings = [] }) {
  if (!bindings.length || executor === 'model') return;
  if(bindings.some(binding=>binding.tools.some(tool=>!tool.readOnly)))throw Error('可写MCP仅支持文本模型节点，CLI仅能绑定只读工具。');
  if(runtime==='docker'&&executor==='codex')return;
  if (runtime !== 'native') throw Error('Docker角色MCP仅支持Codex。');
  if (!cliMcpExecutors.includes(executor)) throw Error('此CLI尚未接入角色MCP，请选择已支持的本机CLI或文本模型。');
}
module.exports = { cliMcpExecutors, cliMcpFlags, cliMcpCapability, assertCliMcp };
