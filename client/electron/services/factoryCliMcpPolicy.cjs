const cliMcpExecutors = ['codex', 'claude'];
function assertCliMcp({ executor, runtime = 'native', bindings = [] }) {
  if (!bindings.length || executor === 'model') return;
  if (runtime !== 'native') throw Error('Docker开发环境尚未接入角色MCP，请使用本机环境或清空MCP绑定。');
  if (!cliMcpExecutors.includes(executor)) throw Error('此CLI尚未接入角色MCP；请选择本机Codex、Claude或文本模型。');
}
module.exports = { cliMcpExecutors, assertCliMcp };
