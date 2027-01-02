const developmentSkills = require('./factoryDevelopmentSkills.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { factorySourceFingerprint, excludedSourceEntry } = require('./factorySourceFingerprint.cjs');

const credentialFiles = new Set(['.npmrc', '.netrc', '.pypirc']);
function eligible(module) {
  return module?.parallelFile && module.checks?.length && !module.previewRoute && !module.humanReview;
}

// Windows 和常用 macOS 文件系统既可能折叠大小写，也可能归一化名称。
function checkParallelTargets(files) {
  const seen=new Set();
  for(const file of files){
    if(typeof file!=='string'||!file.startsWith('source/')||file.includes('\\')||file.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('并行产物路径无效。');
    const key=file.normalize('NFC').toLowerCase();
    if([...seen].some(prior=>prior===key||prior.startsWith(key+'/')||key.startsWith(prior+'/')))throw Error('并行文件路径冲突：'+file+'。请改为顺序开发。');
    seen.add(key);
  }
}

async function runDevelopmentPilot({ projects, project, owner, modules, request, codingModelSelection, skillBindings, copyInputs, onRun, running }) {
  const source = projects.workspaceSourceRoot(project);
  const original = await factorySourceFingerprint(source);
  const files = modules.map(module => module.parallelFile);
  checkParallelTargets(files);
  if (files.some(file => fs.existsSync(path.join(project.root, file)))) throw Error('并行试点仅新增声明的文件。');

  async function fork() {
    const branch = projects.sop.createParallelWorkspace();
    projects.sop.acquire(branch.id, owner);
    try {
      await fs.promises.cp(source, path.join(branch.root, 'source'), { recursive: true, filter: (file) => {
        const name = path.basename(file);
        return file === source || !excludedSourceEntry(name) && !credentialFiles.has(name);
      } });
      if(await factorySourceFingerprint(path.join(branch.root,'source'))!==original)throw Error('隔离副本未能完整复现源码基线。');
      for (const input of copyInputs) {
        projects.sop.writeArtifact({ id: branch.id, owner, file: input.path, content: input.content });
      }
      return branch;
    } catch (error) {
      projects.sop.release(branch.id, owner);
      throw error;
    }
  }

  const results = await Promise.allSettled(modules.map(async (module) => {
    const branch = await fork();
    try {
      if (!running()) throw Error('已停止并行开发。');
      const selectedSkills=developmentSkills.select(skillBindings,developmentSkills.moduleLayers(module));
      const runId = projects.sop.startCoding({
        id: branch.id, sopOwner: owner, executor: 'model', codingModelSelection,
        skillBindings:selectedSkills, requireSkillApplication:true, pilotPath: module.parallelFile, artifactPath: module.parallelFile,
        request: request + developmentSkills.applicationInstructions(selectedSkills) + '\n仅实现 '+module.name+'。本轮只新增 '+module.parallelFile+'。读取已有接口，完成后由合并工作区运行项目检查。',
      });
      onRun(branch.id, runId, module.id);
      const run = await projects.sop.waitRun(branch.id, runId);
      if (run.status !== 'passed' || !run.writtenFiles?.includes(module.parallelFile)) throw Error(module.name+'没有生成本轮声明产物。');
      const file = projects.readFile({ id: branch.id, file: module.parallelFile });
      if (!file.content.trim()) throw Error('并行产物为空。');
      return { file: module.parallelFile, content: file.content, run };
    } finally { projects.sop.release(branch.id, owner); }
  }));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  if (!running()) throw Error('已停止并行开发。');
  const changes = results.map(result => result.value);
  const combined = await fork();
  try {
    for (const change of changes) {
      const target = path.join(combined.root, change.file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, change.content, { encoding: 'utf8', flag: 'wx' });
    }
    const snapshot = await factorySourceFingerprint(projects.workspaceSourceRoot(combined));
    const verification = [];
    for (const script of new Set(modules.flatMap(module => module.checks))) {
      if (!running()) throw Error('已停止并行开发。');
      const current = projects.get(combined.id);
      const runId = projects.sop.startRevisionCheck({ id: combined.id, owner, script, packageHash: current.packageHash });
      onRun(combined.id, runId);
      const run = await projects.sop.waitRun(combined.id, runId);
      if (run.status !== 'passed' || run.sourceHashBefore !== snapshot || run.sourceHashAfter !== snapshot) throw Error('并行汇合检查未通过：'+script);
      verification.push({ script, runId, status: 'passed', exitCode: run.exitCode, sourceHash: snapshot });
    }
    if (!running()) throw Error('已停止并行开发。');
    const reviewId = projects.sop.startCoding({
      id: combined.id, sopOwner: owner, executor: 'model', review: true, codingModelSelection,
      request: '独立复核并行合并。逐一读取 '+files.join('、')+'，核对模块验收条件、接口一致性和项目约束。若存在阻塞问题，返回 changes。\n'+request,
    });
    onRun(combined.id, reviewId);
    const review = await projects.sop.waitRun(combined.id, reviewId);
    const decision = review.status === 'passed' ? JSON.parse(review.result) : {};
    const readFiles=new Set((review.events||[]).filter(event=>event.phase==='completed'&&event.success)
      .flatMap(event=>event.action==='read'?[event.path]:event.action==='read_many'?event.readPaths||[]:[]));
    if (decision.decision !== 'approve' || decision.issues?.length || files.some(file=>!readFiles.has(file))) throw Error('并行改动未通过独立复核。');
    if (original !== await factorySourceFingerprint(source) || !running()) throw Error('原工作区已变化或任务已停止。');
    return { changes, verification, sourceHash:snapshot, modelRuns:[...changes.map(change=>change.run),review] };
  } finally { projects.sop.release(combined.id, owner); }
}

// Publish only new files. Exclusive creation guards against changes after verification.
function publishDevelopmentPilot(project, changes) {
  checkParallelTargets(changes.map(change=>change.file));
  const created = [];
  try {
    for (const change of changes) {
      const target = path.join(project.root, change.file);
      let current = project.root;
      for (const part of path.dirname(change.file).split('/')) {
        current = path.join(current, part);
        if (!fs.existsSync(current)) fs.mkdirSync(current);
        const state = fs.lstatSync(current);
        if (!state.isDirectory() || state.isSymbolicLink()) throw Error('并行产物目录无效。');
      }
      const handle = fs.openSync(target, 'wx');
      created.push(target);
      try { fs.writeFileSync(handle, change.content, 'utf8'); } finally { fs.closeSync(handle); }
    }
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true });
    throw error;
  }
  return () => { for (const file of created) fs.rmSync(file, { force: true }); };
}

module.exports = { checkParallelTargets, eligible, runDevelopmentPilot, publishDevelopmentPilot };
