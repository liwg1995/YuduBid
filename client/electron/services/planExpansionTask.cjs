const {normalizeExpansionOptions,confirmedFacts,tableMarkdown,augmentExpansion}=require('./planExpansionOptions.cjs');
const { inspectOriginalDocx, validateAdditions, planExpansionLayout, isNewExpansionChapter } = require('./planExpansion.cjs');
const { buildPlanExpansionPrompt } = require('../../src/shared/prompts/planExpansionPrompts.cjs');
async function runPlanExpansionTask({ app,technicalDiagramService,configStore,aiService, workspaceStore, knowledgeBaseService, updateTask, payload, taskControl, previousState }) {
  let state = previousState || workspaceStore.loadTechnicalPlan();
  const source = inspectOriginalDocx(state.originalPlanFile?.sourcePath);
  if (state.outlineData?.project_overview !== source.marker) throw new Error('原稿已变化，请重新导入 DOCX 原稿后扩写。');
  const outlineData = structuredClone(state.outlineData);
  const available = new Map(planExpansionLayout(source, outlineData).map(({ item }) => [item.id, item]));
  const runtime = payload.resume ? state.contentGenerationRuntime : null;
  const ids = [...new Set(runtime?.expand_target_item_ids || payload.targetItemIds || [])];
  if (!ids.length || ids.some(id => !available.has(id))) throw new Error('请选择需要生成或扩写的章节。');
  const completed = new Set(runtime?.completed_item_ids || []);
  const activeIds = new Set();
  const options=normalizeExpansionOptions(runtime?.generation_options || payload.generationOptions || state.contentGenerationOptions);
  const phases=structuredClone(runtime?.section_phases || {});
  const requirement = String(runtime?.requirement ?? payload.requirement ?? '').trim().slice(0, 4000);
  const sectionOptions = structuredClone(runtime?.sectionOptions || payload.sectionOptions || {});
  for (const id of ids) {
    const option = sectionOptions[id] || { words: 600, direction: '' };
    if (!Number.isInteger(option.words) || option.words < 100 || option.words > 5000 || typeof option.direction !== 'string' || option.direction.length > 4000) throw new Error('章节新增字数须为 100–5000 的整数，扩写方向不超过 4000 字。');
    const item = available.get(id);
    sectionOptions[id] = isNewExpansionChapter(item) && !runtime
      ? { ...option, direction: item.description }
      : option;
  }
  const knowledgeItems = runtime?.context ? [] : (state.referenceKnowledgeDocumentIds || []).flatMap(documentId => {
    if (!knowledgeBaseService?.readItems) throw new Error('知识库读取服务不可用，请重试。');
    const items = knowledgeBaseService.readItems(documentId);
    if (!Array.isArray(items) || !items.length) throw new Error('所选知识文档没有可读内容，请重新选择参考资料。');
    return items.map(item => ({ documentId, title: String(item.title || ''), content: String(item.content || '') }));
  });
  const context = runtime?.context || {
    knowledgeItems,
    technicalRequirements: state.techRequirements || workspaceStore.readTenderMarkdownForGeneration?.() || '',
    projectOverview: state.projectOverview || '',
    deliveryRequirements: state.bidAnalysisTasks?.deliveryAndServiceRequirements?.content || '',
    globalFacts: confirmedFacts(state.globalFacts || []),
  };
  context.globalFacts=confirmedFacts(context.globalFacts || []);
  const sections = { ...(state.contentGenerationSections || {}) };
  let task;
  let logs = [];
  const persist = (status, message, { phase = 'expanding', contentSection } = {}) => {
    logs = [...logs.slice(-80), message];
    const work = ids.reduce((sum, id) => sum + (completed.has(id) ? 1 : phases[id]?.prose ? 0.65 : phases[id]?.proseSaved ? 0.35 : 0), 0);
    const progress = status === 'success' ? 100 : Math.min(99, Math.floor(work / ids.length * 100));
    task = updateTask({ status, progress, logs, stats: { content: {
      phase, expansion_total: ids.length, expansion_completed: completed.size, expansion_active_item_ids: [...activeIds],
    } } });
    state = workspaceStore.updateTechnicalPlan({ contentGenerationOptions: options, outlineData, contentGenerationSections: sections, contentGenerationRuntime: { expand_only: true, expand_target_item_ids: ids, completed_item_ids: [...completed], requirement, sectionOptions, context, generation_options:options,section_phases:phases, phase: 'expanding', format_preserving: true }, contentGenerationTask: task });
    updateTask({}, state, contentSection ? { contentSection } : undefined);
  };
  const stopped = () => taskControl?.isStopRequested?.();
  const paused = () => taskControl?.isPauseRequested?.();
  persist('running', `已锁定 DOCX 原稿格式，准备扩写 ${ids.length} 个章节。`);
  const totalWords=()=>ids.reduce((sum,id)=>{const item=available.get(id);return sum+String(isNewExpansionChapter(item)?'':item?.description||'').replace(/\s/g,'').length+String(item?.content||'').replace(/\s/g,'').length;},0);
  let nextIndex=0,failed=[];
  async function runSection(id,index) {
    if(completed.has(id)||stopped()||paused())return;
    const item=available.get(id);
    const added=isNewExpansionChapter(item);
    if(!item)throw new Error('原稿章节不匹配，已保留此前结果。');
    activeIds.add(id);
    const phase = (phases[id] ||= {});
    let content=String(item.content||'').trim();
    if(!phase.prose) {
      const tableBudget=options.tableRequirement==='none'?0:options.tableRequirement==='light'?Math.ceil(ids.length*.25):options.tableRequirement==='moderate'?Math.ceil(ids.length*.5):ids.length;
      let rounds=0;
      do {
        const before=content.length;
        const remaining=Math.max(0,options.minimumWords-totalWords());
        const target=options.minimumWords?Math.max(200,Math.min(2500,Math.ceil(remaining/ids.length))):sectionOptions[id].words;
        persist('running',`正在扩写 ${index+1}/${ids.length}：${item.title}`);
        let result,paragraphs;
        for(let attempt=0;attempt<2;attempt++) {
          result=await aiService.collectJsonResponse({messages:buildPlanExpansionPrompt({...item,description:added?'':item.description,added,content},requirement,{...context,...sectionOptions[id],words:target,tableRequirement:index<tableBudget?options.tableRequirement:'none'}),temperature:.2,logTitle:'方案扩写',progressCallback:message=>persist('running',message),signal:taskControl?.signal});
          try {paragraphs=validateAdditions(result);break;}catch(error){if(attempt)throw error;persist('running','返回结构无效，正在重试一次。');}
        }
        if(stopped())return;
        if(inspectOriginalDocx(state.originalPlanFile.sourcePath).marker!==source.marker)throw new Error('原稿在扩写期间发生变化，本次响应未写入。');
        const unique=paragraphs.filter(text=>!content.includes(text)&&(added||!item.description?.includes(text)));
        if(!unique.length)throw new Error('模型仅返回重复原文，没有可保存的新增段落，请调整扩写方向后重试。');
        const tables=tableMarkdown(result.tables,index<tableBudget?options.tableRequirement:'none');
        content=[content,...unique,tables].filter(Boolean).join('\n\n');
        item.content=content;
        sections[id]={id,title:item.title,status:'success',content,updated_at:new Date().toISOString()};
        phase.proseSaved = true;
        persist('running',`已保存 ${item.title} 的扩写段落。`, { contentSection: sections[id] });
        rounds++;
        if(content.length<=before)throw new Error('扩写字数没有增长，已保留当前结果。');
      } while(options.minimumWords&&totalWords()<options.minimumWords&&rounds<8&&!stopped()&&!paused());
      phase.prose = true;
      persist('running',`已保存 ${item.title} 的扩写正文。`);
    }
    if(stopped())return;
    if(paused())return;
    const enriched = await augmentExpansion({
      app, aiService, technicalDiagramService, configStore, item, content, options, index, context, stopped,
      onStage: (phase, label) => persist('running', `正在处理 ${item.title}：${label}。`, { phase }),
    });
    if(stopped())return;
    item.content=enriched.content;
    sections[id]={id,title:item.title,status:'success',content:item.content,error:enriched.conflicts.length?`待核验：${enriched.conflicts.join('；')}`:undefined,updated_at:new Date().toISOString()};
    completed.add(id);phase.finished=true;
    activeIds.delete(id);
    persist('running',`已保存 ${item.title} 的扩写结果。`, { contentSection: sections[id] });
  }
  async function worker() {
    while (nextIndex < ids.length && !stopped() && !paused()) {
      const index = nextIndex++;
      const id = ids[index];
      try {
        await runSection(id, index);
      } catch (error) {
        activeIds.delete(id);
        if (stopped()) return;
        failed.push(error.message);
        sections[id] = { ...sections[id], id, status: 'error', error: error.message };
        persist('running', `章节处理失败，正文已保留：${error.message}`);
      } finally {
        activeIds.delete(id);
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(options.contentConcurrency,ids.length)},worker));
  if(stopped()||paused()){persist('paused',stopped()?'扩写已停止，已完成内容保留。':'扩写已暂停，已完成内容保留。');return;}
  if(failed.length)throw new Error(failed.join('；'));
  if(options.minimumWords&&totalWords()<options.minimumWords)throw new Error(`已保留扩写内容，当前 ${totalWords()} 字，未达到 ${options.minimumWords} 字目标。可继续扩写。`);
  persist('success','方案扩写完成，原稿内容保持不变。', { phase: 'done' });
}
module.exports = { runPlanExpansionTask };
