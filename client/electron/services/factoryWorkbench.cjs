const fs = require('node:fs');
const path = require('node:path');
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const { createFactoryStaticPreview } = require('./factoryStaticPreview.cjs');
function applicationOrigin(value) {
  if(typeof value!=='string'||!/^http:\/\/127\.0\.0\.1:\d{4,5}\/?$/.test(value.trim()))throw Error('请输入本机应用地址，例如 http://127.0.0.1:3000。');
  const url=new URL(value.trim());
  if(Number(url.port)<1024||Number(url.port)>65535)throw Error('本机应用端口须在 1024 到 65535 之间。');
  return url.origin;
}
function createFactoryWorkbench({ app, projects, staticPreviews, openExternal=url=>require('electron').shell.openExternal(url) }) {
  const versions=require('./factoryAutoVersions.cjs').createFactoryAutoVersions({app});
  const previews = staticPreviews || createFactoryStaticPreview({ app }), currentPreviews = new Map();
  const configRoot=path.join(app.getPath('userData'),'workspace','factory-application-preview');
  function configPath(id){
    if(!/^[a-f\d-]{36}$/i.test(id))throw Error('工作区编号无效。');
    return path.join(configRoot,id+'.json');
  }
  function applicationAddress(id){
    try{return applicationOrigin(JSON.parse(fs.readFileSync(configPath(id),'utf8')).origin);}
    catch(error){if(error.code==='ENOENT')return undefined;throw error;}
  }
  function saveApplication({id,address}){
    projects.get(id);
    const file=configPath(id);
    if(typeof address==='string'&&!address.trim()){fs.rmSync(file,{force:true});return undefined;}
    const origin=applicationOrigin(address);
    fs.mkdirSync(configRoot,{recursive:true});
    fs.writeFileSync(file+'.tmp',JSON.stringify({origin}),'utf8');
    fs.renameSync(file+'.tmp',file);
    return origin;
  }
  function validateRoute(route) {
    if(typeof route!=='string'||!/^\/(?!\/)[a-zA-Z0-9_./:-]{0,199}$/.test(route))throw Error('应用预览路由无效。');
  }
  async function openApplication({id,route='/',fallbackEntry}) {
    projects.get(id);
    const origin=applicationAddress(id);
    validateRoute(route);
    async function unavailable(message, cause) {
      console.warn('[factory-application-preview-unavailable]', {id,origin,route,reason:cause?.cause?.code||cause?.code||message});
      if(fallbackEntry){
        await preview({id,entry:fallbackEntry,external:true,route});
        return {mode:'static'};
      }
      const error=Error(message);
      error.code='FACTORY_APPLICATION_UNAVAILABLE';
      throw error;
    }
    if(!origin){
      if(fallbackEntry){await preview({id,entry:fallbackEntry,external:true,route});return {mode:'static'};}
      return false;
    }
    const url=new URL(route,origin);
    let response;
    try{response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(2200),headers:{Accept:'text/html'}});}
    catch(error){return unavailable('本地应用服务未就绪，请启动对应服务或使用静态快照。',error);}
    const redirected=response.status>=300&&response.status<400&&response.headers.has('location')
      && new URL(response.headers.get('location'),url).origin===origin;
    const ready=response.ok&&response.headers.get('content-type')?.includes('text/html')||redirected;
    await response.body?.cancel();
    if(!ready)return unavailable('本地应用服务没有返回可预览的页面（HTTP '+response.status+'）。');
    await openExternal(url.href);
    return {mode:'application'};
  }
  async function inspect({ id, runId, scope }) {
    const started = Date.now();
    const project = projects.get(id), files = []; let truncated = false, directories = 0;
    async function visit(directory = '', depth = 0) {
      if (++directories > 300 || depth > 8 || files.length >= 300) { truncated = true; return; }
      const list = await projects.workspaceDirectory(project, directory);
      truncated ||= list.truncated;
      for (const item of list.items) {
        if(item.path.split('/').some(part=>['.factory-skills','archive','node_modules'].includes(part)))continue;
        if (files.length >= 300) { truncated = true; break; }
        if (item.directory) await visit(item.path, depth + 1); else files.push(item.path);
      }
    }
    if (scope !== 'review' && scope !== 'preview') await visit();
    let sourceHash, evidenceError;
    try { sourceHash = await factorySourceFingerprint(projects.workspaceSourceRoot(project)); }
    catch (error) { evidenceError = error.message; }
    const { buildEntries, findStaticPreviewEntries } = require('./factoryStaticPreview.cjs');
    const previewEntries = await findStaticPreviewEntries(project.root, [...buildEntries, 'source/index.html', 'dist/index.html', 'index.html']);
    const run=runId?project.runs.find(item=>item.id===runId):undefined;if(runId&&!run)throw Error('此工作区没有所选执行记录。');
    const evidenceProject = scope === 'review' ? {
      ...project,
      runs: project.runs.filter(item => item.kind !== 'coding' && !item.script.startsWith('开发预览')),
    } : project;
    const turn = run ? await versions.turn(project, run) : undefined;
    const durationMs = Date.now() - started;
    if (durationMs >= 250) console.info('[factory-workbench-inspect-slow]', { scope: scope === 'review' || scope === 'preview' ? scope : 'workspace', directories, durationMs });
    return { project: evidenceProject, files, truncated, sourceHash, evidenceError, previewEntries, applicationPreviewAddress:applicationAddress(id), ...(turn ? { turn } : {}) };
  }
  async function preview({ id, entry, external=false, route='/' }) {
    validateRoute(route);
    const state = await inspect({ id, scope: 'preview' });
    if (!state.previewEntries.includes(entry)) throw Error('请先生成或构建可预览的 HTML 入口，再刷新成果。');
    if (state.project.runs.some(run => ['running', 'stopping'].includes(run.status))) throw Error('请等待当前任务结束后刷新预览，避免预览未写完的文件。');
    const {buildEntries}=require('./factoryStaticPreview.cjs');
    const captured = await previews.capture(state.project.root, { directory: path.posix.dirname(entry), entry: path.posix.basename(entry), spaFallback:external&&buildEntries.includes(entry), initialRoute:external&&buildEntries.includes(entry)?route.slice(1):undefined }, true);
    const after = await factorySourceFingerprint(projects.workspaceSourceRoot(state.project));
    if (state.sourceHash !== after) { previews.remove(captured.id); throw Error('生成预览期间源码已变化，请刷新后重试。'); }
    let url;
    try{url=external?await previews.open(captured.id):await previews.url(captured.id);}
    catch(error){previews.remove(captured.id);throw error;}
    const previous = currentPreviews.get(id); currentPreviews.set(id,captured.id); if(previous)previews.remove(previous);
    return { url, sourceHash: after, createdAt: captured.createdAt, entry };
  }
  const preparation = require('./factoryApplicationPreview.cjs').createFactoryApplicationPreview({app,projects,previews,applicationAddress,openExternal});
  function readTurnFile({id,runId,file,side}){const project=projects.get(id),run=project.runs.find(item=>item.id===runId);if(!run)throw Error('此工作区没有所选执行记录。');return versions.readTurnFile(project,run,file,side);}
  return { inspect, preview,readTurnFile,openApplication,saveApplication,preparation };
}
module.exports = { createFactoryWorkbench };
