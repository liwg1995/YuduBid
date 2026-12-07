const fs = require('node:fs');
const { createHash } = require('node:crypto');

function validateScript(script, strict = true) {
  if (!script || !['node', 'python', 'shell'].includes(script.runner)) throw Error('请选择 Node.js、Python 或 Bash 运行器。');
  if (script.mode !== undefined && !['file','inline'].includes(script.mode)) throw Error('脚本模式无效。');
  if(script.mode==='inline') {
    if(typeof script.code!=='string'||script.code.length>32000||(strict&&!script.code.trim())||script.code.includes('\0'))throw Error('请填写32000字以内的脚本内容。');
  } else {
  if (typeof script.file !== 'string' || script.file.length > 240 || !/^source\/(?:[^/\\\x00-\x1f:]+\/)*[^/\\\x00-\x1f:]+$/.test(script.file) || script.file.split('/').some(part => part === '.' || part === '..' || part.startsWith('.') || ['archive','node_modules'].includes(part.toLowerCase()))) throw Error('脚本必须是 source/ 下的相对文件路径，不能包含隐藏目录或上级路径。');
  if (!(script.runner === 'node' ? /\.(?:cjs|mjs|js)$/i : script.runner === 'python' ? /\.py$/i : /\.sh$/i).test(script.file)) throw Error('脚本扩展名与运行器不匹配。');
  }
  if (!Array.isArray(script.args) || script.args.length > 32 || script.args.some(arg => typeof arg !== 'string' || arg.length > 2000 || /[\x00-\x1f]/.test(arg))) throw Error('脚本最多32个参数，每个参数限2000字且不能包含控制字符。');
  if (!Number.isInteger(script.timeoutSeconds) || script.timeoutSeconds < 1 || script.timeoutSeconds > 1800) throw Error('脚本超时须为1～1800秒。');
}

function prepareScript(script, fileOf) {
  validateScript(script);
  const inline=script.mode==='inline';
  const target = inline ? undefined : fileOf(script.file);
  const stat = target && fs.statSync(target);
  if (stat && (!stat.isFile() || stat.size > 1024 * 1024)) throw Error('脚本必须是1MB以内的普通文件。');
  const scriptHash = createHash('sha256').update(inline ? script.code : fs.readFileSync(target)).digest('hex');
  return {
    command: script.runner === 'node' ? process.execPath : script.runner === 'shell' ? 'bash' : process.platform === 'win32' ? 'python' : 'python3',
    args: inline ? script.runner==='node' ? ['-e',script.code,'--',...script.args] : script.runner==='python' ? ['-c',script.code,...script.args] : ['-c',script.code,'factory-script',...script.args] : [target,...script.args],
    cwd: fileOf('source'),
    scriptHash,
    env: script.runner === 'node' ? { ELECTRON_RUN_AS_NODE: '1' } : {},
  };
}

function scriptReport(node, run) {
  return '# ' + node.name + '\n\n' + [
    '脚本：' + (node.script.mode==='inline'?'SOP内嵌脚本':node.script.file),
    '运行器：' + node.script.runner,
    '参数（最多显示4000字符）：' + JSON.stringify(node.script.args).slice(0,4000),
    '脚本 SHA-256：' + run.scriptHash,
    '运行编号：' + run.id,
    '状态：' + run.status,
    '退出码：' + (run.exitCode ?? '未返回'),
    '开始：' + run.startedAt,
    '结束：' + run.finishedAt,
    run.error ? '错误：' + run.error : '',
    (run.truncated || (run.output||'').length>32000) ? '完整日志仅保留末尾256KB；本报告摘录末尾32000字符。' : '',
  ].filter(Boolean).join('\n\n') + '\n\n## 执行日志\n\n' + (run.output?.replace(/\0/g, '').slice(-32000) || '（无输出）').split('\n').map(line => '    ' + line).join('\n') + '\n';
}

module.exports = { validateScript, prepareScript, scriptReport };
