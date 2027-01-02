import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import AppDialog from '../../../shared/ui/AppDialog';
import { useAppDialog } from '../../../shared/ui/AppDialogProvider';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useSoftwareRead, useSoftwareTask } from '../hooks/useSoftwareTask';
import { getCodeMaterialRiskTips, softwareApi } from '../model/workflow';
import type { SoftwareCopyrightCodeManifest as Manifest, SoftwareCopyrightCodeCleanOptions, SoftwareCopyrightState } from '../types';

type Rules = Pick<SoftwareCopyrightState['options'], 'codeClean' | 'codeIncludedPaths' | 'codeExcludedPaths'>;
type Panel = 'pages' | 'audit' | 'scope' | 'confirm';
const panels: Array<{ value: Panel; label: string }> = [
  { value: 'pages', label: '代码分页' }, { value: 'audit', label: '审查结果' },
  { value: 'scope', label: '抽取设置' }, { value: 'confirm', label: '人工核对' },
];
const labels = [
  ['pageRange', '已核对页码、行数与前后段衔接'],
  ['sourceScope', '所选源码属于本软件，核心功能和权属已核实'],
  ['readability', '代码清晰可读，已检查敏感信息与审查提示'],
] as const;
const flags = [
  ['removeComments', '删除注释'], ['removeBlankLines', '删除空行'],
  ['maskSensitive', '隐藏密钥和个人信息'], ['wrapLongLines', '长行自动换行'],
] as const;

function CodePages({ manifest, page, onPage }: { manifest: Manifest; page: number; onPage: (page: number) => void }) {
  const pager = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const body = pager.current?.parentElement;
    if (body) body.scrollTop = 0;
  }, [page]);
  const pages = manifest.pages || [];
  const current = pages[page - 1] || pages[0];
  if (!current) return <p>暂无分页内容，请重新抽取代码。</p>;
  return <>
    <div className="sc-row sc-wrap sc-pager" ref={pager}>
      <span className="sc-push sc-ellipsis" title={current.start_file + ' — ' + current.end_file}>
        {current.start_file}{current.start_file !== current.end_file && ` — ${current.end_file}`}
      </span>
      {manifest.truncated && <button className="sc-link" onClick={() => onPage(page > 30 ? 1 : 31)}>{page > 30 ? '前 30 页' : '后 30 页'}</button>}
      <button className="sc-btn" aria-label="上一页代码" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeftIcon /></button>
      <select aria-label="代码页码" value={page} onChange={event => onPage(Number(event.target.value))}>
        {pages.map(item => <option key={item.no} value={item.no}>第 {item.no} / {pages.length} 页</option>)}
      </select>
      <button className="sc-btn" aria-label="下一页代码" disabled={page >= pages.length} onClick={() => onPage(page + 1)}><ChevronRightIcon /></button>
    </div>
    <div className="sc-code-paper" key={current.no}>
      <header>{manifest.software_name} {manifest.version} 源程序</header>
      <ol start={(current.no - 1) * manifest.lines_per_page + 1}>
        {current.lines.map((line, index) => <li key={index}><code>{line || ' '}</code></li>)}
      </ol>
    </div>
  </>;
}

function evidencePage(manifest: Manifest, path: string) {
  const file = manifest.files.find(item => item.path === path);
  if (!file || file.material_line_end < file.material_line_start || !manifest.pages?.length) return 0;
  const size = manifest.lines_per_page;
  const head = 30 * size;
  if (!manifest.truncated || file.material_line_start <= head) return Math.ceil(file.material_line_start / size);
  const start = Number(manifest.cleaned_line_count) - head + 1;
  if (file.material_line_end < start) return 0;
  return 31 + Math.floor((Math.max(file.material_line_start, start) - start) / size);
}

function CodeAudit({ manifest, rules, onPage, onExclude }: {
  manifest: Manifest; rules: Rules; onPage: (page: number) => void; onExclude: (path: string) => void;
}) {
  const [all, setAll] = useState(false);
  const audit = manifest.audit || [];
  const risks = audit.filter(item => item.status !== 'pass');
  const tips = getCodeMaterialRiskTips(manifest, rules.codeIncludedPaths, rules.codeExcludedPaths);
  return <div className="sc-stack">
    <div className="sc-row">
      <strong><span className="yb-figure" data-tone="success">{audit.length - risks.length} 项通过</span>，
        <span className="yb-figure" data-tone={risks.length ? 'warning' : 'neutral'}>{risks.length} 项需关注</span></strong>
      <button className="sc-link sc-end" onClick={() => setAll(!all)}>{all ? '只看提醒' : '查看全部'}</button>
    </div>
    {(all ? audit : risks).map((item, index) => <details className="sc-audit" key={item.name + index} open={item.status === 'fail'}>
      <summary><span className={item.status === 'pass' ? 'sc-success' : item.status === 'fail' ? 'sc-danger' : 'sc-warn'}>
        {item.status === 'pass' ? '通过' : item.status === 'fail' ? '待修改' : '提醒'}</span>　{item.name}</summary>
      <p>{item.detail}</p>{item.recommendation && <small className="sc-suggestion">{item.recommendation}</small>}
      {item.evidence?.map((entry, n) => {
        const target = evidencePage(manifest, entry.file);
        const excluded = rules.codeExcludedPaths.includes(entry.file);
        return <div className="sc-list-row" key={n}>
          <div className="sc-push"><strong>{entry.file}{entry.line && ` · 第 ${entry.line} 行`}</strong>
            <small>{entry.subject} {entry.detail}</small></div>
          <button className="sc-link" disabled={!target} onClick={() => onPage(target)}>定位分页</button>
          <button className="sc-link" disabled={excluded} onClick={() => onExclude(entry.file)}>{excluded ? '已排除' : '排除文件'}</button>
        </div>;
      })}
    </details>)}
    {tips.length > 0 && <ul className="sc-tips">{tips.map(tip => <li key={tip}>{tip}</li>)}</ul>}
  </div>;
}

function CleanRules({ value, onChange }: { value: SoftwareCopyrightCodeCleanOptions; onChange: (next: SoftwareCopyrightCodeCleanOptions) => void }) {
  return <div className="sc-clean">
    {flags.map(([key, name]) => <label className="sc-check" key={key}>
      <input type="checkbox" checked={value[key]} onChange={event => onChange({ ...value, [key]: event.target.checked })} />{name}
    </label>)}
    <details><summary>列宽与缩进</summary>
      <div className="sc-grid">
        <label className="sc-field">换行列宽（40–160）<input type="number" min={40} max={160} disabled={!value.wrapLongLines}
          value={value.maxLineWidth || ''} onChange={event => onChange({ ...value, maxLineWidth: Number(event.target.value) })} /></label>
        <label className="sc-field">制表符空格数（1–8）<input type="number" min={1} max={8}
          value={value.tabWidth || ''} onChange={event => onChange({ ...value, tabWidth: Number(event.target.value) })} /></label>
      </div>
    </details>
  </div>;
}

function Scope({ state, manifest, rules, change, onScope }: {
  state: SoftwareCopyrightState; manifest?: Manifest | null; rules: Rules; change: (rules: Rules) => void;
  onScope: (path: string, mode: string) => void;
}) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const [index, setIndex] = useState(0);
  const [filter, setFilter] = useState<'current' | 'all' | 'overrides'>('current');
  const custom = state.options.sourceMode === 'code-generation';
  const byPath = useMemo(() => new Map(manifest?.files.map(file => [file.path, file])), [manifest]);
  const rows = useMemo(() => {
    const files = filter === 'overrides' ? [...rules.codeIncludedPaths, ...rules.codeExcludedPaths]
      : filter === 'all' ? state.analysis?.candidates.map(file => file.path) || [] : [...byPath.keys()];
    return query ? files.filter(file => file.toLowerCase().includes(query)) : files;
  }, [query, filter, byPath, rules.codeIncludedPaths, rules.codeExcludedPaths, state.analysis]);
  const size = 16;
  const page = Math.max(0, Math.min(index, Math.ceil(rows.length / size) - 1));
  return <div className="sc-stack">
    <CleanRules value={rules.codeClean} onChange={codeClean => change({ ...rules, codeClean })} />
    {manifest && <>
      <small>{custom ? '按自选顺序抽取。要补充文件，请在项目源码中调整范围。' : '优先覆盖核心类别，再按文件权重抽取。可指定必须包含或排除的文件。'}
        {Object.entries(manifest.category_summary || {}).map(([key, total]) => ` ${key} ${total}`).join(' · ')}</small>
      <div className="sc-row sc-wrap sc-filter">
        <select aria-label="文件范围" value={filter} onChange={event => { setFilter(event.target.value as typeof filter); setIndex(0); }}>
          <option value="current">已抽取文件</option>{!custom && <option value="all">全部候选文件</option>}<option value="overrides">已调整文件</option>
        </select>
        <input type="search" aria-label="搜索候选源码" value={search} placeholder="搜索文件路径" onChange={event => { setSearch(event.target.value); setIndex(0); }} />
        <small className="sc-end"><span className="yb-figure">{rows.length}</span> 个文件</small>
        {rows.length > size && <>
          <button className="sc-btn" disabled={!page} onClick={() => setIndex(page - 1)}>上一页</button>
          <button className="sc-btn" disabled={rows.length <= (page + 1) * size} onClick={() => setIndex(page + 1)}>下一页</button>
        </>}
      </div>
      <div>{rows.slice(page * size, (page + 1) * size).map(path => {
        const file = byPath.get(path);
        return <div className="sc-list-row" key={path}>
          <div className="sc-push"><strong>{path}</strong>{file && <small>{file.category} · {file.encoding} · {file.source_line_count} 行 →
            {' '}<span className="yb-figure">{file.cleaned_line_count}</span> 行 · 脱敏 <span className="yb-figure">{file.masked_count || 0}</span> 处</small>}</div>
          <select aria-label={`文件处理 ${path}`} value={rules.codeIncludedPaths.includes(path) ? 'include' : rules.codeExcludedPaths.includes(path) ? 'exclude' : ''}
            onChange={event => onScope(path, event.target.value)}>
            <option value="">{custom ? '按已选顺序' : '自动'}</option>{!custom && <option value="include">必须包含</option>}<option value="exclude">排除</option>
          </select>
        </div>;
      })}{!rows.length && <small>没有匹配的文件</small>}</div>
    </>}
  </div>;
}

function rulesOf(state: SoftwareCopyrightState): Rules {
  const { codeClean, codeIncludedPaths, codeExcludedPaths } = state.options;
  return { codeClean, codeIncludedPaths, codeExcludedPaths };
}

interface Props {
  state: SoftwareCopyrightState;
  onClose: () => void;
  onUpdate: (state: SoftwareCopyrightState, extracted?: boolean) => void;
}

export function CodeMaterialReview({ state, onClose, onUpdate }: Props) {
  const [tab, setTab] = useState<Panel>(state.codeMaterialOutdated || !state.draftDir ? 'scope' : 'pages');
  const [page, setPage] = useState(1);
  const [rules, setRules] = useState(() => rulesOf(state));
  const [checks, setChecks] = useState(state.codeMaterialReview.checks);
  const [notes, setNotes] = useState(state.codeMaterialReview.notes);
  const [fresh, setFresh] = useState<Manifest>();
  const { confirm } = useAppDialog();
  const task = useSoftwareTask();
  const { data, error, retry, loading } = useSoftwareRead(state.draftDir || '', async () => softwareApi().readCodeManifest());
  const manifest = fresh || data;
  const modified = JSON.stringify(rules) !== JSON.stringify(rulesOf(state));
  const outdated = state.codeMaterialOutdated || modified;
  const audit = manifest?.audit || [];
  const failures = audit.filter(item => item.status === 'fail').length;
  const warningCount = audit.filter(item => item.status === 'warn').length;
  const complete = labels.every(([key]) => checks[key]);
  const invalidWidth = rules.codeClean.maxLineWidth < 40 || rules.codeClean.maxLineWidth > 160 || rules.codeClean.tabWidth < 1 || rules.codeClean.tabWidth > 8;

  function onScope(path: string, mode: string) {
    const included = rules.codeIncludedPaths.filter(file => file !== path);
    const excluded = rules.codeExcludedPaths.filter(file => file !== path);
    if (mode === 'include') included.push(path);
    if (mode === 'exclude') excluded.push(path);
    setRules({ ...rules, codeIncludedPaths: included, codeExcludedPaths: excluded });
  }
  async function close() {
    if (task.busy) return;
    if (modified && !await confirm({ title: '放弃本次抽取设置？', description: '尚未应用的设置将丢失，当前代码材料不变。', confirmLabel: '放弃设置' })) return;
    onClose();
  }
  async function extract() {
    if (!await confirm({ title: '重新抽取代码？', description: '将更新代码材料和申请表中的行数、页数，并保留旧版本。完成后需重新核对。', confirmLabel: '重新抽取' })) return;
    await task.run('正在抽取代码', async () => {
      const result = await softwareApi().regenerateCodeMaterial(rules);
      setFresh(result.manifest);
      onUpdate(result.state, true);
      setRules(rulesOf(result.state));
      setChecks(result.state.codeMaterialReview.checks);
      setNotes('');
      setPage(1);
      setTab('pages');
    }, '代码已更新，请重新核对');
  }
  function save() {
    void task.run('正在保存', async () => {
      const next = state.draftDir ? await softwareApi().saveCodeMaterialReview({ checks, notes }) : await softwareApi().saveOptions(rules);
      onUpdate(next);
      onClose();
    }, state.draftDir ? '代码材料已核对' : '抽取设置已保存');
  }
  return <AppDialog open title={state.draftDir ? '核对代码' : '代码抽取设置'} cardClassName={`sc-dialog ${state.draftDir ? 'sc-code-dialog' : ''}`}
    description={manifest ? `${manifest.files.length} 个文件 · ${manifest.material_line_count.toLocaleString()} 行 · ${manifest.total_pages} 页` : '设置仅应用于生成的代码材料，原文件保持不变。'}
    onOpenChange={() => void close()} preventClose={task.busy}
    actions={<>
      <small className="sc-push" role="status">{task.pending || (invalidWidth ? <span className="sc-warn">请检查列宽与缩进</span> :
        outdated && state.draftDir ? <span className="sc-warn">设置已变更，请重新抽取</span> :
        manifest && (failures ? <span className="sc-danger">{failures} 项需处理</span> :
          warningCount ? <span className="sc-warn">有 {warningCount} 项审查提醒</span> : <span className="sc-success">未发现阻塞项</span>))}</small>
      <button disabled={task.busy} className="secondary-action" onClick={() => void close()}>关闭</button>
      {!state.draftDir ? <button className="primary-action" disabled={invalidWidth || task.busy} onClick={save}>保存设置</button> :
        !loading && !error && (outdated || !manifest || tab === 'scope' ? <button className="primary-action" disabled={task.busy || invalidWidth} onClick={() => void extract()}>重新抽取</button>
          : tab === 'confirm' && !failures ? <button className="primary-action" disabled={!complete || task.busy} onClick={save}>确认代码材料</button>
          : tab === 'pages' ? <button className="primary-action" onClick={() => setTab('audit')}>查看审查结果</button>
          : <button className="primary-action" onClick={() => setTab(failures ? 'scope' : 'confirm')}>{failures ? '调整抽取设置' : '人工核对'}</button>)}
    </>}>
    {manifest && <WorkspaceViewControl label="代码材料视图" value={tab} options={panels.map(panel => ({ ...panel, disabled: task.busy }))} onChange={setTab} />}
    {task.failure && <div className="sc-error" role="alert">{task.failure}</div>}
    <div className="sc-dialog-body" key={tab} inert={task.busy}>
      {loading ? <p role="status">正在读取代码清单…</p> : error ? <WorkspaceLoadError message={error} onRetry={retry} />
        : !manifest || tab === 'scope' ? <Scope state={state} manifest={manifest} rules={rules} change={setRules} onScope={onScope} />
        : tab === 'pages' ? <CodePages manifest={manifest} page={page} onPage={setPage} />
        : tab === 'audit' ? <CodeAudit manifest={manifest} rules={rules} onPage={number => { setPage(number); setTab('pages'); }} onExclude={path => onScope(path, 'exclude')} />
        : <div className="sc-stack">
          {failures > 0 && <div role="alert" className="sc-error">代码审查存在未通过项，请调整文件范围后重新抽取。</div>}
          {labels.map(([key, label]) => <label key={key} className="sc-check sc-check-line">
            <input type="checkbox" disabled={task.busy || Boolean(failures) || outdated} checked={checks[key]}
              onChange={event => setChecks({ ...checks, [key]: event.target.checked })} />{label}
          </label>)}
          <label className="sc-field">核对备注（选填）<textarea rows={3} maxLength={500} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </div>}
    </div>
  </AppDialog>;
}
