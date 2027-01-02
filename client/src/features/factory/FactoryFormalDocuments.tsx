import { useEffect, useState } from 'react';
import { ExclamationTriangleIcon, FileTextIcon, OpenInNewWindowIcon, ReloadIcon, UploadIcon } from '@radix-ui/react-icons';
import AppDialog from '../../shared/ui/AppDialog';
import { useToast } from '../../shared/ui/ToastProvider';
import { toChineseErrorMessage } from '../../shared/utils/userFacingError';
import type { FactoryFormalState, FormalEngine, FormalPictureMode } from '../../shared/types/factoryFormal';
import './factoryFormalDocuments.css';

const phases = [
  { key: 'unit', title: '单元测试' },
  { key: 'integration', title: '集成测试' },
  { key: 'system', title: '系统测试' },
] as const;
type Choices = Partial<Record<typeof phases[number]['key'], FormalPictureMode>>;
const docLabels: Record<string, string> = {
  SRS: '需求规格说明', SDD: '软件设计说明',
  UTP: '单元测试计划', UTD: '单元测试说明', UTR: '单元测试报告',
  ITP: '集成测试计划', ITD: '集成测试说明', ITR: '集成测试报告',
  STP: '系统测试计划', STD: '系统测试说明', STN: '系统测试记录', STR: '系统测试报告',
};
const sourceNames = { task: '任务资料', model: '模型整理', import: '本地导入' };
const engineNames = { auto: '自动选择（优先 Word）', word: 'Microsoft Word', wps: 'WPS', off: '仅生成原件' };
const isActive = (state?: FactoryFormalState) => state?.status === 'preparing' || state?.status === 'running';
function auditedOriginals(state?: FactoryFormalState) {
  if (state?.status !== 'completed' || !state.output || state.issues?.length) return false;
  const files = state.files || [];
  const codes = Object.keys(docLabels);
  return files.length === codes.length && codes.every(code => files.some(file =>
    file.code === code && file.name && file.bytes > 0 && !file.issues.length));
}

function ReviewChoice({ value, onChange, disabled, retry = false, onRerun }: {
  value: FormalEngine;
  onChange: (engine: FormalEngine) => void;
  disabled: boolean;
  retry?: boolean;
  onRerun?: () => void;
}) {
  return <div className="factory-formal-engine">
    <strong>逐页复核</strong>
    <div>
      <select value={value} onChange={event => onChange(event.target.value as FormalEngine)} disabled={disabled} aria-label="逐页复核方式">
        {Object.entries(engineNames).map(([engine, label]) =>
          (engine !== 'off' || !retry) && <option key={engine} value={engine}>{label}</option>)}
      </select>
      {onRerun && <button type="button" disabled={disabled || value === 'off'} onClick={onRerun}>仅复核原件</button>}
    </div>
    {onRerun && value !== 'off' ? <span>复核已有原件时，无需重新生成文档或选择配图。</span> :
      !retry && <span>{value === 'off'
        ? '跳过实际分页检查，之后可单独复核。'
        : '使用本机软件修复排版、更新目录，复核通过后另存终稿。'}</span>}
  </div>;
}

function ScreenshotChoices({ value, onChange, missingLogs = [] }: {
  value: Choices;
  onChange: (next: Choices) => void;
  missingLogs?: (keyof Choices)[];
}) {
  function all(choice: FormalPictureMode) {
    onChange({ unit: choice, integration: choice, system: choice });
  }
  return <section className="factory-formal-choices">
    <header>
      <h3>测试截图</h3>
      <div>
        {!missingLogs.length && <button className="factory-req-quiet" onClick={() => all('auto')}>全部自动</button>}
        <button className="factory-req-quiet" onClick={() => all('blank')}>全部留空</button>
      </div>
    </header>
    <p>{missingLogs.length ? '缺少命令或日志的阶段请选「留空待贴」，也可导入含实测记录的基线。' : '单元和集成测试按实测日志配图。系统测试随记录附上已核验的原始截图。'}</p>
    {phases.map(({ key, title }) => <div key={key} className="factory-formal-choice" role="radiogroup" aria-label={title + '截图'}>
      <span>{title}</span>
      {(['auto', 'blank'] as const).map(choice => <label key={choice}>
        <input type="radio" name={key} checked={value[key] === choice} disabled={choice === 'auto' && missingLogs.includes(key)}
          onChange={() => onChange({ ...value, [key]: choice })} />
        {choice === 'auto' ? missingLogs.includes(key) ? '缺少日志' : '自动配图' : '留空待贴'}
      </label>)}
    </div>)}
  </section>;
}

function AuditResults({ state, openFile }: { state: FactoryFormalState; openFile: (code?: string) => void }) {
  const { files = [], warnings = [], evidence, traceLinks, review } = state;
  const available = files.filter(file => file.name && file.bytes > 0).length;
  const failed = !auditedOriginals(state);
  const attention = warnings.length || evidence?.pending || evidence?.failed;
  const final = review?.status === 'passed' && !failed;
  return <section className="factory-formal-results">
    <header>
      <h3>{available} 份 Word {final ? '终稿' : failed ? '文档' : '原件'}</h3>
      <span className="yb-indicator" data-tone={failed ? 'danger' : final ? 'success' : attention ? 'warning' : 'neutral'}>
        {failed ? '审计未通过' : final ? '逐页复核通过' : '原件审计通过'}
      </span>
    </header>
    {final && <p>{[
      review.engine && engineNames[review.engine],
      review.pages != null && `已核对 ${review.pages} 页`,
      review.repairs && `修复 ${review.repairs} 处排版`,
      '目录已更新',
    ].filter(Boolean).join(' · ')}</p>}
    {evidence && <p>测试证据　已核验 {evidence.verified}　待补充 {evidence.pending}　失败 {evidence.failed}</p>}
    {state.output && <div className="factory-formal-links">
      {final && <button onClick={() => openFile('pages')}>逐页报告<OpenInNewWindowIcon /></button>}
      <button title="查看生成原件时的内容和证据审计" onClick={() => openFile('quality')}>质量报告<OpenInNewWindowIcon /></button>
      <button onClick={() => openFile('trace')}>追踪矩阵{traceLinks != null && ' · ' + traceLinks + ' 条'}<OpenInNewWindowIcon /></button>
      {final && <button onClick={() => openFile()}>原件目录<OpenInNewWindowIcon /></button>}
    </div>}
    <ul>{files.map(file => <li key={file.code}>
      <button disabled={!file.name || !file.bytes || !state.output} title={file.name} onClick={() => openFile(file.code)}>
        <span>{file.code}</span><strong>{docLabels[file.code] || file.name}</strong>
        {file.name && file.bytes ? <><small>{final ? file.pages && file.pages + ' 页' : Math.ceil(file.bytes / 1024) + ' KB'}</small><OpenInNewWindowIcon /></>
          : <><small>不可用</small><ExclamationTriangleIcon /></>}
      </button>
      {file.issues.length > 0 && <div className="factory-formal-file-issues">{file.issues.join('、')}</div>}
    </li>)}</ul>
  </section>;
}

function FormalDialog({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const api = window.yibiao!.factory;
  const { showToast } = useToast();
  const [state, setState] = useState<FactoryFormalState>();
  const [readError, setReadError] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const busy = Boolean(pending);
  const [choices, setChoices] = useState<Choices>({});
  const [engine, setEngine] = useState<FormalEngine>('auto');
  const [redo, setRedo] = useState(false);
  const { unit, integration, system } = choices;
  const base = state?.baseline;
  const running = isActive(state);
  const result = state?.status === 'completed' || (state?.status === 'failed' && Boolean(state.output || state.files?.length));
  const configure = !running && (!result || redo);
  const eligible = auditedOriginals(state);
  const final = eligible && state?.review?.status === 'passed';
  const canReview = eligible && !final && !redo;
  const reviewEngine = engine === 'off' ? 'auto' : engine;
  // 文件级错误已经跟随对应文档显示，汇总区只列其余问题。
  const fileIssues = new Set(state?.files?.flatMap(file => file.issues.map(item => file.code + ' · ' + item)));
  const issues = [...(state?.issues || []), ...(state?.warnings || [])].filter(item => !fileIssues.has(item));
  const progress = Math.max(0, Math.min(100, Math.round(state?.progress || 0)));

  // 仅在弹窗可见且任务运行中轮询，串行读取，避免交付档案每张卡片都请求状态。
  useEffect(() => {
    if (busy || readError || (state && !running)) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      void api.formalStatus(id).then(next => {
        if (disposed) return;
        setState(next);
        if (!state && next.review?.requested && next.review.requested !== 'off') setEngine(next.review.requested);
      }).catch(reason => {
        if (!disposed) setReadError(toChineseErrorMessage(reason));
      });
    }, state ? 1100 : 0);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [api, id, state, busy, running, readError]);

  async function run(label: string, action: () => Promise<FactoryFormalState>) {
    setPending(label);
    setError('');
    try {
      const next = await action();
      setState(next);
      if (isActive(next) || (next.status === 'ready' && JSON.stringify(next.baseline) !== JSON.stringify(base))) {
        setChoices({});
        setRedo(false);
      }
    } catch (reason) {
      const message = toChineseErrorMessage(reason);
      setError(message);
      showToast(message, 'error');
    } finally { setPending(''); }
  }
  async function openFile(code?: string) {
    try { await api.formalOpen({ id, code }); }
    catch (reason) { showToast(toChineseErrorMessage(reason), 'error'); }
  }
  function reviewOriginals() {
    void run('正在准备复核', async () => {
      const next = await api.formalReview({ id, engine: reviewEngine });
      setRedo(false);
      return next;
    });
  }
  const importBaseline = <button disabled={busy} onClick={() => void run('正在读取基线', () => api.formalSelect(id))}>
    <UploadIcon />导入基线
  </button>;
  function actions() {
    if (readError || !state || (!state.skill && !result && !running)) return <button onClick={onClose}>关闭</button>;
    if (running) return <>
      <button disabled={busy} onClick={() => void run('正在取消', () => api.formalCancel(id))}>{state.review?.status === 'running' ? '取消复核' : '取消任务'}</button>
      <button className="factory-primary" onClick={onClose}>转到后台</button>
    </>;
    if (result && !redo) return <>
      {state.skill || final ? <button disabled={busy} onClick={() => { setRedo(true); setError(''); }}>重新配置</button> : <button onClick={onClose}>关闭</button>}
      {state.output && <button disabled={busy} className={canReview ? undefined : 'factory-primary'} onClick={() => void openFile(final ? 'final' : undefined)}>
        <OpenInNewWindowIcon />{final ? '打开终稿' : '打开文件夹'}
      </button>}
      {canReview && <button className="factory-primary" disabled={busy} onClick={reviewOriginals}>
        {state.review?.status === 'pending' ? '重试复核' : '开始复核'}
      </button>}
    </>;
    if (!state.skill && final) return <button disabled={busy} onClick={() => setRedo(false)}>返回结果</button>;
    if (!base) return <>
      {result && <button disabled={busy} onClick={() => setRedo(false)}>返回结果</button>}
      {importBaseline}<button className="factory-primary" disabled={busy}
      onClick={() => void run('正在准备任务资料', () => api.formalPrepare(id))}>从任务整理</button></>;
    return <>
      {result && <button disabled={busy} onClick={() => setRedo(false)}>返回结果</button>}
      <button className="factory-primary" disabled={busy || !unit || !integration || !system}
        onClick={() => unit && integration && system && void run('正在检查生成环境', () => api.formalStart({ id, unit, integration, system, engine }))}>
        生成并审计
      </button>
    </>;
  }
  return <AppDialog open onOpenChange={next => { if (!next) onClose(); }}
    title="正式文档" description={<span title={title}>{title}</span>}
    cardClassName="factory-page factory-req-dialog factory-formal" actions={<>
      {pending && <span className="factory-req-foot-note" role="status"><ReloadIcon className="factory-loading-spin" /> {pending}…</span>}
      {actions()}
    </>}>
    <div className="factory-formal-body" key={running ? 'running' : configure ? 'configure' : 'result'}>
      {readError ? <div role="alert" className="factory-formal-alert">
        {readError}<button onClick={() => setReadError('')}><ReloadIcon />重新读取</button>
      </div> : !state ? <p role="status">正在读取文档状态…</p> : <>
        {(error || state.error || (!state.skill && !result && !running)) && <div role="alert" className="factory-formal-alert">
          <ExclamationTriangleIcon />
          <div>{error || state.error || '请在技能管理启用受信任的 software-lifecycle-docs，并检查 Python 环境。'}</div>
        </div>}
        {state.hasDraft && !running && <div className="factory-formal-note">
          <button onClick={() => void openFile('draft')}>打开待修订草稿 <OpenInNewWindowIcon /></button>
          请修订后重新导入。{base && '当前生成仍使用上次通过检查的基线。'}
        </div>}
        {state.status === 'cancelled' && <p role="status">任务已取消，可重新开始。</p>}
        {running ? <section role="status" className="factory-formal-progress">
          <header><h3>{state.stage || (state.status === 'preparing' ? '正在整理基线' : '正在生成正式文档')}</h3><strong>{progress}%</strong></header>
          <progress value={progress} max={100} aria-label="任务进度" />
          {state.review?.status === 'running' && <p>{state.review.engine ? engineNames[state.review.engine] : '本机软件'} 正在检查排版。取消复核会保留原件。</p>}
          <p>关闭此窗后任务会继续。再次打开「正式文档」即可查看结果。</p>
        </section> : configure && <>
          {final && <ReviewChoice value={engine} onChange={setEngine} disabled={busy} retry={!state.skill || !base} onRerun={reviewOriginals} />}
          {state.skill && <>
          {!base ? <section className="factory-formal-intro">
            <h3>先统一项目基线</h3>
            <p>从当前任务整理需求、设计和测试资料，或导入已有的 baseline.json。从任务整理时会调用已配置的文本模型。</p>
            <p>生成 12 份 Word 文档，核对需求、设计与测试的关联，再用本机 Word 或 WPS 逐页复核。</p>
          </section> : <>
            <section className="factory-formal-baseline">
              <header><h3>{base.softwareName} · {base.version}</h3><span className="yb-indicator" data-tone="accent">{sourceNames[base.source]}</span></header>
              <dl>
                <div><dt>需求</dt><dd>{base.requirements}</dd></div>
                {phases.map(({key, title}) => <div key={key}><dt>{title}</dt><dd>{base[key]}</dd></div>)}
              </dl>
              <div className="factory-formal-links">
                <button onClick={() => void openFile('baseline')}>查看基线<OpenInNewWindowIcon /></button>
                {importBaseline}
                <button disabled={busy} onClick={() => void run('正在准备任务资料', () => api.formalPrepare(id))}>重新整理</button>
              </div>
            </section>
            <ScreenshotChoices value={choices} onChange={setChoices} missingLogs={base.missingLogs} />
            {!final && <ReviewChoice value={engine} onChange={setEngine} disabled={busy} />}
          </>}
          <p className="factory-formal-note">本机 Python 将运行 {state.skill}，请确认来源可信。</p>
          </>}
        </>}
        {final && !redo && state.review?.message && <div className="factory-formal-alert" role="status">
          <ExclamationTriangleIcon />
          <div><strong>本次复核未完成，已保留上次终稿</strong><div>{state.review.message}</div></div>
        </div>}
        {canReview && <section className="factory-formal-retry">
          <div className="factory-formal-alert" role="status">
            <ExclamationTriangleIcon />
            <div>
              <strong>{state.review?.status === 'pending' ? '复核未完成，已保留原件' : '本批原件尚未逐页复核'}</strong>
              <div>{state.review?.message || '可直接复核已有文档，无需重新生成。'}</div>
            </div>
          </div>
          <ReviewChoice value={reviewEngine} onChange={setEngine} disabled={busy} retry />
        </section>}
        {!!issues.length && !running && <details className="factory-formal-issues">
          <summary>需要核对的内容 · {issues.length} 项</summary>
          <ul>{issues.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </details>}
        {result && !redo && <AuditResults state={state} openFile={openFile} />}
      </>}
    </div>
  </AppDialog>;
}

export default function FactoryFormalDocuments({ id, title, primary = false }: { id: string; title: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={primary ? 'factory-primary' : undefined} onClick={() => setOpen(true)} title="生成 12 份 Word 文档并检查版式与追踪关系">
      <FileTextIcon aria-hidden="true" />正式文档
    </button>
    {open && <FormalDialog key={id} id={id} title={title} onClose={() => setOpen(false)} />}
  </>;
}
