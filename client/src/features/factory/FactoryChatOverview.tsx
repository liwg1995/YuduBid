import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import useFactoryOverview from './useFactoryOverview';
import {useMemo, useRef, useState, type HTMLAttributes, type ReactNode} from 'react';
import {ArrowRightIcon, ArrowUpIcon, CodeIcon, FileTextIcon, MagnifyingGlassIcon, PlusIcon} from '@radix-ui/react-icons';
import {factoryDisplayName} from './factoryDisplayName';
import {taskState} from './factoryTaskState';

type Props = {
  attachmentToolbar?: ReactNode;
  attachmentReceipts?: ReactNode;
  attachmentHandlers?: HTMLAttributes<HTMLFormElement>;
  hasAttachments?: boolean;
  attachmentBusy?: boolean;
  modelControl?: ReactNode;
  text: string;
  onText: (text: string) => void;
  busy: boolean;
  onStart: () => void;
  onExisting: () => void;
  onTask: (id: string) => void;
  onConversationTask: (id: string) => void;
};

const suggestions = [
  {name:'新增功能', icon: PlusIcon, text:'我想增加一个功能，用户可以'},
  {name:'排查问题', icon: MagnifyingGlassIcon, text:'请帮我排查这个问题。复现步骤是'},
  {name:'梳理需求', icon: FileTextIcon, text:'先帮我梳理需求和验收条件，暂时不修改代码。我的想法是'},
];
const filters = {attention:'需要你处理', running:'执行中', ready:'待启动', all:'最近任务'};
type Filter = keyof typeof filters;
const deliveryLabels = {
  retained:'已保留', attention:'需要处理', editing:'编辑中', running:'执行中',
  waiting:'待复核', changed:'有新改动', accepted:'已通过', rejected:'需修改',
};
function taskGroup(status: string): Filter {
  if (['waiting','failed','interrupted','paused','needs-input','attention','changed','rejected'].includes(status)) return 'attention';
  if (['pausing','stopping','running'].includes(status)) return 'running';
  if (['editing','ready'].includes(status)) return 'ready';
  return 'all';
}

function RecentTasks({onTask, onConversationTask}: Pick<Props, 'onTask' | 'onConversationTask'>) {
  const { tasks, deliveries, error } = useFactoryOverview(true);
  const [filter,setFilter] = useState<Filter>();

  const groups = useMemo(() => {
    const all = [
      ...tasks.map(item => {
        const { stage, group, label, tone } = taskState(item);
        return { id: item.id, title: item.title, updatedAt: item.updatedAt, stage: stage || item.workflowName,
          group: taskGroup(group), label, tone, chat: false };
      }),
      ...deliveries.map(({id, title, status, updatedAt}) => {
        const group = taskGroup(status);
        const tone = group === 'attention' ? 'warning' : group === 'running' ? 'accent' : 'neutral';
        return {id, title, updatedAt, stage:'对话开发', group, label:deliveryLabels[status], tone, chat:true};
      }),
    ].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    return {all, attention:all.filter(t=>t.group==='attention'), running:all.filter(t=>t.group==='running'), ready:all.filter(t=>t.group==='ready')};
  }, [tasks, deliveries]);
  const current = filter || (groups.attention.length ? 'attention' : 'all');
  const visible = groups[current];
  const page = useCollectionPage(visible, { label: '最近任务', pageSize: 6, resetKey: current, compact: true });
  if (!groups.all.length && !error) return null;
  return <section className="factory-home-tasks" aria-label="任务待办">
    <div className="factory-preview-header"><h3>接着处理</h3></div>
    <nav aria-label="任务状态">
      {(Object.keys(filters) as Filter[]).map(key =>
        <button type="button" key={key} aria-pressed={current===key} onClick={()=>{setFilter(key);}}>
          {filters[key]} <span className="yb-figure">{groups[key].length}</span>
        </button>)}
    </nav>
    {error && <p role="alert">{error}</p>}
    {page.items.map(item =>
      <button type="button" className="factory-home-task" key={(item.chat?'chat':'flow')+item.id}
        onClick={()=>item.chat?onConversationTask(item.id):onTask(item.id)}>
        <span><strong>{item.title}</strong><small>{factoryDisplayName(item.stage)}</small></span>
        <span className="yb-indicator" data-tone={item.tone}>{item.label}</span><ArrowRightIcon aria-hidden="true"/>
      </button>)}
    {!error && !visible.length && <p className="factory-field-hint">当前分类暂无任务。</p>}
    {page.pagination}
  </section>;
}

export default function FactoryChatOverview({
  attachmentToolbar, attachmentReceipts, attachmentHandlers, hasAttachments, attachmentBusy, text, onText, busy,
  onStart, onExisting, onTask, modelControl, onConversationTask,
}: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const disabled = busy || attachmentBusy || (!text.trim() && !hasAttachments);
  return <div className="factory-chat-overview">
    <section className="factory-start-request">
      <div className="factory-chat-intro">
        <h2>从你想完成的事开始</h2>
        <p>告诉我目标，或导入现有代码一起修改。</p>
        <svg viewBox="0 0 156 80" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <g strokeWidth="1.5" strokeDasharray="3 5" opacity=".5"><path d="M8 57H31V32H63M123 44H144V17H132"/></g>
          <circle cx="8" cy="57" r="4"/><circle cx="132" cy="17" r="4"/>
          <g transform="rotate(-6 83 40)"><rect x="45" y="9" width="73" height="57" rx="8" fill="var(--yb-surface)"/>
            <path d="M45 23H118M54 16h1m5 0h1m5 0h1M72 35l-9 8 9 8m18-16 9 8-9 8m-6-19-6 22"/></g>
          <circle cx="117" cy="59" r="14" fill="var(--yb-primary)" stroke="none"/>
          <path d="M111 59l4 4 8-9" stroke="white" strokeWidth="2.5"/>
        </svg>
      </div>
      <form {...attachmentHandlers} onSubmit={event=>{event.preventDefault();if(!disabled)onStart();}}>
        {attachmentReceipts}
        <textarea aria-label="开始需求" ref={input} value={text} readOnly={busy} onChange={event=>onText(event.target.value)}
          maxLength={8000} rows={3} onKeyDown={event=>{
            if(event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
            event.preventDefault();
            if(!event.repeat && !disabled) event.currentTarget.form?.requestSubmit();
          }} placeholder="例如，做一个支持筛选和查看流转记录的工单台。可拖入文件或截图。"/>
        <div className="factory-home-composer-footer">
          <div className="factory-chat-home-tools">
            {attachmentToolbar}
            <button type="button" disabled={busy||attachmentBusy} onClick={onExisting}><CodeIcon/>导入源码</button>
          </div>
          <div className="factory-actions">
            {modelControl}
            <button type="submit" className="factory-primary" disabled={disabled}><ArrowUpIcon/>{busy?'正在打开…':'开始对话'}</button>
          </div>
        </div>
      </form>
      <div className="factory-chat-suggestions">
        {!text && !hasAttachments ? suggestions.map(({name, text, icon: Icon}) =>
          <button key={name} type="button" disabled={busy} onClick={()=>{
            onText(text);
            input.current?.focus();
          }}><Icon/>{name}</button>) : <small>Enter 发送 · Shift + Enter 换行</small>}
      </div>
    </section>
    <RecentTasks onTask={onTask} onConversationTask={onConversationTask}/>
  </div>;
}
