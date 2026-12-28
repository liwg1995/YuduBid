import { isBookProtected } from '../../../shared/utils/planChapters.mjs';
import { ContentToolAction } from './ContentTools';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineItem } from '../../../shared/types';
import type { BackgroundTaskState, TechnicalPlanState } from '../types';
import type { RevisionAction, RevisionDraft, RevisionResult } from '../../../shared/types/contracts/contentRevision';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import VersionComparison from './VersionComparison';
import { ReviewEvidence } from './QualityChapters';
import './contentRevision.css';

type Props = {
  children?: (openPreview: () => void, clearNotice: () => void) => React.ReactNode;
  chapters: OutlineItem[];
  projectId: string;
  disabled: boolean;
  task?: BackgroundTaskState;
  onSaved: (state: TechnicalPlanState) => void;
};

const active = (task?: BackgroundTaskState) => !!task && ['running', 'pausing', 'stopping'].includes(task.status);
const label = (chapter: OutlineItem) => chapter.id + ' ' + chapter.title;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '全文调整失败，请重试。';

function toggle<T>(values: Set<T>, ids: T[], include: boolean) {
  const next = new Set(values);
  for (const id of ids) {
    if (include) next.add(id);
    else next.delete(id);
  }
  return next;
}

type ReviewProps = {
  chapters: OutlineItem[];
  draft: RevisionDraft;
  selected: Set<number>;
  select: (value: Set<number>) => void;
};

function Review({ chapters, draft, selected, select }: ReviewProps) {
  const [focus, setFocus] = useState('');
  const [full, setFull] = useState(false);
  const [visible, setVisible] = useState(80);
  const grouped = useMemo(() => {
    const map = new Map<string, number[]>();
    draft.edits.forEach((edit, i) => {
      if (!map.has(edit.nodeId)) map.set(edit.nodeId, []);
      map.get(edit.nodeId)!.push(i);
    });
    const notes = new Set(draft.notes.map(item => item.nodeId));
    return chapters.filter(c => map.has(c.id) || notes.has(c.id) || c.id === draft.review?.nodeId).map(c => ({
      chapter: c, ids: (map.get(c.id) || []).sort((a, b) => draft.edits[a].start - draft.edits[b].start),
    }));
  }, [chapters, draft]);
  const current = grouped.find(item => item.chapter.id === focus) || grouped[0];
  if (!current) return <div className="revision-blank">{draft.complete
    ? '所选正文中没有需要修改的内容。'
    : '已完成的批次暂无建议。'}</div>;
  const { chapter, ids } = current;
  const original = chapter.content || '';
  const checked = ids.filter(i => selected.has(i));
  const checkAll = checked.length === ids.length;
  const after = () => {
    let cursor = 0;
    const chunks = checked.map(i => {
      const edit = draft.edits[i];
      const prefix = original.slice(cursor, edit.start);
      cursor = edit.start + edit.before.length;
      return prefix + edit.after;
    });
    return chunks.join('') + original.slice(cursor);
  };
  return <div className="revision-columns revision-review">
    <section className="revision-sidebar">
      {draft.review ? <>
        <header><b>重写依据 · {draft.review.issues.length} 项</b></header>
        <div className="revision-scroll">
          {draft.mode === 'ai' && <details className="chapter-evidence revision-instruction">
            <summary>查看重写要求</summary>
            <p>{draft.instruction}</p>
          </details>}
          {draft.review.issues.map((issue,index) => <div className="revision-evidence" key={index}>
            <strong>{issue.title}</strong>
            <ReviewEvidence issue={issue} nodeId={chapter.id}/>
          </div>)}
        </div>
      </> : <><header><b>涉及 {grouped.length} 节</b>
        {!!draft.edits.length && <label><input type="checkbox" checked={selected.size === draft.edits.length}
          onChange={e => select(e.target.checked ? new Set(draft.edits.keys()) : new Set())} />全部修改</label>}
      </header>
      <div className="revision-scroll">
        {grouped.map(item => <button key={item.chapter.id} type="button" aria-pressed={item === current}
          onClick={() => { setFocus(item.chapter.id); setVisible(80); }}>
          <span>{label(item.chapter)}</span><small>{item.ids.length ? item.ids.filter(i => selected.has(i)).length + ' / ' + item.ids.length : '待核对'}</small>
        </button>)}
      </div></>}
    </section>
    <section className="revision-detail">
      <header>
        {!!ids.length && <label><input type="checkbox" checked={checkAll} onChange={e => select(toggle(selected, ids, e.target.checked))} />本节全选</label>}
        <strong title={label(chapter)}>{label(chapter)}</strong>
        {!!ids.length && <button type="button" className="secondary-action"
          disabled={!!draft.review && !full && !checked.length} onClick={() => setFull(!full)}>{full ? '逐项确认' : '预览勾选结果'}</button>}
      </header>
      <div className="revision-scroll" key={chapter.id + String(full)}>
        {draft.review && !ids.length && !draft.notes.length && <div className="revision-notice">
          {draft.complete ? '未生成可采用的修改，请人工核对所选问题。' : '已完成的批次暂无建议。'}
        </div>}
        {draft.notes.filter(n => n.nodeId === chapter.id).map((note, i) => <p className="revision-notice" key={i}>需核对 · {note.reason}</p>)}
        {full && ids.length ? <VersionComparison before={original} after={after()} labels={['当前正文', '应用勾选项后']} /> : ids.slice(0, visible).map((i, order) => {
          const edit = draft.edits[i];
          const prefix = original.slice(Math.max(0, edit.start - 30), edit.start).split('\n').pop();
          const suffix = original.slice(edit.start + edit.before.length, edit.start + edit.before.length + 30).split('\n')[0];
          return <label key={i} className="revision-change" data-picked={selected.has(i)}>
            <span><input type="checkbox" aria-label={`采用第 ${order + 1} 处修改`} checked={selected.has(i)}
              onChange={e => select(toggle(selected, [i], e.target.checked))} />修改 {order + 1}{edit.reason && <small>{edit.reason}</small>}</span>
            <span><small>原文</small><span>{prefix}<del>{edit.before}</del>{suffix}</span></span>
            <span><small>建议</small><span>{prefix}<ins>{edit.after}</ins>{suffix}</span></span>
          </label>;
        })}
        {!full && ids.length > visible && <button type="button" className="secondary-action" onClick={() => setVisible(visible + 80)}>显示更多修改（剩余 {ids.length - visible} 处）</button>}
      </div>
    </section>
  </div>;
}

export default function ContentRevision({ chapters, projectId, disabled, task, onSaved, children }: Props) {
  const { confirm } = useAppDialog();
  const { showToast, dismissToast } = useToast();
  const notice = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<RevisionResult>();
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<'ai' | 'replace'>('ai');
  const [instruction, setInstruction] = useState('');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const background = useRef<string | undefined>(undefined);
  const available = useMemo(() => chapters.filter(c => c.content?.trim() && !isBookProtected(c)), [chapters]);
  const filtered = available.filter(c => label(c).toLowerCase().includes(query.trim().toLowerCase()));
  const invoke = useCallback((request: RevisionAction) =>
    window.yibiao!.technicalPlan.contentRevision({ ...request, projectId }), [projectId]);
  const running = active(task) ? task : active(view?.task) ? view?.task : undefined;
  const draft = view?.draft;
  const canStart = !!scope.size && (mode === 'ai' ? !!instruction.trim() : !!find.trim() && !!replace.trim() && find !== replace);
  const locked = pending || disabled;
  useEffect(() => {
    if (!task || task.task_id !== background.current || active(task)) return;
    background.current = undefined;
    if (!open) showToast(task.status === 'success' ? '全文调整预览已生成，请打开「全文调整」核对修改。' : '全文调整未完成，请打开「全文调整」查看进度。', 'info');
  }, [task, open, showToast]);

  const allVisible = filtered.length > 0 && filtered.every(c => scope.has(c.id));

  useEffect(() => {
    if (!open) return;
    let stale = false;
    invoke({ action: 'inspect' }).then(result => {
      if (stale) return;
      setView(result);
      if (result.draft && !result.draft.review) {
        const prior = result.draft;
        setMode(prior.mode);
        if (prior.mode === 'ai') setInstruction(prior.instruction);
        else { setFind(prior.find); setReplace(prior.replace); }
        const chosen = new Set(prior.nodeIds);
        setScope(new Set(available.filter(c => chosen.has(c.id)).map(c => c.id)));
      }
    }).catch(error => {
      if (!stale) { showToast(errorMessage(error), 'error'); setOpen(false); }
    });
    return () => { stale = true; };
  }, [open, task?.task_id, task?.status, invoke, showToast, available]);

  function clearNotice() {
    if (notice.current !== undefined) dismissToast(notice.current);
    notice.current = undefined;
  }

  function begin() {
    clearNotice();
    setView(undefined);
    setSelected(new Set());
    setScope(new Set(available.map(c => c.id)));
    setQuery('');
    setOpen(true);
  }

  async function execute(action: RevisionAction) {
    if (pending) return;
    setPending(true);
    try {
      const result = await invoke(action);
      if (result.state) {
        onSaved(result.state);
        setOpen(false);
        setView(undefined);
        notice.current = showToast(action.action === 'undo' ? '已撤销上一批修改' : draft?.review
          ? '已应用本节修改并保存原稿快照。可重新打开综合质量报告核查。'
          : '已应用勾选项，修改前的正文已保存到项目快照。', 'success');
      } else if (action.action === 'discard' && draft?.review) {
        setOpen(false);
        setView(undefined);
        notice.current = showToast('已放弃重写预览，正文保持不变。', 'info');
      } else {
        setSelected(new Set());
        setView(await invoke({ action: 'inspect' }));
      }
    } catch (error) {
      showToast(errorMessage(error), 'error');
      setView(await invoke({ action: 'inspect' }).catch(() => undefined));
    } finally {
      setPending(false);
    }
  }

  async function start() {
    if (!view?.source || !canStart) return;
    const count = available.reduce((sum, c) => sum + (scope.has(c.id) ? c.content?.length || 0 : 0), 0);
    if (mode === 'ai' && !await confirm({
      title: '生成 AI 调整预览？',
      description: `所选 ${scope.size} 节共 ${count.toLocaleString()} 个字符（含标记）。将把章节名、可编辑文字和调整要求分批发送给已配置的文本模型，可能消耗额度。确认应用前不会修改正文。`,
      confirmLabel: '生成预览',
    })) return;
    await execute({ action: 'start', source: view.source, nodeIds: [...scope],
      ...(mode === 'ai' ? { mode, instruction } : { mode, find, replace }) });
  }

  async function apply() {
    if (!draft || !selected.size) return;
    const count = new Set([...selected].map(i => draft.edits[i].nodeId)).size;
    if (await confirm({ title: `应用 ${count} 节的 ${selected.size} 处修改？`,
      description: (draft.complete ? '' : '本次核对尚未完成。') + '将先保存项目快照，再写入已勾选的修改。其余建议会随本次预览一起清除。',
      confirmLabel: '确认应用' })) await execute({ action: 'apply', indices: [...selected], id: draft.id });
  }

  async function discard() {
    if (!draft) return;
    if (!view?.stale && draft.edits.length + draft.notes.length && !await confirm({ title: '放弃本次预览？',
      description: '将清除当前建议和已完成的进度，正文保持不变。', confirmLabel: '放弃预览' })) return;
    await execute({ action: 'discard', id: draft.id });
  }

  async function undo() {
    if (view?.undo && await confirm({ title: '撤销上一批修改？', description: `将恢复 ${view.undo.count} 节修改前的正文。当前版本也会保存快照。`, confirmLabel: '撤销修改' })) {
      await execute({ action: 'undo', id: view.undo.id });
    }
  }

  const actions = !view ? null : running ? <>
    <button className="secondary-action" type="button" disabled={pending || running.status === 'stopping'} onClick={() => execute({ action: 'stop', taskId: running.task_id })}>停止任务</button>
    <button className="primary-action" type="button" disabled={pending} onClick={() => { background.current = running.task_id; setOpen(false); }}>后台运行</button>
  </> : draft ? <>
    <small>{view.stale ? '需要重新预览' : `已勾选 ${selected.size} / ${draft.edits.length} 处 · ${draft.notes.length} 条核对提示`}</small>
    <button type="button" className="secondary-action" disabled={pending} onClick={discard}>{draft.review ? '放弃预览' : '返回设置'}</button>
    {!draft.complete && !view.stale && draft.mode === 'ai' && <button type="button" className="secondary-action" disabled={locked}
      onClick={() => execute({ action: 'retry', id: draft.id, source: view.source! })}>继续 AI 核对</button>}
    <button type="button" className="primary-action" disabled={locked || view.stale || !selected.size} onClick={apply}>应用勾选项</button>
  </> : <>
    {view.undo && <button type="button" className="secondary-action" disabled={locked} onClick={undo}>撤销上一批</button>}
    <small>已选 {scope.size} / {available.length} 节</small>
    <button type="button" className="secondary-action" disabled={pending} onClick={() => setOpen(false)}>取消</button>
    <button type="button" className="primary-action" disabled={locked || !canStart} onClick={start}>{mode === 'ai' ? '生成 AI 预览' : '预览替换'}</button>
  </>;

  return <>
    <ContentToolAction tool="revision" disabled={!active(task) && (disabled || !available.length)} onClick={begin}
      title={active(task) ? '查看调整进度' : !available.length ? '请先生成或保存正文' : disabled ? '请先结束正文任务并保存编辑' : '全文 AI 调整与精确替换'}>
      {active(task) ? `调整中 ${task?.progress}%` : '全文调整'}
    </ContentToolAction>
    {children?.(begin, clearNotice)}
    <AppDialog open={open} title={draft?.review ? '章节重写预览' : '全文 AI 调整与批量修改'} onOpenChange={setOpen}
      preventClose={pending} cardClassName={draft?.review ? 'revision-dialog revision-chapter-dialog' : 'revision-dialog'}
      description={draft?.review && !running ? '请对照依据勾选需要的修改。只有确认应用后才会更新本节正文。'
        : draft && !running ? (draft.mode === 'ai' ? draft.instruction : `精确替换 · “${draft.find}” 改为 “${draft.replace}”`)
        : '仅处理已保存的正文和 Markdown 表格文字，保留目录、标题、配图、代码块和链接。'} actions={actions}>
      {!view ? <div className="revision-blank">读取正文中…</div> : running ? <section className="revision-progress">
        <TaskProgressSummary label={running.status === 'stopping' ? '正在停止' : '生成修改预览'} detail={running.logs.at(-1)} percent={running.progress} status="active" />
        <p>任务在后台运行。完成后回到「全文调整」逐项核对，正文暂不改动。</p>
      </section> : draft ? <>
        {view.stale ? <div role="alert" className="revision-notice">{draft.review
          ? '正文或核查依据已变化。请放弃旧预览，刷新综合质量报告后重新复核。'
          : '目录、标段或正文已变化。请返回设置重新预览，旧建议不会写入。'}</div> : <>
          {!draft.complete && <div className="revision-notice" role="alert">{view.task?.error || '任务已停止。'} 已完成 {draft.done} 批，正文未改动。</div>}
          <Review chapters={available} draft={draft} selected={selected} select={setSelected} />
        </>}
      </> : <div className="revision-columns">
        <section className="revision-sidebar">
          <header><b>调整范围</b><label><input type="checkbox" checked={allVisible} onChange={e => setScope(toggle(scope, filtered.map(c => c.id), e.target.checked))} />{query.trim() ? '全选结果' : '全文'}</label></header>
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索章节编号或标题" aria-label="搜索章节编号或标题" />
          <div className="revision-scroll">
            {filtered.map(c => <label key={c.id}><input type="checkbox" checked={scope.has(c.id)} onChange={e => setScope(toggle(scope, [c.id], e.target.checked))} />{label(c)}</label>)}
            {!filtered.length && <small>没有匹配的章节</small>}
          </div>
        </section>
        <section className="revision-form">
          <div className="revision-modes">
            <button type="button" aria-pressed={mode === 'ai'} onClick={() => setMode('ai')}>AI 调整</button>
            <button type="button" aria-pressed={mode === 'replace'} onClick={() => setMode('replace')}>精确替换</button>
          </div>
          {mode === 'ai' ? <>
            <label>调整要求<textarea value={instruction} onChange={e => setInstruction(e.target.value)} maxLength={2000} rows={6}
              placeholder="例如，将项目实施周期从 180 天改为 150 天，同步核对进度、人员安排、交付计划和相关承诺。" /></label>
            <small>使用已配置的文本模型分批提出修改。需人工判断的事项会单独列出。</small>
          </> : <>
            <label>查找文字<input type="text" value={find} onChange={e => setFind(e.target.value)} maxLength={500} /></label>
            <label>替换为<input type="text" value={replace} onChange={e => setReplace(e.target.value)} maxLength={4000} /></label>
            <small>按原文逐字匹配，区分大小写。可单独保留某次出现的原文，全程在本地完成。</small>
          </>}
          <div className="revision-notice">先预览，再勾选需要的修改。应用前自动保存项目快照。</div>
        </section>
      </div>}
    </AppDialog>
  </>;
}
