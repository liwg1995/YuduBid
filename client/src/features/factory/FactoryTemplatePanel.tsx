import { useEffect, useState, type FormEvent } from 'react';
import type { FactoryCopyTemplate, FactoryPublishTemplate, FactoryTemplate, FactoryTemplateFields } from '../../shared/types/factory';
import { useToast } from '../../shared/ui/ToastProvider';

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

interface EditingTemplate {
  source: FactoryTemplate;
  mode: 'copy' | 'publish';
  latest: number;
}

function Editor({ editing, onSave, onCancel }: {
  editing: EditingTemplate;
  onSave: (input: FactoryTemplateFields) => Promise<void>;
  onCancel: () => void;
}) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const { source, mode, latest } = editing;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await onSave({
        name: String(form.get('name')),
        description: String(form.get('description')),
        instructions: String(form.get('instructions')),
        stages: source.stages.map((step) => ({ id: step.id, text: String(form.get('stage-' + step.id)) })),
      });
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="factory-panel factory-form" onSubmit={submit}>
      <h2>{mode === 'copy' ? '复制模板为 v1' : '发布 v' + (latest + 1)}</h2>
      <p>基于「{source.name}」v{source.version} 编辑。</p>
      <label>模板名称<input name="name" required maxLength={80}
        defaultValue={mode === 'copy' ? source.name.slice(0, 77) + ' 副本' : source.name} /></label>
      <label>模板简介<textarea name="description" rows={2} maxLength={400} defaultValue={source.description} /></label>
      <label>通用交付要求<textarea name="instructions" rows={3} maxLength={4000} defaultValue={source.instructions}
        placeholder="对各步骤适用的要求，例如输出格式和术语规范" /></label>
      {source.stages.map((step) => (
        <label key={step.id}>{step.label} · {step.review ? '人工审核要求' : '步骤说明'}
          <textarea name={'stage-' + step.id} required={!step.review} maxLength={4000} rows={3}
            defaultValue={step.review ? step.criteria : step.instruction}
            placeholder={step.review ? '审核时逐项核对的要求' : undefined} />
        </label>
      ))}
      <div className="factory-actions">
        <button className="factory-primary" disabled={busy}>{mode === 'copy' ? '创建副本' : '发布新版本'}</button>
        <button type="button" disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </form>
  );
}

export default function FactoryTemplatePanel({ templates, actions }: { templates: FactoryTemplate[]; actions: TemplateActions }) {
  const { showToast } = useToast();
  const [selectedId, setSelectedId] = useState('');
  const [version, setVersion] = useState<number | null>(null);
  const [editing, setEditing] = useState<EditingTemplate | null>(null);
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

  if (!viewed) return <p role="status">正在加载流程模板…</p>;
  return (
    <div className="factory-workspace">
      <nav className="factory-task-list factory-panel" aria-label="流程模板列表">
        {templates.map((item) => (
          <button key={item.id} type="button" className="factory-task-link" aria-current={item.id === viewed.id ? 'true' : undefined}
            onClick={() => { setSelectedId(item.id); setVersion(null); setEditing(null); }}>
            <strong>{item.name}</strong><small>{item.builtIn ? '内置' : '自定义'} · 最新 v{item.version}</small>
          </button>
        ))}
      </nav>
      {editing ? (
        <Editor key={editing.source.id + ':' + editing.source.version + ':' + editing.mode}
          editing={editing} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <article className="factory-panel">
          <div className="factory-preview-header">
            <h2>{viewed.name}</h2>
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
          <ol className="factory-template-steps">
            {viewed.stages.map((step) => (
              <li key={step.id}>
                <strong>{step.label}</strong>
                <span className="factory-prewrap">{step.review ? step.criteria || '等待人工确认后继续' : step.instruction}</span>
              </li>
            ))}
          </ol>
          <div className="factory-actions">
            <button type="button" onClick={() => setEditing({ source: viewed, mode: 'copy', latest: history[0].version })}>复制此版本</button>
            {!viewed.builtIn && (
              <button type="button" className="factory-primary"
                onClick={() => setEditing({ source: viewed, mode: 'publish', latest: history[0].version })}>基于此版本编辑</button>
            )}
          </div>
        </article>
      )}
    </div>
  );
}
