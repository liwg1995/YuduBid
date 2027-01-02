import { useState } from 'react';
import { ArrowRightIcon, CheckCircledIcon, ChevronRightIcon, CopyIcon, DownloadIcon, FileTextIcon, ReaderIcon } from '@radix-ui/react-icons';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { MarkdownPreview } from '../../../shared/ui';
import { useSoftwareRead, useSoftwareTask } from '../hooks/useSoftwareTask';
import { pendingFields, softwareApi, workflow, type Tool } from '../model/workflow';
import type { SoftwareCopyrightState, SoftwareCopyrightManualReviewChecks, SoftwareCopyrightSubmissionReview as Review, SoftwareCopyrightSubmissionStatus } from '../types';
import SoftwareExportConfirmDialog from './SoftwareExportConfirmDialog';

const statusLabels: Record<SoftwareCopyrightSubmissionStatus, string> = {
  pass: '通过',
  warning: '需复核',
  blocked: '待处理',
  pending: '待完成',
};

const emptyManualReviewChecks: SoftwareCopyrightManualReviewChecks = {
  ownership: false,
  identity: false,
  dates: false,
  sourceEvidence: false,
  localRequirements: false,
};

const manualReviewItems: Array<{ key: keyof SoftwareCopyrightManualReviewChecks; label: string; description: string }> = [
  { key: 'ownership', label: '软件权属', description: '已核对职务开发、委托或合作开发关系及相关权属材料。' },
  { key: 'identity', label: '申请主体与证件', description: '著作权人名称、证件名称和证件号码与实际提交主体一致。' },
  { key: 'dates', label: '关键日期', description: '开发完成日期、首次发表日期及相关证明材料能够相互印证。' },
  { key: 'sourceEvidence', label: '源码与创作证据', description: '已保留源码仓库、提交记录、设计文档和人工修改记录等证据。' },
  { key: 'localRequirements', label: '当地受理要求', description: '已核对当前受理机构对页数、格式、签章和材料组成的最新要求。' },
];

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand('copy')) throw new Error('未能复制内容，请选中文本后手动复制');
  } finally {
    textarea.remove();
  }
}

type Fix = (target: string, key?: string) => void;
interface Props {
  state: SoftwareCopyrightState;
  tool: Tool | null;
  onTool: (tool: Tool | null) => void;
  onFix: Fix;
  onOpenFolder: () => void;
  onGenerate: () => void;
}

const toolLabels = {
  mapping: '填报字段', precheck: '提交与交付检查', guide: '申报提交说明', manualReview: '人工复核',
};
type ReviewTool = keyof typeof toolLabels;

function ReviewDialog({ state, data, onTool, onFix, kind }: Props & { data: Review; kind: ReviewTool }) {
  const task = useSoftwareTask();
  const [group, setGroup] = useState('');
  const [guide, setGuide] = useState(data);
  const [checks, setChecks] = useState(data.manualReview.isCurrent ? data.manualReview.checks : emptyManualReviewChecks);
  const [notes, setNotes] = useState(data.manualReview.isCurrent ? data.manualReview.notes : '');
  const ready = manualReviewItems.every(item => checks[item.key]);
  const groups = [...new Set(data.fieldMappings.map(item => item.group))];
  const problems = data.fieldMappings.filter(item => item.status !== 'pass');
  const selected = group || (problems.length ? 'problems' : groups[0]);
  const rows = selected === 'problems' ? problems : data.fieldMappings.filter(item => item.group === selected);
  function save() {
    void task.run('正在保存', async () => {
      // The event includes the new revision used to refresh the submission checks.
      await softwareApi().saveManualReview({ checks, notes });
      onTool(null);
    }, '已完成当前草稿的人工复核');
  }
  function locate(id: string) {
    if (id === 'form-fields') onTool('mapping');
    else if (id === 'project-source') onFix('source');
    else if (id === 'manual-review' && state.draftConfirmed) onTool('manualReview');
    else if (id.startsWith('delivery')) onTool('batches');
    else onFix('drafts');
  }
  return <AppDialog open onOpenChange={() => onTool(null)} preventClose={task.busy}
    cardClassName="sc-dialog sc-review-dialog" title={toolLabels[kind]}
    description={kind === 'manualReview' ? '请按实际情况逐项核实。复核结果仅适用于当前确认的草稿。' :
      kind === 'mapping' ? '可逐项复制到登记系统。修改内容后需重新确认草稿。' :
      kind === 'guide' ? '说明包含填报字段、提交前检查和交付核验结果。' : '导出前核对材料，导出后检查交付包与文件命名。'}
    actions={<>
      <button className="secondary-action" disabled={task.busy} onClick={() => onTool(null)}>关闭</button>
      {kind === 'manualReview' && <button className="primary-action" disabled={!ready || task.busy || !state.draftConfirmed} onClick={save}>确认复核</button>}
      {kind === 'guide' && <>
        {guide.latestGuide && <button className="sc-btn" disabled={task.busy}
          onClick={() => void task.run('正在打开目录', () => softwareApi().openSubmissionGuideDirectory())}>打开目录</button>}
        <button className="primary-action" disabled={task.busy} onClick={() => void task.run('正在生成说明', async () => {
          setGuide(await softwareApi().generateSubmissionGuide());
        }, '申报提交说明已保存')}>生成说明文件</button>
      </>}
    </>}>
    {task.failure && <div role="alert" className="sc-error">{task.failure}</div>}
    <div className="sc-dialog-body">
      {kind === 'manualReview' ? <>
        {manualReviewItems.map(({ key, label, description }) => <label key={key} className="sc-check sc-check-line">
          <input type="checkbox" checked={checks[key]} disabled={task.busy} onChange={event => setChecks({ ...checks, [key]: event.target.checked })} />
          <span><strong>{label}</strong><small>{description}</small></span>
        </label>)}
        <label className="sc-field sc-note">复核备注（选填）<textarea maxLength={500} rows={2} value={notes} disabled={task.busy} onChange={event => setNotes(event.target.value)} /></label>
      </> : kind === 'mapping' ? <>
        <div className="sc-switch sc-wrap" role="group" aria-label="填报分组">
          {[...(problems.length ? ['problems'] : []), ...groups].map(name =>
            <button key={name} aria-pressed={selected === name} onClick={() => setGroup(name)}>{name === 'problems' ? <>待处理 <span className="yb-figure" data-tone="warning">{problems.length}</span></> : name}</button>)}
        </div>
        {rows.map(item => <div className="sc-list-row sc-mapping" key={item.key}>
          <div className="sc-push">
            <strong>{item.label}</strong> <small><span className="yb-figure">{item.length}</span>{item.maxLength ? ` / ${item.maxLength}` : ''}</small>
            <p>{item.value || '未填写'}</p>
            <small className={item.status === 'pass' ? '' : 'sc-warn'}>{item.status === 'pass' ? item.note : item.message}</small>
          </div>
          <button className="sc-link" onClick={() => onFix('fields', item.key)}>修改</button>
          <button className="sc-btn" disabled={!item.value || task.busy} aria-label={`复制${item.label}`}
            onClick={() => void task.run('正在复制', () => copyText(item.value), `已复制${item.label}`)}><CopyIcon />复制</button>
        </div>)}
      </> : kind === 'guide' ? <>
        {guide.latestGuide && <small>上次保存于 {new Date(guide.latestGuide.generatedAt).toLocaleString()}</small>}
        <div className="sc-document markdown-viewer"><MarkdownPreview>{guide.guideMarkdown}</MarkdownPreview></div>
      </> : <>
        {[data.checks, data.deliveryChecks].map((list, index) => <section key={index} className="sc-check-section">
          <h3>{index ? '交付包核验' : '提交前检查'}</h3>
          {list.map(item => <button className="sc-list-row" key={item.id} onClick={() => index ? onTool('batches') : locate(item.id)}>
            <span className="sc-push"><strong>{item.label}</strong><small>{item.detail}</small>
              {item.status !== 'pass' && <small className="sc-suggestion">{item.recommendation}</small>}</span>
            <span className={item.status === 'pass' ? 'sc-success' : item.status === 'blocked' ? 'sc-danger' : 'sc-warn'}>{statusLabels[item.status]}</span><ChevronRightIcon />
          </button>)}
        </section>)}
      </>}
    </div>
  </AppDialog>;
}

export function SubmissionAssistant(props: Props) {
  const { state, tool, onTool, onFix, onOpenFolder } = props;
  const { hasSource, hasDrafts, codeReviewed, confirmed, assetsReady, running } = workflow(state);
  const reviewTool = tool && tool in toolLabels ? tool as ReviewTool : null;
  const missing = pendingFields(state.fields, hasDrafts);
  const read = useSoftwareRead((confirmed || reviewTool) && !running ? state.updated_at || 'current' : '',
    async () => softwareApi().getSubmissionReview());
  const review = read.data;
  const fieldsToReview = review?.fieldMappings.filter(item => item.status !== 'pass') || [];
  const approved = Boolean(review?.manualReview.isCurrent);
  const delivered = Boolean(state.outputDir && state.outputs.length && confirmed);
  const deliveryIssue = review?.deliveryChecks.some(item => item.status === 'blocked');
  const ready = Boolean(confirmed && hasSource && codeReviewed && assetsReady && !missing.length && review?.readyToSubmit);
  const checks = [
    { label: '项目源码', done: hasSource, value: hasSource ? state.codeGeneration?.project?.name && state.options.sourceMode === 'code-generation' ? state.codeGeneration.project.name : state.project?.name : '选择目录', go: () => onFix('source') },
    { label: '登记信息', done: !missing.length && !fieldsToReview.length,
      value: missing.length ? `${missing.length} 项待补充` : fieldsToReview.length ? `${fieldsToReview.length} 项待处理` : '查看填报字段',
      go: () => missing.length ? onFix('fields', missing[0]) : onTool('mapping') },
    { label: '代码材料', done: codeReviewed, value: !hasDrafts ? '等待生成' : state.codeMaterialOutdated ? '需重新抽取' : codeReviewed ? `已核对 ${state.fields.pageCount} 页` : '待核对',
      go: () => hasDrafts ? onTool('code') : onFix('drafts') },
    { label: '手册配图', done: assetsReady, value: state.options.screenshotMode === 'skip' ? '不配图' : assetsReady ? '已核对' : '待核对', go: () => onTool('assets') },
    { label: '草稿确认', done: confirmed, value: confirmed ? '已确认' : hasDrafts ? '待确认' : '等待生成', go: () => confirmed || !hasDrafts ? onFix('drafts') : onTool('check') },
    { label: '人工复核', done: approved, value: !confirmed ? '等待确认草稿' : approved ? '已完成' : '核实 5 项信息', go: () => confirmed ? onTool('manualReview') : onFix('drafts') },
  ];
  const next = !hasSource ? { label: '选择源码', go: checks[0].go } :
    missing.length ? { label: hasDrafts ? '补齐登记信息' : '填写登记信息', go: checks[1].go } :
    !hasDrafts ? { label: '生成草稿', go: props.onGenerate } :
    !codeReviewed ? { label: '核对代码', go: checks[2].go } :
    !assetsReady ? { label: '核对配图', go: checks[3].go } :
    !confirmed ? { label: '检查并确认草稿', go: checks[4].go } :
    fieldsToReview.length ? { label: '核对填报字段', go: checks[1].go } :
    !approved ? { label: '开始复核', go: checks[5].go } :
    !ready ? { label: '查看检查结果', go: () => onTool('precheck') } :
    { label: delivered ? '再次导出' : '导出正式资料', go: () => onTool('export') };

  return <>
    <div className="sc-scroll">
      <div className="sc-result">
        <div className="sc-row sc-wrap sc-result-head">
          <h2>{delivered ? '正式资料已导出' : ready ? '材料已就绪' : '提交前复核'}</h2>
          <span role="status" className="yb-indicator" data-tone={ready ? 'success' : 'accent'}>
            {read.loading ? '正在检查材料…' : `${checks.filter(item => item.done).length} / ${checks.length} 项完成`}
          </span>
          {delivered && <button className="primary-action sc-end" onClick={onOpenFolder}>打开导出目录</button>}
        </div>
        {read.error && <WorkspaceLoadError message={read.error} title="检查材料失败" onRetry={read.retry} />}
        {delivered && <>
          {deliveryIssue && <div role="alert" className="sc-error">交付包有异常，请查看交付检查并重新导出。</div>}
          <details className="sc-outputs"><summary>导出文件（<span className="yb-figure">{state.outputs.length}</span>）</summary>
            {state.outputs.map(file => <div className="sc-row" key={file.path} title={file.path}><FileTextIcon />{file.name}</div>)}
          </details>
        </>}
        <div className="sc-readiness">
          {checks.map(item => <button className="sc-list-row" disabled={running} key={item.label} onClick={item.go}>
            {item.done ? <CheckCircledIcon className="sc-success" aria-label="已完成" /> : <span className="sc-unchecked" aria-label="待完成" />}
            <strong>{item.label}</strong><small className={`sc-ellipsis sc-end ${item.done ? '' : 'sc-warn'}`}>{item.value}</small><ChevronRightIcon />
          </button>)}
        </div>
      </div>
    </div>
    <footer className="sc-bar">
      <button className="sc-btn" onClick={() => onTool('mapping')} disabled={running}><ReaderIcon />填报字段</button>
      <button className="sc-btn" onClick={() => onTool('guide')} disabled={running}>申报说明</button>
      <button className="sc-btn" onClick={() => onTool('precheck')} disabled={running}>检查详情</button>
      <button className="primary-action sc-end" disabled={running || Boolean(read.error) || read.loading} onClick={next.go}>
        {ready && <DownloadIcon />}{next.label}{!ready && <ArrowRightIcon />}
      </button>
    </footer>
    {reviewTool && review && <ReviewDialog key={reviewTool} {...props} data={review} kind={reviewTool} />}
    {tool === 'export' && <SoftwareExportConfirmDialog state={state} ready={ready} onClose={() => onTool(null)} />}
  </>;
}
