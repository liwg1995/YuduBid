import { factoryDisplayName } from './factoryDisplayName';
import { useState, type Ref } from 'react';
import type { FactoryStage, FactoryTemplate } from '../../shared/types/factory';
import { FactoryConditionSummary } from './FactoryConditionDetails';

function comparableStage(stage?: FactoryStage) {
  return stage && JSON.stringify({
    label: stage.label, instruction: stage.instruction || '', criteria: stage.criteria || '',
    review: Boolean(stage.review), optional: Boolean(stage.optional),
    condition: stage.condition || null, parallelWith: stage.parallelWith || null,
  });
}

export default function FactoryTemplateCompare({ versions, selected, onEdit, headingRef }: {
  versions: FactoryTemplate[];
  selected: number;
  headingRef?: Ref<HTMLHeadingElement>;
  onEdit: (template: FactoryTemplate) => void;
}) {
  const index = versions.findIndex((template) => template.version === selected);
  const [leftVersion, setLeftVersion] = useState(versions[Math.min(index + 1, versions.length - 1)].version);
  const [rightVersion, setRightVersion] = useState(index === versions.length - 1 ? versions[index - 1].version : selected);
  const [changesOnly, setChangesOnly] = useState(true);
  const left = versions.find((template) => template.version === leftVersion)!;
  const right = versions.find((template) => template.version === rightVersion)!;
  const oldStages = new Map(left.stages.map((stage) => [stage.id, stage]));
  const newStages = new Map(right.stages.map((stage) => [stage.id, stage]));
  const ids = [...right.stages.map((stage) => stage.id), ...left.stages.filter((stage) => !newStages.has(stage.id)).map((stage) => stage.id)];
  const oldCommon = left.stages.filter((stage) => newStages.has(stage.id)).map((stage) => stage.id);
  const newCommon = right.stages.filter((stage) => oldStages.has(stage.id)).map((stage) => stage.id);
  const reordered = JSON.stringify(oldCommon) !== JSON.stringify(newCommon);
  const settings = [
    { label: '模板名称', before: left.name, after: right.name },
    { label: '模板简介', before: left.description || '', after: right.description || '' },
    { label: '通用交付要求', before: left.instructions, after: right.instructions },
  ].filter((item) => !changesOnly || item.before !== item.after);
  const rows = ids.map((id) => {
    const before = oldStages.get(id);
    const after = newStages.get(id);
    const moved = before && after && oldCommon.indexOf(id) !== newCommon.indexOf(id);
    const changed = comparableStage(before) !== comparableStage(after);
    return { id, before, after, moved, changed };
  });
  const visible = rows.filter((row) => !changesOnly || row.changed || row.moved);
  const total = rows.filter((row) => row.changed || row.moved).length;
  const settingsChanged = left.name !== right.name || (left.description || '') !== (right.description || '') || left.instructions !== right.instructions;

  function stageContent(stage: FactoryStage | undefined, template: FactoryTemplate) {
    if (!stage) return <p className="factory-field-hint">此版本中没有该步骤。</p>;
    const parallel = template.stages.find((item) => item.id === stage.parallelWith);
    return <>
      <strong>{stage.label}</strong>
      <small>{stage.review ? '人工确认' : stage.optional ? '可选步骤' : '关键步骤'}{parallel && ' · 与「' + parallel.label + '」并行'}</small>
      <p className="factory-prewrap">{stage.review ? stage.criteria || '等待人工确认后继续。' : stage.instruction}</p>
      {stage.condition && <FactoryConditionSummary condition={stage.condition} stages={template.stages} />}
    </>;
  }

  return (
    <section className="factory-panel factory-template-comparison" aria-label="模板历史版本对比">
      <div className="factory-preview-header"><h2 ref={headingRef} tabIndex={-1}>模板版本对比</h2>
        <button type="button" onClick={() => onEdit(right)}>基于对照版本编辑</button>
      </div>
      <div className="factory-diff-controls">
        <label>基准版本<select value={leftVersion} onChange={(event) => setLeftVersion(Number(event.target.value))}>
          {versions.map((template) => <option key={template.version} value={template.version}>v{template.version} · {factoryDisplayName(template.name)}</option>)}
        </select></label>
        <label>对照版本<select value={rightVersion} onChange={(event) => setRightVersion(Number(event.target.value))}>
          {versions.map((template) => <option key={template.version} value={template.version}>v{template.version} · {factoryDisplayName(template.name)}</option>)}
        </select></label>
        <button type="button" onClick={() => { setLeftVersion(rightVersion); setRightVersion(leftVersion); }}>交换版本</button>
        <label><input type="checkbox" checked={changesOnly} onChange={(event) => setChangesOnly(event.target.checked)} />仅看变更</label>
      </div>
      <p role="status" className="factory-field-hint">{total || settingsChanged
        ? '涉及 ' + total + ' 个步骤' + (settingsChanged ? ' · 模板设置有修改' : '') + (reordered ? ' · 执行顺序有调整' : '')
        : '两版的模板设置和流程内容一致。'}</p>
      {settings.map((item) => <section className="factory-template-difference" key={item.label}>
        <h3>{item.label}</h3><div className="factory-template-diff-pair">
          <p data-label={'基准 · v' + left.version} className="factory-prewrap">{item.before || '未填写'}</p><p data-label={'对照 · v' + right.version} className="factory-prewrap">{item.after || '未填写'}</p>
        </div>
      </section>)}
      {reordered && <section className="factory-template-difference"><h3>执行顺序</h3><div className="factory-template-diff-pair">
        <p data-label={'基准 · v' + left.version}>{left.stages.map((stage) => stage.label).join(' → ')}</p><p data-label={'对照 · v' + right.version}>{right.stages.map((stage) => stage.label).join(' → ')}</p>
      </div></section>}
      {visible.map((row) => <section className="factory-template-difference" key={row.id}>
        <h3>{row.after?.label || row.before?.label}<small>{!row.before ? '新增' : !row.after ? '删除' : row.changed ? '内容修改' : row.moved ? '顺序调整' : '未修改'}{row.changed && row.moved ? ' · 顺序调整' : ''}</small></h3>
        <div className="factory-template-diff-pair"><div data-label={'基准 · v' + left.version} aria-label="基准步骤">{stageContent(row.before, left)}</div><div data-label={'对照 · v' + right.version} aria-label="对照步骤">{stageContent(row.after, right)}</div></div>
      </section>)}
    </section>
  );
}
