const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {Worker} = require('node:worker_threads');
const runner = require('./factoryFormalRunner.cjs');
const {importBaseline,stageBaseline,readJson,sha,baselineWarnings} = require('./factoryFormalBaseline.cjs');
const {isLifecycleSkill} = require('./factoryLifecycleDocuments.cjs');
const {pages,writeFormalReports} = require('./factoryFormalReport.cjs');

const {reviewSuite,finalTarget,verifySources}=require('./factoryFormalReview.cjs');

const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function inspect(directory,signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(__dirname,'factoryFormalWorker.cjs'),{workerData:directory});
    const abort=()=>{void worker.terminate();reject(signal.reason);};
    signal.addEventListener('abort',abort,{once:true});
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',()=>{
      signal.removeEventListener('abort',abort);
      reject(Error('文档复核进程提前退出。'));
    });
  });
}

function createFactoryFormal({app,requirements,dialog,shell,aiService}){
  const base=path.join(app.getPath('userData'),'workspace','factory-formal');
  const active=new Map();
  const assets=requirements.assets;
  const folder=id=>{
    if(typeof id!=='string'||!uuid.test(id))throw Error('请选择有效的需求任务。');
    return path.join(base,id);
  };
  function context(id){
    folder(id);
    const task=requirements.deliverableSource(id);
    if(task.status!=='completed')throw Error('需求任务完成后才能生成正式文档。');
    const pins=(task.roles||[]).flatMap(role=>role.skills||[]).filter(isLifecycleSkill);
    if(new Set(pins.map(x=>x.id+'@'+x.revision)).size>1)throw Error('不同阶段采用的文档技能版本不一致，请先核对需求任务。');
    const skill=pins[0]||assets?.lifecycleSkill();
    runner.checkSkill(skill);
    const version=sha(JSON.stringify([task.reviewedSourceHash,task.round,(task.artifacts||[]).filter(a=>!task.invalidatedArtifactIds?.includes(a.id)).map(a=>[a.id,a.hash]),skill.id,skill.revision]));
    return {skill,task,version};
  }
  async function readState(id,ctx){
    const initial={id,status:'idle',progress:0,stage:'准备正式文档',skill:'software-lifecycle-docs 3.23.0 · v'+ctx.skill.revision};
    try{
      const stored=await readJson(path.join(folder(id),'state.json'));
      if(stored.version===ctx.version&&stored.id===id&&(!stored.inputId||uuid.test(stored.inputId))&&(!stored.runId||uuid.test(stored.runId))&&(!stored.draftId||uuid.test(stored.draftId)))return stored;
    }catch(e){if(e.code!=='ENOENT')throw e;}
    return {...initial,version:ctx.version};
  }
  function view(state){
    const {inputId,draftId,runId,version,hash,checksums,final,...visible}=state;
    if(runId && state.output)visible.output=path.join(folder(state.id),'runs',runId);
    if(visible.review?.status==='passed'){
      if(!uuid.test(final?.id)||!final.hashes||!runId){
        visible.review={status:'pending',requested:'auto',message:'终稿记录不完整，请重新复核。'};
        return visible;
      }
      visible.warnings=visible.warnings?.filter(note=>!note.startsWith('未渲染页面'));
      visible.output=path.join(folder(state.id),'runs',runId,'复核终稿-'+final.id);
      if(final.pageCounts)visible.files=visible.files.map(item=>({...item,pages:final.pageCounts[item.code]}));
    }
    if(draftId)visible.hasDraft=true;
    if(visible.warnings && !runId)visible.warnings=baselineWarnings(visible.warnings);
    return visible;
  }
  async function status(id){
    if(active.has(id))return view(active.get(id).state);
    try{return view(await readState(id,context(id)));}
    catch(e){return {id,status:'idle',progress:0,stage:'未就绪',error:e.message};}
  }
  async function save(state){
    const root=folder(state.id);
    const tmp=path.join(root,randomUUID()+'.tmp');
    await fs.writeFile(tmp,JSON.stringify(state),'utf8');
    await fs.rename(tmp,path.join(root,'state.json'));
  }

  async function finishReview(state,work,requested,signal,progress,previous) {
    const directory=path.join(folder(state.id),'runs',state.runId);
    let fallback;
    if(previous?.review?.status==='passed'){
      try {
        await verifySources(directory,previous);
        await finalTarget(directory,previous,'final');
        fallback=previous;
      } catch {
        // Never restore a missing or edited final set as verified.
      }
    }
    // Save a usable original before starting desktop automation, including on interrupted runs.
    delete state.final;
    const interrupted={status:'pending',requested,message:'上次复核未完成，可继续复核原件。'};
    await save(fallback || {...state,status:'completed',review:interrupted,stage:'原件已生成',progress:100});
    state.review={status:'running',requested};
    state.status='running';
    try {
      const onProgress=(label,value)=>progress(label,previous?value:65+Math.floor(value*.35));
      await reviewSuite({state,directory,work,requested,progress:onProgress,signal});
      progress('逐页复核通过，终稿已生成',100);
    } catch (error) {
      const message=signal.aborted?'已停止复核，原件已保留。':String(error.message||error).slice(0,520);
      if(fallback){
        state.final=fallback.final;
        state.review={...fallback.review,message};
        progress('已保留上次终稿',100);
      }else{
        state.review={...state.review,status:'pending',message};
        progress('原件已保留，终稿待复核',100);
      }
      console.warn('[factory-review]',{id:state.id,engine:state.review.engine,code:signal.aborted?'CANCELLED':error.code||'PENDING'});
    }
    state.status='completed';
  }

  async function execute(id,{state,controller},ctx,options){
    const {signal}=controller;
    const progress=(stage,progress)=>Object.assign(state,{stage,progress});
    const root=folder(id);
    const work=path.join(root,'work-'+randomUUID());
    try{
      await fs.mkdir(work,{recursive:true,mode:0o700});
      signal.throwIfAborted();
      if(options.mode==='review'){
        await finishReview(state,work,options.engine,signal,progress,options.previous);
      }else if(options.mode==='start'){
        const runId=randomUUID();
        const directory=path.join(root,'runs',runId);
        const original=path.join(root,'inputs',state.inputId,'baseline.json');
        const staged=await importBaseline(original,path.join(work,'input'),state.baseline.source,signal);
        if(staged.hash!==state.hash)throw Error('基线已被修改，请重新导入并核对后再生成。');
        await fs.mkdir(directory,{recursive:true,mode:0o700});
        const cwd=await runner.setupSkill(work,assets,ctx.skill);
        const checks=await runner.generate({cwd,directory,baseline:path.join(work,'input','baseline.json'),choices:options.choices,signal,
          progress:(label,value)=>progress(label,options.engine==='off'?value:Math.floor(value*.67))});
        progress('逐份核对 Word 内容、双向追踪和原始证据',options.engine==='off'?94:63);
        const result=await inspect(directory,signal);
        const issues=[...result.issues];
        for(const check of checks.filter(item=>!item.passed)){
          issues.push(check.name+'检查未通过。'+check.issues.slice(0,3).join(' ').slice(0,300));
        }
        const passed=result.passed&&!issues.length;
        const checksums={};
        for(const item of result.files){
          if(item.name&&item.bytes)checksums[item.code]=sha(await fs.readFile(path.join(directory,item.name)));
        }
        const summary={...result,passed,issues,checks,checksums,reviewedSourceHash:ctx.task.reviewedSourceHash,skill:{
          id:ctx.skill.id,name:ctx.skill.name,revision:ctx.skill.revision,hash:ctx.skill.hash,
          attachments:ctx.skill.files.length, baselineSource:state.baseline.source,
          generator:'scripts/generate_docs.py', runId,
        },baselineHash:state.hash};
        Object.assign(checksums,await writeFormalReports(directory,summary));
        await fs.writeFile(path.join(directory,'factory-audit.json'),JSON.stringify(summary,null,2),'utf8');
        Object.assign(state,{output:directory,runId,checksums,files:result.files,traceLinks:result.traceLinks,evidence:result.evidence,
          warnings:result.warnings,issues,status:passed?'completed':'failed',error:passed?undefined:'文档未通过全部检查，请根据审计结果修订。'});
        if(passed && options.engine!=='off') {
          await finishReview(state,work,options.engine,signal,progress);
        }else{
          if(passed)state.review={status:'skipped',requested:'off'};
          progress(passed?'原件已生成':'审计发现问题',100);
        }
      }else{
        const inputId=randomUUID();
        const dest=path.join(root,'inputs',inputId);
        let entry;
        const reminders=[];
        if(options.mode==='select'){
          entry=await importBaseline(options.file,dest,'import',signal);
        }else{
          const {prepareBaseline}=require('./factoryFormalModel.cjs');
          const data=await prepareBaseline({...ctx,aiService,assets,signal,progress});
          entry=await stageBaseline({data,dest,source:'model',signal});
          const missing=[...data.unit_cases,...data.integration_cases,...data.system_cases].filter(item=>!item.preconditions);
          if(missing.length)reminders.push('请核对 '+missing.length+' 条缺少前置条件的用例，包括 '+missing.slice(0,5).map(item=>item.id).join('、')+'。');
        }
        // 整理成功但追踪检查失败时，只提供可修订的副本。生成始终使用通过检查的 inputId。
        state.draftId=inputId;
        progress('检查软件组成和测试追踪关系',92);
        const cwd=await runner.setupSkill(work,assets,ctx.skill);
        const python=await runner.runtime(cwd,signal);
        const gateFile=path.join(work,'gate.json');
        try{
          await runner.runPython(python,cwd,['scripts/quality_gate.py',path.join(dest,'baseline.json'),'--phase','system','--out',gateFile],signal);
        }catch(e){
          const gate=await readJson(gateFile).catch(()=>null);
          if(gate?.errors?.length) throw Error('基线检查未通过。'+gate.errors.slice(0,6).join('；'));
          throw e;
        }
        const gate=await readJson(gateFile);
        if(!gate.passed)throw Error('基线追踪未通过。');
        delete state.draftId;
        Object.assign(state,{status:'ready',inputId,baseline:entry.info,hash:entry.hash,warnings:[...(gate.warnings||[]),...reminders]});
        progress('请核对基线并选择配图方式',100);
      }
      if(!state.review)signal.throwIfAborted();
      if(context(id).version!==ctx.version)throw Error('任务版本已变化，请按最新资料重新整理。');
      await save(state);
    }catch(e){
      const cancelled=signal.aborted;
      if(cancelled)delete state.draftId;
      Object.assign(state,{status:cancelled?'cancelled':'failed',stage:cancelled?'已取消':'未完成',
        error:cancelled?undefined:String(e.message||e).slice(0,900)});
      delete state.final;
      delete state.review;
      if(cancelled||!state.output){
        for(const key of ['output','runId','checksums','files','evidence','issues','traceLinks'])delete state[key];
      }
      if(!cancelled)console.warn('[factory-formal]',{id,mode:options.mode,code:e.code||'FAILED',progress:state.progress});
      await save(state);
    }finally{
      active.delete(id);
      await fs.rm(work,{recursive:true,force:true});
    }
  }

  async function launch(id,options){
    const ctx=context(id);
    const previous=await readState(id,ctx);
    if(active.has(id))throw Error('此任务正在处理文档，请勿重复开始。');
    const publishing=options.mode==='start';
    const reviewing=options.mode==='review';
    if(reviewing||publishing){
      options.engine??='auto';
      if(!['auto','word','wps'].includes(options.engine)&&!(publishing&&options.engine==='off'))throw Error('请选择 Word 或 WPS。');
    }
    if(reviewing&&(!previous.runId||previous.status!=='completed'||previous.issues?.length))throw Error('请先生成通过审计的正式文档。');
    if(reviewing)options.previous=previous;
    if(publishing){
      if(!previous.inputId)throw Error('请先整理或导入基线。');
      if(!['unit','integration','system'].every(stage=>['auto','blank'].includes(options.choices[stage]))) throw Error('请逐阶段选择配图方式。');
      if(previous.baseline?.missingLogs?.some(stage=>options.choices[stage]==='auto'))throw Error('缺少执行命令或原始日志，请选择留空待贴，或导入包含测试记录的基线。');
    }
    const state=reviewing?{...previous,status:'running',stage:'核对本轮原件',progress:0,review:{status:'running',requested:options.engine}}:{id,skill:previous.skill,version:ctx.version,inputId:previous.inputId,hash:previous.hash,baseline:previous.baseline,
      status:publishing?'running':'preparing',progress:1,stage:publishing?'准备生成环境':'核对任务资料'};
    const job={state,controller:new AbortController()};
    active.set(id,job);
    void execute(id,job,ctx,options).catch(error=>console.error('[factory-formal-state]',{id,code:error.code}));
    return view(state);
  }
  async function select(id){
    context(id);
    const selected=await dialog.showOpenDialog({title:'导入正式文档基线',properties:['openFile'],filters:[{name:'软件基线',extensions:['json']}]});
    if(selected.canceled||!selected.filePaths?.length)return status(id);
    return launch(id,{mode:'select',file:selected.filePaths[0]});
  }
  async function open({id,code}){
    const state=await readState(id,context(id));
    const root=folder(id);
    let target;
    if(code==='baseline'||code==='draft'){
      const selected=code==='draft'?state.draftId:state.inputId;
      if(!selected)throw Error('未找到对应的基线，请重新整理或导入。');
      const input=path.join(root,'inputs',selected);
      target=path.join(root,'preview',selected);
      // 每个版本只提供一份可编辑副本，避免重复复制大批原始截图或覆盖用户修订。
      if(!await fs.stat(path.join(target,'baseline.json')).catch(()=>null)){
        await fs.mkdir(path.dirname(target),{recursive:true});
        const temp=target+'-'+randomUUID();
        try{
          await fs.cp(input,temp,{recursive:true});
          await fs.rename(temp,target);
        }finally{await fs.rm(temp,{recursive:true,force:true});}
      }
      target=path.join(target,'baseline.json');
    }else{
      if(!state.runId) throw Error('未找到本次生成记录。');
      const directory=path.join(root,'runs',state.runId);
      if(code==='pages'||code==='final'||(state.review?.status==='passed'&&state.files.some(item=>item.code===code))){
        target=await finalTarget(directory,state,code);
      }
      else if(code==null)target=directory;
      else if(code==='trace'||code==='quality'){
        if(state.checksums?.[code]){
          target=path.join(directory,pages[code]);
          if(sha(await fs.readFile(target))!==state.checksums[code])throw Error('审计页已发生变化，请重新生成。');
        }else target=path.join(directory,code==='trace'?'traceability.json':'factory-audit.json');
      }
      else{
        const item=state.files?.find(item=>item.code===code);
        if(!item?.name||!item.bytes||path.basename(item.name)!==item.name||!item.name.endsWith('.docx')) throw Error('请选择当前结果中存在的 Word 文件。');
        target=path.join(directory,item.name);
        if(sha(await fs.readFile(target))!==state.checksums?.[code]) throw Error('审计后文件已发生变化，请打开文件夹核对，或重新生成。');
      }
    }
    const relative=path.relative(await fs.realpath(root),await fs.realpath(target));
    if(relative.startsWith('..')||path.isAbsolute(relative)||(await fs.lstat(target)).isSymbolicLink())throw Error('文档路径已变化。');
    const error=await shell.openPath(target);
    if(error)throw Error('无法打开交付文件。'+error);
  }
  return {busy:id=>active.has(id),status,select,open,prepare:id=>launch(id,{mode:'prepare'}),start:choices=>launch(choices.id,{mode:'start',choices,engine:choices.engine}),
    review:input=>launch(input.id,{mode:'review',engine:input.engine}),
    cancel(id){active.get(id)?.controller.abort();return status(id);},
    dispose(){for(const job of active.values())job.controller.abort();}};
}

module.exports={createFactoryFormal};
