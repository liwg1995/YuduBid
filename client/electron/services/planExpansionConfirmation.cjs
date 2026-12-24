const { expansionArtwork, figureBlocks } = require('../../src/shared/utils/figureDocument.mjs');
const { createHash } = require('node:crypto');
const { expansionWords } = require('../../src/shared/utils/expansionText.mjs');
const { directedKinds } = require('../../src/shared/utils/softwareFigures.mjs');
const { visioType } = require('../../src/shared/utils/visioCatalog.mjs');
const { layouts } = require('./bidFigureLayouts.cjs');
const { directionDetails, retrySvgMode } = require('../../src/shared/utils/expansionDirections.mjs');

function validMode(mode) {
  return typeof mode === 'string' && (['auto','info','diagram'].includes(mode) || Object.hasOwn(layouts,mode));
}

function readSvgRetries(ids, review, options, previousMode, overrides) {
  const pending = new Set(ids.filter(id=>review.figureFailures?.[id]?.includes('svg')));
  const rows = {};
  for (const id of pending) {
    const direction = review.failedSvgDirections?.[id] ?? review.figureDirections?.[id] ?? review.records[id]?.direction ?? '';
    const paired = !!review.flowTableFailures?.[id];
    const svgMode = retrySvgMode(options.svgMode, previousMode, review.failedSvgModes?.[id], paired, direction);
    rows[id] = { direction, svgMode };
  }
  if (overrides === undefined) return rows;
  if (!Array.isArray(overrides)) throw Error('请重新核对配图重试设置。');
  for (const row of overrides) {
    if (!row || !pending.delete(row.id) || !validMode(row.svgMode) ||
        typeof row.direction !== 'string' || row.direction.length > 12000)
      throw Error('待重试的章节或绘图要求无效，请重新核对。');
    if (review.flowTableFailures?.[row.id] && !directedKinds.includes(row.svgMode))
      throw Error('逐线说明表需要连线图，请选择支持发送方和接收方的图型。');
    rows[row.id] = { direction:row.direction.trim(), svgMode:row.svgMode };
  }
  return rows;
}

function scopeSignature(selected, rebuilds) {
  const hash = createHash('sha256');
  for (const {item,numberedTitle} of selected) {
    hash.update(JSON.stringify([item.id,numberedTitle,item.description,item.content,item.summarySourceWords,item.summaryOnly,item.sourceReplaced]));
    const rebuild = rebuilds?.get(item.id);
    if (rebuild) hash.update(JSON.stringify([rebuild.count,rebuild.children.map(child=>[child.id,child.title,child.description,child.content])]));
  }
  return hash.digest('hex');
}

// 预览和提交都以 Main 中的项目为准。仅允许修改逐节要求，不能借确认改变任务范围。
function readConfirmation(plan,selected,completed,options,rebuilds) {
  if (!plan) return;
  const pending = selected.filter(({item})=>!completed.has(item.id));
  if (!Array.isArray(plan.rows) || plan.rows.length !== pending.length || plan.signature !== scopeSignature(selected,rebuilds))
    throw Error('章节已发生变化，请重新核对扩写任务。');
  const rows = {};
  for (const [index,{item}] of pending.entries()) {
    const row = plan.rows[index];
    if (!row || row.id !== item.id || typeof row.summary !== 'boolean' || typeof row.direction !== 'string' || row.direction.length > 12000 ||
        !Number.isSafeInteger(row.words) || row.words < 0 ||
        !['none','auto','flow','svg','visio'].includes(row.figure) || !['none','light','moderate','heavy'].includes(row.table))
      throw Error('扩写任务的章节或参数无效，请重新确认。');
    if (row.summary && (!options.overviewIds.includes(item.id) || row.words < 1 || row.words > 5000))
      throw Error('请核对概述的范围和字数。');
    if (options.allocation === 'manual' && !row.proseReady && (row.words < 100 || row.words > 5000))
      throw Error('逐节指定字数须为 100–5000 的整数。');
    const visioMode = row.figure==='visio' ? row.visioMode ?? options.visioMode ?? 'auto' : undefined;
    if (row.figure==='visio' && (!options.useVisioImages || !options.imageQuantity ||
        (visioMode!=='auto' && !visioType(visioMode)))) throw Error('请启用 Visio 配图并选择有效的图型。');
    const explicitSvg = row.figure==='svg' || row.figure==='flow';
    if (explicitSvg && (!options.useSvgImages || !options.imageQuantity))
      throw Error('请先开启本地 SVG 绘图并设置配图比例。');
    let svgMode = explicitSvg ? row.svgMode ?? options.svgMode ?? 'auto' : undefined;
    if (explicitSvg && !validMode(svgMode))
      throw Error('本节 SVG 图型无效，请重新选择。');
    if (row.figure==='flow' && !directedKinds.includes(svgMode)) svgMode='sequence';
    rows[item.id] = {direction:row.direction.trim(),words:row.words,figure:row.figure,svgMode,visioMode,table:row.table,summary:row.summary===true};
  }
  return rows;
}

function confirmedDirection(row) {
  const details = directionDetails(row.direction);
  // 确认框的结构化选择是最终要求，不再从旧方向文字反推开关。
  return {...details, noFigure:row.figure==='none', flowTable:row.figure==='flow', noTable:row.table==='none',
    wantsFigure:row.figure==='visio' || row.figure==='svg' || row.figure==='flow' || (row.figure==='auto' && details.wantsFigure), summaryWords:row.summary ? row.words : undefined};
}

function tableFor(options,index,count) {
  const fraction = {none:0,light:.25,moderate:.5,heavy:1}[options.tableRequirement];
  return index < Math.ceil(count*fraction) ? options.tableRequirement : 'none';
}

function previewConfirmation({selected,completed,confirmedRows,options,summaries,phases,directions,figureIds,atLimit,preservedFigures,tables,batchReplace,replaceSource,rewriting,skippedWords,rebuilds}) {
  const rows = [];
  const canDraw = options.imageQuantity && (options.useMermaidImages || options.useSvgImages || options.useVisioImages || options.useTechnicalDiagrams ||
    (options.useAiImages && options.maxAiImages) || (options.useHtmlImages && options.maxHtmlImages));
  let fixedWords = skippedWords;
  for (const {item,added,numberedTitle} of selected) {
    const {id} = item;
    const original = added || item.sourceReplaced ? 0 : expansionWords(item.description);
    if (completed.has(id)) {
      fixedWords += Math.max(0,original-(item.summarySourceWords || 0)) + expansionWords(item.content) + (phases[id]?.childWords || 0);
      continue;
    }
    const summary = summaries.get(id);
    const rebuild = rebuilds?.get(id);
    const instruction = directions.get(id);
    const phase = phases[id];
    const proseReady = !!phase?.prose;
    const ordinaryRetained = replaceSource ? 0 : batchReplace ? original : Math.max(0,original-(item.summarySourceWords || 0)) + (rewriting ? 0 : expansionWords(item.content));
    const retained = replaceSource || summary?.replaceBody ? 0 : batchReplace ? original-(summary?.removed || 0) : ordinaryRetained-(summary?.appended || 0);
    const ordinaryMode = replaceSource ? '重新生成' : rewriting ? '替换扩写稿' : added && !item.content ? '新增正文' : '继续追加';
    const childFigures = rebuild?.children.reduce((sum,child)=>sum + figureBlocks(child.content || '').length,0) || 0;
    const ordinaryRemoved = replaceSource ? figureBlocks(item.content || '').length + childFigures : rewriting && !phase?.supplement ? expansionArtwork(item.content).removed : 0;
    const prepared = phase?.plan ? [phase.plan.intro,...phase.plan.children.map(row=>row.content)].join('') : phase?.draft;
    const words = proseReady ? Math.max(0,expansionWords(prepared) - (phase.plan && !batchReplace ? expansionWords(item.content) : 0))
      : phase?.targetWords || 0;
    const figure = !canDraw || !figureIds.has(id) ? 'none'
      : options.useVisioImages && preservedFigures.get(id)?.figure==='visio' ? 'visio'
      : options.useSvgImages && instruction.flowTable ? 'flow' : options.useSvgImages && preservedFigures.get(id)?.figure==='svg' ? 'svg' : 'auto';
    rows.push({id,title:numberedTitle,summary:!!summary,replaceBody:replaceSource || !!summary?.replaceBody,retained,proseReady,
      ordinary:summary && !proseReady && !phase?.proseSaved ? {retained:ordinaryRetained,replaceBody:replaceSource,mode:ordinaryMode,removedFigures:ordinaryRemoved} : undefined,
      removedFigures:summary?.replaceBody ? figureBlocks(item.content || '').length : ordinaryRemoved,
      rebuild:rebuild ? {titles:rebuild.children.map(child=>child.title),count:rebuild.count} : undefined,
      mode:rebuild ? '重建自动下级' : proseReady ? '正文已写好' : summary ? summary.replaceBody ? '重写概述' : '追加概述' : ordinaryMode,
      words:summary?.words ?? words,direction:instruction.direction,figure,figureAtLimit:atLimit.has(id),
      visioMode:figure==='visio' ? preservedFigures.get(id)?.visioMode : undefined,
      svgMode:figure==='svg' || figure==='flow' ? preservedFigures.get(id)?.svgMode : undefined,
      table:instruction.noTable || figure==='flow' ? 'none' : tables.get(id) ?? 'none'});
  }
  return {signature:scopeSignature(selected,rebuilds), rows, fixedWords, skippedWords};
}
async function suggestExpansionDirection(aiService,{row,requirement}) {
  if (!row?.title || typeof row.direction !== 'string' || row.direction.length > 12000 ||
      typeof requirement !== 'string' || requirement.length > 4000) throw Error('请先核对章节和扩写方向。');
  const {buildExpansionDirectionPrompt} = require('../../src/shared/prompts/planExpansionPrompts.cjs');
  const result = await aiService.collectJsonResponse({
    logTitle:'方案扩写-解析本节方向',temperature:0.1,
    messages:buildExpansionDirectionPrompt({...row,requirement}),
  });
  if (typeof result?.direction !== 'string' || !result.direction.trim() || result.direction.length > 4000)
    throw Error('未获得有效的本节扩写方向，已保留原有设置。');
  return result.direction.trim();
}
module.exports = { readConfirmation, readSvgRetries, confirmedDirection, previewConfirmation, tableFor, suggestExpansionDirection };
