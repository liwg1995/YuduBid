const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const excluded = new Set(['.git', '.gitmodules', 'node_modules', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.env', '.ssh', '.aws']);
const allowed = name => !name.split('/').some(part => excluded.has(part.toLowerCase()) || part.startsWith('.env.') || /\.(pem|key|p12|pfx)$/i.test(part));
const now = () => new Date().toISOString();
const { remoteTarget, normalizeConnection, createFactoryScmProviders } = require('./factoryScmProviders.cjs');
function createFactoryRepositoryDelivery({ app, projects, requirement, ghCommand = 'gh', gitCommand = 'git', scmOptions = {}, storageNamespace }) {
  const githubConnection=require('./factoryGithubConnection.cjs').createFactoryGithubConnection({command:ghCommand});
  const scm = createFactoryScmProviders({ app, ...scmOptions });
  if(storageNamespace&&!uuid.test(storageNamespace))throw Error('交付目标编号无效。');
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-repository-deliveries', ...(storageNamespace?['targets',storageNamespace]:[])); const active = new Map();
  const file = id => { if (!uuid.test(id)) throw Error('需求编号无效。'); return path.join(root, id + '.json'); };
  const save = value => { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(file(value.id) + '.tmp', JSON.stringify(value), 'utf8'); fs.renameSync(file(value.id) + '.tmp', file(value.id)); };
  function read(id) { if (!fs.existsSync(file(id))) return { id, status: 'unbound' }; const value = JSON.parse(fs.readFileSync(file(id), 'utf8')); if (['preparing', 'publishing'].includes(value.status) && !active.has(id)) { value.status = 'interrupted'; value.error = '上次仓库交付中断，请核对远程分支后重试。'; save(value); } return value; }
  function get(id) { const value = read(id); const { directory, connectionId, ...publicValue } = value; return publicValue; }
  function summary(id) {
    const value = read(id); const remote = value.remoteStatus;
    const deliveries=targets(id).map(item=>item.delivery);
    if(deliveries.length){if(value.commit)deliveries.unshift(get(id));const failed=deliveries.filter(item=>item.error||item.remoteCheckError||['failed','interrupted','stopped'].includes(item.status));const category=failed.length?'attention':deliveries.some(item=>item.remoteStatus?.matchesPreview===false||item.remoteStatus?.pullRequest?.matchesPreview===false)?'changed':deliveries.every(item=>item.remoteStatus?.pullRequest?.state==='merged')?'merged':deliveries.some(item=>item.remoteStatus?.pullRequest?.state==='open')?'open':deliveries.some(item=>!item.pushedAt&&!item.localCommittedAt)?'prepared':deliveries.some(item=>item.pushedAt)?'pushed':'local';return {category,checkFailed:failed.some(item=>item.remoteCheckError)||undefined,status:'multiple',remote:'多目标交付 · '+deliveries.length+' 个目标',branch:'各目标独立记录',error:failed.map(item=>item.remoteCheckError||item.error).join('；')||undefined,pushedAt:deliveries.find(item=>item.pushedAt)?.pushedAt};}
    const category = value.remoteCheckError ? 'attention'
      : remote?.matchesPreview === false || remote?.pullRequest?.matchesPreview === false ? 'changed'
      : ['failed', 'interrupted', 'stopped'].includes(value.status) ? 'attention'
      : remote?.pullRequest?.state || (value.localCommittedAt ? 'local' : value.pullRequestUrl ? 'linked' : value.pushedAt ? 'pushed' : value.commit ? 'prepared' : 'local');
    return { category, checkFailed: value.remoteCheckError ? true : undefined, status: value.status, remote: value.remote, branch: value.branch, commit: value.commit, pullRequestUrl: value.pullRequestUrl, checkedAt: remote?.checkedAt, branchExists: remote?.branchExists, draft: remote?.pullRequest?.draft, error: value.remoteCheckError || value.error, pushedAt: value.pushedAt, localCommittedAt: value.localCommittedAt };
  }
  function env() { const value = { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' }; for (const key of Object.keys(value)) if (key.startsWith('GIT_') && key !== 'GIT_TERMINAL_PROMPT') delete value[key]; return value; }
  async function git(cwd, args, signal) { return (await execute(gitCommand, ['-c', 'core.hooksPath=' + path.join(root, 'empty-hooks'), '-c', 'protocol.ext.allow=never', ...args], { cwd, env: env(), encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024, signal, windowsHide: true })).stdout; }
  function check(id) { const task = requirement(id); if (task.status !== 'completed' || !task.projectId) throw Error('请先完成需求标准流程和个人复核，再准备仓库交付。'); if (!task.workflow.nodes.some(node => node.id === 'mr')) throw Error('当前流程没有代码仓库交付节点。'); const project = projects.get(task.projectId); if (project.sopOwner || project.runs.some(run => ['running', 'stopping'].includes(run.status))) throw Error('工作区仍在执行，请稍后重试。'); return { task, project }; }
  function safeError(error) { if (error.code === 'ENOENT') return error.path === ghCommand ? '未找到GitHub CLI（gh），请安装并登录后重试，或取消创建PR只推送分支。' : '未找到Git程序，请安装Git后重试。'; if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return '交付差异超过4MB，未生成可提交预览。请缩小本次改动范围。'; return error.name === 'AbortError' ? '仓库交付已停止；已完成的远程操作仍会保留，请重试时核对。' : error.stderr ? 'Git或仓库服务执行失败，请核对连接、登录和分支权限后重试。' : error.message || '仓库交付失败。'; }
  async function inspect({ id, projectId }, signal) {
    check(id); const project = projects.get(projectId); const cwd = project.root; const run = args => git(cwd, args, signal);
    const top = (await run(['rev-parse', '--show-toplevel'])).trim(); if (fs.realpathSync(top) !== cwd) throw Error('请选择Git仓库根目录。');
    if ((await run(['status', '--porcelain', '--untracked-files=normal'])).trim()) throw Error('目标仓库有未提交改动，请先在原项目处理后重试。');
    const baseBranch = (await run(['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim();
    const baseCommit = (await run(['rev-parse', 'HEAD'])).trim();
    const remotes = (await run(['remote'])).trim().split(/\s+/);
    const target = remotes.includes('origin') ? remoteTarget((await run(['remote', 'get-url', '--push', 'origin'])).trim()) : { platform: 'git', localOnly: true };
    const authorName = (await run(['config', 'user.name'])).trim(); const authorEmail = (await run(['config', 'user.email'])).trim();
    if (!authorName || !authorEmail || /[\r\n\0<>]/.test(authorName + authorEmail)) throw Error('请先在Git中配置有效的提交人姓名和邮箱。');
    return { projectId, repositoryPath: cwd, baseBranch, baseCommit, remote: target.url, localOnly: target.localOnly, github: target.github, platform: target.platform, repository: target.repository, webUrl: target.webUrl, authorName, authorEmail, branch: 'factory/' + id };
  }
  async function snapshot(folder) { await factorySourceFingerprint(folder); const files = []; async function visit(relative) { for (const entry of await fs.promises.readdir(path.join(folder, relative), { withFileTypes: true })) { const name = relative ? relative + '/' + entry.name : entry.name; if (!allowed(name)) continue; if (entry.isDirectory()) await visit(name); else if (entry.isFile()) files.push(name); else throw Error('不支持交付符号链接或特殊文件。'); } } await visit(''); return files.sort(); }
  async function prepareWork(id, projectId, signal) {
    const { task, project } = check(id); const original = projects.get(projectId);
    // 已有源码只接受与导入基线相同的目标仓库，后续以sourceRepository.head再次核对。
    const binding = await inspect({ id, projectId }, signal); const source = path.join(project.root, 'source'); const sourceHash = await factorySourceFingerprint(source);
    if (!task.reviewedSourceHash) throw Error('历史任务缺少源码复核快照，请新建需求并完成检查后提交。');
    if (sourceHash !== task.reviewedSourceHash) throw Error('源码在个人复核后已变化，请基于当前源码新建需求并重新检查。');
    if (task.sourceMode === 'existing' && (!project.sourceRepository?.clean || project.sourceRepository.head !== binding.baseCommit)) throw Error('原始仓库不是导入时的干净基线。请同步并整理原项目后，基于最新源码新建需求。');
    const previewId = randomUUID(); const directory = path.join(root, id, previewId); fs.mkdirSync(directory, { recursive: true });
    await git(directory, ['init', '--quiet'], signal);
    await git(directory, ['fetch', '--quiet', '--no-tags', '--', original.root, binding.baseCommit], signal);
    await git(directory, ['read-tree', binding.baseCommit], signal);
    const raw = await git(directory, ['ls-tree', '-rz', binding.baseCommit], signal); const tracked = [];
    for (const row of raw.split('\0').filter(Boolean)) { const index = row.indexOf('\t'); const name = row.slice(index + 1); if (!allowed(name)) continue; if (!/^100(?:644|755) blob /.test(row)) { if (task.sourceMode === 'existing') throw Error('当前仓库包含链接或子模块，暂不支持自动交付。'); continue; } tracked.push(name); }
    // 仅检出忽略规则，仓库正文仍由已复核源码提供。
    for (const name of tracked.filter(name => path.posix.basename(name) === '.gitignore')) {
      const target = path.join(directory, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, await git(directory, ['show', binding.baseCommit + ':' + name], signal), 'utf8');
    }
    const current = await snapshot(source); const currentSet = new Set(current);
    if (task.sourceMode === 'existing') for (const name of tracked) if (!currentSet.has(name)) await git(directory, ['update-index', '--force-remove', '--', name], signal);
    for (const name of current) {
      const target = path.join(directory, name); fs.mkdirSync(path.dirname(target), { recursive: true });
      await fs.promises.copyFile(path.join(source, name), target);
      if (!tracked.includes(name)) { try { await git(directory, ['check-ignore', '--quiet', '--', name], signal); continue; } catch (error) { if (error.code !== 1) throw error; } }
      // 直接写blob/index，不运行源码仓库中的过滤器或钩子。
      const blob = (await git(directory, ['hash-object', '-w', '--no-filters', '--', target], signal)).trim();
      const mode = process.platform === 'win32' && tracked.includes(name) ? (await git(directory, ['ls-files', '--stage', '--', name], signal)).slice(0, 6) : (fs.statSync(path.join(source, name)).mode & 0o111) ? '100755' : '100644';
      await git(directory, ['update-index', '--add', '--cacheinfo', mode + ',' + blob + ',' + name], signal);
    }
    if (sourceHash !== await factorySourceFingerprint(source)) throw Error('准备期间源码发生变化，请重新生成预览。');
    const stat = await git(directory, ['diff', '--cached', '--stat', binding.baseCommit], signal);
    if (!stat.trim()) throw Error('源码相对目标提交没有变化，无需推送。');
    const diff = await git(directory, ['diff', '--cached', '--no-ext-diff', '--no-textconv', binding.baseCommit], signal);
    const tree = (await git(directory, ['write-tree'], signal)).trim();
    const commitEnv = { ...env(), GIT_AUTHOR_NAME: binding.authorName, GIT_AUTHOR_EMAIL: binding.authorEmail, GIT_COMMITTER_NAME: binding.authorName, GIT_COMMITTER_EMAIL: binding.authorEmail };
    const commit = (await execute(gitCommand, ['commit-tree', tree, '-p', binding.baseCommit, '-m', task.title], { cwd: directory, env: commitEnv, encoding: 'utf8', timeout: 15000, maxBuffer: 20000, signal })).stdout.trim();
    return { id, ...binding, previewId, directory, sourceHash, commit, stat, diff, status: 'prepared', preparedAt: now(), title: task.title };
  }
  function prepare({ id, projectId }) {
    check(id); if (active.has(id)) throw Error('仓库交付正在执行。'); const previous = read(id); if (previous.pushedAt || previous.localCommittedAt) throw Error('此需求已推送，请保留该记录；后续修改请新建需求。');
    const controller = new AbortController(); active.set(id, controller); save({ id, status: 'preparing' });
    void prepareWork(id, projectId, controller.signal).then(value => save(value)).catch(error => save({ id, status: controller.signal.aborted ? 'stopped' : 'failed', error: safeError(error) })).finally(() => active.delete(id));
  }
  async function publishWork(value, signal, createPullRequest) {
    const { project, task } = check(value.id); const sourceHash = await factorySourceFingerprint(path.join(project.root, 'source'));
    if (sourceHash !== task.reviewedSourceHash || sourceHash !== value.sourceHash) throw Error('源码与复核预览不一致，请基于当前源码新建需求并重新检查。');
    const current = await inspect({ id: value.id, projectId: value.projectId }, signal);
    if (['baseCommit', 'baseBranch', 'remote', 'localOnly'].some(key => current[key] !== value[key])) throw Error('目标仓库、分支或基线已变化，请重新生成预览。');
    if (value.localOnly) {
      if (createPullRequest) throw Error('仅本地Git不能创建PR/MR。');
      const original = projects.get(value.projectId).root;
      const ref = 'refs/heads/' + value.branch;
      let existing;
      try { existing = (await git(original, ['rev-parse', '--verify', ref], signal)).trim(); } catch (error) { if (error.code !== 128) throw error; }
      if (existing && existing !== value.commit) throw Error('本地交付分支已存在其他提交，不能覆盖。');
      if (!existing) {
        await git(original, ['fetch', '--no-tags', '--', value.directory, value.commit], signal);
        await git(original, ['update-ref', ref, value.commit, '0'.repeat(value.commit.length)], signal);
      }
      value.localCommittedAt ||= now(); value.status = 'local-committed'; save(value); return;
    }
    if (createPullRequest && value.connectionId) await scm.test(value.connectionId, signal);
    if (createPullRequest && !value.connectionId) { if (!value.github) throw Error('当前草稿PR仅支持github.com仓库。'); await execute(ghCommand, ['auth', 'status', '--hostname', 'github.com'], { cwd: value.directory, env: env(), encoding: 'utf8', timeout: 15000, maxBuffer: 20000, signal, windowsHide: true }); }
    const remoteBase = (await git(value.directory, ['ls-remote', '--', value.remote, 'refs/heads/' + value.baseBranch], signal)).split(/\s/)[0];
    if (remoteBase !== value.baseCommit) throw Error('远程目标分支已更新，请先同步原项目并重新检查代码后生成预览。');
    const remoteHead = (await git(value.directory, ['ls-remote', '--', value.remote, 'refs/heads/' + value.branch], signal)).split(/\s/)[0];
    if (remoteHead && remoteHead !== value.commit) throw Error('远程交付分支已被其他提交占用，已停止，不能覆盖。');
    if (!remoteHead) await git(value.directory, ['push', '--porcelain', '--', value.remote, value.commit + ':refs/heads/' + value.branch], signal);
    if (!value.pushedAt) {
      delete value.remoteStatus;
      delete value.remoteCheckError;
    }
    value.pushedAt ||= now(); value.status = createPullRequest ? 'publishing' : 'pushed'; save(value);
    if (createPullRequest && value.connectionId) {
      const result = await scm.create(value.connectionId, { ...value, body: '# ' + task.title + '\n\n' + task.description + '\n\n已完成需求SOP、独立评审、测试与个人复核。\n\n' + value.stat }, signal);
      value.pullRequestUrl = result.url; value.pullRequestDraft = result.draft; value.status = 'published'; save(value);
    } else if (createPullRequest) {
      if (!value.github) throw Error('当前草稿PR仅支持github.com仓库。分支已推送，未创建PR。');
      const options = { cwd: value.directory, env: env(), encoding: 'utf8', timeout: 60000, maxBuffer: 50000, signal, windowsHide: true };
      const found = await execute(ghCommand, ['pr', 'list', '--repo', value.github, '--head', value.branch, '--base', value.baseBranch, '--state', 'open', '--json', 'url'], options);
      const prs = JSON.parse(found.stdout); let url = prs[0]?.url;
      if (!url) {
        const body = path.join(value.directory, 'pull-request-body.md'); fs.writeFileSync(body, '# ' + task.title + '\n\n' + task.description + '\n\n已完成需求SOP、独立评审、测试与个人复核。\n\n' + value.stat, 'utf8');
        url = (await execute(ghCommand, ['pr', 'create', '--repo', value.github, '--base', value.baseBranch, '--head', value.branch, '--draft', '--title', task.title, '--body-file', body], options)).stdout.trim();
      }
      if (!new RegExp('^https://github\\.com/' + value.github.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/pull/\\d+$').test(url)) throw Error('仓库服务未返回有效PR地址，请到远程仓库核对，重试不会重复推送。');
      value.pullRequestUrl = url; value.pullRequestDraft = true; value.status = 'published'; save(value);
    }
  }
  function publish({ id, previewId, createPullRequest = false }) {
    check(id); const value = read(id); if (active.has(id) || !value.commit || value.previewId !== previewId || !['prepared', 'pushed', 'failed', 'interrupted', 'stopped'].includes(value.status)) throw Error('交付预览无效或正在执行，请刷新后重试。');
    if (typeof createPullRequest !== 'boolean' || (createPullRequest && (value.connectionId ? value.scm?.provider === 'git' : !value.github))) throw Error('请先配置平台API连接；通用Git只支持分支推送。');
    const controller = new AbortController(); active.set(id, controller); value.status = 'publishing'; delete value.error; save(value);
    void publishWork(value, controller.signal, createPullRequest).catch(error => { value.status = controller.signal.aborted ? 'stopped' : 'failed'; value.error = safeError(error); save(value); }).finally(() => active.delete(id));
  }
  function configure({ id, ...input }) {
    check(id); const value = read(id); if (active.has(id) || !value.commit) throw Error('请先生成交付预览，运行期间不能修改平台连接。');
    validateConnectionIdentity(value, normalizeConnection(input, value.remote));
    const connection = scm.save(input, value.remote, value.connectionId); value.connectionId = connection.id; const { id: connectionId, ...details } = connection; value.scm = details; save(value); return get(id);
  }
  async function testConnection({ id }) { const value = read(id); if (!value.connectionId) throw Error('请先保存平台连接。'); return scm.test(value.connectionId); }
  function validateConnectionIdentity(value, next) {
    if (!value.pullRequestUrl) return;
    if (!value.scm || ['provider', 'webUrl', 'apiBaseUrl', 'repository'].some(key => next[key] !== value.scm[key])) throw Error('已关联PR/MR的交付仅能更新同一连接的令牌，不能更换平台或仓库。');
  }
  const children=new Map();
  const manifestFile=id=>{file(id);return path.join(root,id+'.targets.json');};
  function manifest(id){return fs.existsSync(manifestFile(id))?JSON.parse(fs.readFileSync(manifestFile(id),'utf8')):[];}
  function child(targetId){if(!uuid.test(targetId))throw Error('交付目标编号无效。');if(!children.has(targetId))children.set(targetId,createFactoryRepositoryDelivery({app,projects,requirement,ghCommand,gitCommand,scmOptions,storageNamespace:targetId}));return children.get(targetId);}
  function forTarget({id,targetId}){if(!targetId)return service;if(!manifest(id).some(item=>item.targetId===targetId))throw Error('该目标不属于当前需求。');return child(targetId);}
  function targets(id){return manifest(id).map(item=>({...item,delivery:child(item.targetId).get(id)}));}
  async function prepareTargets({id,projectIds}){
    check(id);if(!Array.isArray(projectIds)||projectIds.length<2||projectIds.length>8||new Set(projectIds).size!==projectIds.length)throw Error('请选择2～8个不同的目标仓库。');
    const previous=manifest(id);if(previous.length)throw Error('此需求已有多目标记录，请在对应目标中重试，不可覆盖历史。');
    const inspected=await Promise.all(projectIds.map(projectId=>inspect({id,projectId})));
    const keys=inspected.map(item=>item.remote?item.remote+'#'+item.baseBranch:'local#'+item.projectId);if(new Set(keys).size!==keys.length)throw Error('不能重复选择相同远程仓库和目标分支。');
    if(manifest(id).length)throw Error('多目标配置已由其他窗口创建，请刷新。');
    const entries=projectIds.map(projectId=>({targetId:randomUUID(),projectId}));fs.mkdirSync(root,{recursive:true});fs.writeFileSync(manifestFile(id)+'.tmp',JSON.stringify(entries),'utf8');fs.renameSync(manifestFile(id)+'.tmp',manifestFile(id));
    for(const entry of entries)child(entry.targetId).prepare({id,projectId:entry.projectId});return targets(id);
  }
  function removeManagedConnection({connectionId}){scm.retire(connectionId);}
  function managedConnections() { return scm.list(); }
  async function saveManagedConnection({ connectionId, projectId, remote, useGithubAccount, ...input }) {
    if(useGithubAccount){const target=remoteTarget(remote);if(projectId||target.host!=='github.com'||input.provider!=='github')throw Error('GitHub账号只能用于 github.com 仓库。');input.token=await githubConnection.token();}
    if (projectId) {
      const project = projects.get(projectId);
      const top = (await git(project.root, ['rev-parse', '--show-toplevel'])).trim();
      if (fs.realpathSync(top) !== project.root) throw Error('请选择Git仓库根目录。');
      remote = project.root; input.provider = 'git'; input.projectId = projectId;
    }
    if(connectionId&&!scm.list().some(item=>item.id===connectionId))throw Error('连接已移除或修改，请重新选择。');
    const { id, ...details } = scm.save(input, remote, connectionId);
    if(connectionId){scm.retire(connectionId,id);}
    return { id, ...details };
  }
  async function testManagedConnection({ connectionId }) { const config = scm.list().find(item=>item.id===connectionId); if (config?.projectId) { const project=projects.get(config.projectId); await git(project.root,['rev-parse','--show-toplevel']); return {available:true,message:'本地Git仓库检测通过，无需远端。'}; } return scm.test(connectionId); }
  function connections({ id }) { const value = read(id); if (!value.remote) return []; return scm.list(value.remote); }
  function useConnection({ id, connectionId }) {
    check(id); const value = read(id);
    if (active.has(id) || !value.commit) throw Error('当前无法更换平台连接。');
    const { id: selectedId, ...details } = scm.reuse(connectionId, value.remote);
    validateConnectionIdentity(value, details); value.connectionId = selectedId; value.scm = details; save(value); return get(id);
  }
  async function refresh({ id }) {
    const value = read(id);
    // 推送中断可能只是回执丢失，允许先查同一交付分支。查询本身不补写推送或合并记录。
    const uncertain = ['failed', 'interrupted', 'stopped'].includes(value.status);
    if (!value.commit || !value.remote || value.localOnly || !value.branch || (!value.pushedAt && !uncertain)) {
      throw Error('请先推送交付分支，再查询远程状态。');
    }
    if (active.has(id)) throw Error('仓库操作正在执行，请稍后重试。');
    const controller = new AbortController(); active.set(id, controller);
    try {
      const head = (await git(value.directory, ['ls-remote', '--', value.remote, 'refs/heads/' + value.branch], controller.signal)).split(/\s/)[0];
      const remoteStatus = { checkedAt: now(), branchExists: Boolean(head), ...(head ? { headCommit: head, matchesPreview: head === value.commit } : {}) };
      if (value.pullRequestUrl && value.connectionId) remoteStatus.pullRequest = await scm.status(value.connectionId, value, controller.signal);
      else if (value.pullRequestUrl && value.github) {
        const result = JSON.parse((await execute(ghCommand, ['pr', 'view', value.pullRequestUrl, '--repo', value.github, '--json', 'state,isDraft,headRefOid,url,headRefName,baseRefName'], { cwd: value.directory, env: env(), encoding: 'utf8', timeout: 30000, maxBuffer: 50000, signal: controller.signal, windowsHide: true })).stdout);
        if (result.url !== value.pullRequestUrl || result.headRefName !== value.branch || result.baseRefName !== value.baseBranch || !['OPEN', 'CLOSED', 'MERGED'].includes(result.state)) throw Error('GitHub返回的PR与交付记录不一致。');
        remoteStatus.pullRequest = { state: result.state.toLowerCase(), draft: Boolean(result.isDraft), ...(result.headRefOid ? { headCommit: result.headRefOid, matchesPreview: result.headRefOid === value.commit } : {}) };
      }
      value.remoteStatus = remoteStatus; delete value.remoteCheckError; save(value); return get(id);
    } catch (error) { value.remoteCheckError = safeError(error); save(value); throw Error(value.remoteCheckError); }
    finally { active.delete(id); }
  }
  function stop({ id }) { if (!active.has(id)) throw Error('没有正在运行的仓库交付。'); active.get(id).abort(); }
  require('./factoryShutdown.cjs').onFactoryShutdown(app, () => { for (const controller of active.values()) controller.abort(); });
  const service = { busy: id => active.has(id) || [...children.values()].some(item => item.busy(id)), githubConnection, forTarget, targets, prepareTargets, removeManagedConnection, get, summary, inspect, prepare, publish, stop, configure, testConnection, managedConnections, saveManagedConnection, testManagedConnection, connections, useConnection, refresh };
  return service;
}
module.exports = { createFactoryRepositoryDelivery, remoteTarget };
