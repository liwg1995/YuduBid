import { factorySkillDisplayName } from './factoryDisplayName';
import {useState} from 'react';
import {FileTextIcon,MagnifyingGlassIcon,CodeIcon} from '@radix-ui/react-icons';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import {useToast} from '../../shared/ui/ToastProvider';
import FactoryCodePreview from './FactoryCodePreview';
import FactoryExecutionFileChange from './FactoryExecutionFileChange';
import type {FactoryCommandRun,FactoryExecutionEvent} from '../../shared/types/factoryProjects';
import {factoryExecutionFailureLabel} from './factoryWorkflowStatus';
function label(action:string,active:boolean){const pairs:Record<string,[string,string]>={
 'execution-continue':['正在续接当前任务','已续接任务'],'context-compact':['正在整理上下文','已整理上下文'],model:['正在分析下一步','分析完成'],'recovery-analysis':['正在诊断执行问题','执行诊断完成'],
 list:['正在浏览目录','已浏览目录'],read:['正在读取文件','已读取文件'],read_many:['正在批量读取文件','已批量读取文件'],write:['正在写入文件','已写入文件'],mkdir:['正在创建目录','已创建目录'],command:['正在运行命令','已运行命令'],run:['正在运行','已运行'],mcp:['正在调用工具','已调用工具'],skill:['正在加载技能','已加载技能'],'delivery-check':['正在核验交付','交付核验完成'],'strategy-change':['正在调整策略','已提示调整策略'],mcp_load:['正在加载工具定义','已加载工具定义'],result:['正在读取工具结果','已读取工具结果'],task_update:['正在更新任务事项','已更新任务事项'],artifact_register:['正在登记文档依据','已登记文档依据'],
 'connection-retry':['等待模型连接恢复','已安排连接重试'],'output-truncated':['模型输出受限','模型输出受限'],'format-retry':['正在校正操作格式','已请求校正操作格式'],'rate-limit-wait':['等待模型频率恢复','等待重试']};return pairs[action]?.[active?0:1]||'执行记录';}
const statusLabels:Record<string,string>={running:'执行中',stopping:'正在停止',passed:'成功',failed:'失败',stopped:'已停止',interrupted:'已中断',waiting:'待补充'};
export default function FactoryExecutionActivity({run,projectId,runs=[],showRaw=true,previewLimit=6}:{run?:FactoryCommandRun;projectId?:string;runs?:FactoryCommandRun[];showRaw?:boolean;previewLimit?:number}){
 const [all,setAll]=useState(false),[file,setFile]=useState<{file:string;content:string}>(),[loading,setLoading]=useState('');
 const {showToast}=useToast();
 async function preview(path:string){if(!projectId)return;setLoading(path);try{setFile(await window.yibiao!.factory.projectReadFile({id:projectId,file:path}));}catch(error){showToast(String(error),'error');}finally{setLoading('');}}
 if(!run)return null;
 let events=run.events||[];
 if(!events.length)events=run.output.split('\n').flatMap(line=>{try{const value=JSON.parse(line);return typeof value.action==='string'?[{...value,at:''} as FactoryExecutionEvent]:[];}catch{return [];}});
 const operations:{key:string;event:FactoryExecutionEvent}[]=[];
 const pending=new Map<string,number>();
 const keyOf=(event:FactoryExecutionEvent)=>[event.turn,event.action,event.path,event.script].join(':');
 for(const event of events){
  if(['model','context-budget','skill-usage'].includes(event.action))continue;
  const key=keyOf(event),index=pending.get(key);
  if(event.phase==='completed'&&index!==undefined){operations[index].event=event;pending.delete(key);}
  else{
   if(event.phase==='started')pending.set(key,operations.length);
   operations.push({key:key+':'+(event.at||operations.length)+':'+(event.phase||''),event});
  }
 }
 const visible=all?operations:operations.slice(-previewLimit),count=operations.filter(item=>item.event.action!=='commentary').length;
 const active=['running','stopping'].includes(run.status),last=events.at(-1);
 const mapped=new Set(events.map(item=>item.commandRunId).filter(Boolean));
 const children=[...(run.executor&&run.executor!=='model'?[run]:[]),...runs.filter(item=>item.parentRunId===run.id&&!mapped.has(item.id))];
 return <>{file&&<FactoryCodePreview {...file} onClose={()=>setFile(undefined)}/>}
  {run.skillUsage?.length?<div className="factory-execution-skill-notes" aria-live={active?'polite':undefined}>
   {run.skillUsage.map(({id,revision,name,purpose})=><p className="factory-execution-note" key={id+':'+revision}>模型报告应用 <strong>{factorySkillDisplayName(name)}</strong><span>{purpose}</span></p>)}
  </div>:null}
  <details className="factory-execution-activity" open>
   <summary>文件与命令 · 执行记录{count?` · ${count} 项操作`:''}<span className="factory-execution-latest" data-active={run.status==='running'}>{active&&last?label(last.action,last.phase==='started'):run.status==='failed'?factoryExecutionFailureLabel(run.error,run.recovery):statusLabels[run.status]||'执行中'}</span></summary>
   <div className="factory-execution-body">
    {operations.length>previewLimit&&<button className="factory-tools-expand" onClick={()=>setAll(value=>!value)}>{all?'仅显示最近操作':'展开全部 '+operations.length+' 条记录'}</button>}
    <ol>{visible.map(({event,key})=>{
     if(event.action==='commentary'||event.action==='execution-continue'&&event.content)return <li className="factory-execution-note" key={key}><MarkdownRenderer allowRawHtml={false}>{event.content||''}</MarkdownRenderer></li>;
     const child=runs.find(item=>item.id===event.commandRunId),working=active&&(child?['running','stopping'].includes(child.status):event.phase==='started');
     const failed=!event.deferredCheck&&(event.success===false||child?.status==='failed'),finished=event.phase==='completed';
     const classified=event.action==='write'?'修改未保存':factoryExecutionFailureLabel(event.error||event.output||child?.error||child?.output,event.action==='recovery-analysis'?run.recovery:undefined);
     const failureLabel=event.action==='run'&&classified==='操作未完成'?'检查未通过':classified;
     const status=event.deferredCheck?'交付前执行':working?'执行中':failed?failureLabel:child?statusLabels[child.status]:finished?'成功':'已中断';
     const detail=event.action==='command'?event.command||'Shell命令':event.action==='run'?'npm run '+event.script:event.path||factorySkillDisplayName(event.skillName)||[event.server,event.tool].filter(Boolean).join(' / ');
     const diagnostic=['strategy-change','recovery-analysis'].includes(event.action);
     const invocation=event.action==='command'?'$ '+event.command:event.action==='run'?'$ npm run '+event.script+(event.command?'\n实际脚本：'+event.command:''):diagnostic?label(event.action,working):event.action+' '+(detail||'');
     const output=child?child.output:event.output;
     const showReceipt=event.action!=='write'||failed||!event.fileChanges?.length;
     return <li key={key} className="factory-execution-operation" data-state={working?'running':failed?'failed':'done'}>
      {showReceipt&&<details className="factory-tool-receipt">
       <summary title={detail} data-active={run.status==='running'&&(working||event===visible.at(-1)?.event)}><span className="factory-tool-icon" aria-hidden="true">{['run','command'].includes(event.action)?<CodeIcon/>:event.action==='list'?<MagnifyingGlassIcon/>:<FileTextIcon/>}</span><span className="factory-tool-label">{event.deferredCheck?'检查已延后':failed?failureLabel:label(event.action,working)}</span><span className="factory-tool-target">{detail}</span></summary>
       <div className="factory-tool-receipt-body"><small>{diagnostic?'执行诊断':['run','command'].includes(event.action)?'Shell':event.action==='mcp'?'工具调用':'文件工具'}</small><pre className="factory-tool-invocation" data-active={working&&run.status==='running'}>{invocation}</pre>
        {failed&&<p className="factory-field-hint">{event.error&&/ENOENT|no such file/i.test(event.error)?'文件尚不存在，需新建或确认路径。':'此操作没有成功完成，详情见实际输出。'}</p>}
        <pre className="factory-tool-output">{output!==undefined?(output||event.error||'无输出'):event.error||(working?'等待输出…':finished?'此历史操作没有保存输出快照。':'操作未执行完。')}</pre>
        {event.truncated&&!child&&<small>操作时内容节选；完整当前文件可从下方打开。</small>}
        {projectId&&event.path&&['read','write'].includes(event.action)&&<span className="factory-execution-path"><button disabled={Boolean(loading)} onClick={()=>void preview(event.path!)}>{loading===event.path?'正在读取…':'查看当前文件 · '+event.path}</button></span>}
        <footer><time>{event.at?new Date(event.at).toLocaleTimeString('zh-CN'):''}</time><span data-status={status}>{status==='成功'?'✓ ':''}{status}{event.exitCode!==undefined?' · 退出码 '+event.exitCode:child?.exitCode!==undefined?' · 退出码 '+child.exitCode:''}</span></footer>
       </div>
      </details>}
      {event.fileChanges?.map(change=><FactoryExecutionFileChange key={change.file} {...change}/>)}
     </li>;
    })}</ol>
    {!count&&!children.length&&<p>等待执行器提供操作记录。</p>}
    {children.map(child=><details className="factory-tool-receipt factory-command-result" key={child.id}><summary data-active={run.status==='running'&&child.status==='running'}><CodeIcon/><span className="factory-tool-label">{['running','stopping'].includes(child.status)?'正在运行':'已运行'}</span><span className="factory-tool-target">{child.kind==='coding'?child.command:'npm run '+child.script}</span></summary><div className="factory-tool-receipt-body"><small>Shell</small><pre>{child.kind==='coding'?child.command:'$ npm run '+child.script+'\n实际脚本：'+child.command}</pre><pre>{child.output||child.error||(['running','stopping'].includes(child.status)?'等待输出…':'无输出')}</pre><footer><time>{new Date(child.finishedAt||child.startedAt).toLocaleTimeString('zh-CN')}</time><span>{statusLabels[child.status]} · 退出码 {child.exitCode??'暂无'}</span></footer></div></details>)}
    {showRaw&&<details className="factory-execution-raw"><summary>原始执行日志</summary><pre>{run.output||'暂无日志'}</pre></details>}
   </div>
  </details>
 </>;
}
