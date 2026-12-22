import { useState } from 'react';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import type { RequirementImpact, TenderUpdateSelection } from '../../../shared/types/contracts/tenderRequirements';

type Pane = 'chapters' | 'changes' | 'facts' | 'edits';
interface Props {
  preview: RequirementImpact;
  conflicts: number;
  expansion: boolean;
  saving: boolean;
  back: () => void;
  apply: (selection: TenderUpdateSelection) => Promise<void>;
}

const names = { added: '新增', changed: '修改', removed: '不再采用' };
const pageSize = 80;

export default function TenderImpactDialog({ preview, saving, back, apply, conflicts, expansion }: Props) {
  const { confirm } = useAppDialog();
  const { changes, chapters, facts, edits } = preview;
  const [pane, setPane] = useState<Pane>(chapters.length ? 'chapters' : 'changes');
  const [limit, setLimit] = useState(pageSize);
  const [keepFacts, setKeepFacts] = useState(!!facts.length && !changes.length && !preview.scopeChanged);
  const [checked, setChecked] = useState<number[]>([]);
  const [sectionsOnly, setSectionsOnly] = useState(false);
  const suggestions = changes.filter(row => row.suggestSection);
  const visible = sectionsOnly ? suggestions : changes;
  const indices = checked.filter(i => keepFacts || edits[i].kind === 'chapter');
  const selected = new Set(indices);
  const changedChapters = new Set(indices.filter(i => edits[i].kind === 'chapter').map(i => edits[i].id));
  const chapterStatus = (id: string, hasText: boolean) =>
    !hasText ? '未写正文' : changedChapters.has(id) ? '部分更新' : '保留正文';
  const matched = chapters.filter(row => row.count).length;
  const tabs: [Pane, string][] = [
    ['changes', '条款变化 ' + changes.length],
    ['chapters', '关联章节 ' + matched + '/' + chapters.length],
    ['facts', '关联事实 ' + facts.filter(row => row.count).length + '/' + facts.length],
    ['edits', '修改建议 ' + edits.length],
  ];
  const targets = pane === 'facts' ? facts : chapters;
  const total = pane === 'changes' ? visible.length : pane === 'edits' ? edits.length : targets.length;
  const factHint = !facts.length ? '请按新要求生成事实大纲。'
    : keepFacts ? '保留现有事实大纲，请复核未修改的事实。'
      : '将清空现有 ' + facts.length + ' 个事实大项，需重新生成。';
  const resetHint = expansion ? '将清空旧解析、核对报告和生成断点，原方案和目录保留。'
    : '将清空旧解析、商务草稿、报告、附表、调整记录和生成断点，目录保留。';

  async function submit() {
    const bodyCount = indices.filter(i => edits[i].kind === 'chapter').length;
    const editHint = indices.length
      ? '将修改 ' + (indices.length - bodyCount) + ' 处事实和 ' + bodyCount + ' 处正文（可能包含手动编辑）。未选中的正文保留。'
      : '全部正文保留，不会自动重写。';
    const accepted = await confirm({
      title: indices.length ? '切换依据并应用所选修改？' : '确定切换写作依据？',
      description: '改用「' + preview.to + '」后需重新解析招标要求。' + factHint + editHint + resetHint +
        '操作前自动备份，可从项目列表的「项目快照」恢复。',
      cancelLabel: '取消',
      confirmLabel: indices.length ? '确认应用修改' : '确认切换依据',
      danger: true,
    });
    if (accepted) await apply({ keepFacts, indices });
  }

  return (
    <AppDialog open title="切换写作依据" cardClassName="requirements-dialog"
      description="核对变更后再切换。仅应用勾选的修改，自动保存项目快照并检查全文一致性。"
      preventClose={saving} onOpenChange={v => { if (!v && !saving) back(); }}
      actions={<>
        <span className="requirements-summary" role="status">已选 {indices.length} 处修改</span>
        <button type="button" disabled={saving} className="secondary-action" onClick={back}>返回核对</button>
        <button type="button" disabled={saving} className="primary-action" onClick={() => void submit()}>
          {saving ? '正在应用…' : indices.length ? '切换并更新' : '确认切换'}
        </button>
      </>}
    >
      <section className="requirements-body basis-impact" aria-busy={saving}>
        <div className="basis-transition">
          <span>{preview.from}</span> → <strong>{preview.to}{preview.count ? ' · ' + preview.count + ' 条要求' : ''}</strong>
          {!!facts.length && <label>
            <input type="checkbox" checked={keepFacts} disabled={saving} onChange={e => {
              setKeepFacts(e.target.checked);
              if (!e.target.checked) setChecked(prev => prev.filter(i => edits[i].kind !== 'fact'));
            }} />
            保留现有事实大纲
          </label>}
        </div>
        <p>{preview.scopeChanged && '标段范围有变化，请人工核对。'}{factHint}{resetHint}切换后需重新解析招标要求。</p>
        <div className="basis-tabs" role="group" aria-label="查看影响范围">
          {tabs.map(([id, name]) => <button type="button" key={id} aria-pressed={pane === id}
            onClick={() => { setPane(id); setLimit(pageSize); }}>{name}</button>)}
        </div>
        {pane === 'changes' ? <div className="basis-summary">
          <p>{Object.entries(names).map(([key, name]) => name + ' ' + changes.filter(c => c.kind === key).length).join(' · ')}
            {' · 已核对冲突 ' + conflicts}</p>
          {!!suggestions.length && <button type="button" aria-pressed={sectionsOnly}
            onClick={() => { setSectionsOnly(!sectionsOnly); setLimit(pageSize); }}>
            {sectionsOnly ? '显示全部变化' : '建议补充章节 ' + suggestions.length}
          </button>}
        </div> : pane === 'edits' ? <p>仅建议替换表述明确且单位一致的数值。逐项核对后勾选，其他内容请人工复核。</p>
          : <p>按标题、提示词和原文匹配，未命中也请核对。{pane === 'chapters' && '不会自动增删目录。'}</p>}
        <div className="requirements-list" key={pane + String(sectionsOnly)} tabIndex={0}>
          {pane === 'changes' ? visible.slice(0, limit).map((row, i) => <article key={i}>
            <strong>{names[row.kind]} · {row.title}</strong>
            {row.suggestSection && <b>未找到同名内容，建议核对是否补充章节</b>}
            {row.before.map((item, j) => <p key={j}>原要求　{item.text}<small>{item.citations.join('、')}</small></p>)}
            {row.after.map((item, j) => <p key={j}>新要求　{item.text}<small>{item.citations.join('、')}</small></p>)}
          </article>) : pane === 'edits' ? edits.slice(0, limit).map((edit, i) => {
            const fact = edit.kind === 'fact';
            return <article key={i}>
              <label>
                <input type="checkbox" checked={selected.has(i)} disabled={saving || (fact && !keepFacts)}
                  onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(id => id !== i))} />
                <strong>{fact ? '事实 · ' : edit.id + ' · '}{edit.title}</strong>
                {fact && !keepFacts && <small>请先勾选保留现有事实大纲</small>}
              </label>
              <p>{edit.original} → <b>{edit.proposed}</b></p>
              <small>{changes[edit.change].after[0].citations.join('、')}</small>
            </article>;
          }) : targets.slice(0, limit).map(row => <div key={row.id}>
            <span>{pane === 'chapters' && row.id + '　'}{row.title}
              {row.count > 0 && <small>{row.topics.map(id => changes[id].title).join('、')}{row.count > row.topics.length && '…'}</small>}
            </span>
            <small>{pane === 'chapters' ? chapterStatus(row.id, row.hasText) : keepFacts ? '保留' : '将清空'}</small>
            <b>{row.count ? '关联 ' + row.count + ' 项' : '未命中'}</b>
          </div>)}
          {!total && <p className="requirements-blank">{{
            changes: '有效要求无内容变化。', chapters: '尚未生成目录。', facts: '暂无事实大纲。',
            edits: preview.scopeChanged ? '新旧标段范围不一致，请人工核对数值。'
              : '没有可直接替换的数值，请在关联章节和事实大纲中复核。',
          }[pane]}</p>}
          {total > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>继续显示（剩余 {total - limit} 项）</button>}
        </div>
      </section>
    </AppDialog>
  );
}
