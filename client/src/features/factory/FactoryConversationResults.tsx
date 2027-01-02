import FactoryApplicationPreview from './FactoryApplicationPreview';
import {Cross2Icon,EnterFullScreenIcon,ExitFullScreenIcon,ReloadIcon,OpenInNewWindowIcon} from '@radix-ui/react-icons';
import {memo,useCallback,useEffect,useRef,useState} from 'react';
import type {FactoryConversation} from '../../shared/types/factoryConversations';
import type {FactoryProjectFile,FactoryProjectGit,FactoryWorkbench} from '../../shared/types/factoryProjects';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import {highlightFactoryCode} from './FactoryCodePreview';
import FactoryExecutionActivity from './FactoryExecutionActivity';
import FactoryCheckpoints from './FactoryCheckpoints';
import FactoryDeliverables from './FactoryDeliverables';
import {scriptEvidence} from './factoryWorkbenchState';
const FileContents = memo(function FileContents({file}: {file: FactoryProjectFile}) {
  return /\.md$/i.test(file.file)
    ? <MarkdownPreview>{file.content}</MarkdownPreview>
    : <pre className="factory-code-preview hljs"><code dangerouslySetInnerHTML={{__html:highlightFactoryCode(file.file,file.content)}}/></pre>;
});

type Tab='documents'|'overview'|'preview'|'files'|'changes'|'checks'|'versions';
const tabs:Record<Tab,string>={documents:'交付物',overview:'概览',preview:'应用预览',files:'文件',changes:'改动',checks:'验证',versions:'版本与恢复'};
export default function FactoryConversationResults({session,runId,onRunChange,onClose,onWorkspace,onRestore,expanded,onToggleExpand}:{expanded:boolean;onToggleExpand:()=>void;runId?:string;onRunChange:(id?:string)=>void;session:FactoryConversation;onClose:()=>void;onWorkspace:()=>void;onRestore:(id:string)=>void}) {
 const [fileQuery,setFileQuery]=useState('');
 const [tab,setTab]=useState<Tab>('overview'),[state,setState]=useState<FactoryWorkbench>(),[openedFile,setFile]=useState<FactoryProjectFile&{sourceHash?:string;runId?:string;commit?:string;side?:'before'|'after'}>(),[git,setGit]=useState<FactoryProjectGit>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[script,setScript]=useState('');
 const {showToast}=useToast(),{confirm}=useAppDialog(),generation=useRef(0),fileRequest=useRef(0),closeButton=useRef<HTMLButtonElement>(null);
 const id=session.workspace!.id,api=window.yibiao!.factory;
 const refresh=useCallback(async()=>{const request=++generation.current;try{const next=await api.projectWorkbench({id,runId});if(request!==generation.current)return;setState(next);setError('');setScript(current=>next.project.scripts.some(item=>item.name===current)?current:next.project.scripts[0]?.name||'');}catch(error){if(request===generation.current)setError(error instanceof Error?error.message:String(error));}},[id,runId]);
 useEffect(()=>{setState(undefined);setFile(undefined);setGit(undefined);setFileQuery('');closeButton.current?.focus();return()=>{generation.current++;fileRequest.current++;};},[refresh]);
 useEffect(()=>{void refresh().catch(error=>setError(String(error)));},[session.status,session.workspace?.runs.at(-1)?.finishedAt,session.workspace?.runs.find(item=>item.id===runId)?.versionAfter,refresh]);
 const polling=session.status==='running'||state?.project.runs.some(run=>['running','stopping'].includes(run.status));
 useEffect(()=>{
   if (!polling) return;
   let disposed=false;
   const poll=async()=>{
     await refresh();
     if(!disposed) timer=window.setTimeout(poll,3000);
   };
   let timer=window.setTimeout(poll,3000);
   return()=>{disposed=true;window.clearTimeout(timer);};
 },[polling,refresh]);
 async function act(action:()=>Promise<void>){setBusy(true);try{await action();}catch(error){setError(error instanceof Error?error.message:String(error));showToast(String(error),'error');}finally{setBusy(false);}}
 const [previewActive,setPreviewActive]=useState(false);
 useEffect(()=>{
   if(runId || tab!=='checks')return;
   let ignoreInitial=false;
   const update=(status:string)=>setPreviewActive(['preparing','ready','stopping'].includes(status));
   const unsubscribe=api.onApplicationPreviewProgress(next=>{
     if(next.projectId!==id)return;
     ignoreInitial=true;
     update(next.status);
   });
   void api.applicationPreviewState({id}).then(next=>{
     if(!ignoreInitial)update(next.status);
   }).catch(()=>{if(!ignoreInitial)setPreviewActive(false);});
   return ()=>{ignoreInitial=true;unsubscribe();};
 },[api,id,runId,tab]);
 function selectTab(next:Tab){
   fileRequest.current++;
   if(tab==='preview' && next!==tab && state?.project.sopOwner)void refresh();
   setTab(next);
 }
 useEffect(()=>{if(runId||!['changes','versions'].includes(tab))return;let disposed=false;setGit(undefined);void api.projectGit({id}).then(next=>{if(!disposed)setGit(next);}).catch(error=>{if(!disposed)setError(String(error));});return()=>{disposed=true;};},[id,runId,tab,state?.project.autoVersion?.commit]);
 const project=state?.project||session.workspace!,locked=session.status==='running'||Boolean(project.sopOwner)||project.runs.some(run=>['running','stopping'].includes(run.status)),run=runId?project.runs.find(item=>item.id===runId):undefined;
 const file=openedFile?.runId===runId?openedFile:undefined,snapshot=state?.turn&&state.turn.runId===runId?state.turn:undefined;
 const runLabels:Record<string,string>={running:'所选轮次正在执行',stopping:'所选轮次正在停止',passed:'所选轮次执行结束',failed:'所选轮次未完成',stopped:'所选轮次已停止',interrupted:'所选轮次已中断'};
 const status=run?{label:runLabels[run.status],detail:run.error||'此轮文件改动与检查记录。'}:runId?{label:'所选执行记录暂不可用',detail:'请重新选择执行轮次，或切换当前工作区查看最新状态。'}:{label:'当前工作区',detail:'最新文件、检查记录和工作区版本。'};
 const checks=project.runs.filter(item=>item.kind!=='coding'&&!item.script.startsWith('开发预览')&&(!runId||item.parentRunId===runId)).slice(-20).reverse();
 const latestChecks=[...new Map([...checks].reverse().map(item=>[item.script,item])).values()];
 const changed=[...new Set(run?.writtenFiles || run?.events?.filter(item=>item.action==='write'&&item.phase==='completed'&&item.success!==false).map(item=>item.path).filter((item):item is string=>Boolean(item)))];
 const paths=runId?(snapshot?.available?snapshot.files.map(item=>item.path):changed):state?.files||[];
 const linkedRuns=[...new Set([...session.messages.map(item=>item.runId),...(session.roleCalls||[]).map(item=>item.runId)].filter(Boolean))];
 const options=project.runs.filter(item=>linkedRuns.includes(item.id));
 async function openFile(path:string){const request=++fileRequest.current;await act(async()=>{if(runId&&!snapshot?.available)throw Error('此轮没有历史文件内容，请切换当前工作区查看最新文件。');const next=runId?await api.projectTurnFile({id,runId,file:path,side:snapshot?.files.find(item=>item.path===path)?.kind==='deleted'?'before':'after'}):await api.projectReadFile({id,file:path});if(request!==fileRequest.current)return;setFile({...next,sourceHash:state?.sourceHash});setTab('files');});}
 function download(){if(!file)return;const url=URL.createObjectURL(new Blob([file.content],{type:'text/plain;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download=file.file.split('/').at(-1)!;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const fileChanged = file && !runId && (file.sourceHash !== state?.sourceHash || (!state?.truncated && !paths.includes(file.file)));
 const visiblePaths=paths.filter(path=>path.toLocaleLowerCase().includes(fileQuery.trim().toLocaleLowerCase()));
 return <aside className="factory-conversation-results" data-view={tab} aria-label="对话成果" onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!(event.target instanceof HTMLSelectElement)){event.stopPropagation();onClose();}}}>
  <header className="factory-results-toolbar">
   <strong title={session.chatProjectId?session.title:session.projectContext?.name||session.title}>成果</strong>
   <label className="factory-results-scope"><select aria-label="成果查看范围" title={runId?`所选执行编号：${runId}`:'当前工作区的最新状态'} value={runId||''} onChange={event=>onRunChange(event.target.value||undefined)}><option value="">当前工作区</option>{options.map(item=><option key={item.id} value={item.id}>{new Date(item.startedAt).toLocaleString('zh-CN')} · {item.id.slice(0,8)} · {item.status==='passed'?'执行结束':item.status==='running'?'执行中':item.status==='waiting'?'待补充':'未完成'}</option>)}</select></label>
   <div className="factory-results-header-actions">
    <button type="button" className="factory-storage-location" aria-label="打开文件夹" title="打开文件夹" onClick={()=>void api.deliverablesOpenFolder({source:{kind:'conversation',id:session.id}}).catch(error=>showToast(String(error),'error'))}><OpenInNewWindowIcon/><span>打开文件夹</span></button>
    <button type="button" aria-label="刷新成果" title="刷新成果" disabled={busy} onClick={()=>void act(async()=>{await refresh();if(!runId&&(tab==='changes'||tab==='versions'))setGit(await api.projectGit({id}));})}><ReloadIcon/></button>
    <button type="button" aria-label={expanded?'恢复分栏':'展开成果'} title={expanded?'恢复分栏':'展开成果'} aria-pressed={expanded} onClick={onToggleExpand}>{expanded?<ExitFullScreenIcon/>:<EnterFullScreenIcon/>}</button>
    <button type="button" aria-label="收起成果" title="收起成果" ref={closeButton} onClick={onClose}><Cross2Icon/></button>
   </div>
  </header>
  <nav aria-label="成果视图">{(Object.keys(tabs) as Tab[]).map(key=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>void selectTab(key)}>{tabs[key]}</button>)}</nav>
  <div className="factory-results-content" data-view={tab}>{error&&<p role="alert" className="factory-error">{error}</p>}{!state&&!error&&<p role="status">正在读取实际文件与执行记录…</p>}
   {tab==='overview'&&<><h2>{status.label}</h2><p>{status.detail}</p><dl className="factory-result-facts"><dt>{runId?'此轮文件差异':'当前文件'}</dt><dd>{runId?(snapshot?.available?snapshot.files.length:changed.length):state?.files.length||0} 个{runId&&!snapshot?.available?' · 仅有操作路径，暂无历史版本':''}</dd><dt>检查记录</dt><dd>{checks.length?scriptEvidence(checks[0],state?.sourceHash):'尚未运行项目检查'}</dd><dt>验收状态</dt><dd>{!runId&&project.delivery?.status==='completed'?'曾完成开发交付验收，请核对后续改动':'尚未确认交付验收'}</dd></dl><div className="factory-results-links"><button onClick={()=>void selectTab('documents')}>查看交付文档</button><button onClick={()=>void selectTab('preview')}>查看应用预览</button><button onClick={()=>void selectTab('checks')}>核对验证结果</button><button onClick={onWorkspace}>打开对话工作区</button></div>{run&&<section className="factory-result-execution"><h3>执行记录</h3><FactoryExecutionActivity run={run} projectId={id} runs={project.runs}/></section>}{(run?.deliveryValidation||(!runId?session.executionTask?.validation:undefined))&&<section className="factory-result-check"><h3>执行结束时的交付检查</h3><p>{(run?.deliveryValidation||session.executionTask?.validation)?.passed?'文件与机器检查通过；人工验收状态单独确认。':'交付条件尚未满足。'}</p>{(run?.deliveryValidation||session.executionTask?.validation)?.issues.map(issue=><p key={issue}>{issue}</p>)}{(run?.deliveryValidation||session.executionTask?.validation)?.limitations.map(issue=><small key={issue}>{issue}</small>)}</section>}<h3>{runId?'此轮成果':'当前工作区文件'}</h3>{paths.slice(0,12).map(path=><button className="factory-result-file" key={path} disabled={Boolean(runId&&!snapshot?.available)} onClick={()=>void openFile(path)}>{path}</button>)}{runId&&snapshot&&!snapshot.available&&<p className="factory-field-hint">{snapshot.reason}</p>}{!paths.length&&<p className="factory-field-hint">{runId?'此轮未新增或修改文件。':'工作区暂无可展示文件。'}</p>}{runId&&!paths.length&&<button onClick={()=>void selectTab('documents')}>查看已有交付物</button>}<h3>待处理</h3><p>{run?.error||(!runId?session.error:undefined)||(!checks.length?'需要运行项目检查，确认应用是否可用。':latestChecks.some(item=>scriptEvidence(item,state?.sourceHash)!=='当前源码检查通过')?'检查记录中存在失败、未核对或较早版本的结果，请逐项核对。':'请试用预览，并核对需求范围后进行验收。')}</p>{session.requirements?.length?<ul>{session.requirements.map(item=><li key={item.id}>{item.title} · {item.status==='waiting'?'待你复核':item.status==='running'?'执行中':item.status==='completed'?'已交付':'查看任务状态'}</li>)}</ul>:null}</>}
   {tab==='documents'&&(runId?<><h2>交付文档</h2><p className="factory-field-hint">以下为工作区最新交付物。此轮的历史改动可在“文件”中查看。</p><FactoryDeliverables embedded source={{kind:'conversation',id:session.id}} refreshKey={session.status+'|'+state?.sourceHash}/></>:<FactoryDeliverables embedded source={{kind:'conversation',id:session.id}} refreshKey={session.status+'|'+state?.sourceHash}/>)}
   {tab==='preview'&&(runId?<div className="factory-results-empty"><h2>此轮未保存应用预览</h2><p>切换到当前工作区查看最新应用。</p><button onClick={()=>onRunChange(undefined)}>切换当前工作区预览</button></div>:state ? <FactoryApplicationPreview key={id} projectId={id} entries={state.previewEntries}
      applicationAddress={state.applicationPreviewAddress} sourceHash={state.sourceHash} locked={locked} /> : <p role="status">正在读取预览环境…</p>)}
   {tab==='files'&&<><h2>{runId?'此轮版本文件':'当前项目文件'}</h2>{runId&&snapshot&&!snapshot.available&&<p>{snapshot.reason}</p>}<div className="factory-result-file-filter"><input type="search" aria-label="筛选成果文件" placeholder="按文件路径筛选" value={fileQuery} onChange={event=>setFileQuery(event.target.value)}/><small role="status">{visiblePaths.length} / {paths.length} 个文件</small></div><div className="factory-result-file-list">{visiblePaths.map(path=><button title={path} data-kind={runId?({added:'新增',modified:'修改',deleted:'删除'} as const)[snapshot?.files.find(item=>item.path===path)?.kind||'modified']:undefined} aria-current={path===file?.file?'true':undefined} key={path} disabled={busy||Boolean(runId&&!snapshot?.available)} onClick={()=>void openFile(path)}>{path}</button>)}</div>{fileQuery&&!visiblePaths.length&&<p>没有匹配的文件，请调整筛选条件。</p>}{(runId?snapshot?.truncated:state?.truncated)&&<p>{runId?'此轮仅展示前200个文件或部分差异。':'仅列出前300个文件，更完整的目录可在工作区查看。'}</p>}{file&&<section className="factory-result-reader"><div className="factory-preview-header"><strong>{file.file}</strong>{file.commit&&<small>{file.side==='before'?'删除前版本':'此轮结束版本'} · {file.commit.slice(0,8)}</small>}<button onClick={download}>下载文件</button></div>{fileChanged&&<div role="status" className="factory-chat-source-changed">工作区有更新，当前显示打开时的内容。<button type="button" disabled={busy} onClick={()=>void openFile(file.file)}>重新读取</button></div>}<FileContents file={file}/></section>}</>}
   {tab==='changes'&&(runId?<><h2>此轮版本差异</h2>{snapshot?.available?<><small>{snapshot.before?.slice(0,8)} → {snapshot.after?.slice(0,8)}</small><p>对应此轮执行前后保存的工作区版本。</p>{snapshot.diffError&&<p>{snapshot.diffError}</p>}<pre>{snapshot.diff||'两个保存版本之间没有文本差异'}</pre></>:<p>{snapshot?.reason||'正在读取此轮版本…'}</p>}</>:<><h2>当前源码改动</h2><p>工作区当前差异与最近自动保存版本分别展示。</p>{git?.available?<><h3>尚未保存到版本的改动</h3><pre>{git.status||'当前没有未提交改动'}</pre><pre>{git.diff||git.staged||'无文本差异'}</pre><h3>最近自动版本的差异</h3><pre>{git.lastVersionDiff||'尚无可比较的两个自动版本'}</pre></>:<p>{git?.reason||'正在读取差异…'}</p>}</>)}
   {tab==='checks'&&<><h2>实际验证结果</h2><p className="factory-field-hint">“脚本执行通过”与“当前源码检查通过”分别显示。旧记录没有源码依据时，不补记为当前版本通过。</p>{state?.evidenceError&&<p role="status">源码核对暂不可用：{state.evidenceError}</p>}{!runId&&<><div className="factory-script-origin"><span>脚本来源</span><button onClick={()=>void openFile(project.scriptFile||'source/package.json')}>{project.scriptFile||'source/package.json'}</button><small>执行目录：{project.scriptDirectory||'.'} · package.json 的 scripts 字段</small></div>{project.scripts.length?<><label>检查脚本<select aria-label="成果检查脚本" value={script} onChange={event=>setScript(event.target.value)}>{project.scripts.map(item=><option key={item.name}>{item.name}</option>)}</select></label><pre>npm run {script}{'\n'}{project.scripts.find(item=>item.name===script)?.command}</pre><button disabled={busy||previewActive||locked||!script||!project.packageHash} onClick={()=>void act(async()=>{if(!await confirm({title:'运行项目检查？',description:'将在 '+(project.scriptDirectory||'项目根目录')+' 执行 npm run '+script+'：'+project.scripts.find(item=>item.name===script)?.command,confirmLabel:'运行检查'}))return;await api.projectStart({id,script,packageHash:project.packageHash!});await refresh();})}>运行检查</button>{previewActive?<p role="status">请先在“应用预览”中停止预览，再运行检查。</p>:locked&&<p>当前工作区正在被任务占用，结束后可运行检查。</p>}</>:<p>尚无项目脚本，请先在 package.json 中配置 scripts。</p>}</>}{runId&&<p>以下检查由此轮执行直接触发。需要重新检查时，请先切换当前工作区。</p>}{checks.map(item=><DeferredDetails className="factory-result-check" key={item.id} initiallyOpen={item.status==='failed'} summary={item.script+' · '+scriptEvidence(item,state?.sourceHash)}><p>命令：{item.command}</p><small>{new Date(item.startedAt).toLocaleString('zh-CN')} · 退出码 {item.exitCode??'暂无'}{item.finishedAt?' · 已结束':' · 执行中'}</small>{item.evidenceError&&<p>{item.evidenceError}</p>}<pre>{item.output||item.error||'等待命令输出…'}</pre></DeferredDetails>)}{run?.scriptEvidence?.map((item,index)=><DeferredDetails key={index} summary={'容器 · npm run '+item.script+' · '+(item.status==='passed'?'执行时通过，当前源码未核对':'执行未通过')}><p>退出码 {item.exitCode??'暂无'}</p><pre>{item.output||'未保留输出'}</pre></DeferredDetails>)}{!checks.length&&!run?.scriptEvidence?.length&&<p>{runId?'此轮未记录实际项目检查。':'尚未运行项目检查。'}</p>}</>}
   {tab==='versions'&&(runId?<><h2>此轮版本记录</h2><p>执行前：{run?.versionBefore||'未保存'}</p><p>执行后：{run?.versionAfter||'未保存'}</p><button onClick={()=>onRunChange(undefined)}>切换当前工作区查看版本与恢复</button></>:<><h2>工作区版本与恢复</h2><p>自动版本记录源码变化；检查点同时保留源码和对话或流程位置，恢复时创建副本。</p><FactoryCheckpoints id={session.id} kind="conversation" canSave={!locked} onRestore={onRestore}/><h3>自动源码版本</h3>{git?.versions?.length?<ol className="factory-version-history">{git.versions.map(item=><li key={item.commit}><strong>{item.label}</strong><small>{new Date(item.at).toLocaleString('zh-CN')} · {item.commit.slice(0,8)}</small></li>)}</ol>:<p>{project.autoVersion?.error||git?.reason||'尚无自动版本记录。'}</p>}<button onClick={()=>void selectTab('changes')}>查看最近版本差异</button></>)}
  </div>
 </aside>;
}
