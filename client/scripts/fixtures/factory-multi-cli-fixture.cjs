const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert/strict');
if (process.argv.includes('--version')) { console.log('multi CLI fixture 1'); process.exit(0); }
if (process.argv.includes('--help')) { console.log('--resume --output-format --permission-mode --tools --allowedTools --approval-mode --allowed-tools --prompt --input-format --standalone --format --agent --session --auto'); process.exit(0); }
const home = process.env.HOME;
const executor = process.env.OPENCODE_CONFIG ? 'opencode' : process.env.CLAUDE_CONFIG_DIR ? 'claude' : process.env.GEMINI_CLI_HOME ? 'gemini' : 'qwen';
assert.equal(process.argv[process.argv.indexOf('--model') + 1], 'fixture-coder');
assert(!process.env.CODEX_HOME || !fs.existsSync(path.join(process.env.CODEX_HOME, 'auth.json')), '不能继承Codex凭据');
if (executor === 'qwen') assert.equal(process.env.FIXTURE_CODER_KEY, 'fixture-qwen-provider-key-12345');
assert(!process.env.UNRELATED_SECRET, '不可传递无关环境凭据');
const writable = process.argv.some(item => ['acceptEdits', 'auto_edit', 'auto-edit', '--auto'].includes(item));
const marker = path.join(home, 'native-session-' + writable);
const number = { claude: '1', gemini: '2', qwen: '3', opencode: '4' }[executor];
const session = executor === 'opencode' ? 'ses_' + (writable ? 'work' : 'chat') + number.repeat(20) : number.repeat(8) + '-' + number.repeat(4) + '-4' + number.repeat(3) + '-8' + number.repeat(3) + '-' + (writable ? '5' : '6').repeat(12);
const resumeFlag = executor === 'opencode' ? '--session' : '--resume';
if (process.argv.includes(resumeFlag)) assert.equal(process.argv[process.argv.indexOf(resumeFlag) + 1], fs.readFileSync(marker, 'utf8'));
if (executor === 'opencode') { assert(process.argv.includes('--standalone')); assert.equal(process.env.FIXTURE_OPENAI_KEY, 'fixture-provider-secret-123456'); for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) assert(process.env[key].startsWith(home + path.sep)); }
fs.writeFileSync(marker, session, 'utf8');
let input = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', data => input += data); process.stdin.on('end', () => {
  const outside = path.join(path.dirname(home), 'outside-write');
  assert.throws(() => fs.writeFileSync(outside, '禁止宿主写入'));
  if (input === 'hang') { fs.writeFileSync(path.join(home, 'started'), '1'); return setInterval(() => {}, 1000); }
  let result;
  if (input.startsWith('当前处于只读讨论模式')) {
    result = input.includes('修改加法') ? JSON.stringify({ action: 'workspace', task: '修改加法并运行测试' }) : JSON.stringify({ action: 'reply', content: '只讨论，暂不创建项目。' });
  } else if (writable) {
    fs.mkdirSync('source', { recursive: true });
    fs.writeFileSync('source/sum.cjs', 'module.exports=(a,b)=>a+b;', 'utf8');
    fs.writeFileSync('source/package.json', JSON.stringify({ scripts: { test: 'node --test sum.test.cjs' } }), 'utf8');
    fs.writeFileSync('source/sum.test.cjs', "require('node:test')('加法',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));", 'utf8');
    const tested = require('node:child_process').spawnSync('npm', ['test'], { cwd: path.resolve('source'), env: process.env, encoding: 'utf8' });
    assert.equal(tested.status, 0, tested.stderr); fs.writeFileSync('真实测试记录.txt', tested.stdout, 'utf8'); result = '已修改source/sum.cjs并实际运行npm test，退出码0。 fixture-multi-secret-12345';
  } else result = 'fixture-multi-secret-12345';
  if (input === 'incomplete') return console.log(JSON.stringify({ type: 'init', session_id: session }));
  if (input === 'stderr-only') { console.error(JSON.stringify({ type: 'result', subtype: 'success', session_id: session, result: '不能当成成功' })); return; }
  const failed = input === 'fail';
  if (executor === 'opencode') {
    if (failed) return console.log(JSON.stringify({ type: 'error', sessionID: session, error: { message: '认证无效 fixture-multi-secret-12345' } }));
    console.log(JSON.stringify({ type: 'text', sessionID: session, part: { text: result } }));
    console.log(JSON.stringify({ type: 'step_finish', sessionID: session, part: { reason: 'stop' } }));
  } else if (executor === 'gemini') console.log(JSON.stringify({ session_id: session, ...(failed ? { error: { message: '认证无效 fixture-multi-secret-12345' } } : { response: result }) }));
  else console.log(JSON.stringify([{ type: 'system', session_id: session }, { type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed, session_id: session, result: failed ? '认证无效 fixture-multi-secret-12345' : result }]));
});
