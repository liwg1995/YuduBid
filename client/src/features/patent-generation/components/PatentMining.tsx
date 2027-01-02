import { CheckIcon, ChevronRightIcon, FileTextIcon, LayersIcon, PlusIcon, ReloadIcon, StarFilledIcon } from '@radix-ui/react-icons';
import { useState } from 'react';
import type { PatentPoint } from '../types';
import { getConfirmedFactSupplements, getUnresolvedMissingFacts } from '../factSupplements';
import { scanCounts } from '../model/patentWorkflow';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';
import { PatentMark } from './PatentElements';

const evidenceLabels = {
  'technical-problem': '技术问题', 'technical-means': '技术手段', implementation: '实施依据', 'technical-effect': '技术效果',
};
const scores = {
  technicality: '技术性', noveltyPotential: '新颖性潜力', inventivenessPotential: '创造性潜力',
  evidenceStrength: '证据强度', feasibility: '可实施性', protectionValue: '保护价值',
};
export const confidenceLabels = { high: '高', medium: '中', low: '低' };

function SourcePicker({ workspace: w }: WorkspaceProps) {
  const { project, task } = w.state;
  const { total, included } = scanCounts(w.state);
  const scanning = w.pending === 'scan';
  const mining = w.pending === 'mine' || (task?.type === 'patent-mining' && task.status === 'running');
  return <div className="pt-center">
    <section className="pt-start">
      <PatentMark />
      <h2>{project ? '从这些资料中挖掘专利点' : '先选择项目资料'}</h2>
      {!project ? <>
        <p>选择包含源码或技术文档的文件夹。先在本机扫描，确认后再交给文本模型分析。</p>
        <button className="primary-action" onClick={() => void w.selectSource()} disabled={w.busy}>
          <PlusIcon />{scanning ? '正在扫描…' : '选择项目文件夹'}
        </button>
        <small>支持 Markdown、TXT 和常见编程语言的源文件</small>
      </> : <>
        <p>模型会找出候选方案并标明依据，再由你确认要写进交底书的专利点。</p>
        <div className="pt-source">
          <FileTextIcon aria-hidden="true" />
          <div className="pt-push"><strong className="pt-ellipsis" title={project.path}>{project.name}</strong>
            <small>{total ? <>共发现 <b className="yb-figure">{total.toLocaleString()}</b> 个文件，选取 <b className="yb-figure" data-tone="accent">{included}</b> 个分析</> : '将重新扫描该文件夹'}</small>
          </div>
          <button className="pt-link" onClick={() => w.open('files')}>查看清单</button>
        </div>
        <div className="pt-row pt-wrap">
          <button className="secondary-action" onClick={() => void w.selectSource()} disabled={w.busy || w.paused}>{scanning ? '正在扫描…' : '更换文件夹'}</button>
          {!w.paused && <button className="primary-action" onClick={() => void w.startMining()} disabled={w.busy}>
            {mining ? '正在挖掘…' : task?.type === 'patent-mining' && task.status === 'error' ? '重新挖掘' : '开始挖掘'}
          </button>}
        </div>
        <small>开始后会重新扫描，并将选中的文件片段发送给已配置的文本模型。</small>
      </>}
    </section>
  </div>;
}

function Evidence({ point }: { point: PatentPoint }) {
  const [expanded, setExpanded] = useState(false);
  const fields = [
    ['技术背景', point.technicalBackground], ['实施方式', point.feasibility],
    ['建议保护形式', point.recommendedClaims.join('、')], ['待核实的假设', point.assumptions.join('；')],
  ];
  return <>
    <details className="pt-extra pt-evidence" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>来源依据<span className="yb-figure">{point.evidence.length} 条</span></summary>
      {expanded && (point.evidence.length ? point.evidence.map((entry, index) => <div className="pt-excerpt" key={index}>
        <strong>{entry.filePath}{entry.lineStart ? ` · 第 ${entry.lineStart}${entry.lineEnd && entry.lineEnd !== entry.lineStart ? '–' + entry.lineEnd : ''} 行` : ''}</strong>
        <p>{entry.excerpt}</p>
        <small>{evidenceLabels[entry.evidenceType]} · 可信度{confidenceLabels[entry.confidence]}</small>
      </div>) : <p>未找到具体出处，请核对原始资料后再生成。</p>)}
    </details>
    <details className="pt-extra">
      <summary>技术细节与评估{point.score !== undefined && <span className="yb-indicator" data-tone="accent">参考分 {point.score}</span>}</summary>
      <dl className="pt-definition">
        {fields.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {point.scores && <ul className="pt-scores">
        {(Object.keys(scores) as Array<keyof typeof scores>).map(key => <li key={key}>
          {scores[key]} <strong>{point.scores?.[key]}</strong>
        </li>)}
      </ul>}
      <small>评分仅用于比较候选方案，请对照项目事实核实。</small>
    </details>
  </>;
}

function CandidateDetails({ workspace: w, point }: WorkspaceProps & { point: PatentPoint }) {
  const current = point.id === w.point?.id;
  const missing = getUnresolvedMissingFacts(point);
  const confirmed = getConfirmedFactSupplements(point);
  return <div className="pt-detail">
    <div className="pt-scroll" key={point.id}>
      <h2>{point.title}</h2>
      <dl className="pt-definition">
        <div><dt>核心创新</dt><dd>{point.innovation}</dd></div>
        {point.difference && <div><dt>与已有方案的区别</dt><dd>{point.difference}</dd></div>}
      </dl>
      {!!point.qualityWarnings?.length && <details className="pt-extra pt-check">
        <summary>核对提示<span className="yb-indicator" data-tone="warning">{point.qualityWarnings.length} 项</span></summary>
        <ul>{point.qualityWarnings.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </details>}
      <Evidence point={point} />
    </div>
    <footer className="pt-actions">
      {(missing.length > 0 || confirmed.length > 0) && <button className="pt-link" onClick={() => w.open({ facts: point.id })}>
        {missing.length > 0 ? `核对事实（${missing.length} 项待补）` : `查看已确认事实（${confirmed.length}）`}
      </button>}
      {current ? <button className="primary-action pt-right" onClick={() => w.navigate('patent-disclosure')}>
        {w.draft ? '查看交底书' : '准备交底书'}<ChevronRightIcon />
      </button> : <button className="primary-action pt-right" onClick={() => void w.choosePoint(point.id)} disabled={w.busy || w.paused}>
        {w.pending === 'point' ? '确认中…' : w.point ? '改为主专利点' : '确认主专利点'}<ChevronRightIcon />
      </button>}
    </footer>
  </div>;
}

export default function PatentMining({ workspace: w }: WorkspaceProps) {
  const { miningResult: points, project } = w.state;
  const [focused, setFocused] = useState('');
  const point = points.find(item => item.id === focused) || w.point || points[0];
  if (!point) return <SourcePicker workspace={w} />;
  return <div className="pt-candidates">
    <div className="pt-candidate-index">
      <div className="pt-row">
        <h2 className="pt-push">候选专利点 <span className="yb-indicator" data-tone="accent">{points.length}</span></h2>
        <select className="pt-candidate-select" aria-label="比较候选专利点" value={point.id} onChange={event => setFocused(event.target.value)}>
          {points.map((item, index) => <option value={item.id} key={item.id}>
            {item.id === w.point?.id ? '主专利点 · ' : !index ? '推荐 · ' : ''}{item.title}
          </option>)}
        </select>
        <button className="pt-btn" disabled={w.busy || w.paused} onClick={() => void w.startMining()} title="重新扫描项目并挖掘">
          <ReloadIcon />重新挖掘
        </button>
      </div>
      <div className="pt-candidate-list" role="group" aria-label="比较候选专利点">
        {points.map((item, index) => {
          const missing = getUnresolvedMissingFacts(item).length;
          return <button key={item.id} aria-pressed={item.id === point.id} onClick={() => setFocused(item.id)}>
            <strong>{item.title}</strong>
            <small>
              {item.id === w.point?.id
                ? <b className="yb-indicator" data-tone="success"><CheckIcon aria-hidden />主专利点</b>
                : !index && <b className="yb-indicator" data-tone="selected"><StarFilledIcon aria-hidden />推荐</b>}
              <span><b className="yb-figure">{item.evidence.length}</b> 条依据</span>
              {missing > 0 && <span className="yb-figure" data-tone="warning">{missing} 项待补</span>}
            </small>
          </button>;
        })}
      </div>
      {project && <button className="pt-file-link" title={project.path} onClick={() => w.open('files')}>
        <LayersIcon /><span className="pt-ellipsis">{project.name}</span><ChevronRightIcon />
      </button>}
    </div>
    <CandidateDetails workspace={w} point={point} />
  </div>;
}
