import { PlusIcon } from '@radix-ui/react-icons';
import { useEffect, useId, useRef } from 'react';
import type {
  FactoryConditionGroup, FactoryConditionMatch, FactoryConditionOperator, FactoryStage,
  FactoryStageCondition, FactoryStepCondition,
} from '../../shared/types/factory';
import WorkspaceFormSection from '../../shared/ui/WorkspaceFormSection';
import { conditionGroup, conditionOptions } from './factoryStageConditions';

export default function FactoryConditionEditor({ condition, sources, busy, issueFor, onChange }: {
  condition?: FactoryStepCondition;
  sources: FactoryStage[];
  busy: boolean;
  issueFor: (field: string) => string | undefined;
  onChange: (condition: FactoryConditionGroup | undefined) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const focusAfterChange = useRef<string | undefined>(undefined);
  const group = condition ? conditionGroup(condition) : { match: 'all' as const, rules: [] };
  const { rules } = group;

  useEffect(() => {
    if (!focusAfterChange.current) return;
    panel.current?.querySelector<HTMLElement>(focusAfterChange.current)?.focus();
    focusAfterChange.current = undefined;
  }, [rules.length]);

  function addRule() {
    const source = sources.at(-1);
    if (!source) return;
    focusAfterChange.current = '[name="condition-source-' + rules.length + '"]';
    onChange({ ...group, rules: [...rules, { sourceStepId: source.id, operator: 'has-output' }] });
  }

  function removeRule(index: number) {
    const remaining = rules.filter((_, position) => position !== index);
    focusAfterChange.current = remaining.length
      ? '[name="condition-source-' + Math.min(index, remaining.length - 1) + '"]'
      : '[data-add-condition]';
    onChange(remaining.length ? { ...group, rules: remaining } : undefined);
  }

  function updateRule(index: number, rule: FactoryStageCondition) {
    onChange({ ...group, rules: rules.map((item, position) => position === index ? rule : item) });
  }

  return (
    <WorkspaceFormSection title="执行条件" disabled={busy}>
      <div ref={panel} className="factory-condition-editor">
        <div className="factory-condition-editor-header">
          {rules.length > 1 ? (
            <label>组合方式
              <select value={group.match} onChange={(event) => onChange({ ...group, match: event.target.value as FactoryConditionMatch })}>
                <option value="all">全部满足才执行</option>
                <option value="any">任一满足即执行</option>
              </select>
            </label>
          ) : <p className="factory-field-hint">{rules.length ? '条件满足时执行。' : '当前步骤始终执行。'}</p>}
          <button type="button" className="factory-step-action" data-add-condition name="condition-add" disabled={!sources.length} onClick={addRule}>
            <PlusIcon aria-hidden="true" />添加条件
          </button>
        </div>
        {rules.length > 0 && (
          <ol className="factory-condition-rules">
            {rules.map((rule, index) => {
              const missingSource = !sources.some((step) => step.id === rule.sourceStepId);
              const sourceError = issueFor('condition-source-' + index) || (missingSource ? '请选择可用的前序产物生成步骤。' : undefined);
              const keywordError = issueFor('condition-keyword-' + index);
              const fieldId = id + '-' + index;
              return (
                <li key={index} className="factory-condition-rule">
                  <div className="factory-condition-rule-heading">
                    <strong>条件 {index + 1}</strong>
                    <button type="button" aria-label={'移除条件 ' + (index + 1)} onClick={() => removeRule(index)}>移除</button>
                  </div>
                  <div className="yb-workspace-form-fields">
                    <label>来源步骤
                      <select name={'condition-source-' + index} value={rule.sourceStepId} aria-invalid={Boolean(sourceError)}
                        aria-describedby={sourceError ? fieldId + '-source' : undefined}
                        onChange={(event) => updateRule(index, { ...rule, sourceStepId: event.target.value })}>
                        {missingSource && <option value={rule.sourceStepId} disabled>请选择有效的前序步骤</option>}
                        {sources.map((step) => <option key={step.id} value={step.id}>{step.label}</option>)}
                      </select>
                      {sourceError && <small className="factory-error" id={fieldId + '-source'}>{sourceError}</small>}
                    </label>
                    <label>判断方式
                      <select name={'condition-operator-' + index} aria-invalid={Boolean(issueFor('condition-operator-' + index))} value={rule.operator} onChange={(event) => {
                        const operator = event.target.value as FactoryConditionOperator;
                        updateRule(index, { ...rule, operator, keyword: operator === 'has-output' ? undefined : rule.keyword || '' });
                      }}>
                        {conditionOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    {rule.operator !== 'has-output' && (
                      <label className="is-wide">关键词
                        <input name={'condition-keyword-' + index} value={rule.keyword || ''} maxLength={200}
                          aria-invalid={Boolean(keywordError)} aria-describedby={fieldId + '-keyword'}
                          placeholder="例如 需要人工复核"
                          onChange={(event) => updateRule(index, { ...rule, keyword: event.target.value })} />
                        <small id={fieldId + '-keyword'} className={keywordError ? 'factory-error' : 'factory-field-hint'}>
                          {keywordError || '按原文匹配，区分大小写。'}
                        </small>
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {!sources.length
          ? <p className="factory-field-hint">添加条件需要至少一个前序产物生成步骤。</p>
          : rules.length > 0 && <p className="factory-field-hint">来源步骤无产物时，对应条件判为不满足。</p>}
      </div>
    </WorkspaceFormSection>
  );
}
