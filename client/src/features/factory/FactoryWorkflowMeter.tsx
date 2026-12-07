import FactoryWorkflowRunHistory from './FactoryWorkflowRunHistory';
import {useState,useEffect,useRef} from 'react';
import type {CSSProperties} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import {factoryRequirementNodeState} from './factoryRequirementNodeState';
export default function FactoryWorkflowMeter({task}:{task:FactoryRequirement}){
 const [open,setOpen]=useState(false),[hover,setHover]=useState(false),[diff,setDiff]=useState<Record<string,{added:number|null;removed:number|null}>>(),[error,setError]=useState('');
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!open&&!hover)return;const close=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node)){setOpen(false);setHover(false);}};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[open,hover]);
 const files=[...new Set((task.workspace?.runs||[]).flatMap(run=>[...(run.writtenFiles||[]),...(run.events||[]).filter(event=>event.action==='write'&&event.phase==='completed'&&event.success!==false&&event.path).map(event=>event.path!)]))];
 const baselineRunId=task.attempts.find(attempt=>task.workspace?.runs.some(run=>run.id===attempt.runId&&run.versionBefore))?.runId;
 useEffect(()=>{
  let disposed=false,inFlight=false;
  setDiff(undefined);setError('');
  const refresh=async()=>{if(!task.workspace||inFlight)return;inFlight=true;try{
   const git=await window.yibiao!.factory.projectGit({id:task.workspace.id,baselineRunId});
   if(disposed)return;
   if(git.changeStats){const stats:Record<string,{added:number|null;removed:number|null}>={};for(const file of git.changeStats.files)stats[file.path]={added:file.added,removed:file.removed};setDiff(stats);setError('');}
   else setError('暂时没有可用的版本差异，行数统计将在版本保存后更新。');
  }catch{if(!disposed)setError('暂时无法读取文件差异');}finally{inFlight=false;}};
  void refresh();const timer=task.status==='running'?window.setInterval(()=>void refresh(),4000):undefined;
  return()=>{disposed=true;if(timer)window.clearInterval(timer);};
 },[task.workspace?.id,baselineRunId,task.status]);
 const completed=task.nodes.filter((_,index)=>factoryRequirementNodeState(task,index).key==='done').length;
 const percent=task.nodes.length?Math.round(completed/task.nodes.length*100):0;
 const added=Object.values(diff||{}).reduce((total,item)=>total+(item.added??0),0),removed=Object.values(diff||{}).reduce((total,item)=>total+(item.removed??0),0);
 const paths=diff?Object.keys(diff):files;
 return <div ref={root} className="factory-workflow-meter" onMouseLeave={()=>setHover(false)}><button type="button" className="factory-workflow-meter-button" aria-expanded={open} onClick={()=>{setOpen(!open);setHover(false);}} onMouseEnter={()=>setHover(true)} onFocus={()=>setHover(true)} onBlur={()=>setHover(false)} onKeyDown={event=>{if(event.key==='Escape'){setOpen(false);setHover(false);}}}><span className="factory-workflow-progress-ring" role="progressbar" aria-label="流程完成进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} title={`已完成 ${completed} / ${task.nodes.length} 步`} style={{'--factory-progress':percent+'%'} as CSSProperties}/><span>第 {Math.min(task.cursor+1,task.nodes.length)} / {task.nodes.length} 步 · {paths.length} 个文件{diff?'已更改':'已写入'}</span>{diff&&<span className="factory-workflow-line-stats" aria-label={`新增 ${added} 行，删除 ${removed} 行`}><i>+{added}</i><em>−{removed}</em></span>}
</button>
 {open?<ol className="factory-workflow-meter-panel" aria-label="任务步骤">{task.nodes.map((node,index)=>{const state=factoryRequirementNodeState(task,index);return <li key={node.id} data-state={state.key} data-status={index===task.cursor?task.status:state.key}><details><summary><span className="factory-workflow-step-number">{state.key==='done'?'✓':index+1}</span><strong>{node.name}</strong><small>{index===task.cursor&&task.status==='running'&&<i className="factory-step-spinner" aria-hidden="true"/>}{state.label}</small></summary><FactoryWorkflowRunHistory task={task} nodeId={node.id}/></details></li>;})}</ol>:hover?<div className="factory-workflow-meter-panel" role="tooltip"><strong>文件改动</strong>{paths.length?paths.slice(0,100).map(file=><div className="factory-workflow-file-change" key={file}><span>{file}</span>{diff?.[file]?<small>{diff[file].added===null?'二进制文件':<><i>+{diff[file].added}</i> <em>−{diff[file].removed}</em></>}</small>:<small>已写入</small>}</div>):<p>暂无已记录的文件改动</p>}{paths.length>100&&<small>另有 {paths.length-100} 个文件，可在工作区查看。</small>}{error&&<small>{error}</small>}</div>:null}</div>;
}
