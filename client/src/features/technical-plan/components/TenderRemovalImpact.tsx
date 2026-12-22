import { useState } from 'react';
import { reviewScope } from '../../../shared/utils/tenderReviewScope.mjs';
import type { TenderRemovalImpact as Impact, TenderReviewScope } from '../../../shared/types/contracts/tenderRequirements';

type Change = Impact['changes'][number];
const pageSize = 40;

function advice(change: Change) {
  if (change.uncertain) return '请先核对这项要求适用的标段，再判断是否需要改动本节。';
  if (change.kind === 'removed') return '主文件中未找到对应要求。请核对是否保留相关承诺，避免误删仍需履行的内容。';
  if (change.kind === 'added') return '改回主文件后此项重新生效，请核对本节是否已作响应。';
  return '请对照主文件核实本节的表述和适用条件，尤其注意范围、单位和例外。';
}

function Evidence({ change }: { change: Change }) {
  return (
    <details>
      <summary>{change.title} · 查看依据</summary>
      {change.before.map((row, i) => <p key={i}>原要求　{row.text}<small>{row.citations.join('、')}</small></p>)}
      {change.after.map((row, i) => <p key={i}>主文件　{row.text}<small>{row.citations.join('、')}</small></p>)}
      <p>{advice(change)}</p>
    </details>
  );
}

interface Props {
  impact: Impact;
  checked: number[];
  disabled: boolean;
  onChange: (indices: number[]) => void;
  review: (scope: TenderReviewScope) => void;
  running: boolean;
  notice: string;
  completed: number;
}

export const scopeLabels = { related: '关联章节', custom: '指定章节', all: '全文' } as const;

type ReviewProps = Pick<Props, 'review' | 'disabled' | 'running' | 'notice' | 'completed'> & {
  plan: NonNullable<Impact['aiPlan']>;
};

function ReviewSelector({ plan, review, disabled, running, notice, completed }: ReviewProps) {
  const related = plan.options.filter(row => row.related).length;
  const [mode, setMode] = useState<TenderReviewScope['mode']>(related ? 'related' : 'custom');
  const [ids, setIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const scope: TenderReviewScope = mode === 'custom' ? { mode, ids } : { mode };
  const { batches, chapters, includesOriginal } = reviewScope(plan, scope);
  const locked = disabled || completed > 0;
  const matches = plan.options.filter(row => (row.id + ' ' + row.title).toLowerCase().includes(query.trim().toLowerCase()));
  const selected = new Set(ids);
  const modes = Object.keys(scopeLabels) as TenderReviewScope['mode'][];
  return (
    <div className="tender-deep-review">
      <div className="tender-review-scope" role="radiogroup" aria-label="AI 复核范围">
        <strong>AI 复核范围</strong>
        {modes.map(value => (
          <label key={value}>
            <input type="radio" name="tender-review-scope" value={value} checked={mode === value}
              disabled={locked || (value === 'related' && !related)} onChange={() => setMode(value)} />
            {scopeLabels[value]}{value === 'related' ? ' (' + related + ')' : value === 'all' ? ' (' + plan.chapters + ')' : ''}
          </label>
        ))}
      </div>
      {mode === 'custom' && (
        <div className="tender-review-picker">
          <div className="tender-review-filter">
            <input type="search" placeholder="搜索章节编号或标题" aria-label="搜索复核章节" value={query}
              onChange={e => setQuery(e.target.value)} />
            <button type="button" className="secondary-action" disabled={locked || !matches.some(row => !selected.has(row.id))}
              onClick={() => setIds([...new Set([...ids, ...matches.map(row => row.id)])])}>全选搜索结果</button>
            <button type="button" className="secondary-action" disabled={locked || !ids.length}
              onClick={() => setIds([])}>清空选择</button>
          </div>
          <div className="tender-review-list" role="group" aria-label="选择送审章节">
            {!matches.length && <small>未找到匹配的章节，请更换关键词。</small>}
            {matches.map(({ id, title, related, includesOriginal }) => (
              <label key={id}>
                <input type="checkbox" value={id} checked={selected.has(id)} disabled={locked}
                  onChange={e => setIds(e.target.checked ? [...ids, id] : ids.filter(item => item !== id))} />
                <span>{!/^(docx_|expansion-new-)/.test(id) && id + '　'}{title}</span>
                {related && <small>本地关联</small>}
                {includesOriginal && <small>含只读原稿</small>}
              </label>
            ))}
          </div>
        </div>
      )}
      <span>
        <strong aria-live="polite">{chapters ? '送审 ' + chapters + ' 节 · 共 ' + batches + ' 批' +
          (includesOriginal ? ' · 含只读原稿' : '') : '请勾选要复核的章节'}</strong>
        <small>{mode === 'related' ? '仅复核本地发现关联的章节，可能漏掉其他章节的隐含承诺。'
          : mode === 'all' ? '复核全部可读正文，长文可能需要较多时间和费用。' : '选择仅决定发送给模型的范围，不会勾选正文修改。'}</small>
        {!!plan.skipped && <small>有 {plan.skipped} 项条款过长，需人工核对。</small>}
        {notice && <small role="status">{notice}</small>}
        {!!completed && !running && <small>已完成 {completed} / {batches} 批。可继续原范围，返回编辑或关闭后将丢弃复核进度。</small>}
      </span>
      <button type="button" className="secondary-action" disabled={disabled || !batches} onClick={() => review(scope)}>
        {running ? '正在复核…' : completed ? '继续 AI 复核' : 'AI 深度复核'}
      </button>
    </div>
  );
}

export default function TenderRemovalImpact({ impact, checked, disabled, onChange, review, running, notice, completed }: Props) {
  const { scanned, chapters, changes, edits, aiPlan, aiResult } = impact;
  const [limit, setLimit] = useState(pageSize);
  const [onlySuggestions, setOnlySuggestions] = useState(false);
  const byChapter = new Map<string, number[]>();
  edits.forEach(({ id }, index) => {
    if (!byChapter.has(id)) byChapter.set(id, []);
    byChapter.get(id)!.push(index);
  });
  const visible = onlySuggestions ? chapters.filter(row => byChapter.has(row.id)) : chapters;
  return (
    <section className="tender-removal-impact" aria-label="正文影响检查">
      <header>
        <strong>已检查 {scanned} 节正文 · 可能影响 {chapters.length} 节 · 可选修改 {edits.length} 处</strong>
        {!!edits.length && chapters.length > byChapter.size && (
          <label><input type="checkbox" checked={onlySuggestions} onChange={e => {
            setOnlySuggestions(e.target.checked);
            setLimit(pageSize);
          }} />只看可选修改</label>
        )}
      </header>
      <p>{!scanned ? '尚无可检查的正文。' : !chapters.length ? '未找到直接关联，改写或隐含的要求仍需人工复核。'
        : impact.scopeChanged ? '标段范围有变化，仅提示关联章节，请人工核对。'
          : '只修改勾选的内容，其他正文保留。'}
        {scanned > 0 && '改回主文件后，其他附件也会暂停用于写作。'}</p>
      {aiResult ? (
        <div className="tender-deep-review" role="status">
          <span>
            <strong>{scopeLabels[aiResult.scope.mode]}已复核 {aiResult.scope.chapters} / {aiResult.scope.total} 节 · {aiResult.matched ? 'AI 提示 ' + aiResult.matched + ' 处关联 · 新增可选修改 ' + aiResult.editable + ' 处'
              : aiResult.rejected ? 'AI 未返回可核实的关联' : 'AI 复核未发现其他关联'}</strong>
            <small>
              {aiResult.scope.chapters < aiResult.scope.total && '范围外的章节仅做了本地检查。'}
              {!!aiResult.rejected && '已忽略 ' + aiResult.rejected + ' 条无法核实的建议。'}
              {!!aiResult.skipped && '另有 ' + aiResult.skipped + ' 项过长条款未送审。'}
              请核对原句和条款依据，AI 判断可能有误。
            </small>
          </span>
        </div>
      ) : aiPlan?.batches ? (
        <ReviewSelector plan={aiPlan} review={review} disabled={disabled} running={running} notice={notice} completed={completed} />
      ) : aiPlan?.skipped ? <small>有 {aiPlan.skipped} 项条款过长，需人工核对。</small> : null}
      {visible.slice(0, limit).map(row => {
        const choices = byChapter.get(row.id) || [];
        const topics = new Set([...choices.map(i => edits[i].change), ...(row.aiNotes || []).map(n => n.change), ...row.topics]);
        const manual = row.topics.find(topic => !choices.some(i => edits[i].change === topic) &&
          !row.aiNotes?.some(note => note.change === topic));
        const first = manual === undefined ? undefined : changes[manual];
        return (
          <article key={row.id}>
            <strong>{!/^(docx_|expansion-new-)/.test(row.id) && row.id + '　'}{row.title}</strong>
            {row.aiNotes?.map((note, i) => (
              <div key={i} className="tender-ai-note">
                <strong>AI 提示 · {changes[note.change].title}</strong>
                {!choices.some(i => edits[i].original === note.quote && !note.readOnly) &&
                  <p>{note.readOnly ? '原稿参考（只读）' : '正文原句'}　{note.quote}</p>}
                <p>{note.reason}</p>
                <p>建议　{note.advice}</p>
              </div>
            ))}
            {row.sourceExcerpt && !row.aiNotes?.some(note => note.readOnly) && <p>原稿参考（只读）　{row.sourceExcerpt}</p>}
            {first && <>
              {row.excerpt && !row.aiNotes?.length && <p>原文　{row.excerpt}</p>}
              {!choices.length && !row.aiNotes?.length && !row.excerpt && !row.sourceExcerpt && <p>标题或提示词可能相关，未定位到明确的正文原句。</p>}
              <p>建议核对「{first.title}」。{advice(first)}</p>
            </>}
            {choices.map(i => {
              const edit = edits[i];
              return (
                <label key={i} className="tender-removal-choice">
                  <input type="checkbox" disabled={disabled} checked={checked.includes(i)}
                    onChange={e => onChange(e.target.checked ? [...checked, i] : checked.filter(index => index !== i))} />
                  <span>{edit.ai && <b>AI 建议　</b>}{edit.original} <span aria-hidden="true">→</span> <b>{edit.proposed}</b>
                    {edit.removeSentence
                      ? <small>原依据随附件移除。确认不再承诺后才勾选此项。{changes[edit.change].before[0].citations.join('、')}</small>
                      : <small>{changes[edit.change].after[0].citations.join('、')}</small>}
                  </span>
                </label>
              );
            })}
            {[...topics].map(i => <Evidence key={i} change={changes[i]} />)}
            {row.count > topics.size && <small>另有 {row.count - topics.size} 项关联要求，请结合原文复核。</small>}
          </article>
        );
      })}
      {visible.length > limit && (
        <button type="button" className="secondary-action" onClick={() => setLimit(limit + pageSize)}>继续显示剩余 {visible.length - limit} 节</button>
      )}
    </section>
  );
}
