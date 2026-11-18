import { useEffect, useRef, useState } from 'react';
import type { FactoryCopyTemplate, FactoryPublishTemplate, FactoryTemplate, FactoryTemplateFields } from '../../shared/types/factory';
import { useToast } from '../../shared/ui/ToastProvider';
import { conditionDescription } from './factoryStageConditions';
import FactoryFlowPreview from './FactoryFlowPreview';
import FactoryTemplateEditor, { type FactoryTemplateEditing } from './FactoryTemplateEditor';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);
}

function date(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

export function useTemplateVersions(template: FactoryTemplate | undefined, load: (id: string) => Promise<FactoryTemplate[]>) {
  const { showToast } = useToast();
  const [loaded, setLoaded] = useState<{ id: string; latest: number; items: FactoryTemplate[] }>();
  const id = template?.id;
  const latest = template?.version;
  useEffect(() => {
    if (!id || latest === undefined) return;
    let disposed = false;
    void load(id).then((items) => {
      if (!disposed) setLoaded({ id, latest, items });
    }).catch((error) => {
      if (!disposed) showToast(errorMessage(error), 'error');
    });
    return () => { disposed = true; };
  }, [id, latest, load, showToast]);
  if (!template) return [];
  return loaded?.id === template.id && loaded.latest === template.version ? loaded.items : [template];
}

interface TemplateActions {
  loadVersions: (id: string) => Promise<FactoryTemplate[]>;
  copy: (input: FactoryCopyTemplate) => Promise<FactoryTemplate>;
  publish: (input: FactoryPublishTemplate) => Promise<FactoryTemplate>;
  refresh: () => Promise<void>;
}

export default function FactoryTemplatePanel({ templates, actions }: { templates: FactoryTemplate[]; actions: TemplateActions }) {
  const { showToast } = useToast();
  const [selectedId, setSelectedId] = useState('');
  const [version, setVersion] = useState<number | null>(null);
  const [editing, setEditing] = useState<FactoryTemplateEditing | null>(null);
  const returnFocus = useRef(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!editing && returnFocus.current) {
      previewHeading.current?.focus();
      returnFocus.current = false;
    }
  }, [editing]);
  const template = templates.find((item) => item.id === selectedId) || templates[0];
  const history = useTemplateVersions(template, actions.loadVersions);
  const viewed = history.find((item) => item.version === version) || history[0];

  async function save(input: FactoryTemplateFields) {
    if (!editing) return;
    const saved = editing.mode === 'copy'
      ? await actions.copy({ ...input, sourceId: editing.source.id, sourceVersion: editing.source.version })
      : await actions.publish({
        ...input, templateId: editing.source.id, expectedVersion: editing.latest, baseVersion: editing.source.version,
      });
    await actions.refresh();
    setSelectedId(saved.id);
    setVersion(null);
    setEditing(null);
    showToast('已发布「' + saved.name + '」v' + saved.version, 'success');
  }

  function openEditor(context: FactoryTemplateEditing) {
    returnFocus.current = true;
    setEditing(context);
  }

  if (editing) return <FactoryTemplateEditor editing={editing} onSave={save} onCancel={() => setEditing(null)} />;
  if (!viewed) return <p role="status">正在加载流程模板…</p>;
  return (
    <div className="factory-workspace">
      <nav className="factory-task-list factory-panel" aria-label="流程模板列表">
        {templates.map((item) => (
          <button key={item.id} type="button" className="factory-task-link" aria-current={item.id === viewed.id ? 'true' : undefined}
            onClick={() => { setSelectedId(item.id); setVersion(null); }}>
            <strong>{item.name}</strong><small>{item.builtIn ? '内置' : '自定义'} · 最新 v{item.version}</small>
          </button>
        ))}
      </nav>
      <article className="factory-panel">
        <div className="factory-preview-header">
          <h2 ref={previewHeading} tabIndex={-1}>{viewed.name}</h2>
          <label className="factory-version-label">版本历史
            <select value={viewed.version} onChange={(event) => setVersion(Number(event.target.value))}>
              {history.map((item) => <option key={item.version} value={item.version}>
                v{item.version}{item.version === history[0].version ? ' · 最新' : ''}{item.publishedAt ? ' · ' + date(item.publishedAt) : ''}
              </option>)}
            </select>
          </label>
        </div>
        {viewed.basedOnVersion && <p>基于 v{viewed.basedOnVersion} 发布</p>}
        {viewed.description && <p className="factory-prewrap">{viewed.description}</p>}
        {viewed.instructions && <p className="factory-prewrap">通用交付要求 · {viewed.instructions}</p>}
        <FactoryFlowPreview key={viewed.id + ':' + viewed.version} stages={viewed.stages} />
        <details className="factory-template-summary">
          <summary>全部步骤说明</summary>
          <ol className="factory-template-steps">
            {viewed.stages.map((step) => (
              <li key={step.id}>
                <strong>{step.label}</strong>{step.optional && <small className="factory-template-optional">可选</small>}
                <span className="factory-prewrap">{step.review ? step.criteria || '等待人工确认后继续' : step.instruction}</span>
                {step.condition && <small className="factory-step-condition">{conditionDescription(step.condition, viewed.stages)}</small>}
              </li>
            ))}
          </ol>
        </details>
        <div className="factory-actions">
          <button type="button" onClick={() => openEditor({ source: viewed, mode: 'copy', latest: history[0].version })}>复制此版本</button>
          {!viewed.builtIn && (
            <button type="button" className="factory-primary"
              onClick={() => openEditor({ source: viewed, mode: 'publish', latest: history[0].version })}>基于此版本编辑</button>
          )}
        </div>
      </article>
    </div>
  );
}
