const fs = require('node:fs');
const path = require('node:path');
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const { createFactoryStaticPreview } = require('./factoryStaticPreview.cjs');
function createFactoryWorkbench({ app, projects, staticPreviews }) {
  const versions=require('./factoryAutoVersions.cjs').createFactoryAutoVersions({app});
  const previews = staticPreviews || createFactoryStaticPreview({ app }), currentPreviews = new Map();
  async function inspect({ id, runId }) {
    const project = projects.get(id), files = []; let truncated = false, directories = 0;
    function visit(directory = '', depth = 0) {
      if (++directories > 300 || depth > 8 || files.length >= 300) { truncated = true; return; }
      const list = projects.files({ id, directory }); truncated ||= list.truncated;
      for (const item of list.items) {
        if(item.path.split('/').some(part=>['.factory-skills','archive','node_modules'].includes(part)))continue;
        if (files.length >= 300) { truncated = true; break; }
        if (item.directory) visit(item.path, depth + 1); else files.push(item.path);
      }
    }
    visit();
    let sourceHash, evidenceError;
    try { projects.files({id,directory:project.scriptDirectory||''}); sourceHash = await factorySourceFingerprint(path.join(project.root, project.scriptDirectory || '')); }
    catch (error) { evidenceError = error.message; }
    const previewEntries = ['source/dist/index.html', 'source/build/index.html', 'source/index.html', 'dist/index.html', 'index.html'].filter(file => {
      try { let target = project.root; for (const part of file.split('/')) { target = path.join(target, part); if (fs.lstatSync(target).isSymbolicLink()) return false; } return fs.statSync(target).isFile()&&!/<script[^>]+src=["'][^"']*\.(?:tsx?|jsx|vue)(?:[?"'])/i.test(fs.readFileSync(target,'utf8')); } catch { return false; }
    });
    const run=runId?project.runs.find(item=>item.id===runId):undefined;if(runId&&!run)throw Error('此工作区没有所选执行记录。');
    return { project, files, truncated, sourceHash, evidenceError, previewEntries,...(run?{turn:versions.turn(project,run)}:{}) };
  }
  async function preview({ id, entry }) {
    const state = await inspect({ id });
    if (!state.previewEntries.includes(entry)) throw Error('请先生成或构建可预览的 HTML 入口，再刷新成果。');
    if (state.project.runs.some(run => ['running', 'stopping'].includes(run.status))) throw Error('请等待当前任务结束后刷新预览，避免预览未写完的文件。');
    const captured = await previews.capture(state.project.root, { directory: path.posix.dirname(entry), entry: path.posix.basename(entry) }, true);
    const after = await factorySourceFingerprint(path.join(state.project.root, state.project.scriptDirectory || ''));
    if (state.sourceHash !== after) { previews.remove(captured.id); throw Error('生成预览期间源码已变化，请刷新后重试。'); }
    const url = await previews.url(captured.id);
    const previous = currentPreviews.get(id); currentPreviews.set(id,captured.id); if(previous)previews.remove(previous);
    return { url, sourceHash: after, createdAt: captured.createdAt, entry };
  }
  function readTurnFile({id,runId,file,side}){const project=projects.get(id),run=project.runs.find(item=>item.id===runId);if(!run)throw Error('此工作区没有所选执行记录。');return versions.readTurnFile(project,run,file,side);}
  return { inspect, preview,readTurnFile };
}
module.exports = { createFactoryWorkbench };
