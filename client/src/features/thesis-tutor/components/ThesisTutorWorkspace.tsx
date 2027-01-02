import { memo, useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRightIcon, CheckIcon, CopyIcon, FileTextIcon, Pencil1Icon, PlusIcon, ReaderIcon, DrawingPinIcon,
} from '@radix-ui/react-icons';
import { MarkdownEditor, MarkdownPreview } from '../../../shared/ui';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { getPaper, type SaveStatus } from '../hooks/useThesisTutorLifecycle';
import { evidencePanels } from '../hooks/useThesisTutorOperations';
import { getNextPanel, panelCopy } from '../model/thesisTutorPageModel';
import type { ThesisTutorEdit, ThesisTutorTask } from '../types';
import { useCopy, type ToolProps } from './ThesisTutorParts';

export type View = 'request' | 'preview' | 'edit' | 'split';
const views = [
  { value: 'preview', label: '预览' }, { value: 'edit', label: '编辑' }, { value: 'split', label: '对照' },
] as const;

export function Generating({ task }: { task: ThesisTutorTask }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  const start = Date.parse(task.started_at || '');
  return <span className="tt-row"><span className="tt-running" />{task.type === 'diagnosis' ? '正在制定写作计划' : task.message}
    {Number.isFinite(start) && <small><span className="yb-figure" data-tone="accent">{Math.max(0, Math.floor((now - start) / 1000))}</span> 秒</small>}
  </span>;
}

function SaveIndicator({ status, flush }: { status: SaveStatus; flush: () => Promise<boolean> }) {
  return status === 'failed'
    ? <button type="button" className="tt-btn tt-danger" onClick={() => void flush()}>保存失败，重试</button>
    : <small className="tt-saved" data-status={status}>{status === 'saved' && <CheckIcon />}{status === 'saved' ? '已保存' : status === 'saving' ? '保存中…' : '待保存'}</small>;
}

const Preview = memo(function Preview({ draft }: { draft: string }) {
  return <div className="tt-preview tt-prose" role="region" aria-label="工作稿预览" tabIndex={0}>
    {draft.trim() ? <MarkdownPreview>{unwrapMarkdownDocument(draft)}</MarkdownPreview>
      : <p className="tt-empty">在编辑区写下正文，这里会同步预览。</p>}
  </div>;
});

interface WorkspaceProps extends ToolProps {
  view: View;
  changeView: (view: View) => void;
  edit: (changes: Pick<ThesisTutorEdit, 'input' | 'draft'>) => void;
  generate: () => Promise<boolean>;
  status: SaveStatus;
  flush: () => Promise<boolean>;
  exportWord: () => void;
}

export function ThesisTutorWorkspace({ panel, state, view, changeView, edit, busy, status, flush, generate, open, go, exportWord }: WorkspaceProps) {
  const { draft, input, chapter } = getPaper(state, panel);
  const deferred = useDeferredValue(draft);
  const copy = useCopy();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const details = panelCopy[panel];
  const hasDraft = Boolean(draft.trim());
  const saving = <SaveIndicator status={status} flush={flush} />;
  const next = panel === 'diagnosis' && state.profile.title.trim() ? 'literature' : getNextPanel(panel);
  const chapterButton = <button type="button" className="tt-btn tt-chapter" disabled={busy} title={chapter?.title || '管理章节'}
    onClick={() => open({ kind: 'library', collection: 'chapters' })}><ReaderIcon /><span>{chapter?.title || '章节目录'}</span></button>;

  function contextButton(): ReactNode {
    switch (panel) {
      case 'diagnosis': return null;
      case 'topic': return <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'profile' })}>研究方向</button>;
      case 'literature': return <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'library', collection: 'references' })}>文献库</button>;
      case 'methodology': case 'data': case 'drafting': case 'format':
        return <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'preflight' })}>
          {panel === 'drafting' ? '成稿预检' : panel === 'format' ? '终稿检查' : '数据预检'}</button>;
      case 'charts': return <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'templates' })}>图表模板</button>;
      case 'writing': return chapterButton;
      case 'review': return <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'library', collection: 'feedbackItems' })}>导师反馈</button>;
    }
  }
  if (view === 'request') return <div className="tt-start">
    <section className="tt-compose" aria-label={details.label}>
      <div className="tt-prompt">
        <div className="tt-row tt-question">
          <h2><label htmlFor="tt-requirement">{details.question}</label></h2>
          {(input || hasDraft || status !== 'saved') && saving}
        </div>
        <p id="tt-request-guide">{panel === 'writing' && !chapter
          ? '写明章节名称和要点就能起草。想分章保存，可以先在「章节目录」里添加章节。'
          : details.guide}</p>
      </div>
      <div className="tt-box">
        <textarea id="tt-requirement" ref={inputRef} aria-label="写作要求" value={input} readOnly={busy}
          aria-describedby="tt-request-guide" placeholder={`例如，${details.example}`}
          maxLength={8000} onChange={event => edit({ input: event.target.value })}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing && !busy) {
              event.preventDefault();
              void generate();
            }
          }} />
        <div className="tt-row tt-input-tools">
          <button type="button" className="tt-btn" disabled={busy} onClick={() => open({ kind: 'materials' })}>
            {state.sourceText ? <><FileTextIcon />参考材料</> : <><PlusIcon />添加材料</>}
            {state.sourceText && <small><span className="yb-figure" data-tone="accent">{state.sourceText.length.toLocaleString()}</span> 字</small>}
          </button>
          {contextButton()}
          {input ? <small className="tt-end tt-count"><span className="yb-figure" data-tone={input.length >= 7200 ? 'warning' : 'neutral'}>{input.length.toLocaleString()}</span> / 8,000</small>
            : <button type="button" disabled={busy} className="tt-btn tt-end tt-example" onClick={() => {
              edit({ input: details.example });
              inputRef.current?.focus();
            }}>填入示例</button>}
        </div>
      </div>
      <div className="tt-row tt-actions">
        <button type="button" className="secondary-action" onClick={() => changeView(hasDraft ? 'preview' : 'edit')}>
          <Pencil1Icon />{hasDraft ? '返回工作稿' : '手动撰写'}</button>
        <button type="button" className="primary-action" title="Ctrl / ⌘ + Enter" disabled={busy} onClick={() => void generate()}>
          {state.task?.status === 'running' && state.task.type === panel ? '正在生成…' : hasDraft ? '重新生成' : details.action}
        </button>
      </div>
    </section>
  </div>;

  const toLibrary = panel === 'literature' ? 'references' : panel === 'review' ? 'feedbackItems' : panel === 'format' ? 'checkItems' : undefined;
  return <>
    <div className="tt-row tt-document-head">
      {panel === 'writing' ? chapterButton : <h2 className="tt-ellipsis" title={details.resultTitle}>{details.resultTitle}</h2>}
      <button type="button" className="tt-btn tt-accent" onClick={() => changeView('request')}>调整要求</button>
      <span className="tt-push" />
      <button type="button" className="tt-btn tt-icon" disabled={!hasDraft} aria-label="复制工作稿" title="复制工作稿"
        onClick={() => void copy(draft, '工作稿')}><CopyIcon /></button>
      <WorkspaceViewControl<View> label="工作稿视图" value={view} options={views} onChange={changeView} />
    </div>
    <div className={view === 'split' ? 'tt-document tt-split' : 'tt-document'}>
      {view !== 'preview' && <div className="tt-editor" key="editor">
        <MarkdownEditor deferLayout ariaLabel="论文工作稿" value={draft} disabled={busy}
          onChange={value => edit({ draft: value })} placeholder={`输入或粘贴${details.resultTitle}，修改会自动保存。`} />
      </div>}
      {view !== 'edit' && <Preview key="preview" draft={view === 'split' ? deferred : draft} />}
    </div>
    <div className="tt-row tt-document-foot">
      {saving}<small className="tt-push"><span className="yb-figure">{draft.length.toLocaleString()}</span> 字</small>
      {evidencePanels.has(panel) && <button type="button" className="tt-btn" disabled={busy || !hasDraft}
        onClick={() => open({ kind: 'evidence' })}>证据核对</button>}
      {panel === 'topic' && <button type="button" className="tt-btn" disabled={busy || !hasDraft || state.profileLocked}
        title={state.profileLocked ? '请先解锁论文档案' : '确认所选题目后保存到档案'} onClick={() => {
          const selection = window.getSelection()?.toString().trim();
          open({ kind: 'profile', title: selection?.slice(0, 300) || state.profile.title || draft.match(/^#+\s+(.+)$/m)?.[1]?.slice(0, 300) });
        }}><DrawingPinIcon />确定题目</button>}
      {toLibrary && <button type="button" className="tt-btn" disabled={busy || !hasDraft}
        onClick={() => open({ kind: 'library', collection: toLibrary, seed: draft })}>
        {toLibrary === 'references' ? '存为文献' : toLibrary === 'feedbackItems' ? '转为反馈' : '加入检查项'}</button>}
      {next ? <button type="button" className="primary-action" disabled={!hasDraft} onClick={() => go(next)}>
        <span>下一步</span>{panelCopy[next].label}<ArrowRightIcon /></button>
        : <button type="button" disabled={busy || !hasDraft} className="primary-action" onClick={exportWord}>导出工作稿</button>}
    </div>
  </>;
}
