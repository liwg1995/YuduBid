import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, FileTextIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';
import type { TechnicalPlanProjectPayload, TechnicalPlanState } from '../../../shared/types/contracts/technicalPlan';
import type {
  RequirementDecision,
  RequirementImpact,
  TenderUpdateSelection,
  TenderConsistencyCheck,
  RequirementGroup,
  RequirementSource,
  TenderRequirementReport,
} from '../../../shared/types/contracts/tenderRequirements';
import './tenderRequirementReview.css';
import TenderImpactDialog from './TenderImpactDialog';

type Props = TechnicalPlanProjectPayload & {
  close: () => void;
  applied: (state: TechnicalPlanState, text: string) => void;
};
type Decisions = Record<string, RequirementDecision>;
const statusNames = { scope: '范围待核对', conflict: '内容待核对', amended: '补遗修订', single: '原文' };
const pageSize = 60;
const initialChoice = (g: RequirementGroup) => (g.status === 'single' ? g.options[0].id : g.recommended);
const byId = (rows: RequirementDecision[]): Decisions => Object.fromEntries(rows.map((row) => [row.id, row]));

export default function TenderRequirementReview({ projectId, workflowKind, close, applied }: Props) {
  const [checks, setChecks] = useState<TenderConsistencyCheck[]>([]);
  const [preview, setPreview] = useState<RequirementImpact>();
  const api = window.yibiao!.technicalPlan.reviewTenderRequirements;
  const { confirm } = useAppDialog();
  const [lot, setLot] = useState<string>();
  const [report, setReport] = useState<TenderRequirementReport>();
  const [decisions, setDecisions] = useState<Decisions>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError('');
    setReport(undefined);
    setDecisions({});
    if (!api) {
      setError('请保存当前工作并重启客户端，加载多文件核对功能。');
      setLoading(false);
      return;
    }
    void api({ workflowKind, projectId, action: 'load', lot })
      .then((result) => {
        if (stale) return;
        setReport(result);
        setDecisions(byId(result.decisions));
        setSelected('');
        setPage(0);
        setQuery('');
        setFilter('');
        setCategory('');
      })
      .catch((e) => {
        if (!stale) setError(toChineseErrorMessage(e, '读取多份要求失败'));
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [projectId, workflowKind, lot, attempt, api]);
  const files = useMemo(() => new Map(report?.files.map((file) => [file.id, file])), [report]);
  const entries = useMemo(
    () =>
      report?.groups.map((group) => {
        const sources = group.options.flatMap((o) => o.sources);
        const search = [
          group.title,
          ...group.options.map((option) => option.text),
          ...sources.flatMap((s) => [files.get(s.fileId)?.fileName, s.location, s.heading, s.quote, s.details]),
        ]
          .join('\n')
          .toLowerCase();
        return { group, sources, search };
      }) || [],
    [report, files],
  );
  const pending = entries.filter(({ group }) => !initialChoice(group) && !decisions[group.id]?.choice);
  const dirty =
    !!report &&
    (Object.keys(decisions).length !== report.decisions.length ||
      report.decisions.some(
        (row) => row.category !== decisions[row.id]?.category || row.choice !== decisions[row.id]?.choice,
      ));
  const keyword = query.trim().toLowerCase();
  const visible = entries.filter(({ group, sources, search }) => {
    if (category && category !== (decisions[group.id]?.category || group.category)) return false;
    if (filter === 'check' && initialChoice(group)) return false;
    if (filter === 'amended' && group.status !== 'amended') return false;
    if (filter === 'duplicate' && sources.length === group.options.length) return false;
    if (filter === 'none' && decisions[group.id]?.choice !== 'none') return false;
    return !keyword || search.includes(keyword);
  });
  const maxPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const currentPage = Math.min(page, maxPage);
  const shown = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const active = shown.find((entry) => entry.group.id === selected)?.group || shown[0]?.group;
  const current = active && decisions[active.id];
  const choice = current?.choice ?? (active && initialChoice(active));
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [currentPage, filter, category, query, report?.lot]);
  function update(change: Partial<RequirementDecision>) {
    if (!active || saving) return;
    const decision = {
      ...(current ?? { id: active.id, category: active.category, choice: initialChoice(active) }),
      ...change,
    };
    setDecisions((previous) => {
      const next = { ...previous };
      if (decision.category === active.category && decision.choice === initialChoice(active)) delete next[active.id];
      else next[active.id] = decision;
      return next;
    });
    setError('');
  }
  async function leave(nextLot?: string) {
    if (saving) return;
    if (
      dirty &&
      !(await confirm({
        title: '放弃未保存的核对结果？',
        description: '本次选择和分类调整尚未确认。已保存的要求和原文件会保留。',
        cancelLabel: '继续核对',
        confirmLabel: '放弃调整',
        danger: true,
      }))
    )
      return;
    if (nextLot) setLot(nextLot);
    else close();
  }
  async function save() {
    if (!report || pending.length || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await api({
        projectId,
        workflowKind,
        action: 'confirm',
        token: report.token,
        lot: report.lot,
        decisions: Object.values(decisions),
      });
      setReport(result);
      setDecisions(byId(result.decisions));
    } catch (e) {
      setError(toChineseErrorMessage(e, '保存核对结果失败'));
    } finally {
      setSaving(false);
    }
  }
  function locatePending() {
    const id = pending[0].group.id;
    setFilter('');
    setCategory('');
    setQuery('');
    setSelected(id);
    setPage(Math.floor(entries.findIndex((entry) => entry.group.id === id) / pageSize));
    requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus());
  }

  async function changeBasis(primaryOnly: boolean, selection?: TenderUpdateSelection) {
    if (!report || dirty || saving) return;
    const params = { projectId, workflowKind, token: report.token, lot: report.lot, primaryOnly };
    setSaving(true);
    setError('');
    try {
      if (!preview) {
        const result = await api({ ...params, action: 'preview' });
        setPreview(result.impact);
      } else if (selection) {
        const result = await api({ ...params, ...selection, action: 'apply', impactToken: preview.stamp, confirmReset: true });
        applied(result.state, result.markdown);
        if (result.checks.length) setChecks(result.checks);
        else close();
      }
    } catch (e) {
      setPreview(undefined);
      setError(toChineseErrorMessage(e, '切换写作依据失败'));
    } finally {
      setSaving(false);
    }
  }
  if (checks.length) return <TenderConsistencyDialog title="已切换写作依据" checks={checks} close={close} />;
  if (preview) return (
    <TenderImpactDialog preview={preview} saving={saving} expansion={workflowKind === 'existing-plan-expansion'}
      conflicts={report?.groups.filter(group => group.status === 'conflict').length || 0}
      back={() => setPreview(undefined)} apply={selection => changeBasis(!preview.count, selection)} />
  );
  const canUse = !!report?.confirmedAt && !dirty;
  const mismatch = report?.selectedLot && report.selectedLot !== report.lot;

  return (
    <AppDialog
      open
      title="核对招标要求"
      cardClassName="requirements-dialog"
      description={
        mismatch
          ? '当前核对标段与投标范围不同。可以保存核对结果，切换写作依据须选择本次投标标段。'
          : report?.writing
            ? `写作依据为${report.writing.title}的已启用版本。${report.writing.current ? '可改回仅使用主文件。' : '新的确认结果需另行启用。'}`
            : '当前仅使用主文件。确认要求后，点击「用于写作」查看影响范围，再决定是否切换。'
      }
      preventClose={saving}
      onOpenChange={(value) => {
        if (!value) void leave();
      }}
      actions={
        <>
          <div className="requirements-summary" role="status">
            {report && (
              <>
                <span>
                  {report.files.length} 份文件 · {entries.length} 项要求
                </span>
                {pending.length > 0 ? (
                  <button type="button" onClick={locatePending}>
                    定位待核对项（{pending.length}）
                  </button>
                ) : dirty ? (
                  <span>有未保存的调整</span>
                ) : report.confirmedAt ? (
                  <span className="is-saved">
                    <CheckIcon />
                    已确认 · {new Date(report.confirmedAt).toLocaleString('zh-CN')}
                  </span>
                ) : null}
              </>
            )}
          </div>
          <button type="button" disabled={saving} className="secondary-action" onClick={() => void leave()}>
            关闭
          </button>
          {report?.writing && !dirty && (
            <button
              type="button"
              className="secondary-action"
              disabled={saving}
              onClick={() => void changeBasis(true)}
            >
              改用主文件
            </button>
          )}
          {canUse
            ? !report.writing?.current && (
                <button
                  disabled={saving || !!mismatch}
                  type="button"
                  className="primary-action"
                  onClick={() => void changeBasis(false)}
                >
                  {saving ? '读取中…' : '用于写作'}
                </button>
              )
            : report && (
                <button
                  type="button"
                  className="primary-action"
                  disabled={saving || !entries.length || !!pending.length || (!!report.confirmedAt && !dirty)}
                  onClick={() => void save()}
                >
                  {saving ? '保存中…' : report.confirmedAt ? '保存调整' : '确认要求'}
                </button>
              )}
        </>
      }
    >
      {error && (
        <div className="requirements-error" role="alert">
          {error}
          {!report && (
            <button className="secondary-action" type="button" onClick={() => setAttempt((a) => a + 1)}>
              重新读取
            </button>
          )}
        </div>
      )}
      {loading && (
        <p className="requirements-blank" role="status">
          正在本地比对文件和工作表…
        </p>
      )}
      {report && (
        <div className="requirements-body" aria-busy={saving}>
          <div className="requirements-filters">
            <select
              aria-label="核对标段"
              disabled={saving || report.lots.length === 1}
              value={report.lot}
              onChange={(e) => void leave(e.target.value)}
            >
              {report.lots.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <label>
              <MagnifyingGlassIcon aria-hidden />
              <input
                type="search"
                placeholder="搜索要求、原文或文件名"
                aria-label="搜索要求"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <select
              aria-label="筛选分类"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部分类</option>
              {report.categories.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <select
              aria-label="筛选状态"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部状态</option>
              <option value="check">冲突与疑义（{entries.filter(({ group }) => !initialChoice(group)).length}）</option>
              <option value="amended">补遗修订</option>
              <option value="duplicate">重复来源</option>
              <option value="none">已排除</option>
            </select>
          </div>
          {!active ? (
            <p className="requirements-blank">
              {!entries.length
                ? '该标段暂无要求，请核对文件及其适用范围。'
                : '没有匹配的要求，请调整筛选或搜索内容。'}
            </p>
          ) : (
            <div className="requirements-panes">
              <section className="requirements-index" aria-label="条款清单">
                <header>
                  <strong>要求清单</strong>
                  <span>{visible.length} 项</span>
                </header>
                <div className="requirements-list" ref={list}>
                  {shown.map(({ group, sources }) => {
                    const decision = decisions[group.id];
                    const label =
                      decision?.choice === 'none'
                        ? '已排除'
                        : decision?.choice
                          ? '已选择'
                          : group.status === 'single'
                            ? sources.length + ' 处来源'
                            : statusNames[group.status];
                    return (
                      <button
                        key={group.id}
                        type="button"
                        aria-current={active === group}
                        onClick={() => setSelected(group.id)}
                      >
                        <span>
                          {decision?.category || group.category}
                          <span className={!initialChoice(group) && !decision?.choice ? 'is-check' : ''}>
                            {label}
                          </span>
                        </span>
                        <strong>{group.title}</strong>
                      </button>
                    );
                  })}
                </div>
                {maxPage > 0 && (
                  <footer>
                    <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
                      上一页
                    </button>
                    {currentPage + 1} / {maxPage + 1}
                    <button type="button" disabled={currentPage === maxPage} onClick={() => setPage(currentPage + 1)}>
                      下一页
                    </button>
                  </footer>
                )}
              </section>
              <section className="requirements-reader" key={active.id} tabIndex={0} aria-label="原文对照">
                <header>
                  <strong>{active.title}</strong>
                  <select
                    disabled={saving}
                    aria-label="要求分类"
                    value={current?.category || active.category}
                    onChange={(e) => update({ category: e.target.value })}
                  >
                    {report.categories.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </header>
                {active.status !== 'single' && (
                  <p className="requirements-hint">
                    {active.status === 'scope'
                      ? '标段归属不明确。请确认下列内容是否适用于当前标段。'
                      : active.status === 'amended'
                        ? '已根据明确修订建议采用补遗，原条款保留供核对。'
                        : active.options.length === 1
                          ? '未能唯一定位被修订的原条款，请核对后选择。'
                          : '同一事项存在不同表述，请对照原文选择。'}
                  </p>
                )}
                <fieldset disabled={saving} aria-label="采用依据">
                  {active.options.map((option) => (
                    <div className="requirements-option" key={option.id}>
                      <label>
                        <input
                          type="radio"
                          name="basis"
                          value={option.id}
                          checked={choice === option.id}
                          onChange={() => update({ choice: option.id })}
                        />
                        <span>
                          {option.text}
                          {active.recommended === option.id && <small>建议采用</small>}
                        </span>
                      </label>
                      <Sources sources={option.sources} files={files} />
                    </div>
                  ))}
                  <div className="requirements-other">
                    {active.options.length > 1 && (
                      <label>
                        <input
                          type="radio"
                          name="basis"
                          value="all"
                          checked={choice === 'all'}
                          onChange={() => update({ choice: 'all' })}
                        />
                        全部保留
                      </label>
                    )}
                    <label>
                      <input
                        type="radio"
                        name="basis"
                        value="none"
                        checked={choice === 'none'}
                        onChange={() => update({ choice: 'none' })}
                      />
                      不纳入当前标段
                    </label>
                  </div>
                </fieldset>
              </section>
            </div>
          )}
        </div>
      )}
    </AppDialog>
  );
}
function Sources({
  sources,
  files,
}: {
  sources: RequirementSource[];
  files: Map<string, TenderRequirementReport['files'][number]>;
}) {
  const [limit, setLimit] = useState(12);
  return (
    <>
      {sources.slice(0, limit).map((source, i) => {
        const file = files.get(source.fileId);
        const { excel } = source;
        return (
          <div key={i} className="requirements-source">
            <div>
              <FileTextIcon aria-hidden />
              <strong>
                {file?.fileName} · v{file?.version}
              </strong>
            </div>
            <p>
              {source.location} · {file?.scope || source.scope}
              {source.heading && !excel ? ' · ' + source.heading : ''}
            </p>
            {source.headers && <p>表头　{source.headers}</p>}
            {excel && (
              <>
                {excel.headers.length > 0 && <p>表头　{excel.headers.join(' / ')}</p>}
                {excel.merges.length > 0 && <p>合并范围　{excel.merges.join('、')}</p>}
                {excel.inherited.length > 0 && <p>合并值　{excel.inherited.join('　')}</p>}
              </>
            )}
            <blockquote>{source.quote}</blockquote>
          </div>
        );
      })}
      {limit < sources.length && (
        <button type="button" className="secondary-action" onClick={() => setLimit(limit + 12)}>
          查看更多来源（剩余 {sources.length - limit}）
        </button>
      )}
    </>
  );
}

export function TenderConsistencyDialog({ title, checks, close }: {
  title: string;
  checks: TenderConsistencyCheck[];
  close: () => void;
}) {
  return (
    <AppDialog open title={title} cardClassName="requirements-dialog"
      description={`一致性检查发现 ${checks.length} 项差异，已保留未勾选的原文。请重新解析要求并复核以下内容。`}
      onOpenChange={open => { if (!open) close(); }}
      actions={<button type="button" className="primary-action" onClick={close}>完成</button>}>
      <section className="requirements-body basis-impact">
        <div className="requirements-list" tabIndex={0}>
          {checks.map((item, i) => <article key={i}>
            <strong>{item.title}</strong>
            <p>{item.advice}</p>
            {item.evidence.map((line, j) => <p key={j}>{line}</p>)}
          </article>)}
        </div>
      </section>
    </AppDialog>
  );
}
