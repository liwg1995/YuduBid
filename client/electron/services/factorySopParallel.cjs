const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const excluded = new Set(['.git', 'node_modules', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.env', '.ssh', '.aws']);
const allowed = file => !excluded.has(path.basename(file)) && !path.basename(file).startsWith('.env.') && !/\.(pem|key|p12|pfx)$/i.test(file);
const digest = value => createHash('sha256').update(value).digest('hex');
// 只汇合辅助Markdown产物，不自动合并并发源码修改。调用方持有父工作区执行权。
function createFactorySopParallel({ app, projects }) {
  const active = new Map();
  const recordFile = id => path.join(app.getPath('userData'), 'workspace', 'factory-parallel-groups', id + '.json');
  async function save(value) { const file = recordFile(value.id); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file + '.tmp', JSON.stringify(value), 'utf8'); await fs.rename(file + '.tmp', file); }
  async function run({ projectId, owner, nodes, codingModelSelection, onBranchStart }) {
    if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length > 4) throw Error('并行辅助组需包含2～4个节点。');
    const outputs = nodes.map(node => node.artifactPath);
    if (new Set(outputs).size !== nodes.length || nodes.some(node => !/^[a-z][a-z0-9_-]{0,79}\.md$/i.test(node.artifactPath) || typeof node.request !== 'string' || !node.request.trim())) throw Error('并行节点需指定独立Markdown产物和执行指令。');
    if (active.has(projectId)) throw Error('该工作区已有并行组。');
    const parent = projects.get(projectId);
    if (parent.sopOwner !== owner || parent.runs.some(item => ['running', 'stopping'].includes(item.status))) throw Error('父工作区没有取得独占执行权。');
    const control = { stopped: false, branches: [] }; active.set(projectId, control);
    const value = { id: randomUUID(), projectId, owner, status: 'preparing', branches: [], startedAt: new Date().toISOString() };
    try {
      const baseline = await factorySourceFingerprint(parent.root);
      await save(value);
      // 先准备所有分支，再启动；每份副本完成后重新核对父目录，防止混入不同基线。
      for (const node of nodes) {
        if (control.stopped) throw Error('并行组已停止。');
        const branch = projects.sop.createParallelWorkspace(); control.branches.push(branch.id);
        await fs.cp(parent.root, branch.root, { recursive: true, filter: allowed });
        if (baseline !== await factorySourceFingerprint(parent.root)) throw Error('准备并行副本期间父工作区发生变化。');
        await factorySourceFingerprint(branch.root);
        projects.sop.acquire(branch.id, owner);
        value.branches.push({ projectId: branch.id, artifactPath: node.artifactPath, status: 'ready' });
      }
      value.status = 'running'; await save(value);
      // 同一时刻发起全部节点；后续存储在所有任务收敛后统一写入，避免覆盖记录。
      if (control.stopped) throw Error('并行组已停止。');
      const tasks = nodes.map(async (node, index) => {
        const branch = value.branches[index];
        const runId = projects.sop.startCoding({ id: branch.projectId, sopOwner: owner, request: node.request, executor: 'model', mcpBindings: node.mcpBindings||[], codingModelSelection: node.codingModelSelection || codingModelSelection, artifactPath: node.artifactPath, artifactOnly: true });
        branch.runId = runId; branch.status = 'running';
        try { onBranchStart?.({ nodeId: node.id, projectId: branch.projectId, runId }); } catch (error) { projects.stop({ id: branch.projectId, runId }); await projects.sop.waitRun(branch.projectId,runId); throw error; }
        const run = await projects.sop.waitRun(branch.projectId, runId);
        if (run.status !== 'passed') throw Error(run.error || '并行辅助节点未完成。');
        const root = projects.get(branch.projectId).root;
        // 除本节点的声明产物外，文件树必须与父基线完全一致。
        const content = await fs.readFile(path.join(root, node.artifactPath), 'utf8');
        if (content.trim().length < 4 || !run.writtenFiles?.includes(node.artifactPath)) throw Error('并行节点没有生成有效的本轮产物。');
        const original = await fs.readFile(path.join(parent.root, node.artifactPath)).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
        const output = path.join(root, node.artifactPath);
        await fs.rm(output);
        if (original !== undefined) await fs.writeFile(output, original);
        const unchanged = baseline === await factorySourceFingerprint(root);
        await fs.writeFile(output, content, 'utf8');
        if (!unchanged) throw Error('并行辅助节点修改了声明产物之外的文件，禁止汇合。');
        branch.status = 'passed'; return { nodeId: node.id, path: node.artifactPath, content, hash: digest(content), runId, projectId: branch.projectId };
      });
      const settling = Promise.allSettled(tasks);
      try { await save(value); } catch (error) {
        control.stopped = true;
        for (const id of control.branches) for (const run of projects.get(id).runs.filter(item => ['running', 'stopping'].includes(item.status))) projects.stop({ id, runId: run.id });
        await settling; throw error;
      }
      const results = await settling;
      results.forEach((result, i) => { if (result.status === 'rejected') { value.branches[i].status = 'failed'; value.branches[i].error = result.reason.message; } });
      if (control.stopped) throw Error('并行组已停止，未汇合任何产物。');
      if (results.some(result => result.status === 'rejected')) throw Error('并行节点未全部通过，父工作区保持原样。'+results.find(result=>result.status==='rejected').reason.message);
      if (baseline !== await factorySourceFingerprint(parent.root)) throw Error('并行运行期间父工作区发生变化，禁止汇合。');
      const artifacts = results.map(result => result.value);
      // 在独占父锁下写入，失败回滚已写文件。调用方仅在返回成功后登记产物并进入下一阶段。
      const backups = [];
      try {
        for (const artifact of artifacts) {
          if (control.stopped) throw Error('并行组已停止，回滚本次汇合。');
          const target = path.join(parent.root, artifact.path);
          const previous = await fs.readFile(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
          backups.push({ target, previous }); await fs.writeFile(target, artifact.content, 'utf8');
        }
        if (control.stopped) throw Error('并行组已停止，回滚本次汇合。');
      } catch (error) {
        for (const backup of backups.reverse()) { if (backup.previous === undefined) await fs.rm(backup.target, { force: true }); else await fs.writeFile(backup.target, backup.previous); }
        throw error;
      }
      value.status = 'completed'; value.finishedAt = new Date().toISOString(); await save(value);
      return { id: value.id, artifacts };
    } catch (error) { value.status = control.stopped ? 'stopped' : 'failed'; value.error = error.message; await save(value); throw error; }
    finally { for (const id of control.branches) projects.sop.release(id, owner); active.delete(projectId); }
  }
  function stop(projectId) {
    const control = active.get(projectId); if (!control) throw Error('没有运行中的并行组。'); control.stopped = true;
    for (const id of control.branches) for (const run of projects.get(id).runs.filter(item => ['running', 'stopping'].includes(item.status))) projects.stop({ id, runId: run.id });
  }
  require('./factoryShutdown.cjs').onFactoryShutdown(app, () => { for (const projectId of active.keys()) stop(projectId); });
  return { run, stop };
}
module.exports = { createFactorySopParallel };
