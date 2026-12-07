const { createFactoryAutoVersions } = require('./factoryAutoVersions.cjs');
const { isDeliverablePath } = require('./factoryDocumentQuality.cjs');

const excluded = new Set(['dist', 'build', 'release', 'coverage']);
const fileLimit = 200;

function createFactoryStageArchive({ app, read, projects }) {
  const versions = createFactoryAutoVersions({ app });

  function batchContext(id, batchId) {
    const task = read(id);
    const batches = task.developmentPlan?.batches || [];
    const batch = batches.find(item => item.id === batchId && item.status === 'completed');
    if (!batch || task.parentRequirementId) throw Error('此批次尚无可查看的已确认档案。');

    const chain = new Set();
    const runIds = new Set();
    for (let item = batch; item && !chain.has(item.id); item = batches.find(previous => previous.id === item.revisionOf)) {
      chain.add(item.id);
      if (item.runId) runIds.add(item.runId);
    }
    for (const attempt of task.attempts || []) {
      if (chain.has(attempt.batchId) && (!attempt.projectId || attempt.projectId === task.projectId)) runIds.add(attempt.runId);
    }

    const reportPaths = new Set((task.artifacts || []).map(artifact => artifact.path));
    const archivedPath = file => isDeliverablePath(file) && !/[\\:\0]/.test(file) &&
      !file.split('/').some(part => excluded.has(part.toLowerCase())) && !/\.(pem|key|p12|pfx)$/i.test(file) && !reportPaths.has(file);
    let project;
    try { if (task.projectId) project = projects.get(task.projectId); }
    catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
    const runs = (project?.runs || []).filter(run => runIds.has(run.id));
    const end = runs.find(run => run.id === batch.runId);
    const range = runs[0]?.versionBefore && end?.versionAfter ? {
      id: end.id, status: end.status, versionBefore: runs[0].versionBefore, versionAfter: end.versionAfter,
    } : undefined;
    return { batch, project, range, runs, archivedPath };
  }

  function recordedFiles(runs, archivedPath) {
    const recorded = new Set();
    for (const run of runs) {
      for (const file of run.writtenFiles || []) if (archivedPath(file)) recorded.add(file);
      for (const event of run.events || []) {
        if (event.action === 'write' && event.phase === 'completed' && event.success === true && archivedPath(event.path)) recorded.add(event.path);
        for (const change of event.fileChanges || []) if (archivedPath(change.file)) recorded.add(change.file);
      }
    }
    return recorded;
  }

  async function changes({ id, batchId }) {
    const { batch, project, range, runs, archivedPath } = batchContext(id, batchId);
    const report = batch.report || '';
    if (range) {
      const turn = await versions.turn(project, range, { includeDiff: false });
      if (turn.available) return { source: 'version', files: turn.files.filter(item => archivedPath(item.path)), truncated: turn.truncated, report };
    }
    const recorded = recordedFiles(runs, archivedPath);
    return { source: 'record', files: [...recorded].sort().slice(0, fileLimit).map(path => ({ path, kind: 'recorded' })), truncated: recorded.size > fileLimit, report };
  }

  async function file({ id, batchId, file, source, side = 'after' }) {
    const { project, range, runs, archivedPath } = batchContext(id, batchId);
    if (!project || !archivedPath(file)) throw Error('此文件不在可查看的档案范围内。');
    if (source === 'version' && range) return versions.readTurnFile(project, range, file, side);
    if (source === 'record' && recordedFiles(runs, archivedPath).has(file)) {
      try { return projects.readFile({ id: project.id, file }); }
      catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw Error('此文件已从当前工作区移走或删除，旧批次未保存可预览的版本。');
        throw error;
      }
    }
    throw Error('此文件没有可查看的版本记录。');
  }

  return { changes, file };
}

module.exports = { createFactoryStageArchive };
