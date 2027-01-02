import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAppDialog, useToast } from '../../../shared/ui';
import './feasibilityStagePanels.css';
import type { FeasibilityProjectInfo, FeasibilityReportState } from '../types';

interface ProjectMaterialsPanelProps {
  projectId: string;
  disabled?: boolean;
  state: FeasibilityReportState;
  onStateChange: (state: FeasibilityReportState) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
}

const fields: Array<{
  key: keyof FeasibilityProjectInfo;
  label: string;
  placeholder: string;
  multiline?: boolean;
}> = [
  { key: 'projectName', label: '报告项目名称', placeholder: '例如：某某产业园建设项目' },
  { key: 'projectType', label: '项目类型', placeholder: '' },
  { key: 'industry', label: '所属行业', placeholder: '例如：产业园区、能源、交通' },
  { key: 'constructionUnit', label: '建设单位', placeholder: '填写项目建设单位' },
  { key: 'location', label: '建设地点', placeholder: '填写省、市、区县及具体位置' },
  { key: 'constructionContent', label: '主要建设内容与规模', placeholder: '概述建设内容、规模、主要设施和服务能力', multiline: true },
  { key: 'constructionPeriodYears', label: '建设期（年）', placeholder: '例如：2' },
  { key: 'operationPeriodYears', label: '运营期（年）', placeholder: '例如：20' },
  { key: 'totalInvestment', label: '总投资', placeholder: '例如：12000 万元' },
  { key: 'fundingSource', label: '资金来源', placeholder: '例如：财政资金、企业自筹、银行贷款' },
];

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || '保存失败');
}

function hasDownstreamContent(state: FeasibilityReportState) {
  return Boolean(
    state.analysisMarkdown.trim()
    || state.outlineData
    || state.keyParametersMarkdown.trim()
    || Object.keys(state.contentSections).length,
  );
}

export default function ProjectMaterialsPanel({ projectId, state, disabled = false, onStateChange, onDirtyChange, onSavingChange }: ProjectMaterialsPanelProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [form, setForm] = useState<FeasibilityProjectInfo>(state.projectInfo);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [saveError, setSaveError] = useState('');
  useEffect(() => { onSavingChange?.(saving); return () => onSavingChange?.(false); }, [saving, onSavingChange]);

  const savedInfoSignature = JSON.stringify(state.projectInfo);
  useEffect(() => { setForm(state.projectInfo); }, [projectId, savedInfoSignature]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(state.projectInfo), [form, state.projectInfo]);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  const updateField = (key: keyof FeasibilityProjectInfo, value: string) => {
    if (key === 'projectName' && value.trim()) setSaveError(current => current === '请填写报告项目名称' ? '' : current);
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (savingRef.current || disabled) return;
    if (!form.projectName.trim()) {
      setSaveError('请填写报告项目名称'); nameRef.current?.focus();
      showToast('请填写报告项目名称', 'info');
      return;
    }
    if (!dirty) return;
    savingRef.current = true;
    const nameOnly = fields.every(({ key }) => key === 'projectName' || form[key] === state.projectInfo[key]);
    const hasResults = hasDownstreamContent(state);
    if (hasResults && !nameOnly) {
      const accepted = await confirm({
        title: '确认更新项目资料',
        description: '项目资料发生变化后，已有资料分析、报告目录、关键参数和正文将被清空，已导入的资料文件会保留。',
        confirmLabel: '保存并清空已有成果', cancelLabel: '继续编辑', danger: true,
      });
      if (!accepted) { savingRef.current = false; return; }
    }
    setSaveError(''); setSaving(true);
    try {
      const bridge = window.yibiao?.feasibilityReport;
      if (!bridge) throw new Error('可研报告本地服务尚未就绪');
      const nextState = await bridge.saveProjectInfo({ projectId, projectInfo: form, clearDownstream: true });
      setForm(nextState.projectInfo);
      onStateChange(nextState);
      showToast(hasResults && nameOnly ? '项目名称已更新，已有正文保持原样，请核对文中的项目名称' : '项目资料已保存', 'success');
    } catch (error) {
      setSaveError(getErrorMessage(error));
      showToast(`保存项目资料失败：${getErrorMessage(error)}`, 'error');
    } finally {
      savingRef.current = false; setSaving(false);
    }
  };

  return (
    <form className="feasibility-materials-panel" onSubmit={(event) => void save(event)}>
      <section className="feasibility-panel-head">
        <div className="feasibility-panel-caption">
          <h3>项目基础信息</h3>
          <span role="status" className="feasibility-save-state yb-indicator" data-tone={saving ? 'accent' : saveError ? 'danger' : dirty ? 'warning' : 'success'}>
            {saving ? '正在保存' : saveError ? '保存未完成' : dirty ? '有未保存修改' : '已保存'}
          </span>
        </div>
        <div className="feasibility-panel-actions">
          <button type="button" className="secondary-action" disabled={!dirty || saving || disabled}
            onClick={() => { setSaveError(''); setForm(state.projectInfo); nameRef.current?.focus(); }}>撤销修改</button>
          <button type="submit" className="primary-action" disabled={!dirty || saving || disabled}>
            {saving ? '正在保存…' : '保存项目资料'}
          </button>
        </div>
      </section>
      {saveError && <div className="feasibility-operation-error" role="alert" id="feasibility-project-error">{saveError}</div>}
      <div className="feasibility-material-fields-scroll">
        <fieldset className="feasibility-material-fields" disabled={saving || disabled}>
          <div className="feasibility-materials-grid">
            {fields.map(field => {
              const name = field.key === 'projectName';
              const invalid = name && Boolean(saveError && !form.projectName.trim());
              const control = { value: form[field.key], placeholder: field.placeholder };
              return <Fragment key={field.key}>
                {field.key === 'constructionPeriodYears' && <h3>周期与投资</h3>}
                <label className={field.key === 'projectType' ? 'field-project-type' : 'field-' + field.key}>
                  <span>{field.label}{name && <small>必填</small>}</span>
                  {field.key === 'projectType' ? (
                    <select value={form.projectType} onChange={event => updateField('projectType', event.target.value)}>
                      <option value="government">政府投资项目</option>
                      <option value="enterprise">企业投资项目</option>
                    </select>
                  ) : field.multiline ? (
                    <textarea {...control} rows={3} onChange={event => updateField(field.key, event.target.value)} />
                  ) : (
                    <input {...control} ref={name ? nameRef : undefined} aria-required={name || undefined}
                      aria-invalid={invalid} aria-describedby={invalid ? 'feasibility-project-error' : undefined}
                      onChange={event => updateField(field.key, event.target.value)} />
                  )}
                </label>
              </Fragment>;
            })}
          </div>
        </fieldset>
      </div>
    </form>
  );
}
