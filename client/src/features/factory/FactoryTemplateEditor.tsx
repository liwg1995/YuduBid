import { ArrowDownIcon, ArrowUpIcon, PlusIcon } from '@radix-ui/react-icons';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import type { FactoryStage, FactoryTemplate, FactoryTemplateFields } from '../../shared/types/factory';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import WorkspaceFormSection from '../../shared/ui/WorkspaceFormSection';
import { createId } from '../../shared/utils/ids';
import FactoryConditionEditor from './FactoryConditionEditor';
import { parallelGroupStart } from './factoryParallelStages';
import { conditionGroup } from './factoryStageConditions';

export interface FactoryTemplateEditing {
  source: FactoryTemplate;
  mode: 'copy' | 'publish';
  latest: number;
}

interface Draft {
  name: string;
  description: string;
  instructions: string;
  steps: FactoryStage[];
}

interface FieldIssue {
  panel: string;
  field: string;
  message: string;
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

function validate(draft: Draft): FieldIssue | undefined {
  if (!draft.name.trim()) return { panel: settingsPanel, field: 'template-name', message: '请输入模板名称。' };
  const preceding = new Map<string, FactoryStage>();
  for (const [stepIndex, step] of draft.steps.entries()) {
    const previous = draft.steps[stepIndex - 1];
    if (step.optional && !step.label.trim()) return { panel: step.id, field: 'step-name', message: '请输入可选步骤名称。' };
    if (!step.review && !step.instruction?.trim()) return { panel: step.id, field: 'step-text', message: '请输入步骤说明。' };
    if (step.parallelWith && (!previous?.optional || previous.id !== step.parallelWith)) {
      return { panel: step.id, field: 'step-parallel', message: '原并行步骤已移位或移除，请重新设置。' };
    }
    if (step.condition) {
      const { rules } = conditionGroup(step.condition);
      const groupStart = parallelGroupStart(draft.steps, stepIndex);
      for (const [index, rule] of rules.entries()) {
        const source = preceding.get(rule.sourceStepId);
        const sourceIndex = draft.steps.findIndex((item) => item.id === rule.sourceStepId);
        if (!source || source.review || sourceIndex >= groupStart) {
          return { panel: step.id, field: 'condition-source-' + index, message: '执行条件须引用本步骤或并行组开始前的产物。' };
        }
        if (rule.operator !== 'has-output' && !rule.keyword?.trim()) {
          return { panel: step.id, field: 'condition-keyword-' + index, message: '请输入需要匹配的关键词。' };
        }
      }
    }
    preceding.set(step.id, step);
  }
}

export default function FactoryTemplateEditor({ editing, onSave, onCancel }: {
  editing: FactoryTemplateEditing;
  onSave: (input: FactoryTemplateFields) => Promise<void>;
  onCancel: () => void;
}) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [initial] = useState(() => initialDraft(editing));
  const [draft, setDraft] = useState(initial);
  const [panel, setPanel] = useState(settingsPanel);
  const [fieldIssue, setFieldIssue] = useState<FieldIssue>();
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const nextFocus = useRef<'name' | 'navigation' | undefined>(undefined);
  const { source, mode, latest } = editing;

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const stepIndex = draft.steps.findIndex((step) => step.id === panel);
  const active = draft.steps[stepIndex];
  const previous = draft.steps[stepIndex - 1];
  const groupStart = parallelGroupStart(draft.steps, stepIndex);
  const conditionSources = active?.optional ? draft.steps.slice(0, groupStart).filter((step) => !step.review) : [];

  const canLeave = useCallback(async () => {
    if (submitting.current) return false;
    return !dirty || confirm({
      title: '模板尚未发布',
      description: '离开会丢弃这次编辑的草稿。',
      confirmLabel: '放弃修改并离开',
    });
  }, [confirm, dirty]);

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
    if (fieldIssue?.panel === panel) form.current?.querySelector<HTMLElement>('[name="' + fieldIssue.field + '"]')?.focus();
  }, [fieldIssue, panel]);

  function changeTemplate(key: 'name' | 'description' | 'instructions', value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (key === 'name') setFieldIssue((issue) => issue?.field === 'template-name' ? undefined : issue);
  }

  function changeStep(change: Partial<Pick<FactoryStage, 'label' | 'instruction' | 'criteria' | 'condition' | 'parallelWith'>>) {
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step) => step.id === panel ? { ...step, ...change } : step),
    }));
    setFieldIssue((issue) => issue?.panel === panel
      && (('label' in change && issue.field === 'step-name')
        || ('instruction' in change && issue.field === 'step-text')
        || ('condition' in change && issue.field.startsWith('condition-'))
        || 'parallelWith' in change) ? undefined : issue);
  }

  function addStep() {
    const id = createId('optional');
    setDraft((current) => {
      const final = current.steps.length - 1;
      const selected = current.steps.findIndex((step) => step.id === panel);
      const index = selected < 0 ? final : Math.min(final, selected + 1);
      const step: FactoryStage = { id, label: '可选步骤', instruction: '', optional: true };
      return { ...current, steps: [...current.steps.slice(0, index), step, ...current.steps.slice(index)] };
    });
    nextFocus.current = 'name';
    setPanel(id);
  }

  function moveStep(delta: number) {
    if (!active?.optional) return;
    const target = stepIndex + delta;
    if (target < 0 || target >= draft.steps.length - 1) return;
    setDraft((current) => {
      const steps = [...current.steps];
      steps.splice(stepIndex, 1);
      steps.splice(target, 0, active);
      return { ...current, steps };
    });
  }

  function removeStep() {
    if (!active?.optional) return;
    nextFocus.current = 'navigation';
    setPanel(draft.steps[stepIndex + 1]?.id || settingsPanel);
    setFieldIssue((issue) => issue?.panel === active.id ? undefined : issue);
    setDraft((current) => ({ ...current, steps: current.steps.filter((step) => step.id !== active.id) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const issue = validate(draft);
    if (issue) {
      setPanel(issue.panel);
      setFieldIssue(issue);
      return;
    }
    setFieldIssue(undefined);
    setSaveError('');
    submitting.current = true;
    setBusy(true);
    try {
      await onSave({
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
    return fieldIssue?.panel === panel && fieldIssue.field === field ? fieldIssue.message : undefined;
  }

  return (
    <form ref={form} className="factory-panel factory-template-editor" onSubmit={submit} noValidate>
      <header className="factory-template-editor-header">
        <div>
          <h2 ref={heading} tabIndex={-1}>{mode === 'copy' ? '复制流程模板' : '编辑流程模板'}</h2>
          <p>{source.name} · 基于 v{source.version}</p>
        </div>
        <button type="button" disabled={busy} className="factory-step-action" onClick={addStep}>
          <PlusIcon aria-hidden="true" />添加步骤
        </button>
      </header>

      <div className="factory-template-editor-body">
        <nav className="factory-template-step-nav" ref={navigation} aria-label="模板编辑导航">
          <button type="button" className="factory-template-step-link" aria-current={panel === settingsPanel ? 'true' : undefined}
            disabled={busy} onClick={() => setPanel(settingsPanel)}>
            <strong>模板设置</strong>
          </button>
          <ol aria-label="流程执行顺序">
            {draft.steps.map((step, index) => (
              <li key={step.id}>
                <button type="button" className="factory-template-step-link" aria-current={panel === step.id ? 'step' : undefined}
                  disabled={busy} onClick={() => setPanel(step.id)}>
                  <span className="factory-template-step-order" aria-hidden="true">{index + 1}</span>
                  <strong>{step.label.trim() || '未命名步骤'}</strong>
                  {(step.review || step.optional) && (
                    <small className="factory-template-step-kind">{step.review ? '人工确认' : step.parallelWith ? '并行' : step.condition ? '有条件' : '可选'}</small>
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="factory-template-inspector" ref={inspector}>
          {active ? (
            <>
              <div className="factory-template-inspector-tools">
                <p>{active.review ? '人工确认' : active.optional ? '可选步骤 · 模型处理' : '关键步骤 · 模型处理'}</p>
                {active.optional && (
                  <div className="factory-actions">
                    <button type="button" className="factory-step-action" disabled={busy || stepIndex === 0} onClick={() => moveStep(-1)}>
                      <ArrowUpIcon aria-hidden="true" />上移
                    </button>
                    <button type="button" className="factory-step-action" disabled={busy || stepIndex >= draft.steps.length - 2} onClick={() => moveStep(1)}>
                      <ArrowDownIcon aria-hidden="true" />下移
                    </button>
                    <button type="button" disabled={busy} onClick={removeStep}>移除步骤</button>
                  </div>
                )}
              </div>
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
        {saveError && <p role="alert" className="factory-error">{saveError}</p>}
        <div>
          <small role="status">{busy ? '正在发布…' : dirty ? '有未发布修改' : '发布时创建独立版本'}</small>
          <div className="factory-actions">
            <button type="button" disabled={busy} onClick={() => void canLeave().then((leave) => { if (leave) onCancel(); })}>取消</button>
            <button className="factory-primary" disabled={busy || (mode === 'publish' && source.version === latest && !dirty)}>
              {mode === 'copy' ? '创建副本 v1' : '发布 v' + (latest + 1)}
            </button>
          </div>
        </div>
      </footer>
    </form>
  );
}
