import { ContentToolAction } from './ContentTools';
import QualityChapters, { referenceLabels, WritingAdvice } from './QualityChapters';
import type { OutlineItem } from '../../../shared/types';
import { useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, ChevronDownIcon, MagnifyingGlassIcon, ReloadIcon } from '@radix-ui/react-icons';
import { AppDialog, useToast } from '../../../shared/ui';
import useDialogReturnFocus from '../../../shared/ui/useDialogReturnFocus';
import type { BidQualityReport, QualityCategory, QualityIssue, QualityPlace } from '../../../shared/types/contracts/bidQuality';
import './bidQuality.css';

type Props = {
  chapters: OutlineItem[];
  onOpen: () => void;
  onPreview: () => void;
  projectId: string;
  disabled: boolean;
  hasScoring: boolean;
  onReview: (kind: 'scoring' | 'deviation') => void;
  onJump: (place: QualityPlace) => void;
  onNavigate: (step: 'global-facts' | 'generation-settings') => void;
};
const levels = { important: '优先处理', review: '人工复核', pending: '检查待补', traced: '找到出处' };
const bodyKinds = { incomplete: '正文未完成', duplicate: '重复段落', near: '近义重复', vague: '空泛承诺', boilerplate: '模板化套话' };
const formKinds = { missing:'缺表', unfilled:'待填写或合并', conditional:'适用条件', manual:'人工核对', present:'已定位', exempt:'本册无需提交' };
const issueLevel = (row: QualityIssue) => row.category === 'forms' && row.level === 'traced' ? '核对记录' : levels[row.level];
const factKinds = { missing: '缺少佐证', conflict: '资料不一致', found: '找到出处', certificate: '企业资质', project: '项目业绩', product: '产品参数', other: '其他待办' };
function inGroup(row: QualityIssue, key: string) {
  if (!key) return true;
  if (row.category === 'forms') return row.formKind === key;
  if (row.category === 'body') return (row.writing?.kind ?? 'incomplete') === key;
  return row.evidence ? row.evidence.status === key || row.evidence.kind === key : key === 'other';
}
const errorText = (error: unknown) => error instanceof Error ? error.message : '报告处理失败，请重试。';

function matches(issue: QualityIssue, query: string) {
  return !query || [issue.title, issue.detail, issue.source, issue.writing?.suggestion, issueLevel(issue),
    ...(issue.references || []).flatMap(ref => [ref.title, ref.quote, ref.value]),
    ...issue.places.flatMap(place => [place.id, place.title, place.quote, place.value])].some(value => value?.toLowerCase().includes(query));
}

export default function BidQuality({ projectId, disabled, hasScoring, onReview, onJump, onNavigate, chapters, onPreview, onOpen }: Props) {
  const { showToast } = useToast();
  const { rememberTrigger, focusProps } = useDialogReturnFocus();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [byChapter, setByChapter] = useState(false);
  const [report, setReport] = useState<BidQualityReport>();
  const [error, setError] = useState('');
  const [category, setCategory] = useState<QualityCategory>();
  const [kind, setKind] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<QualityIssue>();
  const request = useRef(0);
  const loading = !report && !error;
  const kinds = category === 'body' ? bodyKinds : category === 'facts' ? factKinds : category === 'forms' ? formKinds : undefined;
  const rows = useMemo(() => {
    const items = report?.issues || [];
    if (!category) return items;
    const filtered = items.filter(row => row.category === category);
    if (category === 'forms') return filtered.concat(report?.formRecords || []);
    return category === 'facts' ? filtered.concat(report?.traced || []) : filtered;
  }, [report, category]);
  const issues = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return rows.filter(issue => inGroup(issue, kind) && matches(issue, query));
  }, [rows, kind, filter]);
  const issue = selected && issues.includes(selected) ? selected : issues[0];
  const section = report?.sections.find(item => item.category === (issue?.category || category));
  const api = window.yibiao?.export;

  function close() {
    request.current++;
    setOpen(false);
    setByChapter(false);
    setReport(undefined);
    setSelected(undefined);
  }

  async function inspect(reset = false) {
    if (disabled || saving || !api) return;
    if (reset) { onOpen(); rememberTrigger(); }
    const token = ++request.current;
    setOpen(true);
    setReport(undefined);
    setSelected(undefined);
    setError('');
    if (reset) {
      setCategory(undefined);
      setKind('');
      setFilter('');
    }
    try {
      const next = await api.inspectBidQuality(projectId);
      if (request.current === token) setReport(next);
    } catch (err) {
      if (request.current === token) setError(errorText(err));
    }
  }

  async function save() {
    if (disabled || saving || !api || !report) return;
    setSaving(true);
    try {
      const result = await api.saveBidQuality({ projectId, fingerprint: report.fingerprint });
      if (result.canceled) return;
      if (!result.success) throw Error(result.message);
      showToast(result.warnings?.length ? result.message : '已导出完整质量报告', result.warnings?.length ? 'info' : 'success');
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  }

  const scope = [report?.projectName, report?.bidSection].filter(Boolean).join(' · ');
  const review = section?.category === 'scoring' || section?.category === 'deviation' ? section.category : undefined;
  const locked = disabled || saving;
  const canReview = useMemo(() => {
    const ids = new Set(chapters.map(c => c.id));
    return report?.issues.some(item => item.places.some(p => ids.has(p.id)));
  }, [chapters, report]);
  const chapterView = byChapter && canReview;
  const resetFilters = () => { setCategory(undefined); setKind(''); setFilter(''); setSelected(undefined); };
  return <>
    <ContentToolAction tool="quality" disabled={disabled || !api} onClick={() => inspect(true)}>综合质量报告</ContentToolAction>
    <AppDialog open={open} onOpenChange={value => { if (!value) close(); }} title={chapterView ? '按章复核' : '综合质量报告'} cardClassName="quality-dialog"
      onCloseAutoFocus={focusProps.onCloseAutoFocus}
      description={chapterView ? '仅列出能定位到章节的问题。勾选本节问题后可先预览修改，配图仍在原章节处理。' : '基于已保存正文和现有检查结果，在本地核查。未完成或过期的结果不计入响应统计。'}
      preventClose={saving} actions={chapterView ? undefined : <>
        <small title={scope}>{report && <><span>{scope}</span>核查于 {report.checkedAt}</>}</small>
        {canReview && issue?.level !== 'traced' && <button type="button" className="secondary-action" disabled={locked} onClick={() => setByChapter(true)}>
          按章复核
        </button>}
        <button type="button" className="secondary-action" disabled={loading || locked} onClick={() => inspect()}>
          <ReloadIcon aria-hidden="true" /> 刷新核查
        </button>
        <button type="button" className="primary-action" disabled={!report || locked} onClick={save}>
          {saving ? '正在导出…' : '导出完整报告'}
        </button>
      </>}>
      {error ? <div role="alert" className="quality-blank">{error}</div> : !report
        ? <div role="status" className="quality-blank"><ReloadIcon aria-hidden="true" /> 正在核对正文、事实与本地配图…</div>
        : chapterView ? <QualityChapters report={report} chapters={chapters} projectId={projectId}
          disabled={locked} onBusy={setSaving} initialIssue={selected || category || filter.trim() ? issue : undefined}
          onBack={() => setByChapter(false)} onPreview={() => { close(); onPreview(); }}
          onJump={place => { close(); onJump(place); }} /> : <>
          <div className="quality-sections" data-forms={report.formRecords ? 'true' : undefined} aria-label="按核查范围筛选">
            {report.sections.map(item => <button key={item.category} type="button" aria-pressed={category === item.category}
              onClick={() => { setCategory(category === item.category ? undefined : item.category); setKind(''); setSelected(undefined); setFilter(''); }}>
              <span>{item.title}<b title={item.count + ' 项待办'}>{item.count}</b></span>
              <small>{item.summary}</small>
            </button>)}
          </div>
          <div className="quality-workspace">
            <div className="quality-sidebar">
              <div className="quality-filter">
                {kinds ? <div className="quality-kind"><select aria-label={category === 'facts' ? '筛选事实与资信' : category === 'forms' ? '筛选整册表单' : '筛选正文问题'} value={kind} onChange={event => {
                  const value = event.target.value;
                  if (value === 'all') return resetFilters();
                  setKind(value); setSelected(undefined); setFilter('');
                }}>
                  <option value="">{category === 'body' ? '全部正文' : '全部记录'} {rows.length}</option>
                  {Object.entries(kinds).map(([key, label]) => {
                    const count = rows.filter(row => inGroup(row, key)).length;
                    return <option key={key} value={key} disabled={!count}>{label} {count}</option>;
                  })}
                  <option value="all">全部待办 {report.issues.length}</option>
                </select><ChevronDownIcon aria-hidden="true" /></div> : <button type="button" aria-pressed={!category && !filter} onClick={resetFilters}>全部待办 {report.issues.length}</button>}
                <label><MagnifyingGlassIcon aria-hidden="true" />
                  <input type="search" aria-label="搜索待办" placeholder={category === 'facts' ? '搜索资料' : '搜索待办'} value={filter}
                    onChange={event => { setFilter(event.target.value); setSelected(undefined); }} />
                </label>
              </div>
              <div className="quality-items" key={JSON.stringify([category, kind, filter])} aria-label="核查待办">
                {issues.map((row, index) => <button type="button" key={index}
                  aria-pressed={row === issue} onClick={() => setSelected(row)}>
                  <span><b data-level={row.level}>{issueLevel(row)}</b>
                    {report.sections.find(item => item.category === row.category)?.title}</span>
                  <strong>{row.title}</strong>
                  {row.category === 'forms' && !row.places.length && <small title={row.source}>{row.source}</small>}
                  {row.places.length > 0 && <small>{row.places[0].id} {row.places[0].title}</small>}
                </button>)}
                {!issue && <div className="quality-blank">{filter ? '没有匹配的待办' : '当前范围内暂无待办'}</div>}
              </div>
            </div>
            <section className="quality-detail" key={[category, kind, filter, issues.indexOf(issue)].join('-')} aria-label="核查详情">
              {issue ? <>
                <span><b data-level={issue.level}>{issueLevel(issue)}</b>{section?.title}</span>
                <h3>{issue.title}</h3>
                <p>{issue.detail}</p>
                {issue.writing && <WritingAdvice writing={issue.writing} />}
                {issue.source && <><h4>{review ? '招标原文' : issue.category === 'forms' ? '表单来源' : '核查依据'}</h4><blockquote>{issue.source}</blockquote></>}
                {issue.references?.map((ref, index) => <div className="quality-reference" key={index}>
                  <small>{referenceLabels[ref.kind]} · {ref.title}</small>
                  {ref.value && <b className="quality-value">{ref.value}</b>}
                  <p>{ref.quote}</p>
                </div>)}
                {issue.places.length > 0 && <><h4>相关正文 · {issue.places.length} 处</h4>
                  <div className={issue.category === 'consistency' || (issue.writing && issue.places.length > 1) ? 'quality-comparison' : undefined}>
                    {issue.places.map((place, index) => <button key={index} className="quality-place" type="button" disabled={locked}
                      onClick={() => { close(); onJump(place); }}>
                      <strong>{place.id} {place.title}<span>{issue.category === 'forms' && !place.quote ? '打开章节' : '查看原文'} <ArrowRightIcon aria-hidden="true" /></span></strong>
                      {place.position && <small>原文{place.position}</small>}
                      {place.value && <b className="quality-value">{place.value}</b>}
                      {place.quote && <p>{place.value ? place.quote.replace(/\*\*([^*]+)\*\*/g, '$1') : place.quote}</p>}
                    </button>)}
                  </div>
                </>}
                {issue.action && <button className="secondary-action" type="button" disabled={locked}
                  onClick={() => { close(); onNavigate(issue.action === 'settings' ? 'generation-settings' : 'global-facts'); }}>
                  {issue.action === 'settings' ? '打开生成设置' : '查看全局事实'}
                </button>}
              </> : <>
                <h3>{filter ? '请尝试其他关键词' : '当前范围内暂无待办'}</h3>
                <p>本地核查仅覆盖可识别的明确表述。请人工复核承诺及招标原件。</p>
                {(filter || category) && <button type="button" className="secondary-action" onClick={resetFilters}>查看全部</button>}
              </>}
              {review && (review === 'scoring' && !hasScoring
                ? <p>请先在招标分析中补充评分要求。</p>
                : <button type="button" className="secondary-action" disabled={locked} onClick={() => { close(); onReview(review); }}>
                  {review === 'scoring' ? '打开评分应答清单' : '打开招标要求偏离检查'}
                </button>)}
              {section?.category === 'forms' && <small>按已保存章节和已准备的商务部分核对。仅选择或填写模板不计入本册。实际合并范围、签章和原件请人工核实，核查不会修改正文或表单。</small>}
              {section?.category === 'consistency' && <small>本地比对项目名称、关键岗位、期限、架构和性能指标。差异需人工核对。在「正文工具」中选择「AI 复核变更章节」可更新审计记录。</small>}
              {section?.category === 'facts' && <small>资质和业绩仅核对本项目所选的企业资料。产品参数还会核对所选知识库原文。找到出处的记录不计入待办。</small>}
            </section>
          </div>
        </>}
    </AppDialog>
  </>;
}
