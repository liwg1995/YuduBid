import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon, MagnifyingGlassIcon, PlusIcon, TargetIcon } from '@radix-ui/react-icons';
import type { FactoryRequirement, FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import { matchesTaskSearch, taskState } from './factoryTaskState';
import { factoryDisplayName } from './factoryDisplayName';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';

export function FactoryTaskQueue({ items, id, onOpen, onCreate }: {
  items: FactoryRequirementSummary[];
  id: string;
  onOpen: (id: string) => void;
  onCreate?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [attention, setAttention] = useState(false);
  const [offset, setOffset] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const rows = useMemo(() => items.map(item => ({ item, ...taskState(item) }))
    .filter(row => matchesTaskSearch(row.item, query, row)), [items, query]);
  const required = rows.filter(row => row.group === 'attention');
  const filtered = attention ? required : rows;
  const index = filtered.findIndex(row => row.item.id === id);
  // 默认跟随选中任务，手动翻页只浏览队列，不切换右侧详情。
  const page = useCollectionPage(filtered, {
    label: '流程队列', pageSize: 12, compact: true,
    selection: { index: offset === undefined ? index : Math.min(offset, filtered.length - 1), onSelect: setOffset },
  });
  const onPage = index >= page.offset && index < page.offset + page.items.length;
  const canLocate = !onPage && items.some(item => item.id === id);

  const followedIndex = offset === undefined ? index : -1;
  useLayoutEffect(() => { setOffset(undefined); }, [id]);
  useLayoutEffect(() => {
    const list = scroll.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>('[aria-current]');
    if (active && offset === undefined) active.scrollIntoView({ block: 'nearest' });
    else list.scrollTop = 0;
  }, [id, page.page, query, attention, offset, onPage, followedIndex]);

  function clearFilters() {
    setSearch('');
    setAttention(false);
    setOffset(undefined);
  }

  return <aside className="factory-queue" aria-label="切换流程任务">
    <header><strong>流程任务</strong>{onCreate && <button type="button" className="factory-req-quiet" onClick={onCreate}><PlusIcon />新建需求</button>}</header>
    <label className="factory-req-search"><MagnifyingGlassIcon />
      <input type="search" value={search} aria-label="查找流程任务" placeholder="搜索任务、流程或步骤"
        onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    </label>
    <nav className="factory-task-groups" aria-label="筛选队列">
      <button aria-pressed={!attention} onClick={() => { setAttention(false); setOffset(undefined); }}>全部<span>{rows.length}</span></button>
      <button aria-pressed={attention} onClick={() => { setAttention(true); setOffset(0); }}>需要处理<span>{required.length}</span></button>
    </nav>
    {canLocate && <button type="button" className="factory-queue-locate" onClick={() => {
      if (index < 0) clearFilters();
      else setOffset(undefined);
    }}><TargetIcon />{index < 0 ? '清除筛选并定位当前任务' : '定位当前任务'}</button>}
    <div className="factory-queue-scroll" ref={scroll}>
      {page.items.map(({ item, label, tone, action, stage }) =>
        <button key={item.id} type="button" className="factory-queue-item" aria-current={item.id === id ? 'page' : undefined} onClick={() => onOpen(item.id)}>
          <strong title={item.title}>{item.title}</strong><span className="yb-indicator" data-tone={tone}>{label}</span>
          <small>{stage || factoryDisplayName(item.workflowName)}{action !== label && ' · ' + action}</small><ChevronRightIcon />
        </button>)}
      {!filtered.length && <p className="factory-field-hint">没有匹配的任务{!canLocate && <button onClick={clearFilters}>清除筛选</button>}</p>}
    </div>
    {page.pagination}
  </aside>;
}

export function FactoryPhases({task}:{task:FactoryRequirement}) {
  const build=task.nodes.findIndex(n=>n.id==='implement');
  const review=task.nodes.findIndex((n,i)=>i>build&&['review','test','accept'].includes(n.id));
  const deliver=task.nodes.findIndex((n,i)=>i>review&&['mr','deliver'].includes(n.id));
  if(build<=0||review<0||deliver<0)return null;
  const phase=task.status==='completed'?4:task.cursor>=deliver?3:task.cursor>=review?2:task.cursor>=build?1:0;
  return <span className="factory-phases" role="group" aria-label="流程阶段">
    {['需求','开发','验收','交付'].map((name,i)=><span key={name} className="factory-phase" aria-current={i===phase?'step':undefined} data-finished={i<phase}>
      <span>{i<phase?<CheckIcon/>:i+1}</span>{name}
    </span>)}
  </span>;
}

export function FactoryRecoveryScope({task,retry}:{task:FactoryRequirement;retry:string}) {
  if (task.pendingDecision||task.developmentAction||task.budgetPause||!['failed','paused','interrupted','stopped'].includes(task.status))return null;
  const start=retry?task.nodes.findIndex(node=>node.id===retry):task.cursor;
  const node=task.nodes[start];
  if(!node)return null;
  const files=task.artifacts.filter(item=>!task.invalidatedArtifactIds?.includes(item.id));
  const kept=new Set(files.filter(item=>task.nodes.findIndex(n=>n.id===item.nodeId)<start).map(item=>item.path));
  const affected=new Set(files.filter(item=>!kept.has(item.path)).map(item=>item.path));
  return <details className="factory-resume" open={Boolean(retry)}>
    <summary>从「{node.name}」继续 · 前序产物 {kept.size} 份{affected.size?' · 需核对 '+affected.size+' 份':''}</summary>
    <p>{kept.size?'保留 '+[...kept].join('、'):'无前序阶段产物'}。后续从所选节点开始，具体执行路径按流程条件决定。</p>
    {affected.size>0&&<p>受影响的产物　{[...affected].join('、')}</p>}
  </details>;
}

export function FactoryBudgetControl({task,busy,onResume}:{task:FactoryRequirement;busy:boolean;onResume:(budget:number)=>void}) {
  const used=task.metrics?.total||0;
  const [budget,setBudget]=useState(String(Math.min(1e9,Math.max(used*2,(task.tokenBudget||0)*2))));
  return <div className="factory-budget-pause">
    <strong>已达执行预算</strong><span>已报告 {used.toLocaleString()} Token，下一步「{task.nodes[task.cursor]?.name}」尚未继续。</span>
    <label>新预算<input type="number" min={used+1} max="1000000000" value={budget} onChange={e=>setBudget(e.target.value)}/></label>
    <button className="factory-primary" disabled={busy||Number(budget)<=used||!Number.isInteger(Number(budget))||Number(budget)>1e9} onClick={()=>onResume(Number(budget))}>调整并继续</button>
    <button disabled={busy} onClick={()=>onResume(0)}>取消预算并继续</button>
  </div>;
}

export function FactoryTaskInsights({task,onAdd}:{task:FactoryRequirement;onAdd:(text:string)=>Promise<void>}) {
  const metrics=task.metrics;
  const [rule,setRule]=useState('');
  const source=task.originConversation?.deleted?undefined:task.originConversation?.id;
  const [memory,setMemory]=useState<import('../../shared/types/factoryConversations').FactoryProjectMemory>();
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  useEffect(()=>{
    if(!source)return;
    let disposed=false;
    void window.yibiao!.factory.conversationGet(source).then(data=>{if(!disposed)setMemory(data.projectMemory);})
      .catch(cause=>{if(!disposed)setError(String(cause));});
    return ()=>{disposed=true;};
  },[source]);
  const canAdd=['ready','waiting'].includes(task.status)&&!task.parentRequirementId&&task.nodes.some(n=>n.id==='implement')&&task.nodes.some(n=>n.id==='accept'&&n.type==='approval');
  const decisions=(task.reviews||[]).filter(r=>r.note);
  const failures=task.criteria?.flatMap(c=>c.history.filter(r=>!r.passed).map(r=>({id:r.id,text:c.text,actual:r.actual})))||[];
  const parallel=task.developmentPlan?.batches.filter(b=>b.parallelError||b.moduleIds.length>1)||[];
  const total=metrics?.total||0;
  return <div className="factory-insights">
    <section>
      <header><h3>执行用量</h3><strong>{total.toLocaleString()} Token {task.tokenBudget?' / '+task.tokenBudget.toLocaleString():' · 未设预算'}</strong></header>
      {task.tokenBudget&&<progress value={Math.min(total,task.tokenBudget)} max={task.tokenBudget}/>}
      <p>仅汇总本任务已有回执的调用。阶段耗时按各次运行累加，含并行运行。{metrics?.unknown?'有 '+metrics.unknown+' 次执行的 Token 信息不完整。':''}</p>
      {metrics?.stages.length?<div className="factory-metrics-scroll"><table><thead><tr>{['阶段','累计耗时','请求','输入','输出','缓存命中','总 Token'].map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>
        {metrics.stages.map(row=><tr key={row.nodeId}><td>{task.nodes.find(n=>n.id===row.nodeId)?.name||row.nodeId}</td>
          <td>{Math.round(row.duration/1000)} 秒</td><td>{row.requests||'—'}</td>
          {[row.input,row.output,row.cached,row.tokens].map((val,i)=><td key={i}>{row.requests&&!(row.unknown&&!val)?val.toLocaleString():'—'}</td>)}</tr>)}
      </tbody></table></div>:<p>启动后显示各节点的执行记录。</p>}
    </section>
    {parallel.length>0&&<section><h3>并行与合并检查</h3>{parallel.map(batch=><div key={batch.id}>
      <strong>{batch.moduleIds.map(id=>task.developmentPlan?.modules.find(m=>m.id===id)?.name).join('、')}</strong>
      <p>{batch.parallelError?'已回退到顺序执行 · '+batch.parallelError:'合并检查 · '+(batch.verification||[]).map(v=>v.script+' '+(v.status==='passed'?'通过':v.status)).join('、')}</p>
    </div>)}</section>}
    <section><h3>项目记忆与复核记录</h3>
      {error&&<p className="factory-error">{error}</p>}
      {memory?.facts.map(fact=><div className="factory-memory" key={fact.id}><small>{fact.source}</small><p>{fact.text}</p></div>)}
      {decisions.map(r=><div className="factory-memory" key={r.id}><small>{task.nodes.find(n=>n.id===r.nodeId)?.name} · {r.decision==='return'?'退回':'通过'}</small>
        <p>{r.note}</p>{canAdd&&<button onClick={()=>setRule(r.note.slice(0,240))}>提取为回归条件</button>}</div>)}
      {failures.map(f=><div key={f.id} className="factory-memory"><small>{f.text}</small><p>{f.actual}</p></div>)}
      {!memory?.facts.length&&!decisions.length&&!failures.length&&<p>暂无关联项目记忆、复核意见或失败记录。</p>}
      {canAdd&&<div className="factory-case-add"><input value={rule} onChange={e=>setRule(e.target.value)} aria-label="回归条件" placeholder="将重复出现的问题写成一条可验证的回归条件" maxLength={240}/>
        <button disabled={!rule.trim()||saving} onClick={()=>{setSaving(true);void onAdd(rule).finally(()=>setSaving(false));}}>加入验收清单</button></div>}
    </section>
  </div>;
}
