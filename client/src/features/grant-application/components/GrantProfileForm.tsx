import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { useId, useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import { defaultProfile } from '../grantPanels';
import type { GrantApplicationProfile } from '../types';

interface ProfileProps {
  profile?: GrantApplicationProfile;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (profile: GrantApplicationProfile, name: string, enter: boolean) => void | Promise<void>;
}

const choices = {
  level: ['校级', '县级', '市级', '省级', '国家级', '不确定'],
  discipline: ['教育学', '医学/临床', '工程技术', '农业科学', '艺术/体育', '基础科学', '其他'],
  stage: ['准备申报', '已有方向', '已有草稿', '等待评审', '答辩准备', '立项实施'],
};

export default function GrantProfileForm({ profile, busy, error, onCancel, onSave }: ProfileProps) {
  const create = !profile;
  const formId = useId();
  const [name, setName] = useState('');
  const [draft, setDraft] = useState(profile || defaultProfile);
  const [expanded, setExpanded] = useState(false);
  function field(key: keyof GrantApplicationProfile) {
    return {
      value: draft[key],
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
        setDraft(current => ({ ...current, [key]: event.target.value })),
    };
  }
  function choice(key: keyof typeof choices, label: string) {
    return <label><span>{label}</span><select {...field(key)}>
      {Array.from(new Set([...choices[key], draft[key]])).filter(Boolean).map(item => <option key={item}>{item}</option>)}
    </select></label>;
  }
  const direction = <label className={create ? 'is-wide' : 'ga-wide'}><span>研究方向</span>
    <input {...field('direction')} maxLength={500} placeholder={create ? '留空时使用项目名称' : '简要描述研究对象和问题'} />
  </label>;
  const background = <>
    {choice('stage', '申报阶段')}
    <label><span>截止日期</span><input type="date" {...field('deadline')} /></label>
    <label className={create ? 'is-wide' : 'ga-wide'}><span>研究基础</span>
      <textarea {...field('sourceNotes')} rows={3} maxLength={10000} placeholder="已有成果、团队情况、数据来源或申报限制" />
    </label>
  </>;
  if (create) return <ProjectCreateDialog title="新建课题项目" description="研究方向默认使用项目名称，申报信息可在课题档案中补充。"
    name={name} onNameChange={setName} maxLength={100} placeholder="例如，初中数学分层作业设计研究"
    moreHint={`${draft.level} · ${draft.discipline} · ${draft.stage}`}
    more={<>{choice('level', '课题级别')}{choice('discipline', '学科领域')}{direction}{background}</>}
    detailsChanged={Object.entries(defaultProfile).some(([key, initial]) => draft[key as keyof GrantApplicationProfile] !== initial)}
    busy={busy} error={error} onCancel={onCancel}
    onCreate={async (projectName, enter) => onSave({ ...draft, direction: draft.direction.trim() || projectName }, projectName, enter)} />;

  return <AppDialog open title="课题档案" cardClassName="ga-dialog ga-profile" description="各阶段共用这份档案。"
    preventClose={busy} onOpenChange={open => { if (!open) onCancel(); }}
    actions={<>
      <button type="button" className="secondary-action" disabled={busy} onClick={onCancel}>取消</button>
      <button type="submit" form={formId} className="primary-action" disabled={busy}>
        {busy ? '正在保存…' : '保存档案'}
      </button>
    </>}>
    <form id={formId} className="ga-form" onSubmit={event => {
      event.preventDefault();
      if (!busy) void onSave({ ...draft, direction: draft.direction.trim() }, '', false);
    }}>
      <fieldset disabled={busy}>
        {direction}
        {choice('level', '课题级别')}{choice('discipline', '学科领域')}
        <div className="ga-line ga-wide">
          <button type="button" className="ga-tool ga-accent" aria-expanded={expanded} aria-controls={formId + '-more'}
            onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '显示更多'}<ChevronDownIcon /></button>
          {!expanded && <span className="ga-muted">申报阶段、截止日期和研究基础</span>}
        </div>
        <div className="ga-wide ga-fields" hidden={!expanded} id={formId + '-more'}>
          {background}
        </div>
      </fieldset>
      {error && <div className="yb-operation-error" role="alert">{error}</div>}
    </form>
  </AppDialog>;
}
