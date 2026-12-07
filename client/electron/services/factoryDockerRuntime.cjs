const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const execute = promisify(execFile);
const installUrl = 'https://docs.docker.com/get-started/get-docker/';
function validateDockerImage(image) {
  if (typeof image !== 'string' || !/^[a-z\d][a-z\d._/:@-]{0,240}$/i.test(image)) throw Error('请填写有效的本地Docker镜像名称或镜像ID。');
  return image;
}
function findDocker() {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/Applications/Docker.app/Contents/Resources/bin', path.join(os.homedir(), '.docker', 'bin')];
  if (process.platform === 'win32' && process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, 'Docker', 'Docker', 'resources', 'bin'));
  for (const dir of dirs.filter(Boolean)) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'docker.exe' : 'docker');
    try { fs.accessSync(candidate, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK); if (fs.statSync(candidate).isFile()) return fs.realpathSync(candidate); } catch { /* 尝试下一路径 */ }
  }
  return undefined;
}
function dockerCreateArgs({ imageId, name, home, workspace, writable, args, entrypoint = 'codex', readOnlySource = false, permissions = 'workspace', environment = {} }) {
  validateDockerImage(imageId);
  if (!['codex', 'npm'].includes(entrypoint)) throw Error('容器执行入口无效。');
  if (!/^factory-chat-[a-f\d-]+$/i.test(name)) throw Error('容器标识无效。');
  const mounts = [[home, '/home/agent', true], [workspace, '/workspace', writable]].map(([source, target, write]) => {
    const absolute = fs.realpathSync(source);
    if (absolute.includes(',')) throw Error('Docker挂载路径包含逗号，当前无法使用此目录。请使用本机环境。');
    return ['--mount', `type=bind,source=${absolute},target=${target}${write ? '' : ',readonly'}`];
  }).flat();
  if (readOnlySource) {
    const sourcePath = path.join(workspace, 'source');
    if (fs.lstatSync(sourcePath).isSymbolicLink() || !fs.lstatSync(sourcePath).isDirectory()) throw Error('源码挂载目录不能使用链接。');
    const source = fs.realpathSync(sourcePath);
    if (source.includes(',')) throw Error('源码路径包含逗号，不能挂载。');
    mounts.push('--mount', `type=bind,source=${source},target=/workspace/source,readonly`);
  }
  const env = { HOME: '/home/agent', CODEX_HOME: '/home/agent/.codex', TMPDIR: '/tmp', NO_COLOR: '1', CI: '1' };
  for (const key of ['LANG', 'LC_ALL', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) if (environment[key]) env[key] = environment[key];
  return ['create', '--interactive', '--name', name, '--pull', 'never', ...(permissions==='full'&&writable&&!readOnlySource?[]:['--read-only']), '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--pids-limit', '256', '--tmpfs', '/tmp:rw,nosuid,size=512m', ...(process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : []), ...mounts, ...Object.keys(env).flatMap(key => ['--env', ['HOME', 'CODEX_HOME', 'TMPDIR', 'NO_COLOR', 'CI'].includes(key) ? `${key}=${env[key]}` : key]), '--workdir', entrypoint === 'npm' ? '/workspace/source' : '/workspace', '--entrypoint', entrypoint, imageId, ...args];
}
function createFactoryDockerRuntime({ executeFile = execute, locate = findDocker } = {}) {
  async function status(image, { signal } = {}) {
    try { validateDockerImage(image); } catch (error) { return { available: false, kind: 'docker', message: error.message, installUrl }; }
    const command = locate();
    if (!command) return { available: false, kind: 'docker', message: '未安装Docker。可安装后重新检测，或选择本机环境继续。', installUrl };
    const env = { ...process.env };
    const invoke = (args, timeout = 15000) => executeFile(command, args, { env, signal, encoding: 'utf8', timeout, maxBuffer: 100000, windowsHide: true });
    let context, endpoint, imageId, version;
    try {
      context = (await invoke(['context', 'show'])).stdout.trim();
      const contextEndpoint = (await invoke(['context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}'])).stdout.trim();
      const local = value => /^unix:\/\//i.test(value) || /^npipe:\/\/\/\/(?:\.|localhost)\/pipe\//i.test(value);
      if (!local(contextEndpoint) || (env.DOCKER_HOST && !local(env.DOCKER_HOST))) return { available: false, kind: 'docker', message: '当前Docker连接不是本地引擎。请选择本机Docker Desktop或本地Unix/npipe连接，避免将工作区交给远程环境。', installUrl };
      endpoint = env.DOCKER_CONTEXT ? contextEndpoint : env.DOCKER_HOST || contextEndpoint;
      // 检测后固定本地连接，避免默认context在检测与执行之间切换。
      env.DOCKER_HOST = endpoint; delete env.DOCKER_CONTEXT;
      version = (await invoke(['version', '--format', '{{.Server.Version}}'])).stdout.trim();
      if (!version) throw Error('daemon');
    } catch { return { available: false, kind: 'docker', message: 'Docker服务未启动或当前连接不可用。请启动本地Docker服务后重新检测，也可切换本机环境。', installUrl }; }
    try {
      const inspected = JSON.parse((await invoke(['image', 'inspect', image, '--format', '{{json .}}'])).stdout);
      if (inspected.Os !== 'linux' || !/^sha256:[a-f\d]{64}$/i.test(inspected.Id)) throw Error('image');
      imageId = inspected.Id;
    } catch { return { available: false, kind: 'docker', message: '本地没有可用的Linux镜像。请先准备包含Codex CLI与项目运行工具的镜像；应用不会自动拉取或构建。', installUrl }; }
    try {
      const base = ['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--tmpfs', '/tmp:rw,nosuid,size=64m', '--env', 'HOME=/tmp', '--env', 'CODEX_HOME=/tmp/.codex', '--entrypoint', 'codex', imageId];
      async function inspectCli(args) {
        const name = 'factory-chat-probe-' + randomUUID();
        try { return await invoke([...base.slice(0, -1), '--name', name, '--pids-limit', '128', '--memory', '512m', base.at(-1), ...args]); }
        finally { await executeFile(command, ['rm', '--force', '--volumes', name], { env, encoding: 'utf8', timeout: 10000, maxBuffer: 10000, windowsHide: true }).catch(() => {}); }
      }
      const cliVersion = (await inspectCli(['--version'])).stdout.trim();
      const help = (await inspectCli(['exec', 'resume', '--help'])).stdout;
      if (!cliVersion || !help.includes('--json') || !help.includes('SESSION_ID')) throw Error('codex');
      let mcp={available:false,reason:'镜像缺少Node.js，角色MCP需要Node 18或以上。'};
      const nodeProbe='factory-chat-probe-'+randomUUID();
      try{const result=await invoke(['run','--rm','--name',nodeProbe,'--pull','never','--network','none','--read-only','--entrypoint','node',imageId,'--version']);mcp.available=Number(/^v(\d+)\./.exec(result.stdout.trim())?.[1]||0)>=18;}catch{}finally{await executeFile(command,['rm','--force','--volumes',nodeProbe],{env,encoding:'utf8',timeout:10000,maxBuffer:10000,windowsHide:true}).catch(()=>{});}
      return { available: true, kind: 'docker', command, context, endpoint, imageId, version: cliVersion, mcp, message: `Docker ${version} 与镜像内Codex检测通过。仅挂载本会话HOME和工作区。`, installUrl };
    } catch { return { available: false, kind: 'docker', message: '镜像中Codex不可执行或缺少所需续接协议。请检查镜像的Codex安装、平台架构及版本。', installUrl }; }
  }
  async function prepare({ detected, imageId, expectedEndpoint, home, workspace, writable, args, entrypoint, readOnlySource, permissions, environment, signal }) {
    if (!detected.available || detected.imageId !== imageId || (expectedEndpoint && expectedEndpoint !== detected.endpoint)) throw Error('Docker镜像或连接已变化，请新建对话并重新检测。');
    const name = 'factory-chat-' + randomUUID();
    const env = { ...process.env, ...environment, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, DOCKER_HOST: detected.endpoint };
    delete env.DOCKER_CONTEXT;
    // Docker客户端保持原本的配置位置；容器环境通过--env显式传入，路径在容器中固定。
    const cleanup = () => executeFile(detected.command, ['rm', '--force', '--volumes', name], { env, encoding: 'utf8', timeout: 10000, maxBuffer: 10000, windowsHide: true }).catch(() => {});
    if (signal.aborted) throw Error('回复已停止。');
    try {
      await executeFile(detected.command, dockerCreateArgs({ imageId, name, home, workspace, writable, args, entrypoint, readOnlySource, permissions, environment }), { env, signal, encoding: 'utf8', timeout: 30000, maxBuffer: 10000, windowsHide: true });
      if (signal.aborted) { await cleanup(); throw Error('回复已停止。'); }
      return { command: detected.command, args: ['start', '--attach', '--interactive', name], kind: 'docker', env, dockerName: name, cleanup };
    } catch (error) { await cleanup(); if (signal.aborted) throw Error('回复已停止。'); throw Error('Docker容器准备失败，请检查本地服务及目录共享权限。'); }
  }
  return { status, prepare };
}
module.exports = { createFactoryDockerRuntime, dockerCreateArgs, validateDockerImage, findDocker };
