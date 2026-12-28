import { isBookProtected } from '../../../shared/utils/planChapters.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftIcon, MagnifyingGlassIcon, MagicWandIcon } from '@radix-ui/react-icons';
import type { OutlineItem } from '../../../shared/types';
import type { BidQualityReport, QualityIssue, QualityPlace } from '../../../shared/types/contracts/bidQuality';
import { useAppDialog, useToast } from '../../../shared/ui';
import './qualityChapters.css';

type Props = {
  report: BidQualityReport;
  chapters: OutlineItem[];
  projectId: string;
  initialIssue?: QualityIssue;
  disabled: boolean;
  onBusy: (value: boolean) => void;
  onBack: () => void;
  onPreview: () => void;
  onJump: (place: QualityPlace) => void;
};

const categories = {
  scoring: '评分覆盖',
  deviation: '要求偏离',
  body: '正文质量',
  facts: '事实与资信',
  consistency: '一致性',
  figures: '配图',
  forms: '整册表单',
};
export const referenceLabels = { tender: '招标依据', fact: '全局事实', knowledge: '知识库原文', material: '项目资信快照' };
const editable = (issue: QualityIssue) => !issue.evidence && issue.level !== 'pending' && issue.category !== 'figures' && issue.category !== 'forms';
const quoteText = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, '$1');

export function WritingAdvice({ writing }: { writing: NonNullable<QualityIssue['writing']> }) {
  return <div className="quality-advice"><strong>修改建议</strong>{writing.suggestion}</div>;
}

export function ReviewEvidence({ issue, nodeId }: { issue: QualityIssue; nodeId: string }) {
  const local = issue.places.filter((p) => p.id === nodeId && p.quote);
  const others = issue.places.filter((p) => p.id !== nodeId && p.quote);
  return (
    <div className="chapter-evidence">
      <p>{issue.detail}</p>
      {issue.writing && <WritingAdvice writing={issue.writing} />}
      {issue.source && (
        <p>
          <b>招标原文</b>
          {issue.source}
        </p>
      )}
      {issue.references?.map((ref, i) => (
        <p key={i}>
          <b>
            {referenceLabels[ref.kind]} · {ref.title}
            {ref.value && ' · ' + ref.value}
          </b>
          {ref.quote}
        </p>
      ))}
      {local.map((p, i) => (
        <p key={i}>
          <b>本节原文</b>
          {quoteText(p.quote)}
        </p>
      ))}
      {!!others.length && (
        <details>
          <summary>对照其他章节（{others.length} 处）</summary>
          {others.map((p, i) => (
            <p key={i}>
              <b>
                {p.id} {p.title}
              </b>
              {quoteText(p.quote)}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

function groupByChapter(report: BidQualityReport, chapters: OutlineItem[], initialIssue?: QualityIssue) {
  const groups = new Map<string, number[]>();
  report.issues.forEach((issue, i) => {
    for (const id of new Set(issue.places.map((place) => place.id))) {
      if (!groups.has(id)) groups.set(id, []);
      const indices = groups.get(id)!;
      if (issue === initialIssue) indices.unshift(i);
      else indices.push(i);
    }
  });
  return chapters.filter((c) => groups.has(c.id)).map((chapter) => ({ chapter, indices: groups.get(chapter.id)! }));
}

export default function QualityChapters({
  report,
  chapters,
  projectId,
  initialIssue,
  disabled,
  onBusy,
  onBack,
  onPreview,
  onJump,
}: Props) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState(initialIssue?.places[0]?.id);
  const [selected, setSelected] = useState<number[]>([]);
  const [instruction, setInstruction] = useState('');
  const groups = useMemo(() => groupByChapter(report, chapters, initialIssue), [report, chapters, initialIssue]);
  const needle = query.trim().toLowerCase();
  const visible = groups.filter(
    ({ chapter, indices }) =>
      !needle ||
      (chapter.id + ' ' + chapter.title).toLowerCase().includes(needle) ||
      indices.some((i) => report.issues[i].title.toLowerCase().includes(needle)),
  );
  const current =
    groups.find((g) => g.chapter.id === focus) ||
    groups.find((g) => !isBookProtected(g.chapter) && g.chapter.content?.trim() && g.indices.some((i) => editable(report.issues[i]))) ||
    groups[0];
  const chapter = current?.chapter;
  const shown = !!current && visible.includes(current);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }, [chapter?.id, needle]);
  const hasText = !!chapter?.content?.trim();
  const canRewrite = shown && !isBookProtected(chapter) && hasText && current.indices.some((i) => editable(report.issues[i]));
  const picked = current?.indices.filter((i) => selected.includes(i) && editable(report.issues[i])) || [];
  const title = chapter && chapter.id + ' ' + chapter.title;

  async function start() {
    if (!canRewrite || !picked.length || disabled) return;
    const api = window.yibiao!.technicalPlan;
    onBusy(true);
    try {
      const existing = await api.contentRevision({ action: 'inspect', projectId });
      if (existing.draft || (existing.task && ['running', 'stopping', 'pausing'].includes(existing.task.status))) {
        if (
          await confirm({
            title: '已有修改预览',
            description: '本次尚未发起重写。请先处理「全文调整」中的任务或预览，再继续复核。',
            confirmLabel: '查看已有预览',
          })
        )
          onPreview();
        return;
      }
      if (
        !(await confirm({
          title: '生成本节的重写预览？',
          description: `将把第 ${chapter.id} 节的标题、可编辑文字、所选 ${picked.length} 项问题和相关依据（含招标引文及跨章摘录）、补充要求发送给已配置的文本模型，可能消耗额度。只生成预览，确认应用后才修改本节。`,
          confirmLabel: '生成预览',
        }))
      )
        return;
      await api.contentRevision({
        action: 'review',
        projectId,
        fingerprint: report.fingerprint,
        nodeId: chapter.id,
        indices: picked,
        instruction,
      });
      onPreview();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法生成重写预览，请重试。', 'error');
    } finally {
      onBusy(false);
    }
  }

  return (
    <>
      <div className="quality-workspace chapter-review">
        <aside className="quality-sidebar">
          <div className="quality-filter">
            <label>
              <MagnifyingGlassIcon aria-hidden="true" />
              <input
                type="search"
                placeholder="搜索章节或问题"
                aria-label="搜索章节或问题"
                disabled={disabled}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          <div className="chapter-review-count">
            涉及 {groups.length} 节{needle && ' · 匹配 ' + visible.length + ' 节'}
          </div>
          <div className="quality-items" aria-label="涉及章节" ref={list}>
            {visible.map(({ chapter: c, indices }) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={c.id === chapter.id}
                title={c.id + ' ' + c.title}
                disabled={disabled}
                onClick={() => {
                  if (c.id === chapter.id) return;
                  setFocus(c.id);
                  setSelected([]);
                  setInstruction('');
                }}
              >
                <strong>
                  {c.id} {c.title}
                </strong>
                <small>
                  {indices.length} 项 ·{' '}
                  {c.content?.trim()
                    ? Array.from(new Set(indices.map((i) => categories[report.issues[i].category]))).join('、')
                    : '正文为空'}
                </small>
              </button>
            ))}
            {!visible.length && <div className="quality-blank">没有匹配的章节</div>}
          </div>
        </aside>
        {!shown ? (
          <div className="quality-blank">
            {visible.length ? '请选择匹配的章节查看问题' : '请更换搜索词或清空搜索框'}
          </div>
        ) : (
          <section className="chapter-review-body" aria-label="本节问题与依据">
            <header>
              <strong title={title}>{title}</strong>
              <span>{current.indices.length} 项</span>
            </header>
            <div className="chapter-review-scroll" key={chapter.id}>
              {current.indices.map((index) => {
                const item = report.issues[index],
                  place = item.places.find((p) => p.id === chapter.id)!;
                const checked = selected.includes(index);
                return (
                  <div key={index} className="chapter-issue" data-picked={checked}>
                    <div className="chapter-issue-meta">
                      <span>
                        <b data-level={item.level}>
                          {item.level === 'important'
                            ? '优先处理'
                            : item.level === 'pending'
                              ? '检查待补'
                              : '人工复核'}
                        </b>
                        {categories[item.category]}
                      </span>
                      <button type="button" disabled={disabled} onClick={() => onJump(place)}>
                        {hasText ? '查看原文' : '打开章节'}
                      </button>
                    </div>
                    <label>
                      {canRewrite && editable(item) && (
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() =>
                            setSelected(checked ? selected.filter((i) => i !== index) : [...selected, index])
                          }
                        />
                      )}
                      <strong>{item.title}</strong>
                    </label>
                    <ReviewEvidence issue={item} nodeId={chapter.id} />
                  </div>
                );
              })}
            </div>
            {canRewrite ? (
              <label className="chapter-direction">
                补充要求（选填）
                <textarea
                  maxLength={1000}
                  rows={2}
                  disabled={disabled}
                  value={instruction}
                  placeholder="例如，按最新补遗统一交付期限，保留其他承诺。"
                  onChange={(event) => setInstruction(event.target.value)}
                />
              </label>
            ) : (
              <div className="chapter-direction">
                {isBookProtected(chapter) ? '请打开章节，按已确认的处理方式核对原件并手工填写。' : !hasText
                  ? '本节暂无可改写的正文，请打开章节生成或编辑。'
                  : '本节问题需人工处理，请打开对应原文核对。'}
              </div>
            )}
          </section>
        )}
      </div>
      <div className="app-dialog-actions">
        <small>{shown && `本节已选 ${picked.length} 项`}</small>
        <button type="button" className="secondary-action" disabled={disabled} onClick={onBack}>
          <ArrowLeftIcon /> 返回报告
        </button>
        <button
          type="button"
          className="primary-action"
          disabled={!picked.length || !canRewrite || disabled}
          onClick={start}
        >
          <MagicWandIcon /> AI 重写本节
        </button>
      </div>
    </>
  );
}
