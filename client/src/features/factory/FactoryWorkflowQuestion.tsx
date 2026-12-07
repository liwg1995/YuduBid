import FactoryRecoveryDecision from './FactoryRecoveryDecision';
import {useState} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import type {FactoryCommandRun} from '../../shared/types/factoryProjects';
import {useToast} from '../../shared/ui/ToastProvider';
export default function FactoryWorkflowQuestion({task,run,onUpdated}:{task:FactoryRequirement;run:FactoryCommandRun;onUpdated:(task:FactoryRequirement)=>void}){
 const [values,setValues]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),{showToast}=useToast(),question=run.question;
 if(!question)return null;
 async function submit(answer?:string){if(busy||!question)return;setBusy(true);try{await window.yibiao!.factory.requirementStart({id:task.id,questionId:question.id,answers:question.questions.map(item=>({id:item.id,value:answer||values[item.id]||''}))});onUpdated(await window.yibiao!.factory.requirementGet(task.id));showToast('答复已保存，继续当前阶段。','success');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 const batch=task.developmentPlan?.batches.at(-1);
 const modules=task.developmentPlan?.modules.filter(item=>batch?.moduleIds.includes(item.id))||[];
 if(task.developmentBaseline&&modules.length===1&&question.recovery)return (
  <section className="factory-recovery-decision" data-workflow-action={task.id} aria-label="继续构建核验">
   <header><strong>当前模块 · {modules[0].name}</strong></header>
   <p>本批只做构建基线核验。直接运行项目的构建脚本，保存源码盘点与真实构建结果。</p>
   <details><summary>本批验收要求</summary><p>{modules[0].acceptance}</p></details>
   <footer><button type="button" className="factory-primary" disabled={busy} onClick={()=>void submit('继续当前模块的构建基线核验，保留已有代码。')}>{busy?'正在提交…':'运行构建核验'}</button></footer>
  </section>
 );
 if(question.recovery)return <div data-workflow-action={task.id}>{modules.length>0&&<p className="factory-field-hint">本批模块 · {modules.map(item=>item.name).join("、")}</p>}<FactoryRecoveryDecision proposal={question.recovery} repeatedStall={Boolean(batch?.stalledRetry&&question.recovery.failureKind==='stalled')} busy={busy} onContinue={answer=>void submit(answer)} onStop={()=>{if(busy)return;setBusy(true);void window.yibiao!.factory.requirementStop({id:task.id}).then(async()=>onUpdated(await window.yibiao!.factory.requirementGet(task.id))).catch(error=>showToast(String(error),'error')).finally(()=>setBusy(false));}}/></div>;
 return <section className="factory-workflow-question" data-workflow-action={task.id} aria-label="流程待补充信息"><strong>需要你补充 · {task.nodes[task.cursor]?.name}</strong><p>回答以下问题后继续当前阶段；尚未进入阶段复核。</p>{question.questions.map(item=><fieldset key={item.id} disabled={busy}><legend>{item.question}</legend>{item.options?.map(option=><label key={option.value}><input type="radio" name={question.id+item.id} checked={values[item.id]===option.value} onChange={()=>setValues(current=>({...current,[item.id]:option.value}))}/>{option.label}{item.recommendation?.value===option.value&&<small>推荐</small>}</label>)}{item.recommendation&&<p className="factory-field-hint">推荐理由：{item.recommendation.reason}</p>}<input aria-label={'回答流程问题：'+item.question} placeholder="选择选项或填写答复" maxLength={1000} value={item.options?.some(option=>option.value===values[item.id])?'':values[item.id]||''} onChange={event=>setValues(current=>({...current,[item.id]:event.target.value}))}/></fieldset>)}<button type="button" className="factory-primary" disabled={busy||question.questions.some(item=>!values[item.id]?.trim())} onClick={()=>void submit()}>{busy?'正在保存…':'提交答复并继续'}</button></section>;
}
