import { useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import { directionDetails, moduleInteraction, participantProblem } from '../../../shared/utils/expansionDirections.mjs';
import { directedKinds, softwareMode } from '../../../shared/utils/softwareFigures.mjs';
import { figureSource } from '../../../shared/utils/figureDocument.mjs';
import { expansionText } from '../../../shared/utils/expansionText.mjs';
import type { ContentGenerationOptions } from '../types';
import FigureOptions, { figureNames } from './FigureOptions';
import './expansionTaskDialog.css';

type SvgMode = NonNullable<ContentGenerationOptions['svgMode']>;
export interface SvgRetry {
  id: string;
  direction: string;
  svgMode: SvgMode;
}
export interface FigureRetryPlan {
  targets: string[];
  description: string;
  rows: (SvgRetry & {
    title: string;
    content: string;
    paired: boolean;
    previous?: SvgMode;
    reason?: string;
  })[];
}

function inspect(row: FigureRetryPlan['rows'][number]) {
  const { participants, figureDirection } = directionDetails(row.direction);
  const kind = row.svgMode === 'auto' ? softwareMode(figureDirection) || 'auto' : row.svgMode;
  const problem = row.paired && !directedKinds.includes(row.svgMode)
    ? '逐线说明表需要连线图，请选择多模块信息交互图、时序图或协作图。'
    : participantProblem(kind, participants, expansionText(figureSource(row.content)));
  return { ...row, participants:directedKinds.includes(kind) ? participants : undefined, problem };
}

export default function ExpansionFigureRetry({plan,busy,onCancel,onConfirm}:{
  plan: FigureRetryPlan;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (rows:SvgRetry[]) => void;
}) {
  const [rows,setRows] = useState(()=>plan.rows.map(inspect));
  const [id,setId] = useState(rows.find(row=>row.problem)?.id || rows[0].id);
  const active = rows.find(row=>row.id===id)!;
  const multiple = rows.length > 1;
  const invalid = rows.find(row=>row.problem);
  const edit = (patch:Partial<Pick<SvgRetry,'direction'|'svgMode'>>) =>
    setRows(prev=>prev.map(row=>row.id===id ? inspect({...row,...patch}) : row));
  const recommended = moduleInteraction(active.direction) && active.svgMode !== 'moduleExchange';
  return <AppDialog open title="重试失败配图" cardClassName={'expansion-task-dialog figure-retry-dialog' + (multiple ? '' : ' is-single')}
    description={plan.description} preventClose={busy} onOpenChange={open=>{if (!open) onCancel();}}
    actions={<>
      {invalid && multiple && <button type="button" className="secondary-action" onClick={()=>setId(invalid.id)}>查看待调整项</button>}
      <button type="button" className="secondary-action" disabled={busy} onClick={onCancel}>取消</button>
      <button type="button" className="primary-action" disabled={!!invalid || busy}
        onClick={()=>onConfirm(rows.map(({id,svgMode,direction})=>({id,svgMode,direction})))}>确认重试</button>
    </>}>
    <div className="expansion-plan-body">
      {multiple && <section className="expansion-plan-browser">
        <strong>待重试的 SVG 配图（{rows.length}）</strong>
        <div className="expansion-plan-list">
          {rows.map(row=><button key={row.id} type="button" aria-current={row===active} onClick={()=>setId(row.id)}>
            <strong>{row.title}</strong><small>{figureNames[row.svgMode]}{row.problem && ' · 待调整'}</small>
          </button>)}
        </div>
      </section>}
      <section className="expansion-plan-editor" key={id}>
        <strong>{active.title}</strong>
        {active.reason && <p>上次失败原因　{active.reason}</p>}
        <div className="expansion-plan-svg">
          <div>本次图型{active.paired && '（含逐线说明表）'}
            {active.previous && <small>上次使用「{figureNames[active.previous]}」</small>}
          </div>
          <FigureOptions label="本次图型" value={active.svgMode} disabled={busy} onChange={svgMode=>edit({svgMode})}/>
        </div>
        {recommended && <div className="expansion-plan-ai">
          <small>主模块之间的连线和内部步骤可以放在同一张图中。</small>
          <button type="button" className="secondary-action" disabled={busy} onClick={()=>edit({svgMode:'moduleExchange'})}>使用多模块信息交互图</button>
        </div>}
        <label className="expansion-plan-direction">绘图方向
          <textarea value={active.direction} disabled={busy} maxLength={12000} placeholder="留空时依据本节正文绘图"
            onChange={event=>edit({direction:event.target.value})}/>
        </label>
        {active.problem ? <p role="alert">{active.problem}</p> :
          active.participants?.length ?
            <small>连线参与方（{active.participants.length}）　{active.participants.join('、')}</small> :
            <small>调整仅用于本次 SVG 配图，保留原有正文和图片。</small>}
      </section>
    </div>
  </AppDialog>;
}
