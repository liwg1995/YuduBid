import { factorySkillDisplayName } from './factoryDisplayName';
import {useState} from 'react';
import {ArrowRightIcon} from '@radix-ui/react-icons';
import type {FactoryRequirement,FactoryDevelopmentUpdate,FactoryDevelopmentPlan as DevelopmentPlan} from '../../shared/types/factoryRequirements';
import {useToast} from '../../shared/ui/ToastProvider';
import AppDialog from '../../shared/ui/AppDialog';
import FactoryDevelopmentBatchReview from './FactoryDevelopmentBatchReview';
import FactoryModulePreviewButton from './FactoryModulePreviewButton';
import {factoryDevelopmentModuleStatus, factoryDevelopmentProgress} from './factoryDevelopmentProgress';

export default function FactoryDevelopmentPlan({task,onUpdated,entry='task'}:{entry?:'task'|'dock'|'chat';task:FactoryRequirement;onUpdated:(task:FactoryRequirement)=>void}){
 const plan=task.developmentPlan!;
 const batch=plan.batches.at(-1),revising=plan.status==='ready'&&batch?.status==='revision';
 const [open,setOpen]=useState(false),[mode,setMode]=useState(plan.mode),[selected,setSelected]=useState<string[]>([]),[note,setNote]=useState(revising?batch?.reviewNote||'':''),[busy,setBusy]=useState(false),[query,setQuery]=useState('');
 const [chooseScope,setChooseScope]=useState(false);
 const {showToast}=useToast(),remaining=plan.modules.filter(item=>item.status!=='completed');
 const locked=busy||task.status==='running'||Boolean(task.pendingDecision);
 const {finished,confirmed,awaiting,total}=factoryDevelopmentProgress(plan);
 const docked=entry==='dock',reviewing=plan.status==='review'&&!docked;
 const blocked=task.developmentAction==='blocked';
 const nextBatch=entry==='chat'&&plan.status==='ready'&&!revising&&!blocked;
 const selecting=plan.status==='ready'&&(!revising||chooseScope);
 const repairing=revising&&!chooseScope;
 const failedChecks=task.developmentCheckFailures||[];
 const checksFailed=failedChecks.length>0;
 const finalBatch=remaining.length===batch?.moduleIds.length;
 const queued=plan.queuedModuleIds?.length||0;
 const parked=new Map<string,DevelopmentPlan['batches'][number]>();
 for(const item of plan.modules){
  if(item.status!=='pending')continue;
  const latest=plan.batches.findLast(batch=>batch.moduleIds.includes(item.id));
  if(latest?.status==='parked')parked.set(item.id,latest);
 }
 const progress=finished+' / '+total+' 已完成'+(awaiting?' · '+awaiting+' 待确认':'');
 const description=confirmed+' / '+total+' 已确认'+(awaiting?' · '+awaiting+' 待确认':'')+(parked.size?' · '+parked.size+' 个受阻':'');
 const current=plan.modules.filter(item=>batch?.moduleIds.includes(item.id)).map(item=>item.name).join('、');
 const label=blocked?'模块执行受阻':revising?'本批待修复':plan.status==='review'?'完成待确认':plan.status==='running'?'正在开发':plan.status==='completed'?'开发已完成':'选择下一批';
 const visible=plan.modules.filter(item=>(item.name+' '+item.scope).toLowerCase().includes(query.trim().toLowerCase()));
 const startLabel=mode==='all'?'开发全部剩余模块':mode==='selected'?(blocked?'继续所选 ':'开发所选 ')+selected.length+' 个模块':'开始下一模块：'+remaining[0]?.name;
 function includeDependencies(ids:string[]){const result=new Set(ids);function add(id:string){const item=plan.modules.find(item=>item.id===id);for(const dependency of item?.dependencies||[])if(!result.has(dependency)&&plan.modules.find(item=>item.id===dependency)?.status!=='completed'){result.add(dependency);add(dependency);}}ids.forEach(add);return [...result];}
 function toggle(id:string,checked:boolean){setSelected(value=>{if(checked)return includeDependencies([...value,id]);const removed=new Set([id]);let changed=true;while(changed){changed=false;for(const item of plan.modules)if(value.includes(item.id)&&!removed.has(item.id)&&item.dependencies.some(dependency=>removed.has(dependency))){removed.add(item.id);changed=true;}}return value.filter(id=>!removed.has(id));});}
 async function submit(action:FactoryDevelopmentUpdate['action']){
  if(locked)return;
  setBusy(true);
  try{
   onUpdated(await window.yibiao!.factory.requirementDevelopmentUpdate({id:task.id,expectedRevision:plan.revision,action,mode,moduleIds:selected,note}));
   setNote('');setOpen(false);
   const message=action==='retry-revision'||action==='revise-and-retry'?'已开始修复本批。':action==='start'?'本批开发已启动。':action==='approve'?'本批结果已确认。':'本批待修复。可在对话中点「继续修复」。';
   showToast(message,action==='revise'?'info':'success',action==='revise'?{title:'本批已退回'}:undefined);
  }catch(error){showToast(String(error),'error');}finally{setBusy(false);}
 }
 const actionLabel=blocked?'处理受阻模块':revising?'继续修复':nextBatch?'选择下一批模块':selecting?'选择模块':reviewing?'预览并确认':'查看计划';
 const moduleProgress='模块 '+finished+'/'+total;
 const dockAction=awaiting?awaiting+' 待确认':actionLabel;
 const summaryLabel=nextBatch?'下一步':label;
 const summaryName=blocked?parked.size+' 个模块待续':(nextBatch?remaining[0]?.name:current||remaining[0]?.name)||'全部模块';
 const summaryTitle=summaryLabel+' · '+summaryName;
 const trigger=<button type="button"
  className={docked?'factory-development-dock-action':entry==='chat'?'factory-primary':undefined}
  data-development-open={task.id} data-development-plan={docked?plan.status:undefined}
  aria-label={docked?moduleProgress+' · '+dockAction:undefined}
  title={docked&&awaiting?'查看模块进度':summaryTitle} onClick={()=>{setChooseScope(false);if(blocked){setMode('selected');setSelected(includeDependencies([...parked.keys()]));}setOpen(true);}}>
  {docked?<><span className="factory-development-dock-count">{moduleProgress}</span><span>{dockAction}</span></>:actionLabel}
  {(docked||nextBatch)&&<ArrowRightIcon aria-hidden="true"/>}
 </button>;
 return <>{docked?trigger:<section className="factory-development-summary" data-workflow-action={task.id} data-development-plan={plan.status} data-entry={entry} aria-label={revising?'本批待修复':nextBatch?'下一步开发':entry==='chat'?'本批开发成果':'分批开发计划'}><span className="factory-development-summary-title" title={summaryTitle}><strong>{summaryLabel}</strong><span>{summaryName}</span></span>{entry==='task'&&<small>{progress}</small>}{trigger}</section>}
 <AppDialog open={open} onOpenChange={setOpen} title={reviewing?'预览并确认本批成果':repairing?'继续修复本批':blocked?'继续受阻模块':selecting?'开发模块与执行方式':'开发模块进度'} description={description} cardClassName={'factory-page factory-req-dialog factory-development-dialog'+(reviewing?' factory-development-review-dialog':'')} preventClose={busy} actions={<>{selecting&&<small className="factory-development-selection-count">{mode==='selected'?'已选 '+selected.length+' / '+remaining.length+' 个未完成模块':mode==='all'?'选中剩余 '+remaining.length+' 个模块':'本批执行下一个模块'}</small>}<button type="button" disabled={busy} onClick={()=>setOpen(false)}>{entry==='task'&&!reviewing&&plan.status!=='ready'?'关闭':'返回对话'}</button>{selecting&&<button type="button" className="factory-primary" disabled={locked||mode==='selected'&&!selected.length} onClick={()=>void submit('start')}>{busy?'正在提交…':startLabel}</button>}{repairing&&<><button type="button" disabled={busy} onClick={()=>setChooseScope(true)}>选择开发范围</button><button type="button" className="factory-primary" disabled={locked} onClick={()=>void submit('retry-revision')}>{busy?'正在提交…':'开始修复本批'}</button></>}{reviewing&&<><button type="button" disabled={locked} onClick={()=>void submit(note.trim() ? 'revise-and-retry' : 'revise')}>{note.trim() ? '按意见开始修改' : '退回本批待修复'}</button><button type="button" className="factory-primary" disabled={locked||checksFailed||Boolean(batch?.previewError)||Boolean(note.trim())} onClick={()=>void submit('approve')}>{finalBatch?'确认本批，进入后续验收':queued?'确认并继续下一模块':'确认本批，选择下一步'}</button></>}</>}>
 <div className="factory-development-dialog-body">
 {repairing&&<section className="factory-development-repair" aria-label="待修复的开发模块">
  <strong>{current}</strong>
  <p>在已有成果上修复本批，已确认的模块会保留。</p>
  {checksFailed&&<p role="status">待重新验证：{failedChecks.map(script=>'npm run '+script).join('、')}</p>}
  <label>修复要求（可选）<textarea aria-label="本批修复要求" maxLength={4000} value={note} disabled={locked} onChange={event=>setNote(event.target.value)} placeholder="补充希望修复或重新验证的内容"/></label>
 </section>}
 {!reviewing&&plan.batches.some(item=>item.decision==='verified')&&<small>自动核验通过 {plan.batches.filter(item=>item.decision==='verified').length} 批</small>}
 {selecting&&<fieldset className="factory-development-modes" disabled={locked}><legend>执行方式</legend>{([['step','逐模块确认'],['selected',plan.queuedModuleIds?'依次开发所选':'合并所选模块'],['all',plan.queuedModuleIds?'依次开发剩余':'一次完成剩余']] as const).map(([value,label])=><label key={value}><input type="radio" name={'development-mode-'+task.id} checked={mode===value} onChange={()=>setMode(value)}/>{label}</label>)}</fieldset>}
 {!reviewing&&!repairing&&<><div className="factory-development-selection-tools"><input type="search" aria-label="搜索开发模块" value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索模块名称或工作内容"/>{selecting&&mode==='selected'&&<div><button type="button" disabled={locked} onClick={()=>setSelected(remaining.map(item=>item.id))}>全选未完成</button><button type="button" disabled={locked||!visible.some(item=>item.status!=='completed')} onClick={()=>setSelected(value=>includeDependencies([...new Set([...value,...visible.filter(item=>item.status!=='completed').map(item=>item.id)])]))}>选择搜索结果</button><button type="button" disabled={locked||!selected.length} onClick={()=>setSelected([])}>清空</button></div>}</div>{selecting&&mode==='selected'&&<small className="factory-field-hint">选择模块会自动带上未完成的依赖；取消依赖时会一并取消后续依赖模块。</small>}
 <ol className="factory-development-module-list">{visible.map(item=><li key={item.id} data-state={parked.has(item.id)?'blocked':item.status}><div>{selecting&&mode==='selected'&&<input type="checkbox" aria-label={'选择模块：'+item.name} disabled={locked||item.status==='completed'} checked={selected.includes(item.id)} onChange={event=>toggle(item.id,event.target.checked)}/>}<strong>{plan.modules.indexOf(item)+1}. {item.name}</strong><small>{revising&&batch?.moduleIds.includes(item.id)?'本批待修复':parked.has(item.id)?'受阻待续':plan.queuedModuleIds?.includes(item.id)?'已排队':item.status==='completed'&&plan.batches.some(entry=>entry.decision==='verified'&&entry.moduleIds.includes(item.id))?'自动核验通过':factoryDevelopmentModuleStatus[item.status]}</small><FactoryModulePreviewButton projectId={task.workspace?.id} locked={task.status === 'running'} module={item} /></div><details><summary title={item.scope}>{item.scope}</summary><p>{item.scope}</p>{parked.has(item.id)&&<p>{parked.get(item.id)?.blockedReason}</p>}<p>验收：{item.acceptance}</p>{item.previewRoute&&<p>预览路径：<code>{item.previewRoute}</code></p>}{item.checks?.length?<p>项目检查 {item.checks.map(check=>'npm run '+check).join('、')}</p>:null}{item.parallelFile&&<p>可隔离开发 <code>{item.parallelFile}</code></p>}{Boolean(item.dependencies.length)&&<p>依赖：{item.dependencies.map(id=>plan.modules.find(module=>module.id===id)?.name).join('、')}</p>}</details></li>)}{!visible.length&&<li>没有匹配的模块，请调整搜索内容。</li>}</ol></>}
 {!reviewing&&<BatchExecutionRecords plan={plan} onPreview={id=>void window.yibiao!.factory.requirementPreviewOpen({id:task.id,previewId:id}).catch(error=>showToast(String(error),'error'))}/>}
 {selecting&&<details className="factory-development-notes"><summary>补充或调整要求（可选）</summary><textarea aria-label="开发批次补充要求" maxLength={4000} value={note} disabled={locked} onChange={event=>setNote(event.target.value)} placeholder="例如调整本批实现范围和界面要求"/></details>}
 {reviewing&&<FactoryDevelopmentBatchReview task={task} batch={batch} note={note} setNote={setNote} locked={locked} finalBatch={finalBatch}/>}
 {task.pendingDecision&&<p>当前执行有待处理问题，请先完成答复；本计划会保留。</p>}
 </div></AppDialog></>;
}

function BatchExecutionRecords({plan,onPreview}:{plan:DevelopmentPlan;onPreview:(id:string)=>void}){
 const records=plan.batches.filter(item=>item.execution||item.status==='parked');
 if(!records.length)return null;
 return <details><summary>批次执行记录</summary><ul>
  {records.map(item=>{
   const details=item.execution;
   const {usage,recovery,loadedSkills,skillUsage,inputs,model}=details||{};
   return <li key={item.id}>
    <strong>{plan.modules.filter(module=>item.moduleIds.includes(module.id)).map(module=>module.name).join('、')}</strong>
    {item.status==='parked'&&<p>当时受阻 · {item.blockedReason}</p>}
    {item.decision==='verified'&&<span> · 自动核验通过</span>}
    {item.parallelError&&<p>并行试点已切回顺序开发 · {item.parallelError}</p>}
    {item.previewElapsedMs!=null&&<p>从开始开发到预览 {Math.round(item.previewElapsedMs/1000)} 秒</p>}
    {model?.modelName&&<p>执行模型 · {model.modelName}</p>}
    {usage&&<p>请求 {usage.requests} 次 · 输入 {usage.promptTokens.toLocaleString()} Token · {usage.cacheReportedRequests===0?'服务商未报告缓存用量':'缓存命中 '+usage.cachedTokens.toLocaleString()+' Token'}</p>}
    {recovery&&<p>自动修复 {recovery.repairs} 次 · 诊断耗时 {Math.round((recovery.analysisMs||0)/1000)} 秒 · 限流等待 {recovery.waitSeconds} 秒</p>}
    {loadedSkills?.length?<p>已加载 Skill · {loadedSkills.map(skill=>factorySkillDisplayName(skill.name)+' v'+skill.revision).join('、')}</p>:null}
    {skillUsage?.map(skill=><p key={skill.id}>模型报告应用 {factorySkillDisplayName(skill.name)} · {skill.purpose}</p>)}
    {item.deferredChecks?.length?<p>测试验证阶段执行 · {item.deferredChecks.join('、')}</p>:null}
    {item.verification?.length?<p>项目检查 · {item.verification.map(check=>check.script+(check.status==='passed'?' 通过':' 未通过')).join('、')}</p>:null}
    {inputs?.length?<details><summary>输入文件版本</summary><ul>
     {inputs.map(input=><li key={input.path+input.hash}>{input.path} · <code>{input.hash.slice(0,12)}</code></li>)}
    </ul></details>:null}
    {item.previewId&&<button type="button" onClick={()=>onPreview(item.previewId!)}>打开本批预览</button>}
   </li>;
  })}
 </ul></details>;
}
