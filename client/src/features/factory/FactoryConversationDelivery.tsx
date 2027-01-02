import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import {memo,useDeferredValue,useEffect,useRef,useState} from 'react';
import { ChevronRightIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import useFactoryOverview from './useFactoryOverview';
import './factoryDelivery.css';
import type {ConversationDelivery,ConversationDeliveryStatus,ConversationDeliverySummary} from '../../shared/types/factoryConversationDeliveries';
import type {FactoryProjectFile} from '../../shared/types/factoryProjects';
import type {SectionId} from '../../shared/types/navigation';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import AppDialog from '../../shared/ui/AppDialog';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import FactoryDeliverables from './FactoryDeliverables';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
// The document preview must not re-render on every keystroke in the review note.
const DeliveryDocuments = memo(function DeliveryDocuments({ id, revision, submission }: {
  id: string; revision: number; submission?: string;
}) {
  return <FactoryDeliverables source={submission ? {kind:'submission', id, submissionId: submission} : {kind:'conversation', id}}
    refreshKey={String(revision)} />;
});

const labels={retained:'产物已保留 · 未验收',attention:'执行需处理',editing:'开发中 · 待提交',running:'正在开发',waiting:'待成果复核',changed:'已变更 · 需重新提交',accepted:'成果已验收',rejected:'已退回修改'};
const tones: Record<ConversationDeliveryStatus, string> = {
  retained:'neutral', attention:'warning', editing:'neutral', running:'accent',
  waiting:'warning', changed:'warning', accepted:'success', rejected:'danger',
};
const versions={retained:'已保留产物',pending:'待复核',accepted:'已验收',rejected:'已退回',superseded:'已被新提交替代'};
export function FactoryConversationDeliveryDialog({id,archive=false,onClose,onNavigate,onConversation}:{onConversation?:(id:string)=>void;id:string;archive?:boolean;onClose:()=>void;onNavigate:(section:SectionId)=>void}){
 const api=window.yibiao!.factory,{showToast}=useToast(),{confirm}=useAppDialog();
 const [data,setData]=useState<ConversationDelivery>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[ack,setAck]=useState(false),[selected,setSelected]=useState(''),[files,setFiles]=useState<{path:string;size:number}[]>([]),[file,setFile]=useState<FactoryProjectFile>(),[fileError,setFileError]=useState('');
 const sequence=useRef(0);
 const [filesOpen, setFilesOpen] = useState(false);
 const [filesLoading, setFilesLoading] = useState(false);
 async function selectVersion(next: string) {
   if (note.trim() && !await confirm({title:'切换成果版本？',description:'切换后会清空尚未提交的说明或复核意见。',confirmLabel:'放弃并切换'})) return;
   setNote('');
   setAck(false);
   setFilesOpen(false);
   setSelected(next);
 }
 async function load(){const next=await api.conversationDeliveriesGet(id);setData(next);setError('');setSelected(current=>current===''&&!next.sourceUnavailable?'':next.submissions.some(item=>item.id===current)?current:(archive&&!next.retained?next.submissions.filter(item=>item.status==='accepted').at(-1):next.submissions.at(-1))?.id||'');}
 useEffect(()=>{let disposed=false;void api.conversationDeliveriesGet(id).then(next=>{if(!disposed){setData(next);setSelected((archive&&!next.retained?next.submissions.filter(item=>item.status==='accepted').at(-1):next.submissions.at(-1))?.id||'');}}).catch(error=>{if(!disposed)setError(String(error));});return()=>{disposed=true;sequence.current++;};},[id,archive]);
 useEffect(() => {
   let disposed = false;
   sequence.current++;
   setFile(undefined);
   setFiles([]);
   setFileError('');
   if (!selected || !filesOpen) return;
   setFilesLoading(true);
   void api.conversationDeliveriesFiles({id,submissionId:selected}).then(next => {
     if (!disposed) setFiles(next);
   }).catch(error => {
     if (!disposed) setFileError(String(error));
   }).finally(() => {
     if (!disposed) setFilesLoading(false);
   });
   return () => { disposed = true; };
 }, [id, selected, filesOpen, api]);
 async function act(action:()=>Promise<void>){setBusy(true);try{await action();setError('');}catch(error){setError(String(error));showToast(String(error),'error');}finally{setBusy(false);}}
 async function close(){if(!note.trim()||await confirm({title:'放弃未提交的意见？',description:'填写的说明或复核意见尚未提交，关闭后不会保存。',confirmLabel:'放弃并关闭'}))onClose();}
 const version=data?.submissions.find(item=>item.id===selected),latest=data?.submissions.at(-1),snapshotOnly=Boolean(data?.sourceUnavailable),canReview=Boolean(version?.status==='pending'&&latest?.id===selected&&data&&(snapshotOnly||!data.changed&&!data.evidenceError)&&data.status!=='running'),canSubmit=Boolean(data&&!data.deleted&&!data.evidenceError&&!['running','waiting','accepted'].includes(data.status)),unverified=snapshotOnly||version?.incomplete||!version?.checks.length||version.checks.some(item=>!item.current);
 function goConversation(){onClose();if(onConversation){onConversation(id);return;}localStorage.setItem('factory-active-conversation',id);onNavigate('factory-chat');}
 async function decide(decision:'accept'|'reject'){if(!data||!version)return;if(!await confirm({title:decision==='accept'?'确认验收此版本？':'退回此成果修改？',description:decision==='accept'?'验收结果、意见和冻结的文件快照将保存在交付档案。后续修改需要重新提交。':'保留此次提交与意见，回到来源对话修改后可再次提交。',confirmLabel:decision==='accept'?'确认验收':'确认退回'}))return;const next=await api.conversationDeliveriesReview({id,submissionId:version.id,expectedRevision:data.revision,decision,note,acceptUnverified:ack});setData(next);setNote('');setAck(false);showToast(decision==='accept'?'成果已验收并进入交付档案。':'已记录退回意见，可返回对话继续修改。','success');}
 const checksPage = useCollectionPage(version?.checks || [], { label: '验证依据', pageSize: 6, compact: true, resetKey: selected });
 const filesPage = useCollectionPage(files, { label: '快照文件', pageSize: 20, compact: true, resetKey: selected });
 async function submit() {
   if (!data || !await confirm({
     title: '提交当前成果复核？', description: '保存当前文件与回复快照，并在“待我复核”中建立记录。不会重新运行标准流程。', confirmLabel: '提交复核',
   })) return;
   const next = await api.conversationDeliveriesSubmit({ id, expectedRevision:data.revision, note });
   setData(next);
   setFilesOpen(false);
   setSelected(next.submissions.at(-1)?.id || '');
   setNote('');
   setAck(false);
   showToast('已提交成果复核。', 'success');
 }
 return <AppDialog open onOpenChange={open=>{if(!open)void close();}} title="对话成果与复核"
   cardClassName="factory-page factory-req-dialog factory-conversation-delivery-dialog" preventClose={busy}
   actions={<>
     <button className="factory-req-quiet" disabled={busy} onClick={()=>void act(load)}>刷新记录</button>
     <button disabled={busy} onClick={()=>void close()}>关闭详情</button>
     {canReview && <>
       <button disabled={busy || !note.trim()} onClick={()=>void act(()=>decide('reject'))}>退回修改</button>
       <button className="factory-primary" disabled={busy || unverified && (!ack || !note.trim())}
         onClick={()=>void act(()=>decide('accept'))}>验收并归档</button>
     </>}
     {canSubmit && <button className="factory-primary" disabled={busy} onClick={()=>void act(submit)}>
       {data?.submissions.length ? '提交新版本复核' : '提交成果复核'}
     </button>}
   </>}>
  {error && <p role="alert" className="factory-error">{error}</p>}
  {!data && !error && <p role="status">正在读取对话成果…</p>}
  {data && <div className="factory-conversation-delivery-detail">
   <header>
    <strong>{data.title}</strong>
    <span className="yb-indicator" data-tone={tones[data.status]}>{labels[data.status]}</span>
    {!data.deleted && <button className="factory-req-quiet" disabled={busy || Boolean(note.trim())}
      title={note.trim() ? '请先提交意见或清空后返回对话' : undefined} onClick={goConversation}>返回来源对话</button>}
   </header>
   {data.linkedRequirements.length>0 && <div className="factory-actions">{data.linkedRequirements.map(item=>
    <button key={item.id} disabled={busy || Boolean(note.trim())} onClick={()=>{
      localStorage.setItem('factory-active-requirement',item.id); onClose(); onNavigate('factory-tasks');
    }}>关联流程：{item.title}</button>)}</div>}
   {version?.workspaceOnly && <p className="factory-storage-path"><span>原工作区（未创建文件快照）</span><code>{data.retainedRoot}</code></p>}
   {data.retained && !version?.workspaceOnly && <p className="factory-field-hint">已按删除时的选择保留产物，以下可查看和导出。</p>}
   {data.deleted && !data.retained && <p>{data.submissions.length ? '来源对话已删除，已提交的成果与文件快照仍然保留。' : '来源对话已删除，尚未提交过成果，仅保留任务登记记录。'}</p>}
   {data.changed && <p className="factory-field-hint">对话、源码或文档已更新。以下为历史提交，当前成果需要重新提交后复核。</p>}
   {snapshotOnly && canReview && <p>来源不可用，验收仅针对当前冻结快照。请填写说明并明确确认。</p>}
   {data.evidenceError && <p role="alert">当前源码核对失败：{data.evidenceError}</p>}
   {data.submissions.length > 0 && <label className="factory-delivery-versions">成果提交版本
     <select aria-label="对话成果提交版本" value={selected} disabled={busy} onChange={event=>void selectVersion(event.target.value)}>
       {!data.sourceUnavailable && <option value="">当前工作区产出（未冻结）</option>}
       {[...data.submissions].reverse().map((item,index)=><option key={item.id} value={item.id}>
         {data.submissions.length-index} · {versions[item.status]} · {new Date(item.at).toLocaleString('zh-CN')}
       </option>)}
     </select>
   </label>}
   <DeliveryDocuments id={id} revision={data.revision} submission={version?.id} />
   {version ? <>
    {version.note && <p>{version.note}</p>}
    {!version.workspaceOnly && <small>文件快照：{version.checkpoint ? version.checkpoint.fileCount + ' 个文件' : '仅保存对话回复快照'} · 关联 {version.runIds.length} 条工作区执行记录</small>}
    {version.incomplete && <p className="factory-error">最近一次执行尚未完成，请核对剩余事项。脚本通过不代表本轮任务完成。</p>}
    <DeferredDetails key={version.id} initiallyOpen={canReview && unverified} summary={'实际验证依据 · ' + version.checks.length + ' 条'}>
      {checksPage.items.map(item => <DeferredDetails key={item.id} summary={<>
        {item.script} · {item.current ? '提交时源码检查通过' : item.status==='passed' ? '执行通过，未验证提交时源码' : '执行未通过'} · 退出码 {item.exitCode ?? '暂无'}
      </>}>
        <p>{item.command}</p><pre>{item.output || '无输出'}</pre>
      </DeferredDetails>)}
      {checksPage.pagination}
      {!version.checks.length && <p>此版本没有可确认通过的自动检查记录。</p>}
    </DeferredDetails>
    <details open={filesOpen} onToggle={event => setFilesOpen(event.currentTarget.open)}><summary>全部文件与原始回复</summary>
     {filesOpen && <>{filesLoading && <p role="status">正在读取文件清单…</p>}{fileError&&<p role="alert">{fileError}</p>}<div className="factory-delivery-file-list">{filesPage.items.map(item=><button key={item.path} disabled={busy} onClick={()=>void act(async()=>{setFile(undefined);const request=++sequence.current;const next=await api.conversationDeliveriesReadFile({id,submissionId:version.id,file:item.path});if(request===sequence.current)setFile(next);})}>{item.path}</button>)}</div>{filesPage.pagination}{file&&<section className="factory-delivery-file"><strong>{file.file}</strong>{/\.md$/i.test(file.file)?<MarkdownPreview>{file.content}</MarkdownPreview>:<pre>{file.content}</pre>}</section>}{version.roles?.map(item=><DeferredDetails className="factory-delivery-reply" key={item.id} summary={<>协作输出 · {item.roleName} · {item.status==='completed'?'已完成':'请核对执行状态'}</>}><p>{item.task}</p><div className="factory-chat-content"><MarkdownPreview>{item.output||item.error||'未保存输出'}</MarkdownPreview></div></DeferredDetails>)}{version.messages.map((item,index)=><DeferredDetails className="factory-delivery-reply" key={item.id} initiallyOpen={!version.checkpoint&&index===version.messages.length-1} summary={'回复 · ' + new Date(item.at).toLocaleString('zh-CN')}><div className="factory-chat-content"><MarkdownPreview>{item.content}</MarkdownPreview></div></DeferredDetails>)}</>}
    </details>
    {version.reviewedAt && <section className="factory-delivery-review-receipt">
      <strong>{versions[version.status]} · {new Date(version.reviewedAt).toLocaleString('zh-CN')}</strong>
      <p>{version.reviewNote || '未填写额外意见。'}</p>
      {version.snapshotOnlyAccepted && <p>来源已不可用，此验收仅针对已冻结的成果版本，不代表当前工作区通过。</p>}
      {version.unverifiedAccepted && <p>人工确认验收。仍有未通过或未验证项，不代表自动检查全部通过。</p>}
    </section>}
   </> : <p>{data.submissions.length ? '当前工作区尚未冻结，请切换到提交版本查看复核记录。' : '提交后会冻结当前文件与回复，并进入“待我复核”。'}</p>}
  </div>}
  {(canSubmit || canReview) && <div className="factory-review-notes">
    <label><strong>{canReview ? '复核意见' : '成果说明'}</strong>
      <textarea aria-label="对话成果意见" rows={2} maxLength={4000} disabled={busy} value={note}
        placeholder={canReview ? unverified ? '请说明退回原因或人工验收依据。' : '通过时选填。退回时，请写明需要修改的内容。' : '可补充本次提交的主要改动。'}
        onChange={event=>setNote(event.target.value)} />
    </label>
    {canReview && unverified && <label className="factory-delivery-ack">
      <input type="checkbox" checked={ack} disabled={busy} onChange={event=>setAck(event.target.checked)} />
      我已核对未通过或未验证项，仍确认人工验收（需填写说明）
    </label>}
  </div>}
 </AppDialog>;
}

export function ConversationRows({ items, view, onSelect }: {
  items: readonly ConversationDeliverySummary[];
  view: 'tasks' | 'review' | 'archive';
  onSelect: (id: string) => void;
}) {
  return <div className="factory-conversation-delivery-rows">
    {items.map(item => {
      const archive = view === 'archive';
      const status = archive
        ? item.retained ? '已保留' : item.acceptedCount ? item.acceptedCount + ' 个已验收版本' : item.submissionCount ? '已提交 · 未验收' : '未提交复核'
        : item.status === 'accepted' ? '已有验收版本' : labels[item.status];
      return <button className="factory-conversation-delivery-row" type="button" key={item.id}
        data-conversation-id={item.id} onClick={() => onSelect(item.id)}>
        <span><strong title={item.title}>{item.title}</strong>
          <small>{item.deleted ? '来源对话已删除' : new Date(item.updatedAt).toLocaleString('zh-CN', { hour12: false })}</small>
        </span>
        <span className="yb-indicator" data-tone={archive && item.acceptedCount && !item.retained ? 'success' : tones[item.status]}>{status}</span>
        <ChevronRightIcon aria-hidden="true" />
      </button>;
    })}
  </div>;
}

export default function FactoryConversationDeliveries({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const [selected, setSelected] = useState<string>();
  const [search, setSearch] = useState('');
  const { deliveries: items, error } = useFactoryOverview(false, Boolean(selected));
  const query = useDeferredValue(search.trim().toLocaleLowerCase());
  const visible = items.filter(item => !query || item.title.toLocaleLowerCase().includes(query));
  const page = useCollectionPage(visible, { label: '对话成果', pageSize: 5, compact: true, resetKey: query });
  if (!items.length && !error) return null;
  return <section className="factory-conversation-deliveries" aria-label="对话开发成果">
    <header>
      <h2>对话开发任务 <span className="yb-figure">{visible.length}</span></h2>
      <label className="factory-req-search"><MagnifyingGlassIcon />
        <input type="search" aria-label="搜索对话成果" placeholder="搜索对话成果" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </header>
    {error && <p role="alert">{error}</p>}
    <ConversationRows items={page.items} view="tasks" onSelect={setSelected} />
    {!visible.length && !error && <p className="factory-field-hint">没有匹配的对话任务。</p>}
    {page.pagination}
    {selected && <FactoryConversationDeliveryDialog key={selected} id={selected} onClose={() => setSelected(undefined)} onNavigate={onNavigate} />}
  </section>;
}
