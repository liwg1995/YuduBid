import { useEffect, useState } from 'react';
import { CheckCircledIcon, ClockIcon, CrossCircledIcon, DesktopIcon, ReloadIcon } from '@radix-ui/react-icons';
import type { FactoryAcceptanceInput, FactoryAcceptanceResult, FactoryBrowserPlan, FactoryCaseReceipt, FactoryCriterion, FactoryRequirement } from '../../shared/types/factoryRequirements';
import { useToast } from '../../shared/ui/ToastProvider';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import FactoryApplicationPreview from './FactoryApplicationPreview';

const api = () => window.yibiao!.factory;
export function caseState(item:FactoryCriterion, hash?:string, reviewId?:string) {
  const last = item.history.at(-1);
  if (!last) return '待验证';
  if (!hash) return '待核对';
  if (last.sourceHash !== hash || (reviewId && reviewId !== last.reviewId)) return '需复测';
  return last.passed ? '已通过' : '未通过';
}
function Receipt({ taskId, caseId, data }: {taskId:string; caseId:string; data:FactoryCaseReceipt}) {
  const [image,setImage]=useState('');
  const {showToast}=useToast();
  async function toggle() {
    if(image){setImage('');return;}
    try { setImage((await api().requirementAcceptance({id:taskId,caseId,action:'screenshot',receiptId:data.id})).image||''); }
    catch(error){showToast(String(error),'error');}
  }
  return <div className="factory-case-receipt">
    <small>{data.method==='browser'?'浏览器验证':'人工核验'} · {data.passed?'通过':'未通过'} · {new Date(data.at).toLocaleString()} · <code>{data.sourceHash.slice(0,9)}</code></small>
    {data.plan && <><p>页面　{data.plan.route}　{data.plan.actions}</p><p>预期　{data.plan.expected}</p></>}
    <p>实际　{data.actual}</p>
    {data.screenshot && <button type="button" onClick={()=>void toggle()}>{image?'收起截图':'查看截图'}</button>}
    {image && <img src={image} alt={caseId+' 浏览器验证截图'} />}
  </div>;
}

function CaseEditor({ item, task, hash, busy, expanded, perform }:{expanded:boolean; item:FactoryCriterion; task:FactoryRequirement; hash:string; busy:boolean; perform:(input:FactoryAcceptanceInput)=>Promise<boolean>}) {
  const previous=item.history.findLast(row=>row.plan)?.plan;
  const [web,setWeb]=useState(Boolean(previous));
  const [plan,setPlan]=useState<FactoryBrowserPlan>(previous||{route:'/',actions:'',expected:''});
  const [actual,setActual]=useState('');
  const {confirm}=useAppDialog();
  const base={ id:task.id, expectedReviewId:task.reviewId, expectedHash:hash, caseId:item.id };
  async function verify() {
    if(!await confirm({title:'运行本机浏览器验证？',description:'将用隔离浏览器操作托管预览，保存步骤、结果与页面截图。点击可能改动预览服务的数据，请只使用测试数据。',confirmLabel:'运行验证'}))return;
    await perform({...base,action:'browser',plan});
  }
  async function manual(passed:boolean) {
    if(await perform({...base,action:'manual',passed,actual}))setActual('');
  }
  return <div className="factory-case-editor">
    <div className="factory-case-modes">
      <button type="button" aria-pressed={!web} onClick={()=>setWeb(false)}>人工核验</button>
      <button type="button" aria-pressed={web} onClick={()=>setWeb(true)}><DesktopIcon/>浏览器验证</button>
    </div>
    {web ? <>
      <label>页面路由<input value={plan.route} maxLength={200} onChange={e=>setPlan({...plan,route:e.target.value})}/></label>
      <label>操作步骤（可选，每行一步）<textarea rows={3} maxLength={1500} value={plan.actions}
        placeholder={'选择 #owner li\n输入 #search 工单\n点击 #clear'}
        onChange={e=>setPlan({...plan,actions:e.target.value})}/></label>
      <small>使用唯一 CSS 选择器，最多 8 步。操作和截图保存在本机，请勿填写密钥、密码或真实个人信息。</small>
      <label>预期可见文本<input maxLength={200} value={plan.expected} placeholder="例如，共 12 条" onChange={e=>setPlan({...plan,expected:e.target.value})}/></label>
      {expanded && task.workspace && <FactoryApplicationPreview projectId={task.workspace.id} entries={[]} route={plan.route} sourceHash={hash}/>}
      <button type="button" className="factory-primary" disabled={busy||!hash||!plan.expected.trim()} onClick={()=>void verify()}>{busy?'正在验证…':previous?'重新验证':'运行浏览器验证'}</button>
    </> : <>
      <label>实际结果<textarea rows={2} maxLength={1000} value={actual} onChange={e=>setActual(e.target.value)} placeholder="记录操作和观察到的结果，例如清空筛选后显示 12 条工单。"/></label>
      <div className="factory-actions">
        <button type="button" disabled={busy||!hash||!actual.trim()} onClick={()=>void manual(false)}>记录未通过</button>
        <button type="button" className="factory-primary" disabled={busy||!hash||!actual.trim()} onClick={()=>void manual(true)}>记录通过</button>
      </div>
    </>}
  </div>;
}

export default function FactoryAcceptancePanel({task,onCases}:{task:FactoryRequirement;onCases?:(items:FactoryCriterion[], hash?:string)=>void}) {
  const [data,setData]=useState<FactoryAcceptanceResult>({criteria:task.criteria});
  const [busy,setBusy]=useState(false);
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  // 复核对话框与主页面共用同一份记录。轮询不应打断正在编辑的内容。
  const revision=task.criteria?.map(c=>c.id+':'+(c.history.at(-1)?.id||'')).join(',');
  useEffect(()=>setData(previous=>({...previous,criteria:task.criteria})),[revision]);
  const [text,setText]=useState('');
  const [error,setError]=useState('');
  const {showToast}=useToast();
  const {confirm}=useAppDialog();
  const items=data.criteria||[];
  const hash=data.sourceHash||'';
  const finalReview=task.status==='waiting'&&task.nodes[task.cursor]?.id==='accept';
  const tested=task.artifacts.findLast(a=>a.nodeId==='test'&&!task.invalidatedArtifactIds?.includes(a.id));
  const changed=Boolean(finalReview&&hash&&tested?.sourceHash&&hash!==tested.sourceHash);
  const canVerify=finalReview&&!changed;
  const currentReview=finalReview?task.reviewId:undefined;
  const passed=items.filter(item=>caseState(item,hash,currentReview)==='已通过').length;
  const canEdit=task.status==='ready'||task.status==='waiting';
  const replay=items.filter(item=>item.history.some(row=>row.plan)&&caseState(item,hash,currentReview)!=='已通过')
    .sort((a,b)=>Number(Boolean(a.history.at(-1)?.passed))-Number(Boolean(b.history.at(-1)?.passed)));
  async function perform(input:FactoryAcceptanceInput) {
    setError('');setBusy(true);
    try {
      const next=await api().requirementAcceptance(input);
      if(input.action==='append'){
        setText('');
        if(task.workspace)next.sourceHash=(await api().requirementAcceptance({id:task.id,action:'inspect'})).sourceHash;
      }
      setData(next);
      if(next.criteria)onCases?.(next.criteria,next.sourceHash);
      if(input.action==='manual'||input.action==='browser'){
        const done=next.criteria?.find(c=>c.id===input.caseId)?.history.at(-1)?.passed;
        showToast(done?'已记录通过结果':'已保存未通过记录',done?'success':'error');
      }
      return true;
    }catch(cause){
      setError(String(cause));
      if(input.action==='inspect'){setData(prev=>({...prev,sourceHash:undefined}));onCases?.(items);}
      return false;
    }finally{setBusy(false);}
  }
  useEffect(()=>{
    if(task.workspace&&task.criteria?.length&&['waiting','completed','paused','failed','stopped'].includes(task.status))
      void perform({id:task.id,action:'inspect'});
  },[task.id,task.reviewId,task.status]);
  async function repeat() {
    if(!await confirm({title:'复测 '+replay.length+' 个浏览器场景？',description:'将逐项回放历史操作，可能改动预览服务的数据。请确认已准备当前版本的托管预览且只使用测试数据。',confirmLabel:'开始复测'}))return;
    for(const item of replay){
      const plan=item.history.findLast(h=>h.plan)!.plan!;
      if(!await perform({id:task.id,action:'browser',caseId:item.id,plan,expectedHash:hash,expectedReviewId:task.reviewId}))break;
    }
  }
  return <section className="factory-case-list" aria-label="分项验收" aria-busy={busy}>
    <div className="factory-case-bar">
      <strong>验收清单{items.length>0&&<span>　{passed} / {items.length} 通过</span>}</strong>
      {hash&&<code title={hash}>源码 {hash.slice(0,9)}</code>}
      {task.workspace&&items.length>0&&<button type="button" disabled={busy} onClick={()=>void perform({id:task.id,action:'inspect'})}><ReloadIcon/>核对版本</button>}
      {canVerify&&replay.length>0&&<button type="button" disabled={busy||!hash} onClick={()=>void repeat()}>复测浏览器场景 · {replay.length}</button>}
    </div>
    {changed?<p className="factory-harness-warning" role="status">源码与独立评审和测试时的版本不一致。请恢复已测试版本并核对，或填写复核意见退回修改。重新评审和测试通过后再复测。</p>:
    <p className="factory-field-hint">{canVerify?'逐项记录当前版本的实际结果。旧版本或上一轮的记录需重新验证。':'交付复核时逐项确认。自动检查与人工核验分别保留，每项最多保留最近 5 次记录。'}</p>}
    {error&&<p role="alert" className="factory-error">{error}</p>}
    {items.map(item=>{
      const state=caseState(item,hash,currentReview);
      const last=item.history.at(-1);
      return <details key={item.id} className="factory-case" onToggle={event=>{
        if(event.target!==event.currentTarget)return;
        const open=event.currentTarget.open;
        setExpanded(previous=>({...previous,[item.id]:open}));
      }}>
        <summary><code>{item.id}</code><strong>{item.text}</strong>
          <span className="yb-indicator" data-tone={state==='已通过'?'success':state==='未通过'?'danger':'warning'}>
            {state==='已通过'?<CheckCircledIcon/>:state==='未通过'?<CrossCircledIcon/>:<ClockIcon/>}{state}</span></summary>
        {last&&<Receipt key={last.id} taskId={task.id} caseId={item.id} data={last}/>}
        {item.history.length>1&&<details className="factory-case-history"><summary>历史结果 · {item.history.length-1}</summary>
          {item.history.slice(0,-1).reverse().map(row=><Receipt key={row.id} taskId={task.id} caseId={item.id} data={row}/>)}</details>}
        {canVerify&&<CaseEditor expanded={Boolean(expanded[item.id])} item={item} task={task} hash={hash} busy={busy} perform={perform}/>}
      </details>;
    })}
    {canEdit&&!changed&&items.length<20&&<div className="factory-case-add"><input aria-label="新增验收条件" value={text} onChange={e=>setText(e.target.value)} maxLength={240} placeholder="添加后需逐项通过，例如清空筛选后恢复所有工单"/>
      <button type="button" disabled={!text.trim()||busy} onClick={()=>void perform({id:task.id,expectedReviewId:task.reviewId,action:'append',text})}>添加条件</button></div>}
  </section>;
}
