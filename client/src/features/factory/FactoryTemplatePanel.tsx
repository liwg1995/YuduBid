import { factoryDisplayName } from './factoryDisplayName';
import { useEffect, useRef, useState } from 'react';
import type { FactoryDraftRecord, FactoryDraftTarget, FactorySaveDraft, FactoryCopyTemplate, FactoryPublishTemplate, FactoryTemplate, FactoryTemplateFields, FactoryTemplateDraftData } from '../../shared/types/factory';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import { FactoryConditionSummary } from './FactoryConditionDetails';
import { orderFactoryTemplates, factoryPhaseLabels } from './factoryTemplateOrder';
import { factoryGuides } from './FactoryGuide';
import FactoryFlowPreview from './FactoryFlowPreview';
import FactoryTemplateCompare from './FactoryTemplateCompare';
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
  drafts?: {
    discard: (input: { target: FactoryDraftTarget; expectedRevision: number }) => Promise<FactoryDraftRecord>;
    load: (target: FactoryDraftTarget) => Promise<FactoryDraftRecord>;
    save: (input: FactorySaveDraft) => Promise<FactoryDraftRecord>;
    list: () => Promise<Omit<FactoryDraftRecord, 'data'>[]>;
  };
}

export default function FactoryTemplatePanel({ templates, actions, onUse }: { templates: FactoryTemplate[]; actions: TemplateActions; onUse?: (template: FactoryTemplate) => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [editorSession, setEditorSession] = useState(0);
  const [discarding, setDiscarding] = useState(false);
  const [draftRecord, setDraftRecord] = useState<FactoryDraftRecord>();
  const [savedDrafts, setSavedDrafts] = useState<Omit<FactoryDraftRecord, 'data'>[]>([]);
  const opening = useRef(false);
  const [selectedId, setSelectedId] = useState('');
  const [catalog, setCatalog] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [version, setVersion] = useState<number | null>(null);
  const [editing, setEditing] = useState<FactoryTemplateEditing | null>(null);
  useEffect(() => {
    if (actions.drafts && !editing) void actions.drafts.list().then(setSavedDrafts).catch((error) => showToast(errorMessage(error), 'error'));
  }, [editing]);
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

  const guide = viewed && factoryGuides[viewed.originId || viewed.id];

  async function save(input: FactoryTemplateFields) {
    if (!editing) return;
    input = { ...input, draftTarget: draftRecord?.target };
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

  async function openEditor(context: FactoryTemplateEditing, restoredTarget?: FactoryDraftTarget) {
    if (opening.current) return;
    opening.current = true;
    try {
      const target: FactoryDraftTarget = restoredTarget || { sourceId: context.source.id, sourceVersion: context.source.version, mode: context.mode };
      const record = await actions.drafts?.load(target);
      setDraftRecord(record);
      setEditorSession((value) => value + 1);
      returnFocus.current = true;
      setEditing({ ...context, savedDraft: record?.data || undefined });
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { opening.current = false; }
  }

  async function restoreDraft(target: FactoryDraftTarget) {
    try {
      const history = await actions.loadVersions(target.sourceId);
      const source = history.find((item) => item.version === target.sourceVersion);
      if (!source) throw new Error('草稿对应的模板版本不存在。');
      setCatalog(false);
      setSelectedId(source.id);
      setVersion(source.version);
      await openEditor({ source, mode: target.mode, latest: history[0].version }, target);
    } catch (error) { showToast(errorMessage(error), 'error'); }
  }

  async function discardDraft(item: Omit<FactoryDraftRecord, 'data'>) {
    if (!actions.drafts || discarding) return;
    setDiscarding(true);
    try {
      if (!await confirm({ title: '放弃未发布草稿？', description: '仅移除这份草稿，已发布的模板和任务不受影响。放弃后无法恢复。', confirmLabel: '放弃草稿', danger: true })) return;
      await actions.drafts.discard({ target: item.target, expectedRevision: item.revision });
      showToast('已放弃草稿', 'success');
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally {
      try { setSavedDrafts(await actions.drafts.list()); }
      catch (error) { showToast(errorMessage(error), 'error'); }
      setDiscarding(false);
    }
  }

  async function forkDraft(data: FactoryTemplateDraftData) {
    if (!actions.drafts || !editing) return;
    const target: FactoryDraftTarget = { sourceId: editing.source.id, sourceVersion: editing.source.version, mode: 'copy', draftId: crypto.randomUUID() };
    const record = await actions.drafts.save({ target, expectedRevision: 0, data });
    setDraftRecord(record);
    setEditorSession((value) => value + 1);
    setEditing({ ...editing, mode: 'copy', savedDraft: data });
    showToast('当前修改已另存为副本草稿，原草稿已保留', 'success');
  }

  if (catalog) {
    const visible = orderFactoryTemplates(templates).filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
      && (scope === 'all' || (scope === 'built-in' ? item.builtIn : !item.builtIn)));
    return (
      <section className="factory-template-catalog" aria-label="流程模板目录">
        {savedDrafts.length > 0 && <section className="factory-panel"><h2>继续未发布的草稿</h2>
          {savedDrafts.map((item) => <div className="factory-draft-resume" key={JSON.stringify(item.target)}>
            <span className="factory-draft-summary"><strong>{item.name || '未命名草稿'}</strong><small>{templates.find((template) => template.id === item.target.sourceId)?.name || '流程模板'} · 基于 v{item.target.sourceVersion} · {item.target.mode === 'copy' ? '副本草稿' : '编辑草稿'}{item.updatedAt && <> · 保存于 {date(item.updatedAt)}</>}</small></span>
            <div className="factory-actions"><button type="button" disabled={discarding} onClick={() => void restoreDraft(item.target)}>继续编辑</button><button type="button" disabled={discarding} onClick={() => void discardDraft(item)}>放弃草稿</button></div>
          </div>)}
        </section>}
        <div className="factory-catalog-toolbar">
          <div className="factory-catalog-filters" role="group" aria-label="模板来源">
            {[
              ['all', '全部模板'], ['built-in', '内置模板'], ['custom', '我的模板'],
            ].map(([value, label]) => <button type="button" key={value} aria-pressed={scope === value} onClick={() => setScope(value)}>{label}</button>)}
          </div>
          <label><span className="sr-only">搜索流程模板</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索流程模板" /></label>
        </div>
        <div className="factory-template-catalog-grid">
          {visible.map((item) => {
            const guide = factoryGuides[item.originId || item.id];
            const gates = item.stages.filter((stage) => stage.review).length;
            return (
              <article key={item.id} className="factory-panel factory-catalog-card">
                <div className="factory-catalog-card-meta"><span>{item.builtIn ? '内置模板' : '我的模板'}</span><span>v{item.version}</span></div>
                <p className="factory-phase-label">{factoryPhaseLabels[item.originId || item.id]}</p><h2>{factoryDisplayName(item.name)}</h2>
                <p>{item.description || guide?.description || '使用已定义的步骤编制和评审交付文档。'}</p>
                <dl className="factory-catalog-card-stats">
                  <div><dt>流程步骤</dt><dd>{item.stages.length}</dd></div>
                  <div><dt>模型处理</dt><dd>{item.stages.length - gates}</dd></div>
                  <div><dt>人工确认</dt><dd>{gates}</dd></div>
                </dl>
                <div className="factory-catalog-card-footer">
                  <button type="button" onClick={() => { setSelectedId(item.id); setVersion(null); setCatalog(false); }}>查看流程</button>
                  {onUse && <button type="button" className="factory-primary" onClick={() => onUse(item)}>新建任务</button>}
                </div>
              </article>
            );
          })}
        </div>
        {!visible.length && <div className="factory-catalog-empty"><h2>{scope === 'custom' && !query ? '还没有自定义模板' : '没有匹配的流程模板'}</h2>
          <p>{scope === 'custom' && !query ? '打开一份内置模板，点击「复制此版本」，再调整步骤和复核要求。' : '调整搜索关键词或切换模板来源后重试。'}</p>
          <button type="button" onClick={() => { setScope('all'); setQuery(''); }}>查看全部模板</button>
        </div>}
      </section>
    );
  }

  if (editing) return <FactoryTemplateEditor key={editorSession} editing={editing} draftStorage={actions.drafts && draftRecord ? {
    recover: () => openEditor(editing, draftRecord.target), fork: forkDraft,
    revision: draftRecord.revision, restored: Boolean(draftRecord.data),
    save: (data, expectedRevision) => actions.drafts!.save({ target: draftRecord.target, data, expectedRevision }),
  } : undefined} onSave={save} onCancel={() => setEditing(null)} />;
  if (!viewed) return <p role="status">正在加载流程模板…</p>;
  if (comparing && history.length > 1) return (
    <div className="factory-template-detail">
      <div><button type="button" onClick={() => setComparing(false)}>返回模板详情</button></div>
      <FactoryTemplateCompare headingRef={previewHeading} key={viewed.id + ':' + viewed.version} versions={history} selected={viewed.version}
        onEdit={(template) => openEditor({ source: template, mode: template.builtIn ? 'copy' : 'publish', latest: history[0].version })} />
    </div>
  );
  return (
    <div className="factory-template-detail">
      <div><button type="button" onClick={() => setCatalog(true)}>返回模板目录</button></div>
      <div className="factory-workspace">
      <nav className="factory-task-list factory-panel" aria-label="流程模板列表">
        {templates.map((item) => (
          <button key={item.id} type="button" className="factory-task-link" aria-current={item.id === viewed.id ? 'true' : undefined}
            onClick={() => { setSelectedId(item.id); setVersion(null); }}>
            <strong>{factoryDisplayName(item.name)}</strong><small>{item.builtIn ? '内置' : '自定义'} · 最新 v{item.version}</small>
          </button>
        ))}
      </nav>
      <article className="factory-panel">
        <div className="factory-preview-header">
          <h2 ref={previewHeading} tabIndex={-1}>{viewed.name}</h2>
          {history.length > 1 && <button type="button" onClick={() => setComparing(true)}>对比历史版本</button>}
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
        <dl className="factory-template-outcome">
          <dt>准备资料</dt><dd>{guide?.materials || '交付要求与相关参考资料'}</dd>
          <dt>完成后得到</dt><dd>{guide?.result || '流程定义的交付文档与评审结果'}</dd>
        </dl>
        <div className="factory-template-launch">
          <div><strong>{viewed.stages.length} 个步骤 · {viewed.stages.filter((stage) => stage.review).length} 次人工确认</strong>
            <p>先确认提纲，再验收成稿；需要调整时可以退回修改。</p></div>
          {onUse && <button type="button" className="factory-primary" onClick={() => onUse(viewed)}>使用此模板新建任务</button>}
        </div>
        <ol className="factory-template-overview" aria-label="流程概览">
          {viewed.stages.map((stage) => <li key={stage.id} data-review={stage.review || undefined}>
            <span>{stage.label}</span><small>{stage.review ? '由你确认' : 'AI 处理'}</small>
          </li>)}
        </ol>
        <details className="factory-template-flow-details">
          <summary>查看详细流程与返工规则</summary>
          <FactoryFlowPreview key={viewed.id + ':' + viewed.version} stages={viewed.stages} />
        </details>
        <details className="factory-template-summary">
          <summary>全部步骤说明</summary>
          <ol className="factory-template-steps">
            {viewed.stages.map((step) => (
              <li key={step.id}>
                <strong>{step.label}</strong>{step.optional && <small className="factory-template-optional">可选</small>}
                <span className="factory-prewrap">{step.review ? step.criteria || '等待人工确认后继续' : step.instruction}</span>
                {step.condition && <FactoryConditionSummary condition={step.condition} stages={viewed.stages} />}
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
    </div>
  );
}
