import { ArrowDownIcon, ArrowUpIcon, DragHandleDots2Icon, PlusIcon, ResetIcon, ReloadIcon } from '@radix-ui/react-icons';
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import type { FactoryStage, FactoryTemplate, FactoryTemplateFields } from '../../shared/types/factory';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import WorkspaceFormSection from '../../shared/ui/WorkspaceFormSection';
import { createId } from '../../shared/utils/ids';
import FactoryStageCanvas from './FactoryStageCanvas';
import FactoryConditionEditor from './FactoryConditionEditor';
import { parallelGroupEnd, parallelGroupStart } from './factoryParallelStages';
import { validateFactoryTemplate, factoryTemplateChanges, type FactoryTemplateDraft as Draft, type FactoryTemplateIssue as FieldIssue } from './factoryTemplateValidation';
import { connectFactoryStages } from './factoryStageConnections';
import { useFactoryDraftPersistence, type FactoryDraftStorage } from './useFactoryDraftPersistence';
import { useFactoryDraftHistory } from './useFactoryDraftHistory';
import { planFactoryStageRemoval } from './factoryStageRemoval';
import { moveFactoryStages } from './factoryStageOrder';

export interface FactoryTemplateEditing {
  source: FactoryTemplate;
  mode: 'copy' | 'publish';
  latest: number;
  savedDraft?: Draft;
}

interface StageDrag {
  index: number;
  boundary?: number;
  error?: string;
}

const settingsPanel = 'settings';

function initialDraft({ source, mode }: FactoryTemplateEditing): Draft {
  return {
    name: mode === 'copy' ? source.name.slice(0, 77) + ' 副本' : source.name,
    description: source.description || '',
    instructions: source.instructions,
    steps: source.stages.map((step) => ({ ...step })),
  };
}

export default function FactoryTemplateEditor({ editing, onSave, onCancel, draftStorage }: {
  editing: FactoryTemplateEditing;
  onSave: (input: FactoryTemplateFields) => Promise<void>;
  onCancel: () => void;
  draftStorage?: FactoryDraftStorage;
}) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [initial] = useState(() => initialDraft(editing));
  const [panel, setPanel] = useState(settingsPanel);
  const { draft, setDraft, undo, redo, canUndo, canRedo, restoredSelection } = useFactoryDraftHistory(editing.savedDraft || initial, panel);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [editorView, setEditorView] = useState('canvas');
  const [fieldIssue, setFieldIssue] = useState<FieldIssue>();
  const [checked, setChecked] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<StageDrag>();
  const [orderNotice, setOrderNotice] = useState<{ text: string; error?: boolean }>();
  const submitting = useRef(false);
  const deleting = useRef(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const nextFocus = useRef<'name' | 'navigation' | undefined>(undefined);
  const { source, mode, latest } = editing;

  const issues = checked ? validateFactoryTemplate(draft, source.stages) : [];
  const changes = factoryTemplateChanges(initial, draft);
  const persistence = useFactoryDraftPersistence(draft, draftStorage);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const stepIndex = draft.steps.findIndex((step) => step.id === panel);
  const active = draft.steps[stepIndex];
  const previous = draft.steps[stepIndex - 1];
  const groupStart = parallelGroupStart(draft.steps, stepIndex);
  const groupEnd = parallelGroupEnd(draft.steps, stepIndex);
  const draggingStart = drag ? parallelGroupStart(draft.steps, drag.index) : -1;
  const draggingEnd = drag ? parallelGroupEnd(draft.steps, drag.index) : -1;
  const returnTarget = draft.steps.find((stage) => stage.id === active?.returnTargets?.[0]);
  const conditionSources = active?.optional ? draft.steps.slice(0, groupStart).filter((step) => !step.review) : [];

  async function resolveDraft(kind: 'recover' | 'fork') {
    if (!draftStorage || busy) return;
    setBusy(true);
    try {
      if (kind === 'recover') {
        if (!await confirm({ title: '加载本机草稿？', description: '当前窗口尚未保存的修改会被替换。如需保留，请先另存副本草稿。', confirmLabel: '加载本机草稿' })) return;
        await draftStorage.recover();
      } else await draftStorage.fork(draft);
    } catch (error) { showToast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  }

  const canLeave = useCallback(async () => {
    if (submitting.current || deleting.current) return false;
    if (draftStorage) {
      try { await persistence.flush(); return true; }
      catch { return confirm({ title: '草稿保存失败', description: '离开会丢失尚未保存的修改。', confirmLabel: '仍然离开' }); }
    }
    return !dirty || confirm({
      title: '模板尚未发布',
      description: '离开会丢弃这次编辑的草稿。',
      confirmLabel: '放弃修改并离开',
    });
  }, [confirm, dirty, draftStorage, persistence.flush]);

  useEffect(() => registerNavigationBlocker(canLeave), [canLeave]);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const list = navigation.current;
    if (!list) return;
    const revealActiveStep = () => {
      const current = list.querySelector('.factory-template-step-link[aria-current]')?.getBoundingClientRect();
      if (!current) return;
      const bounds = list.getBoundingClientRect();
      if (current.top < bounds.top) list.scrollTop += current.top - bounds.top - 8;
      else if (current.bottom > bounds.bottom) list.scrollTop += current.bottom - bounds.bottom + 8;
    };
    revealActiveStep();
    const observer = new ResizeObserver(revealActiveStep);
    observer.observe(list);
    return () => observer.disconnect();
  }, [panel, stepIndex]);
  useEffect(() => {
    if (inspector.current) inspector.current.scrollTop = 0;
    if (nextFocus.current) {
      const selector = nextFocus.current === 'name' ? '[name="step-name"]' : '.factory-template-step-link[aria-current]';
      form.current?.querySelector<HTMLElement>(selector)?.focus();
      nextFocus.current = undefined;
    }
  }, [panel]);
  useEffect(() => {
    if (fieldIssue?.panel === panel) (form.current?.querySelector<HTMLElement>('[name="' + fieldIssue.field + '"]') || inspector.current)?.focus();
  }, [fieldIssue, panel]);

  function restoreHistory(direction: 'undo' | 'redo') {
    if (busy || submitting.current || deleting.current) return;
    if (direction === 'undo') undo();
    else redo();
    setHistoryRevision((value) => value + 1);
    setDrag(undefined);
    setFieldIssue(undefined);
    setSaveError('');
    setOrderNotice({ text: direction === 'undo' ? '已撤销上一步修改。' : '已重做修改。' });
  }

  useEffect(() => {
    if (restoredSelection) {
      setPanel(draft.steps.some((step) => step.id === restoredSelection) ? restoredSelection : settingsPanel);
    }
  }, [restoredSelection, draft]);

  function changeTemplate(key: 'name' | 'description' | 'instructions', value: string) {
    setDraft((current) => ({ ...current, [key]: value }), 'template:' + key);
    if (key === 'name') setFieldIssue((issue) => issue?.field === 'template-name' ? undefined : issue);
  }

  function changeStep(change: Partial<Pick<FactoryStage, 'label' | 'instruction' | 'criteria' | 'condition' | 'parallelWith'>>) {
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step) => step.id === panel ? { ...step, ...change } : step),
    }), 'condition' in change || 'parallelWith' in change ? undefined : panel + ':' + Object.keys(change).join(','));
    setFieldIssue((issue) => issue?.panel === panel
      && (('label' in change && issue.field === 'step-name')
        || ('instruction' in change && issue.field === 'step-text')
        || ('condition' in change && issue.field.startsWith('condition-'))
        || 'parallelWith' in change) ? undefined : issue);
  }

  function addStep() {
    setOrderNotice(undefined);
    const id = createId('optional');
    setDraft((current) => {
      const final = current.steps.length - 1;
      const selected = current.steps.findIndex((step) => step.id === panel);
      const index = selected < 0 ? final : Math.min(final, parallelGroupEnd(current.steps, selected));
      const step: FactoryStage = { id, label: '可选步骤', instruction: '', optional: true };
      return { ...current, steps: [...current.steps.slice(0, index), step, ...current.steps.slice(index)] };
    });
    nextFocus.current = 'name';
    setPanel(id);
    setEditorView('properties');
  }

  function reorder(index: number, boundary: number) {
    const result = moveFactoryStages(draft.steps, index, boundary);
    if (!result) return;
    if ('error' in result) {
      setOrderNotice({ text: result.error, error: true });
      return;
    }
    setDraft({ ...draft, steps: result.steps });
    setPanel(draft.steps[index].id);
    setOrderNotice({ text: result.announcement });
    setSaveError('');
  }

  function connectStages(sourceId: string, targetId: string, relation: 'after' | 'parallel') {
    const result = connectFactoryStages(draft.steps, sourceId, targetId, relation);
    if ('error' in result) { setOrderNotice({ text: result.error, error: true }); return; }
    setDraft({ ...draft, steps: result.steps });
    setPanel(targetId);
    setOrderNotice({ text: result.announcement });
    setSaveError('');
  }

  function moveStep(direction: -1 | 1) {
    if (!active?.optional) return;
    const boundary = direction === -1
      ? parallelGroupStart(draft.steps, groupStart - 1)
      : parallelGroupEnd(draft.steps, groupEnd);
    reorder(stepIndex, boundary);
  }

  function startDrag(event: DragEvent<HTMLElement>, index: number) {
    if (busy) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draft.steps[index].label);
    setOrderNotice(undefined);
    setDrag({ index });
  }

  function dragBoundary(event: DragEvent<HTMLLIElement>, index: number) {
    const list = event.currentTarget.parentElement;
    const first = parallelGroupStart(draft.steps, index);
    const last = parallelGroupEnd(draft.steps, index);
    const top = list?.children[first].getBoundingClientRect().top ?? 0;
    const bottom = list?.children[last - 1].getBoundingClientRect().bottom ?? 0;
    return event.clientY < (top + bottom) / 2 ? first : last;
  }

  function dragOver(event: DragEvent<HTMLLIElement>, index: number) {
    if (!drag || busy) return;
    event.preventDefault();
    const boundary = dragBoundary(event, index);
    const result = moveFactoryStages(draft.steps, drag.index, boundary);
    event.dataTransfer.dropEffect = result && !('error' in result) ? 'move' : 'none';
    const error = result && 'error' in result ? result.error : undefined;
    const nextBoundary = result ? boundary : undefined;
    if (nextBoundary !== drag.boundary || error !== drag.error) setDrag({ index: drag.index, boundary: nextBoundary, error });
  }

  function dropStep(event: DragEvent<HTMLLIElement>, index: number) {
    if (!drag || busy) return;
    event.preventDefault();
    reorder(drag.index, dragBoundary(event, index));
    setDrag(undefined);
  }

  async function removeStep() {
    if (!active?.optional || busy || deleting.current) return;
    const plan = planFactoryStageRemoval(draft.steps, active.id);
    if (!plan) return;
    if (plan.conditionChanges.length) {
      deleting.current = true;
      setConfirmingRemoval(true);
      const effects = plan.conditionChanges.map((change) => change.remainingRules
        ? '「' + change.label + '」移除 ' + change.removedRules + ' 条引用条件，保留 ' + change.remainingRules + ' 条，继续按原组合方式判定。'
        : '「' + change.label + '」的条件将全部移除，改为始终执行。');
      let accepted;
      try {
        accepted = await confirm({
          title: '删除被引用的步骤',
          description: '删除「' + active.label + '」会同时调整以下执行条件。' + effects.join('') + '并行组将自动重连。可以撤销恢复。',
          confirmLabel: '删除并调整条件',
          danger: true,
        });
      } finally {
        deleting.current = false;
        setConfirmingRemoval(false);
      }
      if (!accepted) return;
    }
    setOrderNotice({ text: '已删除「' + active.label + '」，相关连接已更新，可以撤销恢复。' });
    nextFocus.current = 'navigation';
    setPanel(draft.steps[stepIndex + 1]?.id || draft.steps[stepIndex - 1]?.id || settingsPanel);
    setFieldIssue(undefined);
    setSaveError('');
    setDraft({ ...draft, steps: plan.steps });
    setHistoryRevision((value) => value + 1);
  }

  function locateIssue(issue: FieldIssue) {
    setPanel(issue.panel);
    setEditorView('properties');
    setFieldIssue({ ...issue });
  }

  function checkDraft() {
    setChecked(true);
    const found = validateFactoryTemplate(draft, source.stages);
    if (found.length) locateIssue(found[0]);
    else setOrderNotice({ text: '流程校验通过，可以发布。' });
    return found;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || deleting.current) return;
    setOrderNotice(undefined);
    if (checkDraft().length) return;
    setFieldIssue(undefined);
    setSaveError('');
    submitting.current = true;
    setBusy(true);
    try {
      const draftRevision = await persistence.flush();
      await onSave({
        draftRevision,
        name: draft.name,
        description: draft.description,
        instructions: draft.instructions,
        stages: draft.steps.map((step) => ({
          id: step.id,
          label: step.optional ? step.label : undefined,
          text: (step.review ? step.criteria : step.instruction) || '',
          condition: step.optional ? step.condition || null : undefined,
          parallelWith: step.optional ? step.parallelWith || null : undefined,
        })),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);
      setSaveError(message);
      showToast(message, 'error');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function issueFor(field: string) {
    const issue = issues.find((item) => item.panel === panel && item.field === field);
    return issue?.message;
  }

  return (
    <form ref={form} className="factory-panel factory-template-editor" onSubmit={submit} noValidate onKeyDown={(event) => {
      const target = event.target;
      if (event.nativeEvent.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)
        || (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      const key = event.key.toLowerCase();
      const backward = key === 'z' && !event.shiftKey;
      const forward = (key === 'z' && event.shiftKey) || key === 'y';
      if (!backward && !forward) return;
      event.preventDefault();
      if ((backward && canUndo) || (forward && canRedo)) restoreHistory(backward ? 'undo' : 'redo');
    }}>
      <fieldset className="factory-editor-fields" disabled={confirmingRemoval}>
      <header className="factory-template-editor-header">
        <div>
          <h2 ref={heading} tabIndex={-1}>{mode === 'copy' ? '复制流程模板' : '编辑流程模板'}</h2>
          <p>{source.name} · 基于 v{source.version}</p>
        </div>
        <div className="factory-actions">
          <button type="button" disabled={busy} onClick={checkDraft}>检查流程</button>
          <button type="button" disabled={busy || !canUndo} className="factory-step-action" title="撤销（Ctrl / ⌘ Z）" onClick={() => restoreHistory('undo')}><ResetIcon aria-hidden="true" />撤销</button>
          <button type="button" disabled={busy || !canRedo} className="factory-step-action" title="重做（Ctrl / ⌘ Shift Z）" onClick={() => restoreHistory('redo')}><ReloadIcon aria-hidden="true" />重做</button>
          <button type="button" disabled={busy} className="factory-step-action" onClick={addStep}><PlusIcon aria-hidden="true" />添加步骤</button>
        </div>
      </header>

      <div className="factory-designer-view-switch" role="group" aria-label="设计器视图">
        <button type="button" aria-pressed={editorView === 'canvas'} onClick={() => setEditorView('canvas')}>流程画布</button>
        <button type="button" aria-pressed={editorView === 'properties'} onClick={() => setEditorView('properties')}>节点属性</button>
      </div>
      <div className="factory-template-editor-body" data-editor-view={editorView}>
        <nav className="factory-template-step-nav" ref={navigation} aria-label="模板编辑导航">
          <button type="button" className="factory-template-step-link" aria-current={panel === settingsPanel ? 'true' : undefined}
            disabled={busy} onClick={() => { setPanel(settingsPanel); setEditorView('properties'); }}>
            <strong>模板设置</strong>
          </button>
          <ol aria-label="流程执行顺序" onDragLeave={(event) => {
            if (drag && (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))) {
              setDrag({ index: drag.index });
            }
          }}>
            {draft.steps.map((step, index) => (
              <li key={step.id} className="factory-template-step-row"
                data-dragging={index >= draggingStart && index < draggingEnd ? 'true' : undefined}
                data-drop={drag?.boundary === index ? 'before' : drag?.boundary === index + 1 && index === draft.steps.length - 1 ? 'after' : undefined}
                data-drop-error={Boolean(drag?.error) || undefined}
                onDragOver={(event) => dragOver(event, index)} onDrop={(event) => dropStep(event, index)}>
                {step.optional && (
                  <span className="factory-template-step-grip" draggable={!busy}
                    title={step.parallelWith || draft.steps[index + 1]?.parallelWith === step.id ? '拖动并行组' : '拖动步骤'}
                    aria-hidden="true" onDragStart={(event) => startDrag(event, index)} onDragEnd={() => setDrag(undefined)}>
                    <DragHandleDots2Icon />
                  </span>
                )}
                <button type="button" className="factory-template-step-link" aria-current={panel === step.id ? 'step' : undefined}
                  disabled={busy} onClick={() => { setPanel(step.id); setEditorView('properties'); }}>
                  <span className="factory-template-step-order" aria-hidden="true">{index + 1}</span>
                  <strong>{step.label.trim() || '未命名步骤'}</strong>
                  {issues.some((issue) => issue.panel === step.id) && <small className="factory-error" aria-label="此节点有待修正问题">待修正</small>}
                  {(step.review || step.optional) && (
                    <small className="factory-template-step-kind">{step.review ? '人工确认' : step.parallelWith ? '并行' : step.condition ? '有条件' : '可选'}</small>
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <FactoryStageCanvas invalidStageIds={issues.map((issue) => issue.panel)} resetKey={historyRevision} disabled={busy} onMove={reorder} onConnect={connectStages} stages={draft.steps} selectedId={active?.id} onSelect={(id) => { setPanel(id); setEditorView('properties'); }} returnPath={active && returnTarget ? { from: active, to: returnTarget } : undefined} />
        <div className="factory-template-inspector" ref={inspector} tabIndex={-1}>
          {active ? (
            <>
              <div className="factory-template-inspector-tools">
                <p>{active.review ? '人工确认' : active.optional ? '可选步骤 · 模型处理' : '关键步骤 · 模型处理'}</p>
                {active.optional && (
                  <div className="factory-actions">
                    <button type="button" className="factory-step-action" disabled={busy || groupStart === 0} onClick={() => moveStep(-1)}>
                      <ArrowUpIcon aria-hidden="true" />{groupEnd - groupStart > 1 ? '上移并行组' : '上移'}
                    </button>
                    <button type="button" className="factory-step-action" disabled={busy || groupEnd >= draft.steps.length - 1} onClick={() => moveStep(1)}>
                      <ArrowDownIcon aria-hidden="true" />{groupEnd - groupStart > 1 ? '下移并行组' : '下移'}
                    </button>
                    <button type="button" disabled={busy} onClick={removeStep}>移除步骤</button>
                  </div>
                )}
              </div>
              {active.review && <p className="factory-field-hint">允许退回至 {active.returnTargets?.map((id) => draft.steps.find((step) => step.id === id)?.label || id).join('、') || '无退回步骤'}</p>}
              <WorkspaceFormSection title={active.label.trim() || '未命名步骤'} disabled={busy}>
                {active.optional && (
                  <label className="is-wide">步骤名称
                    <input name="step-name" value={active.label} maxLength={40}
                      aria-invalid={Boolean(issueFor('step-name'))} aria-describedby={issueFor('step-name') ? 'factory-step-name-error' : undefined}
                      onChange={(event) => changeStep({ label: event.target.value })} />
                    {issueFor('step-name') && <small className="factory-error" id="factory-step-name-error">{issueFor('step-name')}</small>}
                  </label>
                )}
                {active.optional && (previous?.optional || active.parallelWith) && (
                  <div className="is-wide factory-parallel-field">
                    <label>
                      <input type="checkbox" name="step-parallel" checked={Boolean(active.parallelWith)}
                        aria-invalid={Boolean(issueFor('step-parallel'))}
                        aria-describedby="factory-parallel-help"
                        onChange={(event) => changeStep({ parallelWith: event.target.checked ? previous?.id : undefined })} />
                      与上一个步骤并行
                    </label>
                    <p id="factory-parallel-help" className={issueFor('step-parallel') ? 'factory-error' : 'factory-field-hint'}>
                      {issueFor('step-parallel') || '同组分支使用组开始前的产物，全部处理完再继续。'}
                    </p>
                  </div>
                )}
                <label className="is-wide">{active.review ? '人工审核要求' : '步骤说明'}
                  <textarea name="step-text" maxLength={4000} rows={7}
                    value={(active.review ? active.criteria : active.instruction) || ''}
                    aria-invalid={Boolean(issueFor('step-text'))} aria-describedby={issueFor('step-text') ? 'factory-step-text-error' : undefined}
                    placeholder={active.review ? '填写审核时需要核对的条件' : '填写本步骤的处理要求和预期产物'}
                    onChange={(event) => changeStep(active.review ? { criteria: event.target.value } : { instruction: event.target.value })} />
                  {issueFor('step-text') && <small className="factory-error" id="factory-step-text-error">{issueFor('step-text')}</small>}
                </label>
              </WorkspaceFormSection>
              {active.optional && (
                <FactoryConditionEditor key={active.id} condition={active.condition} sources={conditionSources} busy={busy}
                  issueFor={issueFor} onChange={(condition) => changeStep({ condition })} />
              )}
            </>
          ) : (
            <WorkspaceFormSection title="模板设置" disabled={busy}>
              <label className="is-wide">模板名称
                <input name="template-name" maxLength={80} value={draft.name} aria-invalid={Boolean(issueFor('template-name'))}
                  aria-describedby={issueFor('template-name') ? 'factory-template-name-error' : undefined}
                  onChange={(event) => changeTemplate('name', event.target.value)} />
                {issueFor('template-name') && <small className="factory-error" id="factory-template-name-error">{issueFor('template-name')}</small>}
              </label>
              <label className="is-wide">模板简介
                <textarea name="description" maxLength={400} rows={2} value={draft.description}
                  onChange={(event) => changeTemplate('description', event.target.value)} />
              </label>
              <label className="is-wide">通用交付要求
                <textarea name="instructions" maxLength={4000} rows={4} value={draft.instructions}
                  placeholder="填写对各步骤适用的输出格式和术语规范"
                  onChange={(event) => changeTemplate('instructions', event.target.value)} />
              </label>
            </WorkspaceFormSection>
          )}
        </div>
      </div>

      <footer className="factory-template-editor-footer">
        {checked && <details className="factory-validation-results" open={issues.length > 0}>
          <summary>{issues.length ? '有 ' + issues.length + ' 项问题需要修正' : '流程校验通过'}</summary>
          {issues.length > 0 && <ul>{issues.map((issue, index) => <li key={issue.panel + ':' + issue.field + ':' + index}>
            <button type="button" disabled={busy} onClick={() => locateIssue(issue)}>
              <strong>{issue.panel === settingsPanel ? '模板设置' : draft.steps.find((step) => step.id === issue.panel)?.label || '未命名步骤'}</strong>
              <span>{issue.message}</span>
            </button>
          </li>)}</ul>}
        </details>}
        {dirty && <details className="factory-change-summary"><summary>本次发布改动</summary>
          <ul>
            {changes.settingsChanged && <li>更新模板名称、简介或通用要求。</li>}
            {changes.added.length > 0 && <li>新增步骤 · {changes.added.map((step) => step.label || '未命名步骤').join('、')}</li>}
            {changes.removed.length > 0 && <li>移除步骤 · {changes.removed.map((step) => step.label).join('、')}</li>}
            {changes.modified.length > 0 && <li>修改属性、条件或连接 · {changes.modified.map((step) => step.label).join('、')}</li>}
            {changes.orderChanged && <li>调整步骤执行顺序。</li>}
          </ul>
        </details>}

        {draftStorage && <div className="factory-draft-status">
          <small role="status">{{ idle: '修改后自动保存到本机', pending: '有修改待保存', saving: '正在保存草稿…', saved: '草稿已保存到本机', error: '草稿保存失败' }[persistence.status]}</small>
          {persistence.error && <div className="factory-draft-recovery">
            <p role="alert" className="factory-error">{persistence.error}</p>
            <p className="factory-field-hint">当前修改仍保留在窗口中。可重试保存，或另存副本后继续编辑。</p>
            <div className="factory-actions"><button type="button" disabled={busy} onClick={() => void resolveDraft('fork')}>另存副本草稿</button><button type="button" disabled={busy} onClick={() => void resolveDraft('recover')}>加载本机草稿</button></div>
          </div>}
          <button type="button" disabled={busy || persistence.status === 'saving'} onClick={() => void persistence.flush(true).catch(() => undefined)}>保存草稿</button>
        </div>}
        {saveError && <p role="alert" className="factory-error">{saveError}</p>}
        <div>
          <small role="status" data-order-error={Boolean(drag?.error || orderNotice?.error) || undefined}>
            {busy ? '正在发布…' : drag?.error || orderNotice?.text || (dirty ? '有未发布修改' : '发布时创建独立版本')}
          </small>
          <div className="factory-actions">
            <button type="button" disabled={busy} onClick={() => void canLeave().then((leave) => { if (leave) onCancel(); })}>{draftStorage ? '保存并返回' : '取消'}</button>
            <button className="factory-primary" disabled={busy || (mode === 'publish' && source.version === latest && !dirty)}>
              {mode === 'copy' ? '创建副本 v1' : '发布 v' + (latest + 1)}
            </button>
          </div>
        </div>
      </footer>
      </fieldset>
    </form>
  );
}
