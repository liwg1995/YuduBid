import { useMemo, useState, type FormEvent } from 'react';
import { AppDialog, useToast } from '../../../shared/ui';
import type { OutlineItem } from '../../../shared/types/outline';
import type { PlanExpansionChapterInput, PlanExpansionChapterPosition, PlanExpansionPreview } from '../../../shared/types/contracts/technicalPlan';
import ExpansionChapterTree from './ExpansionChapterTree';

interface Props {
  onManage: (action:'up'|'down'|'delete'|'merge'|'join') => void;
  owners?: Record<string,string>;
  chapters: OutlineItem[];
  sections: PlanExpansionPreview['sections'];
  active?: OutlineItem;
  onSelect: (id: string) => void;
  disabled: boolean;
  onSave: (input: PlanExpansionChapterInput) => Promise<void>;
}

const emptySelection: string[] = [];
const ignoreSelection = () => {};
const positionLabels = { root: '新建一级目录', sibling: '新增同级', child: '新增子级' };
const fieldId = 'expansion-directory-form';

export default function ExpansionDirectoryWorkspace({ owners, onManage, chapters, sections, active, onSelect, disabled, onSave }: Props) {
  const { showToast } = useToast();
  const [form, setForm] = useState<PlanExpansionChapterInput>();
  const [saving, setSaving] = useState(false);
  const metadata = useMemo(() => new Map(sections.map(section => [section.id, section])), [sections]);
  const activeSection = active ? metadata.get(active.id) : undefined;
  const level = active?.expansionLevel ?? activeSection?.level;
  const title = activeSection?.title ?? active?.title;
  const contextualActions = Boolean(level && !activeSection?.synthetic);
  const children = useMemo(() => {
    if (!level || !active) return [];
    const result: OutlineItem[] = [];
    let directLevel = Infinity;
    for (let index = chapters.findIndex(chapter => chapter.id === active.id) + 1; index < chapters.length; index++) {
      const chapter = chapters[index];
      const childLevel = chapter.expansionLevel ?? metadata.get(chapter.id)?.level ?? 1;
      if (childLevel <= level) break;
      if (childLevel <= directLevel) {
        result.push(chapter);
        directLevel = childLevel;
      }
    }
    return result;
  }, [active, chapters, level, metadata]);

  const create = (position: PlanExpansionChapterPosition) => {
    setForm({ position, anchorId: active?.id, title: '', prompt: '' });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form?.title.trim() || !form.prompt.trim() || saving || disabled) return;
    setSaving(true);
    try {
      await onSave(form);
      setForm(undefined);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '目录保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <div className="expansion-document-toolbar">
      <h2>目录识别与补充</h2>
      <span>确认原稿目录，为需要补写的章节设置正文生成提示词。</span>
    </div>
    <div className="plan-expansion-workspace expansion-directory-workspace">
      <aside className="plan-expansion-chapters">
        <header className="plan-expansion-selection expansion-directory-toolbar">
          <strong>方案目录 <small>{chapters.length} 项</small></strong>
          <div>
            <button type="button" className="primary-action" disabled={disabled} onClick={() => create('root')}>新建一级目录</button>
            <button type="button" className="secondary-action" disabled={disabled || !contextualActions} onClick={() => create('sibling')}>新增同级</button>
            <button type="button" className="secondary-action" disabled={disabled || !contextualActions || level === 9} onClick={() => create('child')}>新增子级</button>
          </div>
        </header>
        <ExpansionChapterTree chapters={chapters} sections={sections} activeId={active?.id} selected={emptySelection}
          disabled={false} selecting={false} showPreview={false} onActive={onSelect} onSelect={ignoreSelection} />
      </aside>
      <section className="plan-expansion-reading expansion-directory-details" aria-label="目录信息">
        {active && <>
          <header>
            <h2>{title}</h2>
            <span>{activeSection?.synthetic ? '原稿正文' : owners?.[active.id] ? 'AI 自动目录' : active.expansionLevel ? '手动或历史新增目录' : '原稿目录'}{level && !activeSection?.synthetic ? ` · 第 ${level} 级` : ''}</span>
          </header>
          {active.expansionLevel ? <>
            <div className="expansion-directory-detail-heading">
              <h3>正文生成提示词</h3>
              <button type="button" className="secondary-action" disabled={disabled} onClick={() => setForm({ id: active.id, title: active.title, prompt: active.description })}>编辑目录</button>
            </div>
            <div className="expansion-inline-tools">
              {(['up','down','join','merge','delete'] as const).map((key,index) =>
                <button key={key} type="button" className={key==='delete'?'danger-action':'secondary-action'}
                  disabled={disabled || (index > 1 && !!children.length)} onClick={()=>onManage(key)}>
                  {['上移','下移','合并到上一同级','合并回父节','删除目录'][index]}
                </button>)}
            </div>
            <p className="expansion-directory-prompt">{active.description}</p>
          </> : null}
          <h3>下级目录</h3>
          {children.length ? <ul>{children.map(child => <li key={child.id}>
            <button type="button" onClick={() => onSelect(child.id)}>{metadata.get(child.id)?.title || child.title}</button>
          </li>)}</ul> : <p className="expansion-directory-empty">暂无下级目录</p>}
        </>}
      </section>
    </div>
    <AppDialog open={Boolean(form)} onOpenChange={next => { if (!next) setForm(undefined); }}
      title={form && 'position' in form ? positionLabels[form.position] : '编辑新增目录'}
      description={form && 'position' in form && form.position !== 'root' ? `所选目录：${title}` : '提示词将在第六步生成对应章节正文时使用。'}
      preventClose={saving}
      actions={<>
        <button type="button" className="secondary-action" disabled={saving} onClick={() => setForm(undefined)}>取消</button>
        <button type="submit" form={fieldId} className="primary-action" disabled={saving || disabled || !form?.title.trim() || !form.prompt.trim()}>
          {saving ? '正在保存…' : '保存目录'}
        </button>
      </>}>
      {form && <form className="expansion-directory-form" id={fieldId} onSubmit={event => void submit(event)}>
        <label>章节标题
          <input value={form.title} required maxLength={120} disabled={saving}
            onChange={event => setForm({ ...form, title: event.target.value })} />
        </label>
        <label>正文生成提示词
          <textarea value={form.prompt} required maxLength={4000} rows={5} disabled={saving}
            placeholder="例如，说明回滚触发条件、执行顺序、数据恢复和验收方法。"
            onChange={event => setForm({ ...form, prompt: event.target.value })} />
        </label>
      </form>}
    </AppDialog>
  </>;
}
