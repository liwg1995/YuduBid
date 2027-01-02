import { useState } from 'react';
import { LockClosedIcon, LockOpen1Icon } from '@radix-ui/react-icons';
import { citationOptions, degreeOptions, degreeTypeOptions, researchTypeOptions, stageOptions, writingScopeOptions } from '../model/thesisTutorPanelConfig';
import { FormFields, Sheet, Tabs, type Groups, type Tool, type ToolProps } from './ThesisTutorParts';

const sections: Groups = {
  基本信息: [
    { key: 'title', label: '论文题目', limit: 300, wide: true, placeholder: '还没定题可以留空' },
    { key: 'discipline', label: '专业', limit: 120, placeholder: '例如，公共管理' },
    { key: 'direction', label: '研究方向', limit: 200 },
    { key: 'degree', label: '学历层次', options: degreeOptions },
    { key: 'degreeType', label: '学位类型', options: degreeTypeOptions },
    { key: 'stage', label: '当前进度', options: stageOptions, wide: true },
  ],
  写作要求: [
    { key: 'researchType', label: '研究类型', options: researchTypeOptions },
    { key: 'writingScope', label: '成稿范围', options: writingScopeOptions },
    { key: 'targetWordCount', label: '目标字数', limit: 80, placeholder: '例如，约 2 万字' },
    { key: 'language', label: '语言', limit: 40 },
    { key: 'citationFormat', label: '引用格式', options: citationOptions, wide: true },
  ],
  研究与数据: [
    { key: 'researchQuestions', label: '研究问题', rows: 2, limit: 3000 },
    { key: 'methodologyNotes', label: '研究方法', rows: 2, limit: 3000 },
    { key: 'dataSources', label: '数据来源', rows: 2, limit: 3000 },
    { key: 'dataIntegrityNotes', label: '数据真实性与使用限制', rows: 2, limit: 3000 },
  ],
  目录与文献: [
    { key: 'outlinePlan', label: '论文目录', limit: 5000, rows: 6, placeholder: '每行一章。首次填写时会创建章节，已有章节可在资料库中补充。' },
    { key: 'literatureNotes', label: '文献笔记', limit: 5000, rows: 5 },
  ],
  学校与导师: [
    { key: 'schoolRequirements', label: '学校要求', limit: 3000, rows: 3 },
    { key: 'advisorPreferences', label: '导师要求', limit: 3000, rows: 3 },
    { key: 'milestones', label: '重要时间节点', limit: 2000, rows: 3 },
  ],
};

export function ThesisTutorProfilePanel({ state, busy, run, close, title, group: initialGroup }:
  ToolProps & Extract<Tool, { kind: 'profile' }>) {
  const [group, setGroup] = useState<string>(initialGroup || '基本信息');
  const [draft, setDraft] = useState(() => title ? { ...state.profile, title } : state.profile);
  const locked = Boolean(state.profileLocked);
  const changed = (Object.keys(draft) as Array<keyof typeof draft>).some(key => draft[key] !== state.profile[key]);
  const save = async (lock: boolean) => {
    const ok = await run('保存论文档案', async api => {
      const result = changed && !locked ? await api.saveProfile(draft) : undefined;
      if (lock !== locked) return api.saveProfileLock({ locked: lock });
      return result;
    }, lock ? '论文档案已锁定' : locked ? '论文档案已解锁' : '论文档案已保存');
    if (ok && !locked) close();
  };
  return <Sheet title="论文档案" changed={changed} busy={busy} close={close}
    actions={<>
      <button type="button" className="tt-btn tt-push" disabled={busy} onClick={() => void save(!locked)}>
        {locked ? <><LockOpen1Icon />解锁档案</> : <><LockClosedIcon />{changed ? '保存并锁定' : '锁定档案'}</>}
      </button>
      <button type="button" className="secondary-action" disabled={busy} onClick={close}>{locked ? '关闭' : '取消'}</button>
      {!locked && <button type="button" className="primary-action" disabled={busy || !changed} onClick={() => void save(false)}>保存档案</button>}
    </>}>
    <Tabs labels={Object.keys(sections)} label="档案分组" selected={group} onSelect={setGroup} />
    <div className="tt-body" key={group}>
      {locked && <p className="tt-note">档案已锁定，解锁后可以修改。</p>}
      <FormFields fields={sections[group]} value={draft} disabled={busy || locked}
        update={(key, value) => setDraft(current => ({ ...current, [key]: value }))} />
    </div>
  </Sheet>;
}
