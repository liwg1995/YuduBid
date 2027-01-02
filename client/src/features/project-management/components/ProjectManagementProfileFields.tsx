import { useEffect, useId, useState } from 'react';
import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import { AppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import type { ProjectManagementDictionaries, ProjectManagementProfile } from '../types';
import { builtInProjectTypes, defaultProfile, profileFields } from '../model/projectManagementPageModel';
import { ProjectDictionarySelect } from './ProjectDictionarySelect';

const sections = [
  { value: 'basic', label: '基本信息' },
  { value: 'contract', label: '合同与周期' },
  { value: 'team', label: '团队与约束' },
] as const;
const groups = {
  basic: ['projectName', 'clientName', 'vendorName', 'projectType', 'projectGroup', 'currentStage'],
  contract: ['contractAmount', 'startDate', 'endDate', 'paymentTerms'],
  team: ['teamRoles', 'keyConstraints'],
};

interface Props {
  profile?: ProjectManagementProfile;
  onSubmit: (profile: ProjectManagementProfile, enter: boolean) => Promise<boolean>;
  onClose: () => void;
}

export default function ProjectProfileDialog({ profile, onSubmit, onClose }: Props) {
  const formId = useId();
  const { showToast } = useToast();
  const [draft, setDraft] = useState(profile || defaultProfile);
  const [section, setSection] = useState<keyof typeof groups>('basic');
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState<ProjectManagementDictionaries>({ projectTypes: builtInProjectTypes, projectGroups: [] });
  useEffect(() => {
    let alive = true;
    window.yibiao!.projectManagement.readDictionaries().then(result => {
      if (alive) setOptions(result);
    }).catch(() => { if (alive) showToast('未能读取自定义分类，仍可填写项目资料', 'info'); });
    return () => { alive = false; };
  }, [showToast]);

  const creating = !profile;
  const canSave = !saving && Boolean(draft.projectName.trim());
  const dateOrderInvalid = /^\d{4}-\d{2}-\d{2}$/.test(draft.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(draft.endDate)
    && draft.endDate < draft.startDate && (draft.startDate !== profile?.startDate || draft.endDate !== profile?.endDate);

  async function submit() {
    if (!canSave) return;
    if (dateOrderInvalid) { setSection('contract'); return; }
    setSaving(true);
    const success = await onSubmit({ ...draft, projectName: draft.projectName.trim() }, false);
    if (success) onClose();
    else setSaving(false);
  }

  const field = ({ key, label, placeholder, multiline, wide }: typeof profileFields[number]) => {
    const value = draft[key];
    const change = (next: string) => setDraft(prev => ({ ...prev, [key]: next }));
    const date = (key === 'startDate' || key === 'endDate') && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value));
    const long = wide || key === 'projectName' || key === 'contractAmount' || key === 'currentStage';
    if (key === 'projectType' || key === 'projectGroup') {
      const type = key === 'projectType';
      return <div className="pm-field yb-project-field" key={key}>
        <span>{label}</span>
        <ProjectDictionarySelect value={value} onChange={change} disabled={saving} clearable={!type}
          options={type ? options.projectTypes : options.projectGroups}
          placeholder={type ? '选择项目类型' : '选择项目分组'} addLabel={type ? '新增类型' : '新增分组'} />
      </div>;
    }
    return <label className={`pm-field${long ? ' pm-wide' : ''}`} key={key}>
      <span>{label}</span>
      {multiline
        ? <textarea value={value} rows={4} maxLength={key === 'paymentTerms' ? 3000 : 5000}
            placeholder={placeholder} onChange={e => change(e.target.value)} disabled={saving} />
        : <input value={value} type={date ? 'date' : 'text'} required={key === 'projectName'} autoFocus={key === 'projectName'}
            placeholder={placeholder} autoComplete="off" disabled={saving}
            maxLength={key === 'currentStage' ? 80 : key === 'contractAmount' ? 120 : key.endsWith('Date') ? 40 : 160}
            onChange={e => change(e.target.value)} />}
    </label>;
  };

  if (creating) return <ProjectCreateDialog title="新建协作项目" description="创建后可在项目档案中补充合同、周期和团队信息。"
    name={draft.projectName} maxLength={160} placeholder="例如，滨江科创园平台实施项目"
    onNameChange={projectName => setDraft(current => ({ ...current, projectName }))}
    moreHint="客户、交付方、项目类型和分组" more={profileFields.slice(1, 5).map(field)}
    detailsChanged={profileFields.slice(1, 5).some(({ key }) => draft[key] !== defaultProfile[key])}
    onCancel={onClose} onCreate={async (projectName, enter) => {
      if (await onSubmit({ ...draft, projectName }, enter)) onClose();
    }} />;

  return <AppDialog open cardClassName="pm-dialog pm-profile-dialog"
    title="项目档案" preventClose={saving} onOpenChange={open => { if (!open) onClose(); }}
    description={<span className="pm-visually-hidden">各阶段共用这份档案。</span>}
    actions={<>
      <button type="button" className="secondary-action" disabled={saving} onClick={onClose}>取消</button>
      <button type="submit" form={formId} className="primary-action" disabled={!canSave}>
        {saving ? '保存中…' : '保存档案'}
      </button>
    </>}>
    <WorkspaceViewControl label="档案栏目" options={sections} value={section} onChange={setSection} />
    <form className="pm-form" id={formId} onSubmit={event => { event.preventDefault(); void submit(); }}>
      {profileFields.filter(item => groups[section].includes(item.key)).map(field)}
      {section === 'contract' && dateOrderInvalid && <p className="pm-warning pm-wide" role="alert">结束日期不能早于开始日期</p>}
      {!draft.projectName.trim() && section !== 'basic' && <button className="pm-tool pm-wide" type="button" onClick={() => setSection('basic')}>请先填写项目名称</button>}
    </form>
  </AppDialog>;
}
