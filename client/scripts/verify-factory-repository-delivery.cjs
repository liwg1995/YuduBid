const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const assert = require('node:assert/strict'); const { randomUUID } = require('node:crypto'); const { execFileSync } = require('node:child_process');
const { createFactoryRepositoryDelivery, remoteTarget } = require('../electron/services/factoryRepositoryDelivery.cjs');
const { factorySourceFingerprint } = require('../electron/services/factorySourceFingerprint.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '仓库交付回归-'));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=' + path.join(root, 'no-hooks'), ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    const original = path.join(root, '原始仓库'); const remote = path.join(root, '远程.git'); const workspace = path.join(root, '工作区'); const source = path.join(workspace, 'source'); fs.mkdirSync(original); fs.mkdirSync(source, { recursive: true });
    git(root, 'init', '--bare', remote); git(original, 'init', '--initial-branch=main'); git(original, 'config', 'user.name', '个人开发者'); git(original, 'config', 'user.email', 'fixture@example.invalid');
    for (const [name, content] of Object.entries({ '.gitignore': '*.tmp', 'keep.txt': '原始内容', 'remove.txt': '待删除', '.env.example': '不可交付环境配置' })) fs.writeFileSync(path.join(original, name), content, 'utf8');
    git(original, 'add', '.'); git(original, 'commit', '-m', '初始提交'); git(original, 'remote', 'add', 'origin', remote); git(original, 'push', 'origin', 'main'); const base = git(original, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(source, '.gitignore'), '*.tmp', 'utf8'); fs.writeFileSync(path.join(source, 'private.tmp'), '不应提交的缓存', 'utf8'); fs.writeFileSync(path.join(source, 'keep.txt'), '实际修改', 'utf8'); fs.writeFileSync(path.join(source, '中文文件.txt'), '新增内容', 'utf8');
    const id = randomUUID(); const task = { id, title: '个人需求交付', description: '修改并测试', sourceMode: 'existing', sourceProjectId: 'original', projectId: 'workspace', status: 'completed', workflow: { nodes: [{ id: 'mr' }] }, reviewedSourceHash: await factorySourceFingerprint(source) };
    const projects = { get: key => key === 'original' ? { root: fs.realpathSync(original), runs: [] } : { root: fs.realpathSync(workspace), runs: [], sourceRepository: { head: base, clean: true } } };
    const app = { getPath: () => path.join(root, 'state') }; const service = createFactoryRepositoryDelivery({ app, projects, requirement: () => task });
    async function wait() { for (let n = 0; n < 600; n++) { const value = service.get(id); if (!['preparing', 'publishing'].includes(value.status)) return value; await new Promise(resolve => setTimeout(resolve, 10)); } throw Error('仓库交付等待超时'); }
    const binding = await service.inspect({ id, projectId: 'original' }); assert.equal(binding.baseCommit, base); assert.equal(binding.baseBranch, 'main');
    assert.throws(() => remoteTarget('https://user:secret@github.com/org/repo.git'), /凭据/); assert.throws(() => remoteTarget('ext::恶意命令'), /HTTP/);
    assert.equal(remoteTarget('git@github.com:org/repo.git').github, 'org/repo');
    service.prepare({ id, projectId: 'original' }); let preview = await wait(); assert.equal(preview.status, 'prepared', preview.error); assert(preview.diff.includes('实际修改')); assert(preview.stat.includes('remove.txt')); assert(!preview.diff.includes('不可交付环境配置')); assert(!preview.diff.includes('private.tmp')); assert(!('directory' in preview));
    assert.equal(git(original, 'rev-parse', 'HEAD'), base); assert.equal(git(original, 'status', '--porcelain'), ''); assert.equal(git(root, 'ls-remote', remote, 'refs/heads/' + preview.branch), '');
    fs.writeFileSync(path.join(source, 'keep.txt'), '复核后改动', 'utf8'); service.publish({ id, previewId: preview.previewId }); let result = await wait(); assert.equal(result.status, 'failed'); assert(result.error.includes('源码')); assert(!result.pushedAt);
    fs.writeFileSync(path.join(source, 'keep.txt'), '实际修改', 'utf8');
    service.publish({ id, previewId: preview.previewId }); result = await wait(); assert.equal(result.status, 'pushed', result.error); assert(result.pushedAt);
    assert.equal(git(root, 'ls-remote', remote, 'refs/heads/' + preview.branch).split(/\s/)[0], preview.commit);
    assert.equal(git(original, 'show', 'HEAD:keep.txt'), '原始内容'); assert.equal(git(original, 'status', '--porcelain'), '');
    const inspectRepo = path.join(root, '交付检查'); git(root, 'clone', '--quiet', remote, inspectRepo); git(inspectRepo, 'checkout', preview.branch);
    assert.equal(fs.readFileSync(path.join(inspectRepo, 'keep.txt'), 'utf8'), '实际修改'); assert(!fs.existsSync(path.join(inspectRepo, 'remove.txt'))); assert.equal(fs.readFileSync(path.join(inspectRepo, '.env.example'), 'utf8'), '不可交付环境配置');
    service.publish({ id, previewId: preview.previewId }); result = await wait(); assert.equal(result.commit, preview.commit); assert.equal(result.status, 'pushed');
    assert.throws(() => service.publish({ id, previewId: randomUUID() }), /预览/);
    assert.throws(() => service.prepare({ id, projectId: 'original' }), /已推送/);
    assert.throws(() => service.publish({ id, previewId: preview.previewId, createPullRequest: true }), /平台/);
    task.status = 'waiting'; assert.throws(() => service.prepare({ id, projectId: 'original' }), /复核/); task.status = 'completed';
    const restored = createFactoryRepositoryDelivery({ app, projects, requirement: () => task }); assert.equal(restored.get(id).commit, preview.commit);
    // 新需求：目标分支变化与已存在的异源交付分支不得被覆盖。
    task.id = randomUUID(); const second = createFactoryRepositoryDelivery({ app: { getPath: () => path.join(root, 'state2') }, projects, requirement: () => task });
    const waitSecond = async () => { for (let n=0;n<600;n++) { const value=second.get(task.id); if (!['preparing','publishing'].includes(value.status)) return value; await new Promise(r=>setTimeout(r,10)); } throw Error('等待超时'); };
    second.prepare({ id: task.id, projectId: 'original' }); preview = await waitSecond(); assert.equal(preview.status, 'prepared', preview.error);
    git(original, 'push', 'origin', base + ':refs/heads/' + preview.branch);
    second.publish({ id: task.id, previewId: preview.previewId }); result = await waitSecond(); assert.equal(result.status, 'failed'); assert(result.error.includes('占用')); assert.equal(git(root, 'ls-remote', remote, 'refs/heads/' + preview.branch).split(/\s/)[0], base);
    task.id = randomUUID(); second.prepare({ id: task.id, projectId: 'original' }); preview = await waitSecond(); assert.equal(preview.status, 'prepared', preview.error);
    git(original, 'commit', '--allow-empty', '-m', '远程基线推进'); git(original, 'push', 'origin', 'main'); git(original, 'update-ref', 'refs/heads/main', base);
    second.publish({ id: task.id, previewId: preview.previewId }); result = await waitSecond(); assert.equal(result.status, 'failed'); assert(result.error.includes('远程目标分支已更新')); git(remote, 'update-ref', 'refs/heads/main', base);
    // GitHub传输与gh协议替身：仍由真实Git向本地裸仓库推送，不访问外网。
    git(original, 'remote', 'set-url', 'origin', 'https://github.com/fixture/project.git'); task.id = randomUUID();
    const fakeGit = path.join(root, 'git-fixture'); const fakeGh = path.join(root, 'gh-fixture'); const prMarker = path.join(root, 'created-pr');
    fs.writeFileSync(fakeGit, '#!' + process.execPath + '\nconst a=process.argv.slice(2).map(x=>x==="https://github.com/fixture/project.git"?' + JSON.stringify(remote) + ':x);const r=require("node:child_process").spawnSync("git",a,{cwd:process.cwd(),env:process.env,encoding:"utf8"});process.stdout.write(r.stdout||"");process.stderr.write(r.stderr||"");process.exit(r.status??1);', { encoding: 'utf8', mode: 0o755 });
    fs.writeFileSync(fakeGh, '#!' + process.execPath + '\nconst fs=require("node:fs");const p=' + JSON.stringify(prMarker) + ';if(process.argv.includes("auth"))process.exit(0);if(process.argv.includes("list")){console.log(JSON.stringify(fs.existsSync(p)?[{url:"https://github.com/fixture/project/pull/1"}]:[]));process.exit(0)}if(!process.argv.includes("--draft"))process.exit(8);const body=process.argv[process.argv.indexOf("--body-file")+1];if(!fs.readFileSync(body,"utf8").includes("个人复核"))process.exit(9);fs.writeFileSync(p,"once");console.log("https://github.com/fixture/project/pull/1");', { encoding: 'utf8', mode: 0o755 });
    const githubService = createFactoryRepositoryDelivery({ app: { getPath: () => path.join(root, 'github-state') }, projects, requirement: () => task, gitCommand: fakeGit, ghCommand: fakeGh });
    const waitGithub = async () => { for (let n=0;n<600;n++) { const value=githubService.get(task.id); if (!['preparing','publishing'].includes(value.status)) return value; await new Promise(r=>setTimeout(r,10)); } throw Error('GitHub等待超时'); };
    githubService.prepare({ id: task.id, projectId: 'original' }); preview = await waitGithub(); assert.equal(preview.status, 'prepared', preview.error); assert.equal(preview.github, 'fixture/project');
    githubService.publish({ id: task.id, previewId: preview.previewId, createPullRequest: true }); result = await waitGithub(); assert.equal(result.status, 'published', result.error); assert.equal(result.pullRequestUrl, 'https://github.com/fixture/project/pull/1'); assert(fs.existsSync(prMarker));
    const record = path.join(root, 'github-state/workspace/factory-repository-deliveries', task.id + '.json');
    const interrupted = JSON.parse(fs.readFileSync(record, 'utf8')); interrupted.status = 'publishing'; fs.writeFileSync(record, JSON.stringify(interrupted), 'utf8');
    const recovered = createFactoryRepositoryDelivery({ app: { getPath: () => path.join(root, 'github-state') }, projects, requirement: () => task, gitCommand: fakeGit, ghCommand: fakeGh });
    assert.equal(recovered.get(task.id).status, 'interrupted'); recovered.publish({ id: task.id, previewId: preview.previewId, createPullRequest: true });
    for(let n=0;n<600 && recovered.get(task.id).status==='publishing';n++) await new Promise(r=>setTimeout(r,10)); assert.equal(recovered.get(task.id).status, 'published');
    task.id = randomUUID(); const stopping = createFactoryRepositoryDelivery({ app: { getPath: () => path.join(root, 'stop-state') }, projects, requirement: () => task });
    stopping.prepare({ id: task.id, projectId: 'original' }); stopping.stop({ id: task.id });
    for(let n=0;n<600 && stopping.get(task.id).status==='preparing';n++) await new Promise(r=>setTimeout(r,10)); assert.equal(stopping.get(task.id).status, 'stopped');
    // 私有GitLab：加密连接配置与Git推送/API创建MR贯通。
    const privateRemote='https://git.private/gitlab/team/sub/repo.git';git(original,'remote','set-url','origin',privateRemote);task.id=randomUUID();
    const privateGit=path.join(root,'private-git-fixture');fs.writeFileSync(privateGit,'#!'+process.execPath+'\nconst a=process.argv.slice(2).map(x=>x==='+JSON.stringify(privateRemote)+'?'+JSON.stringify(remote)+':x);const r=require("node:child_process").spawnSync("git",a,{cwd:process.cwd(),env:process.env,encoding:"utf8"});process.stdout.write(r.stdout||"");process.stderr.write(r.stderr||"");process.exit(r.status??1);',{encoding:'utf8',mode:0o755});
    const platformToken='private-gitlab-api-token-123456';let mrCreated=0;
    const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'test',encryptString:v=>Buffer.from(v).reverse(),decryptString:v=>Buffer.from(v).reverse().toString('utf8')};
    const fetchImpl=async(url,options)=>{assert.equal(options.headers['PRIVATE-TOKEN'],platformToken);assert(String(url).startsWith('https://git.private/gitlab/api/v4/projects/team%2Fsub%2Frepo'));if(options.method==='POST'){mrCreated++;const body=JSON.parse(options.body);assert(body.title.startsWith('Draft:'));return new Response(JSON.stringify({web_url:'https://git.private/gitlab/team/sub/repo/-/merge_requests/2',draft:true}),{status:201});}return new Response(JSON.stringify(String(url).includes('merge_requests')?[]:{id:1}));};
    const privateService=createFactoryRepositoryDelivery({app:{getPath:()=>path.join(root,'private-state')},projects,requirement:()=>task,gitCommand:privateGit,scmOptions:{safeStorage,fetchImpl}});
    const waitPrivate=async()=>{for(let n=0;n<600;n++){const value=privateService.get(task.id);if(!['preparing','publishing'].includes(value.status))return value;await new Promise(r=>setTimeout(r,10));}throw Error('私有GitLab等待超时');};
    privateService.prepare({id:task.id,projectId:'original'});preview=await waitPrivate();assert.equal(preview.status,'prepared',preview.error);
    const configured=privateService.configure({id:task.id,provider:'gitlab',webUrl:'https://git.private/gitlab',repository:'team/sub/repo',token:platformToken});assert(configured.scm.hasToken);assert(!('connectionId' in configured));assert(!JSON.stringify(configured).includes(platformToken));
    assert((await privateService.testConnection({id:task.id})).available);privateService.publish({id:task.id,previewId:preview.previewId,createPullRequest:true});result=await waitPrivate();assert.equal(result.status,'published',result.error);assert.equal(mrCreated,1);assert.equal(result.pullRequestDraft,true);
    const realProjects = require('../electron/services/factoryProjects.cjs').createFactoryProjects({ app: { getPath: () => path.join(root, 'project-state') }, dialog: { showOpenDialog: async () => ({ filePaths: [original] }) } });
    const imported = await realProjects.open(); const managed = await realProjects.sop.prepare(randomUUID(), imported.id); assert.deepEqual(managed.sourceRepository, { head: base, clean: true });
    fs.writeFileSync(path.join(original, 'keep.txt'), '未提交修改', 'utf8'); const dirtyManaged = await realProjects.sop.prepare(randomUUID(), imported.id); assert.equal(dirtyManaged.sourceRepository.clean, false); fs.writeFileSync(path.join(original, 'keep.txt'), '原始内容', 'utf8');
    console.log('仓库交付实测通过：真实Git差异、增改删除、原目录不变、受保护文件保留、复核快照失效拦截、真实本地远程推送、重复提交恢复、异源分支保护、GitHub草稿PR协议。GitHub使用协议替身，未向外部仓库推送。');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
