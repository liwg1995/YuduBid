const cliExecutors = ['codex','claude','gemini','opencode','qwen'];
function roleKind(role) { return role.kind || (role.artifactPath === 'implementation.md' ? 'development' : 'text'); }
function nodeExecutor(node, role, fallback = 'model') {
  const explicit = role?.executor && role.executor !== 'inherit' ? role.executor : undefined;
  if (node.id !== 'implement') {
    if (explicit && explicit !== 'model') throw Error('仅开发实现节点可以使用本地CLI；请调整「'+node.name+'」的角色配置。');
    return 'model';
  }
  if (role?.kind === 'text') { if(explicit&&explicit!=='model')throw Error('文本角色不能使用本地CLI。');return 'model'; }
  return explicit || fallback;
}
module.exports = { cliExecutors, roleKind, nodeExecutor };
