import {
  CheckCircledIcon, CheckIcon, ChevronRightIcon, CopyIcon, ExclamationTriangleIcon, FilePlusIcon, Pencil1Icon, QuestionMarkCircledIcon,
} from '@radix-ui/react-icons';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { MarkdownEditor, MarkdownPreview } from '../../../shared/ui';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { grantDocumentMarkdown, panelCopy, panelOrder, proposalModuleDefinitions } from '../grantPanels';
import GrantMaterials, { type MaterialView } from './GrantMaterials';
import type { GrantApplicationPanel, GrantApplicationPanelInput, GrantApplicationState, GrantProposalModuleKey } from '../types';

type Panel = GrantApplicationPanel;
type State = GrantApplicationState;
type Key = GrantProposalModuleKey;

interface BriefProps {
  state: State;
  panel: Panel;
  disabled: boolean;
  hasDraft: boolean;
  onChange: (patch: Partial<GrantApplicationPanelInput>) => void;
  onImport: () => Promise<boolean>;
  onDraft: () => void;
  onGenerate: () => void;
  status: ReactNode;
  tools: ReactNode;
}

export function GrantBrief({ state, panel, disabled, hasDraft, onChange, onImport, onDraft, onGenerate, status, tools }: BriefProps) {
  const [view, setView] = useState<MaterialView>();
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const input = state.inputs[panel];
  const copy = panelCopy[panel];
  const references = panelOrder.slice(0, panelOrder.indexOf(panel)).filter(previous => state.outputs[previous].trim());
  const hasMaterial = Boolean(input.materialText.trim());
  return <section className="ga-brief-scroll" aria-labelledby={id + '-title'}>
    <div className="ga-brief">
      <div className="ga-brief-head">
        <h2 id={id + '-title'}><label htmlFor={id}>{copy.question}</label></h2>
        {status}
      </div>
      <div className="ga-composer">
        <textarea className="ga-task grant-application-textarea" id={id} value={input.taskText} placeholder={copy.placeholder}
          disabled={disabled} onChange={event => onChange({ taskText: event.target.value })} />
        <div className="ga-line ga-attachments">
          <button type="button" className="ga-tool" disabled={disabled} onClick={async () => { if (await onImport()) setView('material'); }}>
            <FilePlusIcon aria-hidden />导入材料
          </button>
          <button ref={trigger} type="button" className="ga-tool ga-toggle" aria-haspopup="dialog" disabled={disabled}
            onClick={() => setView(hasMaterial ? 'material' : references[references.length - 1] || 'edit')}>
            参考材料<ChevronRightIcon aria-hidden />
          </button>
          <span className="ga-muted ga-auto">
            {hasMaterial && <>材料 <span className="yb-figure">{input.materialText.length.toLocaleString('zh-CN')}</span> 字</>}
            {hasMaterial && references.length > 0 && ' · '}
            {references.length > 0 && <>自动引用 <span className="yb-figure">{references.length}</span> 份成果</>}
          </span>
        </div>
      </div>
      <div className="ga-line ga-brief-actions">
        {tools}
        <div className="ga-line ga-auto">
          <button type="button" className="secondary-action ga-manual" disabled={disabled} onClick={onDraft}>
            <Pencil1Icon aria-hidden />{hasDraft ? '返回正文' : '手动撰写'}
          </button>
          <button type="button" className="primary-action ga-generate" disabled={disabled} onClick={onGenerate}>
            {hasDraft ? '重新生成' : copy.action}
          </button>
        </div>
      </div>
    </div>
    {view && <GrantMaterials status={status} view={view} references={references} state={state}
      value={input.materialText} hint={copy.material} disabled={disabled} onChange={materialText => onChange({ materialText })}
      onSelect={setView} onClose={() => setView(undefined)} onReturnFocus={() => trigger.current?.focus({ preventScroll: true })} />}
  </section>;
}

interface EditorProps {
  modules?: State['proposalModules'];
  title: string;
  value: string;
  placeholder?: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onCopy: () => void;
  tools?: ReactNode;
  children?: ReactNode;
}

export function GrantEditor({ title, value, modules, placeholder, disabled, onChange, onCopy, tools, children }: EditorProps) {
  const [mode, setMode] = useState<'preview' | 'edit'>(value.trim() ? 'preview' : 'edit');
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode === 'edit') body.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [mode]);
  return <section className="ga-document">
    <div className="ga-editor-bar">
      <h2>{title}</h2>
      {tools}
      <div className="ga-line ga-auto">
        <button type="button" className="ga-tool ga-copy" aria-label="复制正文" title="复制正文" disabled={!value.trim()} onClick={onCopy}>
          <CopyIcon aria-hidden />
        </button>
        <WorkspaceViewControl label="正文显示方式" value={mode} onChange={setMode} options={[
          { value: 'preview', label: '预览', disabled: !value.trim() },
          { value: 'edit', label: '编辑', disabled },
        ]} />
      </div>
    </div>
    {children}
    <div className="ga-editor-body" ref={body}>
      {mode === 'preview' && value.trim()
        ? <div className="ga-prose ga-reader" tabIndex={0} role="region" aria-label={title}><MarkdownPreview>{grantDocumentMarkdown(value, modules)}</MarkdownPreview></div>
        : <MarkdownEditor className="ga-editor" deferLayout value={value} ariaLabel={title} disabled={disabled}
          onChange={onChange} placeholder={placeholder || `在这里撰写或粘贴${title}，修改会自动保存。`} />}
    </div>
  </section>;
}

const chapterIcons = { unchecked: CheckIcon, pass: CheckCircledIcon, warning: QuestionMarkCircledIcon, risk: ExclamationTriangleIcon };

function chapterStatus(state: State, key: Key) {
  if (!state.proposalModules[key].trim()) return '待撰写';
  return { unchecked: '已撰写', pass: '已检查', warning: '待核验', risk: '有风险' }[state.proposalModuleQualityChecks[key].status];
}

export function ChapterList({ state, selected, disabled, onSelect }: {
  state: State; selected: Key; disabled: boolean; onSelect: (key: Key) => void;
}) {
  const count = proposalModuleDefinitions.filter(item => state.proposalModules[item.key].trim()).length;
  return <aside className="ga-chapters">
    <div className="ga-chapter-head">
      <span>章节</span><span className="yb-figure" data-tone={count === proposalModuleDefinitions.length ? 'success' : 'accent'}>
        {count} / {proposalModuleDefinitions.length}
      </span>
    </div>
    <nav aria-label="申报书章节">
      {proposalModuleDefinitions.map(({ key, label }, index) => {
        const written = Boolean(state.proposalModules[key].trim());
        const checked = state.proposalModuleQualityChecks[key].status;
        const description = `${label}，${chapterStatus(state, key)}`;
        const StatusIcon = chapterIcons[checked];
        return <button type="button" key={key} disabled={disabled} aria-current={selected === key ? 'true' : undefined}
          aria-label={description} title={description} onClick={() => onSelect(key)}>
          <span>{String(index + 1).padStart(2, '0')}</span>{label}
          {written && <StatusIcon className={'ga-auto is-' + checked} aria-hidden />}
        </button>;
      })}
    </nav>
    <select className="ga-switch" aria-label="选择章节" value={selected} disabled={disabled}
      onChange={event => onSelect(event.target.value as Key)}>
      {proposalModuleDefinitions.map(({ key, label }, index) =>
        <option value={key} key={key}>{index + 1}. {label} · {chapterStatus(state, key)}</option>)}
    </select>
  </aside>;
}
