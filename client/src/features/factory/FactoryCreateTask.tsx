import { factoryDisplayName } from './factoryDisplayName';
import { useEffect, useState, type FormEvent } from 'react';
import type { FactoryDesignSource, FactoryTemplate, FactoryTaskDraft } from '../../shared/types/factory';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { orderFactoryTemplates } from './factoryTemplateOrder';
import { factoryGuides } from './FactoryGuide';
import { factoryTaskExamples } from './factoryPreparationChecks';
import { useTemplateVersions } from './FactoryTemplatePanel';
import { useFactoryCreateDraft } from './useFactoryCreateDraft';
function api() { if (!window.yibiao?.factory) throw new Error('请在桌面客户端中使用软件工厂。'); return window.yibiao.factory; }
const loadTemplateVersions = (id: string) => api().listTemplateVersions(id);
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': Error: /, '');
export default function FactoryCreateTask({ templates, source, initialTemplate, onCreate, restored, leaveRef, onRequirements }: {
  templates: FactoryTemplate[];
  source: FactoryDesignSource | null;
  initialTemplate?: FactoryTemplate;
  onCreate: (id: string) => void;
  restored?: FactoryTaskDraft;
  onRequirements: () => void;
  leaveRef: { current: (() => Promise<boolean>) | null };
}) {
  const fromRequirements = source?.kind === 'requirements';
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [title, setTitle] = useState(restored?.data?.title ?? (source ? source.title.slice(0, 93) + (fromRequirements ? ' · 软件设计' : ' · 测试方案') : ''));
  const [brief, setBrief] = useState(restored?.data?.brief ?? (source ? (fromRequirements ? '基于已验收需求规格编制软件设计说明，沿用需求编号，覆盖模块、接口、数据、权限和异常边界；需求变更与待确认事项单独列出。' : '基于已验收设计说明编制测试方案与用例，覆盖关键流程、边界和异常场景。') : ''));
  const [templateId, setTemplateId] = useState(restored?.data?.templateId || initialTemplate?.id || '');
  const [templateVersion, setTemplateVersion] = useState<number | null>(restored?.data?.templateVersion || initialTemplate?.version || null);
  const availableTemplates = source ? templates.filter((template) => (template.originId || template.id) === (fromRequirements ? 'software-design' : 'test-design')) : orderFactoryTemplates(templates);
  const selectedTemplate = availableTemplates.find((template) => template.id === templateId) || availableTemplates[0];
  const versions = useTemplateVersions(selectedTemplate?.id === initialTemplate?.id ? initialTemplate : selectedTemplate, loadTemplateVersions);
  const version = templateVersion === null ? versions[0] : versions.find((item) => item.version === templateVersion);

  const { confirm } = useAppDialog();
  const draft = useFactoryCreateDraft({ title, brief, templateId: selectedTemplate?.id || '', templateVersion: version?.version || 0, ...(source && {source}) }, restored);
  useEffect(() => {
    const leave = async () => {
      if (submitting) return false;
      try { await draft.flush(); return true; }
      catch { return confirm({ title: '任务草稿未保存', description: '离开将丢失尚未保存的填写内容。', confirmLabel: '仍然离开' }); }
    };
    leaveRef.current = leave;
    const unregister = registerNavigationBlocker(leave);
    return () => { if (leaveRef.current === leave) leaveRef.current = null; unregister(); };
  }, [draft.flush, submitting, confirm, leaveRef]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!title.trim() || !brief.trim()) { setCreateError('请填写任务名称和交付要求，不能只填写空格。'); return; }
    setSubmitting(true);
    setCreateError('');
    try {
      const originDraft = await draft.flush(true);
      onCreate(await api().create({
        ...originDraft,
        title: String(data.get('title')),
        brief: String(data.get('brief')),
        templateId: String(data.get('template')),
        templateVersion: Number(data.get('template-version')),
        ...(source && { source: { taskId: source.taskId, outputId: source.outputId } }),
      }));
    } catch (error) {
      setCreateError(errorMessage(error));
      showToast(errorMessage(error), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const origin = selectedTemplate?.originId || selectedTemplate?.id || '';
  const guide = factoryGuides[origin];
  const example = factoryTaskExamples[origin];
  return (
    <div className="factory-create-layout">
    <form className="factory-panel factory-form" onSubmit={submit}>
      <h2>{source ? (fromRequirements ? '基于需求规格新建设计任务' : '新建测试任务') : '新建交付任务'}</h2>
      {!source && origin === 'software-design' && <div className="factory-requirements-entry"><p>还没有确认需求？建议先形成可导出的需求规格，再以验收版本开展设计。</p><button type="button" disabled={submitting || !templates.some((item) => item.id === 'requirements-spec')} onClick={() => void (async () => { if (!leaveRef.current || await leaveRef.current()) onRequirements(); })()}>先编制需求规格</button></div>}
      {source && <p>引用已验收的「{source.title}」的固定验收版本作为依据，后续保留需求编号与来源。</p>}
      <label>任务名称<input name="title" required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} disabled={submitting} placeholder={'例如 ' + (example?.title || '项目交付文档')} /></label>
      <fieldset className="factory-template-choices" disabled={submitting}>
        <legend>文档模板</legend>
        {availableTemplates.map((template) => (
          <label key={template.id} title={factoryGuides[template.originId || template.id]?.description || template.description}>
            <input type="radio" name="template" value={template.id} checked={selectedTemplate?.id === template.id}
              onChange={() => { setTemplateId(template.id); setTemplateVersion(null); }} />
            <strong>{factoryDisplayName(template.name)}</strong>
          </label>
        ))}
      </fieldset>
      <details className="factory-template-version-settings" hidden={versions.length < 2 && Boolean(version)}>
        <summary>模板版本 · v{version?.version || '—'}</summary>
        <label>选择版本
          <select name="template-version" disabled={submitting} value={version?.version || ''} onChange={(event) => setTemplateVersion(Number(event.target.value))}>
            {!version && <option value="" disabled>请选择有效版本</option>}
            {versions.map((item) => <option key={item.version} value={item.version}>v{item.version}{item.version === versions[0].version ? ' · 最新' : ''}</option>)}
          </select>
        </label>
      </details>
      <label>交付要求<textarea name="brief" rows={4} required maxLength={12000}
        value={brief} onChange={(event) => setBrief(event.target.value)} disabled={submitting}
        placeholder="填写系统范围、需覆盖的功能和验收条件。创建后可导入需求文档或现有设计资料。" /></label>
      {example && <div className="factory-document-example">
        <details><summary>查看交付要求示例</summary><p className="factory-prewrap">{example.brief}</p></details>
        <button type="button" disabled={submitting || Boolean(title.trim() && brief.trim())} onClick={() => {
          if (!title.trim()) setTitle(example.title);
          if (!brief.trim()) setBrief(example.brief);
        }}>用示例填入空白项</button>
      </div>}
      <p className="factory-field-hint">创建后可继续添加资料。点击「开始流程」时才会调用模型。</p>
      {createError && <p role="alert" className="factory-error">{createError}</p>}
      <div className="factory-create-save"><p role="status" className="factory-field-hint">{draft.status}</p>{draft.error && <p role="alert" className="factory-error">{draft.error}</p>}<button type="button" disabled={submitting || !version} onClick={() => void draft.flush(true).catch(() => undefined)}>保存任务草稿</button>
      <button className="factory-primary" disabled={submitting || !version}>{submitting ? '正在创建…' : '创建任务'}</button>
      </div>
    </form>
    <aside className="factory-create-guide">
      <h3>本次流程摘要</h3>
      <p className="factory-field-hint">{selectedTemplate?.name} · v{version?.version || '—'} · {version?.stages.length || 0} 个步骤</p>
      <dl><dt>参考资料</dt><dd>{guide?.materials || '与交付目标相关的需求及参考文档'}</dd>
        <dt>交付要求</dt><dd>说明系统范围、重点章节和验收条件。尚未确定的内容可以注明待确认。</dd>
        <dt>本次产物</dt><dd>{guide?.result || '按所选流程生成的交付文档及评审意见'}</dd></dl>
      {version && <details className="factory-stage-preview"><summary>查看流程步骤（{version.stages.length}）</summary><ol className="factory-create-stages">{version.stages.map((stage) => <li key={stage.id}><strong>{stage.label}</strong><small>{stage.review ? '由你确认' : '模型处理'}</small></li>)}</ol></details>}
      <div className="factory-create-next"><h3>创建后的下一步</h3><p>{origin === 'requirements-spec' ? '分析需求 → 确认范围 → 编制规格 → 验收后进入设计' : origin === 'software-design' ? '引用已确认需求 → 编制设计 → 验收后进入测试' : origin === 'test-design' ? '明确测试依据 → 编制用例 → 验收后记录执行结果' : '导入资料 → 启动生成 → 确认提纲 → 验收成稿'}</p></div>
    </aside>
    </div>
  );
}

