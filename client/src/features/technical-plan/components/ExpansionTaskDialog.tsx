import { useRef, useState } from 'react';
import { AppDialog, useToast } from '../../../shared/ui';
import { directionDetails } from '../../../shared/utils/expansionDirections.mjs';
import type { ContentGenerationOptions, ExpansionConfirmation, ExpansionPlanRow } from '../types';
import { expansionTableOptions } from './ExpansionSettings';
import { VisioKindPicker } from './VisioSettingsFields';
import { visioType } from '../../../shared/utils/visioCatalog.mjs';
import FigureOptions, { figureNames } from './FigureOptions';
import { directedKinds } from '../../../shared/utils/softwareFigures.mjs';
import './expansionTaskDialog.css';

interface Props {
  plan: ExpansionConfirmation;
  options: ContentGenerationOptions;
  requirement: string;
  busy: boolean;
  onConfirm: (plan: ExpansionConfirmation) => void;
  onCancel: () => void;
}

type SvgMode = NonNullable<ContentGenerationOptions['svgMode']>;
function svgFor(row:ExpansionPlanRow, globalMode:SvgMode):SvgMode {
  const mode = row.svgMode ?? globalMode;
  return row.figure === 'flow' && !directedKinds.includes(mode) ? 'sequence' : mode;
}
const format = (value:number) => value.toLocaleString('zh-CN') + ' 字';

export default function ExpansionTaskDialog({plan,options,requirement,busy,onConfirm,onCancel}:Props) {
  const {showToast} = useToast();
  const [suggestions,setSuggestions] = useState<Record<string,string>>({});
  const [pendingId,setPendingId] = useState('');
  const [rows,setRows] = useState(plan.rows);
  const editedFields = useRef(new Map<string,Set<keyof ExpansionPlanRow>>());
  const [activeId,setActiveId] = useState(rows[0].id);
  const [query,setQuery] = useState('');
  const visible = rows.filter(row=>row.title.toLowerCase().includes(query.trim().toLowerCase()));
  const active = visible.find(row=>row.id===activeId) || visible[0];
  const initial = plan.rows.find(row=>row.id===active?.id);
  const update = (patch:Partial<ExpansionPlanRow>) => setRows(previous=>
    previous.map(row=>row.id===active.id ? {...row,...patch} : row));
  function editField<K extends 'words'|'figure'|'table'>(field:K,value:ExpansionPlanRow[K]) {
    const fields = editedFields.current.get(active.id) || new Set<keyof ExpansionPlanRow>();
    editedFields.current.set(active.id,fields.add(field));
    update({[field]:value});
  }
  const total = rows.reduce((sum,row)=>sum + row.retained + (row.words || 0),plan.fixedWords);
  const invalid = rows.find(row=>!Number.isSafeInteger(row.words) || row.words<0 ||
    (row.summary && (row.words<1 || row.words>5000)) || (options.allocation==='manual' && !row.proseReady && (row.words<100 || row.words>5000)));
  const replacements = rows.filter(row=>row.replaceBody);
  const canDraw = options.imageQuantity !== 0 && (options.useSvgImages || options.useVisioImages || options.useMermaidImages ||
    options.useTechnicalDiagrams || (options.useHtmlImages && !!options.maxHtmlImages) || (options.useAiImages && !!options.maxAiImages));
  const globalMode = options.svgMode || 'auto';
  const canVisio = canDraw && options.useVisioImages;
  const globalVisio = options.useSvgImages ? 'auto' : options.visioMode || 'auto';
  const canSvg = canDraw && options.useSvgImages;
  const allowFigure = canDraw && !active?.figureAtLimit;
  const selectedMode = active ? svgFor(active,globalMode) : globalMode;
  const figureLabel = (row:ExpansionPlanRow) => row.figure === 'none' ? '不配图' :
    row.figure === 'visio' || (row.figure==='auto' && canVisio && globalVisio!=='auto')
      ? 'Visio · ' + (visioType(row.visioMode ?? globalVisio)?.name || '智能生成') :
    row.figure === 'auto' && (!canSvg || globalMode === 'auto') ? '按全局策略' : 'SVG · ' + figureNames[svgFor(row,globalMode)];
  function chooseSvg(svgMode:SvgMode) {
    const paired = active.figure === 'flow' && directedKinds.includes(svgMode);
    editField('figure',paired ? 'flow' : 'svg');
    update({svgMode,visioMode:undefined});
  }
  function changeStrategy(figure:ExpansionPlanRow['figure']) {
    editField('figure',figure);
    if (figure !== 'svg') update({svgMode:undefined});
    if (figure !== 'visio') update({visioMode:undefined});
  }
  function editDirection(direction:string) {
    const rule = directionDetails(direction);
    const previous = directionDetails(active.direction);
    const edited = editedFields.current.get(active.id);
    const patch:Partial<ExpansionPlanRow> = {direction};
    if (allowFigure && !edited?.has('figure')) {
      if (rule.noFigure) patch.figure = 'none';
      else if (canDraw && options.useSvgImages && rule.flowTable && !edited?.has('table')) patch.figure = 'flow';
      else if (previous.flowTable || (canDraw && rule.wantsFigure && !previous.wantsFigure))
        patch.figure = canDraw && rule.wantsFigure ? 'auto' : 'none';
    }
    if (!edited?.has('words') && active.summary && !active.proseReady && rule.summaryWords && rule.summaryWords !== previous.summaryWords)
      patch.words = rule.summaryWords;
    if (!edited?.has('table') && !active.proseReady && rule.noTable) patch.table = 'none';
    update(patch);
  }
  async function suggest() {
    if (pendingId) return;
    setPendingId(active.id);
    try {
      const direction = await window.yibiao!.tasks.suggestExpansionDirection({row:active,requirement});
      setSuggestions(previous=>({...previous,[active.id]:direction}));
    } catch (error) {
      showToast(error instanceof Error ? error.message : '解析本节方向失败','error');
    } finally { setPendingId(''); }
  }
  const removed = rows.reduce((total,row) => total + (row.removedFigures || 0), 0);
  const rebuilding = rows.filter(row=>row.rebuild);
  const description = rebuilding.length
    ? `将替换 ${rebuilding.reduce((sum,row)=>sum+row.rebuild!.titles.length,0)} 个自动子节及其正文。每组全部写好后替换，保留原稿目录和手动目录。字数包含上级概述和新子节。`
    : replacements.length
    ? `${replacements.length} 节将整节重写，只使用新正文和本次图表。原文件和未选章节保留，已有扩写可在历史版本中查看。`
    : rows.some(row=>row.mode==='替换扩写稿')
      ? '各节生成成功后将替换原有扩写内容，保留导入原稿和已有目录。'
      : '核对各节的字数、配图和写作方向。确认开始后生成正文，保留已有内容。';

  return <AppDialog open cardClassName="expansion-task-dialog" title="扩写任务确认" description={description + (removed ? ` 将移除 ${removed} 张旧扩写配图。` : '')}
    preventClose={busy} onOpenChange={open=>{if(!open) onCancel();}}
    actions={<>
      <div className="expansion-plan-total">
        {invalid ? <span role="alert">请检查「{invalid.title}」的字数</span> : <>
          <span>处理 <b>{rows.length}</b> 节</span>
          <span>{rows.some(row=>!row.words && !row.proseReady) ? '未指定字数的章节各写一轮' : <>预计合计 <b>{format(total)}</b></>}</span>
          <span>配图 <b>{rows.filter(row=>row.figure!=='none').length}</b> 节</span>
          {plan.skippedWords>0 && <span>含跳过的 {format(plan.skippedWords)}</span>}
        </>}
      </div>
      <button type="button" className="secondary-action" disabled={busy} onClick={onCancel}>返回调整</button>
      <button type="button" className="primary-action" disabled={!!invalid || busy} onClick={()=>onConfirm({...plan,rows})}>确认开始</button>
    </>}>
    <div className="expansion-plan-body">
      <section className="expansion-plan-browser">
        <input type="search" aria-label="搜索任务章节" placeholder="搜索章节编号或标题" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="expansion-plan-list">
          {visible.map(row=><button key={row.id} type="button" aria-current={row===active} onClick={()=>setActiveId(row.id)}>
            <strong>{row.title}</strong>
            <small>{row.mode}{row.removedFigures ? ` · 移除旧图 ${row.removedFigures} 张` : ''} · {row.words || row.proseReady ? format(row.retained+row.words) : '一轮'} · {figureLabel(row)} · {row.figure==='flow'?'逐线说明表':row.table==='none'?'不加表':'按需加表'}</small>
          </button>)}
          {!visible.length && <p>没有匹配的章节</p>}
        </div>
      </section>
      {active && <section className="expansion-plan-editor" key={active.id}>
        <div><div className="expansion-plan-heading"><strong>{active.title}</strong>
          {initial?.ordinary && <button type="button" className="secondary-action" disabled={busy}
            onClick={()=>update(active.summary ? {...initial.ordinary,summary:false} :
              {mode:initial.mode,retained:initial.retained,removedFigures:initial.removedFigures,summary:true,replaceBody:initial.replaceBody})}>
            {active.summary?'改为普通扩写':'改为概述'}
          </button>}
        </div>
          {active.rebuild && <p>将重建为 {active.rebuild.count} 个子节。原自动子节为{active.rebuild.titles.join('、')}。</p>}
          <p>{active.mode} · 保留 {format(active.retained)}{active.words>0 && <> · 本节预计 {format(active.retained+active.words)}</>}</p>
        </div>
        <div className="expansion-plan-options">
          <label>{active.rebuild?'本组总字数':active.summary?'概述字数':'本次写作字数'}
            <input type="number" aria-label="本次写作字数" disabled={busy || active.proseReady} min={active.summary?1:options.allocation==='manual'?100:0}
              max={active.summary || options.allocation==='manual'?5000:undefined}
              value={Number.isNaN(active.words)?'':active.words} onChange={e=>editField('words',e.target.valueAsNumber)}/>
          </label>
          <label>配图
            <select aria-label="本节配图" disabled={busy || !allowFigure} value={active.figure}
              onChange={e=>changeStrategy(e.target.value as ExpansionPlanRow['figure'])}>
              <option value="none">不配图</option><option value="auto">按全局策略</option>
              {canSvg && <option value="svg">只绘制 SVG</option>}
              {canVisio && <option value="visio">只绘制 Visio</option>}
              {canSvg && <option value="flow">SVG 连线图＋逐线表</option>}
            </select>
          </label>
          <label>表格
            <select aria-label="本节表格" disabled={busy || active.proseReady || active.figure==='flow'} value={active.figure==='flow'?'lines':active.table}
              onChange={e=>editField('table',e.target.value as ExpansionPlanRow['table'])}>
              {active.figure==='flow' ? <option value="lines">逐线说明表</option>
                : expansionTableOptions.map(entry=><option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </select>
          </label>
        </div>
        {canVisio && allowFigure && !['svg','flow'].includes(active.figure) && <div className="expansion-plan-svg">
          <div>
            <span>Visio 图型</span>
            <small>{active.figure==='visio' ? '仅本节生效，配色与版式沿用全局设置。' : '选图型后本节只绘制 Visio。'}</small>
          </div>
          <VisioKindPicker label="本节 Visio 图型" value={active.visioMode ?? globalVisio} settings={options.visio}
            disabled={busy} triggerText={active.figure==='none' ? '选择图型并配图' : undefined}
            onChange={visioMode=>{changeStrategy('visio');update({visioMode});}}/>
        </div>}
        {canSvg && active.figure!=='visio' && allowFigure && <div className="expansion-plan-svg">
          <div>
            <span>SVG 图型</span>
            <small>{active.figure==='none' ? `全局为「${figureNames[globalMode]}」，选图型可开启本节配图。`
              : active.figure==='flow' ? (globalMode!=='auto' && !directedKinds.includes(globalMode) && !active.svgMode
                ? `全局图型「${figureNames[globalMode]}」不支持逐线表，本节使用交互时序图。`
                : '逐线表仅适用连线图，换其他图型将取消逐线表。')
              : active.figure==='svg' ? '仅本节生效，配色与版式沿用全局设置。' : '沿用全局设置，选图型后本节只绘制 SVG。'}</small>
          </div>
          <FigureOptions label="本节 SVG 图型" value={selectedMode} disabled={busy} confirmCurrent onChange={chooseSvg}
            triggerText={active.figure==='none' ? '选择图型并配图' : undefined}/>
        </div>}
        <small>{active.proseReady?'保留已写正文，继续处理配图或检查。':active.summary?'概述默认约 500 字，优先一段，最多两段。字数和图表以本节设置为准。':options.allocation==='manual'?'本节可写 100–5,000 字。':'填 0 表示写一轮。'}
          {active.figureAtLimit?'已有图片达到每节上限。可返回调高上限或选择重新生成。':canDraw?'配图受已启用的图型和每节上限限制。':'本次未启用配图。'}</small>
        <label className="expansion-plan-direction">本节扩写方向
          <textarea aria-label="确认本节扩写方向" rows={6} value={active.direction} disabled={busy} maxLength={12000}
            onChange={e=>editDirection(e.target.value)} placeholder={active.summary ? '用一段话概括本节目标、整体思路和关键联系。' : '可补充本节的写作重点、实施步骤和验收要求。'}/>
        </label>
        <div className="expansion-plan-ai">
          <button type="button" className="secondary-action" disabled={busy || !!pendingId || !(requirement.trim() || active.direction.trim())}
            onClick={()=>void suggest()}>{pendingId===active.id?'解析中…':'AI 解析本节方向'}</button>
          <small>可选，调用文本模型并消耗 Token</small>
        </div>
        {suggestions[active.id] && <div className="expansion-plan-suggestion">
          <p>{suggestions[active.id]}</p>
          <button type="button" disabled={busy} className="secondary-action" onClick={()=>{
            editDirection(suggestions[active.id]);
            setSuggestions(previous=>({...previous,[active.id]:''}));
          }}>采用建议</button>
        </div>}
      </section>}
    </div>
  </AppDialog>;
}
