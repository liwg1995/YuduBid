const executors = [
  { id: 'codex', name: 'Codex CLI', command: 'codex', installUrl: 'https://developers.openai.com/codex/cli/', help: ['exec', '--help'], flags: ['--json', '--sandbox'] },
  { id: 'claude', name: 'Claude Code', command: 'claude', installUrl: 'https://code.claude.com/docs/en/setup', help: ['--help'], flags: ['--output-format', '--permission-mode', '--tools'] },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', installUrl: 'https://geminicli.com/docs/get-started/installation/', help: ['--help'], flags: ['--output-format', '--approval-mode'] },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', installUrl: 'https://opencode.ai/docs/', help: ['run', '--help'], flags: ['--format', '--agent'] },
  { id: 'qwen', name: 'Qwen Code（通义）', command: 'qwen', installUrl: 'https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/', help: ['--help'], flags: ['--output-format', '--approval-mode', '--input-format'] },
];
function executorInfo(id) { const item = executors.find((entry) => entry.id === id); if (!item) throw Error('不支持该CLI执行器。'); return item; }
function executorArgs(id, { model, review, schema, permissions } = {}) {
  const selected = model ? ['--model', model] : [];
  if (id === 'codex') return ['exec', ...(permissions==='full'&&!review?['-c','approval_policy="never"']:[]), '--sandbox', review ? 'read-only' : permissions==='full'?'danger-full-access':'workspace-write', '--json', '--skip-git-repo-check', ...selected, ...(schema ? ['--output-schema', schema] : []), '-'];
  if (id === 'claude') return ['-p', '--output-format', 'json', '--permission-mode', review ? 'plan' : permissions==='full'?'bypassPermissions':'acceptEdits', ...(review ? ['--tools', 'Read,Glob,Grep'] : []), ...selected];
  if (id === 'gemini') return ['--prompt', '执行标准输入中的任务', '--output-format', 'json', '--approval-mode', review ? 'plan' : permissions==='full'?'yolo':'auto_edit', ...selected];
  if (id === 'qwen') return ['--input-format', 'text', '--output-format', 'json', '--approval-mode', review ? 'plan' : permissions==='full'?'yolo':'auto-edit', ...selected];
  if (id === 'opencode') return ['run', '--format', 'json', '--agent', review ? 'plan' : 'build', ...(permissions==='full'&&!review?['--auto']:[]), ...selected];
  throw Error('不支持该CLI执行器。');
}
function executorResult(id, output) {
  let result, error; const textParts = [];
  const consume = (event) => {
    if (Array.isArray(event)) { event.forEach(consume); return; }
    if (!event || typeof event !== 'object') return;
    if (id === 'codex') {
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') result = event.item.text;
      if (event.type === 'turn.failed') error = event.error?.message || 'CLI任务失败。';
    } else if (id === 'opencode') {
      if (event.type === 'text' && typeof event.part?.text === 'string') textParts.push(event.part.text);
      if (event.type === 'error') error = event.error?.message || event.error?.data?.message || 'OpenCode任务失败。';
    } else {
      if (typeof event.result === 'string') result = event.result;
      if (typeof event.response === 'string') result = event.response;
      if (event.is_error || event.error) error = event.error?.message || event.result || 'CLI任务失败。';
    }
  };
  try { consume(JSON.parse(output)); } catch { for (const line of output.split(/\r?\n/)) { try { consume(JSON.parse(line)); } catch { /* stderr和截断行保留在日志 */ } } }
  return { result: textParts.length ? textParts.join('\n') : result, error };
}
module.exports = { executors, executorInfo, executorArgs, executorResult };
