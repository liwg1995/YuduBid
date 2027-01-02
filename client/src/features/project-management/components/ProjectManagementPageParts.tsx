import { useEffect, useRef, useState } from 'react';
import {
  ArrowRightIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, Pencil1Icon, PlusIcon, ReaderIcon,
} from '@radix-ui/react-icons';
import { AppDialog, MarkdownEditor } from '../../../shared/ui';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { moduleDocumentTitles, modules, stages, type ProjectManagementModule } from '../model/projectManagementPageModel';
import type { ProjectDraft, ProjectManagementState, ProjectModuleId } from '../types';
import type { SaveStatus } from '../hooks/useProjectManagementWorkspaceState';
import { ProjectMenu } from './ProjectManagementShell';
import ProjectDocument from './ProjectDocument';

export type StageView = 'input' | 'preview' | 'edit';

interface NavigationProps {
  active: ProjectManagementModule;
  completed: Set<ProjectModuleId>;
  onSelect: (id: ProjectModuleId) => void;
}

export function StageNavigation({ active, completed, onSelect }: NavigationProps) {
  const total = <span className="yb-figure" data-tone={completed.size === modules.length ? 'success' : 'accent'}
    aria-label={`已有 ${completed.size} 份成果，共 ${modules.length} 个阶段`}>{completed.size} / {modules.length}</span>;
  const order = (id: ProjectModuleId, index: number) => {
    const done = completed.has(id);
    return <span className="yb-step-number" data-state={active.id === id ? 'current' : done ? 'done' : undefined}>
      {done ? <CheckIcon aria-label="已有成果" /> : String(index + 1).padStart(2, '0')}
    </span>;
  };
  return <>
    <nav className="pm-rail" aria-label="项目管理阶段">
      <div className="pm-rail-head">项目阶段{total}</div>
      {modules.map(({ id, label }, index) =>
        <button type="button" key={id} className={active.id === id ? 'is-active' : ''} onClick={() => onSelect(id)}
          aria-current={active.id === id ? 'step' : undefined}>
          {order(id, index)}{label}
        </button>)}
    </nav>
    <div className="pm-stage-switch">
      <ProjectMenu label="选择项目阶段" trigger={<>{active.label}<ChevronDownIcon /></>}
        actions={modules.map(({ id, label }, i) => ({
          label, run: () => onSelect(id), icon: order(id, i),
        }))} />
      <span>已有成果 {total}</span>
    </div>
  </>;
}

export function StageGuide({ stage, onClose }: { stage: ProjectManagementModule; onClose: () => void }) {
  const details = [
    ['交付物', stage.deliverables], ['适用场景', stage.scenarios], ['参考方法', stage.methods], ['推荐图表', stage.diagrams],
  ] as const;
  return <AppDialog open title={`${stage.label} · 阶段说明`} cardClassName="pm-dialog pm-guide-dialog"
    description={stage.description} onOpenChange={open => { if (!open) onClose(); }}
    actions={<button type="button" className="primary-action" onClick={onClose}>知道了</button>}>
    <div className="pm-guide">
      <dl>{details.map(([label, items]) =>
        <div key={label}><dt>{label}</dt><dd>{items.join('、')}</dd></div>)}</dl>
      <h3>撰写示例</h3><p>{stage.promptHint}</p>
      <h3>怎样使用各阶段的成果？</h3>
      <p>可直接选择需要的阶段，先填关键事实，也可以手动撰写。生成时会参考项目档案及相关阶段的已有成果。导出 Word 时，文中的流程图会转成图片。</p>
    </div>
  </AppDialog>;
}

function InputCount({ length }: { length: number }) {
  return <small className="pm-input-count">
    <span className="yb-figure" data-tone={length >= 20000 ? 'warning' : 'neutral'}>{length.toLocaleString()}</span> / 20,000
  </small>;
}

function ExtraFields({ stage, input, onApply, onClose }: {
  stage: ProjectManagementModule; input: Record<string, string>;
  onApply: (value: Record<string, string>) => void; onClose: () => void;
}) {
  const config = stages[stage.id];
  const fields = config.fields.filter(field => field.key !== config.mainField);
  const [selected, setSelected] = useState(() => fields.find(field => input[field.key]?.trim()) || fields[0]);
  const [draft, setDraft] = useState(input);
  const value = draft[selected.key] || '';
  return <AppDialog open title="补充信息" cardClassName="pm-dialog pm-extra-dialog"
    description={`${stage.label} · 只填写与本次工作相关的内容`}
    onOpenChange={open => { if (!open) onClose(); }} actions={<>
      <button type="button" className="secondary-action" onClick={onClose}>取消</button>
      <button type="button" className="primary-action" onClick={() => { onApply(draft); onClose(); }}>完成</button>
    </>}>
    <div className="pm-extra">
      <div className="pm-extra-list" role="group" aria-label="可选信息">
        {fields.map(field => <button type="button" key={field.key} aria-pressed={selected.key === field.key}
          onClick={() => setSelected(field)}>{field.label}{draft[field.key]?.trim() && <CheckIcon aria-label="已填写" />}</button>)}
      </div>
      <label className="pm-field">
        <span>{selected.label}</span>
        <textarea key={selected.key} value={value} autoFocus onChange={event => setDraft({ ...draft, [selected.key]: event.target.value })}
          maxLength={20000} placeholder={selected.placeholder} />
        <InputCount length={value.length} />
      </label>
    </div>
  </AppDialog>;
}

interface StageProps {
  stage: ProjectManagementModule;
  state: ProjectManagementState;
  view?: StageView;
  status: SaveStatus;
  disabled: boolean;
  generating: boolean;
  onChange: (changes: ProjectDraft) => void;
  onRetry: () => void;
  onGenerate: () => void;
  onView: (view: StageView) => void;
  onSelect: (stage: ProjectModuleId) => void;
}

export function ProjectStage({ stage, state, view, status, disabled, generating, onChange, onRetry, onGenerate, onView, onSelect }: StageProps) {
  const [extra, setExtra] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (view === 'input' || view === 'edit') {
      const frame = requestAnimationFrame(() => panel.current?.querySelector('textarea')?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
  }, [view]);
  const { id } = stage;
  const config = stages[id];
  const title = moduleDocumentTitles[id];
  const result = state[`${id}Result`];
  const hasResult = Boolean(result.trim());
  const mode = view || (hasResult ? 'preview' : 'input');
  const input: Record<string, string> = { ...state[`${id}Input`] };
  const text = input[config.mainField] || '';
  const populated = config.fields.filter(field => field.key !== config.mainField && input[field.key]?.trim()).length;
  const next = modules[modules.indexOf(stage) + 1];
  const saved = status === 'failed'
    ? <button type="button" className="pm-tool pm-warning" onClick={onRetry}>保存失败，重试</button>
    : <span className="pm-save" data-status={status} role="status">{status === 'saved' ? <><CheckIcon />已保存</> : '保存中…'}</span>;

  if (mode === 'input') return <div className="pm-composer-scroll" ref={panel}>
    <div className="pm-composer">
      <div className="pm-question">
        <h2><label htmlFor={`pm-input-${id}`}>{config.question}</label></h2>{saved}
      </div>
      <div className="pm-entry">
        <textarea id={`pm-input-${id}`} value={text} maxLength={20000} placeholder={config.example} disabled={disabled}
          onChange={event => onChange({ [`${id}Input`]: { ...input, [config.mainField]: event.target.value } })}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat) {
              event.preventDefault();
              onGenerate();
            }
          }} />
        <div className="pm-entry-tools">
          <button type="button" className="pm-tool" onClick={() => setExtra(true)} disabled={disabled} aria-haspopup="dialog">
            {populated ? <ReaderIcon /> : <PlusIcon />}补充信息{populated > 0 && <span className="yb-figure" data-tone="accent">{populated}</span>}
          </button>
          {text.length > 0 && <InputCount length={text.length} />}
        </div>
      </div>
      <div className="pm-actions pm-compose-actions">
        <button type="button" className="secondary-action" disabled={disabled && !hasResult}
          onClick={() => onView(hasResult ? 'preview' : 'edit')}>
          {hasResult ? <><ReaderIcon />返回成果</> : <><Pencil1Icon />手动撰写</>}
        </button>
        <button type="button" className="primary-action" disabled={disabled} onClick={onGenerate}>
          {generating ? '生成中…' : hasResult ? '重新生成' : config.generate}
        </button>
      </div>
    </div>
    {extra && <ExtraFields stage={stage} input={input} onClose={() => setExtra(false)}
      onApply={value => {
        if (config.fields.some(field => input[field.key] !== value[field.key])) onChange({ [`${id}Input`]: value });
      }} />}
  </div>;

  return <div className="pm-result" ref={panel}>
    <header className="pm-result-head">
      <h2 title={title}>{title}</h2>
      <button type="button" className="pm-tool pm-link" disabled={disabled} onClick={() => onView('input')}>调整材料</button>
      <WorkspaceViewControl label="成果视图" value={mode} options={[
        { value: 'preview', label: '预览', disabled: !hasResult }, { value: 'edit', label: '编辑', disabled },
      ]} onChange={onView} />
    </header>
    {mode === 'preview' && hasResult ? <ProjectDocument text={result} title={title} />
      : <MarkdownEditor className="pm-editor" deferLayout ariaLabel={title} disabled={disabled} value={result}
          onChange={value => onChange({ [`${id}Result`]: value })} placeholder={`在这里撰写或粘贴${title}，修改会自动保存。`} />}
    <footer className="pm-result-footer">
      {saved}<span><span className="yb-figure">{result.length.toLocaleString()}</span> 字</span>
      {next && <button type="button" className="pm-tool pm-link" onClick={() => onSelect(next.id)}>
        下一阶段<ChevronRightIcon />{next.label}
      </button>}
      {!next && <button type="button" className="pm-tool pm-link" onClick={() => onSelect(modules[0].id)}>回到第一阶段<ArrowRightIcon /></button>}
    </footer>
  </div>;
}
