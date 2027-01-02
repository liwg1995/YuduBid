import { ArrowRightIcon, CheckCircledIcon, CodeIcon, FileIcon, MixerHorizontalIcon, ReloadIcon } from '@radix-ui/react-icons';
import type { SoftwareCopyrightState } from '../types';
import { workflow } from '../model/workflow';

interface Props {
  state: SoftwareCopyrightState;
  disabled: boolean;
  scanning: boolean;
  onChoose: () => void;
  onFiles: () => void;
  onUseScope: (custom: boolean) => void;
  onContinue: () => void;
}

function SourceMark() {
  return <div className="sc-source-mark" aria-hidden="true">
    <div className="sc-folder-back" />
    <div className="sc-sheet"><CodeIcon /><i /><i /></div>
    <div className="sc-folder-front"><span /><span /></div>
  </div>;
}

export default function SourceStage({ state, disabled, scanning, onChoose, onFiles, onUseScope, onContinue }: Props) {
  const { custom, hasSource } = workflow(state);
  const project = custom ? state.codeGeneration?.project : state.project;
  const analysis = state.analysis?.projectRoot === project?.path ? state.analysis : null;
  const summary = custom ? state.codeGeneration?.summary : null;
  const reuse = !custom && state.codeGeneration?.available && state.codeGeneration.project?.path !== state.project?.path;
  const scanningButton = <button className="primary-action" disabled><ReloadIcon className="sc-spin" />正在扫描源码…</button>;

  return <div className="sc-scroll sc-center">
    <div className="sc-source">
      <SourceMark />
      {!hasSource ? <>
        <h2>选择软件的源码目录</h2>
        <p>选择项目根目录，自动识别编程语言和代码行数。<br />扫描在本机完成，不会修改源文件。</p>
        {scanning ? scanningButton : <button className="primary-action" disabled={disabled} onClick={onChoose}>选择源码目录<ArrowRightIcon /></button>}
        {custom && state.project && <button className="sc-link" disabled={disabled} onClick={() => onUseScope(false)}>使用当前项目目录</button>}
      </> : <>
        <h2 className="sc-ellipsis" title={project?.name}>{project?.name}</h2>
        <div className="sc-row sc-wrap sc-source-path">
          <small className="sc-ellipsis" title={project?.path}>{project?.path}</small>
          <button className="sc-link" disabled={disabled} onClick={onChoose}>更换目录</button>
        </div>
        <div className="sc-source-stats">
          <div><CheckCircledIcon className="sc-success" /><span>{custom ? '已选' : '已识别'} <span className="yb-figure" data-tone="accent">{(summary?.selectedCount ?? analysis?.fileCount ?? 0).toLocaleString()}</span> 个文件</span></div>
          <div><FileIcon /><span><span className="yb-figure" data-tone="accent">{(summary?.selectedLineCount ?? analysis?.lineCount ?? 0).toLocaleString()}</span> 行
            {summary && <> · 约 <span className="yb-figure" data-tone="accent">{Math.min(60, summary.estimatedPages)}</span> 页材料</>}</span></div>
          {analysis?.languages?.length ? <div title={[...analysis.languages, ...analysis.frameworks].join('、')}><CodeIcon />
            <span className="sc-ellipsis">{[...analysis.languages.map(s => s.toUpperCase()), ...analysis.frameworks].join(' · ')}</span>
          </div> : null}
        </div>
        <div className="sc-row sc-wrap">
          {analysis && <button className="secondary-action" disabled={disabled} onClick={onFiles}><MixerHorizontalIcon />筛选与排序</button>}
          {scanning ? scanningButton : <button className="primary-action" disabled={disabled} onClick={onContinue}>填写登记信息<ArrowRightIcon /></button>}
        </div>
        {custom && state.project && <button className="sc-link" disabled={disabled} onClick={() => onUseScope(false)}>改为自动选取源码</button>}
      </>}
      {reuse && <button className="sc-link" disabled={disabled} onClick={() => onUseScope(true)}>使用已筛选的源码 · {state.codeGeneration?.project?.name}</button>}
    </div>
  </div>;
}
