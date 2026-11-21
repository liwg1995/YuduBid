// Docker协议替身：只用于隔离临时目录内的契约验证，不提供真实容器隔离。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const args = process.argv.slice(2);
const root = process.env.FACTORY_DOCKER_FIXTURE_ROOT;
if (!root) throw Error('仅允许验证脚本调用');
const imageId = 'sha256:' + 'b'.repeat(64);
const output = value => process.stdout.write(value + '\n');
if (args[0] === 'context') output(args[1] === 'show' ? 'fixture-local' : 'unix:///fixture/docker.sock');
else if (args[0] === 'version') output('28.0.0');
else if (args[0] === 'image') output(JSON.stringify({ Id: imageId, Os: 'linux' }));
else if (args[0] === 'run') output(args.at(-1) === '--version' ? 'codex fixture 1' : 'SESSION_ID --json');
else if (args[0] === 'create') {
  const name = args[args.indexOf('--name') + 1];
  if (!args.includes('sandbox_mode="danger-full-access"') || !args.includes('--read-only')) throw Error('Codex必须使用容器外层隔离约定');
  fs.writeFileSync(path.join(root, name + '.json'), JSON.stringify(args), 'utf8'); output(name);
} else if (args[0] === 'start') {
  const stored = JSON.parse(fs.readFileSync(path.join(root, args.at(-1) + '.json'), 'utf8'));
  let prompt = ''; process.stdin.on('data', chunk => prompt += chunk);
  process.stdin.on('end', () => {
    const resume = stored.indexOf('resume');
    const sessionId = resume >= 0 ? stored[resume + 1] : randomUUID();
    let content;
    if (prompt.startsWith('当前处于只读讨论模式')) content = JSON.stringify({ action: 'workspace', task: '保存source/docker-result.txt' });
    else {
      const mount = stored.find(arg => arg.startsWith('type=bind,') && arg.includes('target=/workspace'));
      if (mount.endsWith(',readonly')) throw Error('工作区不能只读');
      const workspace = mount.slice('type=bind,source='.length).split(',target=')[0];
      fs.writeFileSync(path.join(workspace, 'source', 'docker-result.txt'), '协议替身实际写入', 'utf8'); content = '已保存工作区文件，未运行真实容器。';
    }
    output(JSON.stringify({ type: 'thread.started', thread_id: sessionId }));
    output(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: content } }));
  });
} else if (args[0] === 'rm') {
  const file = path.join(root, args.at(-1) + '.json'); fs.rmSync(file, { force: true });
} else process.exitCode = 1;
