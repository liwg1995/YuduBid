const path = require('node:path');
const { recognizeOutline, outlineRows } = require('./outlineDocument.cjs');
const { documentIndicators, batchIndicators } = require('./documentIndicators.cjs');
const { isOverviewTitle } = require('../../src/shared/utils/planChapters.mjs');
const { documentOutlineMessages } = require('../../src/shared/prompts/documentOutline.cjs');
const { bidScope, scopeInstruction, normalizeSectionPurpose } = require('./bidScopeWorkflow.cjs');

// 回答只允许改标题、提示词及选择范围。顺序、父子关系与依据均从 Main 中的原问题取回。
function documentAnswer(question,answer) {
  const review = question.documentStage === 'review';
  if (answer.action !== (review ? 'apply' : 'generate')) throw Error('请确认当前目录处理步骤。');
  const chosen = new Set(answer.selectedIds);
  const edits = new Map(answer.items?.map(item=>[item.id,item]));
  const rows = [], origins = [];
  for (const row of question.items) {
    if (!review && !chosen.has(row.id)) continue;
    const parent = row.id.split('.').slice(0,-1).join('.');
    if (parent && !review && !chosen.has(parent)) throw Error('请选择对应的上级目录。');
    const edit = edits.get(row.id);
    const title = String(edit?.title ?? row.title).trim();
    if (!title || title.length > 200 || /[\r\n]/.test(title)) throw Error('目录标题须为 1–200 字的单行文本。');
    if (review) {
      const description = String(edit?.description ?? row.description).trim();
      if (!description || description.length > 4000) throw Error(`请为 ${row.id} 填写 1–4000 字的生成提示词。`);
      const {indicatorIds,...item} = row;
      rows.push({...item,description});
    } else {
      rows.push({title,level:row.id.split('.').length});
      origins.push({id:row.id,title:row.title});
    }
  }
  if (!rows.length) throw Error('请至少保留一个目录项。');
  return {items:review ? rows : outlineRows(rows), origins, instructions:String(answer.instructions || '').trim().slice(0,4000)};
}

function directionsForBatch(raw,chapters,indicators,scope) {
  const outputs = raw?.items;
  if (!Array.isArray(outputs) || outputs.length !== chapters.length) throw Error('返回的提示词数量与目录不一致。');
  const results = new Map(outputs.map(row=>[row?.id,row]));
  const descriptions = new Map();
  return chapters.map(({id,title})=>{
    const result = results.get(id);
    const description = typeof result?.description === 'string' ? result.description.trim() : '';
    if (!description || description === title || description.length>4000) throw Error(`目录 ${id} 缺少有效提示词。`);
    if (descriptions.has(description) && descriptions.get(description) !== title) {
      throw Error('不同章节使用了完全相同的提示词，请结合各节标题、上级路径和指标分别编写。');
    }
    descriptions.set(description,title);
    const ids = result.indicatorIds;
    if (!Array.isArray(ids) || ids.some(key=>!indicators.has(key))) throw Error(`目录 ${id} 引用了本批未提供的指标。`);
    const matched = [...new Set(ids)].map(key=>indicators.get(key));
    const purpose = normalizeSectionPurpose(result.section_purpose);
    if (scope === 'complete' && !purpose) throw Error(`目录 ${id} 缺少章节用途。`);
    return {id,title,description,section_purpose:scope==='technical'?'technical':scope==='business'?'business':purpose,
      ...(matched.length && {indicatorIds:matched.map(row=>row.id),source_requirement_id:matched.map(row=>row.id).join(','),
        source_requirement_title:matched.map(row=>row.title).join('、')})};
  });
}

function buildTree(rows) {
  const roots = [], nodes = new Map();
  for (const row of rows) {
    const parent = nodes.get(row.id.split('.').slice(0,-1).join('.'));
    (parent ? (parent.children ||= []) : roots).push(row);
    nodes.set(row.id,row);
  }
  return roots;
}

async function generateDocumentOutline({file,plan,aiService,taskControl,log,knowledge,tender,store}) {
  const scope = bidScope(plan.contentGenerationOptions);
  log('正在本地识别文档标题和层级。',5);
  let notice = '';
  const items = await recognizeOutline(file,taskControl.signal,message=>{notice=message;});
  await taskControl.checkpoint();
  console.debug('[outline:document]',{format:path.extname(file),count:items.length});
  const name = path.basename(file);
  const bank = documentIndicators(plan, tender);
  const { scores, clauses, requirements, delivery } = bank;
  const summary = [
    scores.length && scores.length + ' 个评分项',
    clauses.length && clauses.length + ' 条技术与交付要求',
  ].filter(Boolean).join('、');
  console.debug('[outline:indicators]', { scope, scores: scores.length, clauses: clauses.length });
  log(`已识别 ${items.length} 个目录项，等待确认。`,12);
  const selection = await taskControl.ask({id:'document-'+Date.now(),documentStage:'preview',items,
    message:`${name} · 共 ${items.length} 项。${notice}${summary ? "将结合当前标段的 " + summary : "未识别到结构化指标，将依据项目概述与响应要求"}。${scope==='technical'?'由 AI 为每节生成写作提示词。':'下一步核对整册目录，仅技术撰写项生成提示词。'}仅提交所选目录和项目依据，不提交导入文档的正文。`});
  await taskControl.checkpoint();
  const book = scope !== 'technical' && require('./bidBookOutline.cjs').prepareDocumentBook(plan,store,scope,name,
    buildTree(selection.items.map(({id,title},index)=>({
      id,title,children:[],originalTitle:selection.origins[index].title,citation:name+' · 目录 '+selection.origins[index].id,
    }))));
  const context = {
    scope:scope==='technical' ? '仅编制技术方案，排除商务、资格与报价内容。' : scopeInstruction(scope),
    project:plan.projectOverview || '', requirements,
    response:plan.responseFileRequirements || plan.bidAnalysisTasks?.responseFileRequirements?.content || '',
    delivery,
    knowledge:knowledge().slice(0,4500), instructions:selection.instructions,
  };
  const rows = [], names = new Map(selection.items.map(item=>[item.id,item.title]));
  const children = new Map();
  for (const {id,title} of selection.items) {
    const parent = id.split('.').slice(0,-1).join('.');
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(title);
  }
  const chapters = selection.items.filter(item=>!book || book.writable(item.id)).map(({id,title})=>{
    const parts = id.split('.');
    return {id,title,parents:parts.slice(1).map((_,i)=>names.get(parts.slice(0,i+1).join('.'))),
      hasChildren:children.has(id), children:children.get(id) || [], overview:children.has(id) || isOverviewTitle(title)};
  });
  const size = 16;
  for (let start=0;start<chapters.length;start+=size) {
    const batch = chapters.slice(start,start+size);
    const indicators = new Map(batchIndicators(bank,batch).map(rule=>[rule.id,rule]));
    log(`正在匹配指标并生成提示词，目录项 ${start+1}–${start+batch.length} / ${chapters.length}。`,15+Math.floor(75*start/chapters.length));
    let retry = '';
    for (let attempt=0;attempt<2;attempt++) {
      const raw = await aiService.collectJsonResponse({
        messages:documentOutlineMessages({...context,indicators:[...indicators.values()],chapters:batch,retry}),
        temperature:0.2, progressLabel:'目录生成提示词',logTitle:'文档目录生成提示词',
      });
      try {
        rows.push(...directionsForBatch(raw,batch,indicators,scope));
        break;
      } catch (error) {
        if (attempt) throw error;
        retry = error.message+' 请对照输入编号重新完整返回本批结果。';
        log(retry);
      }
    }
  }
  if (book) {
    log('等待确认导入目录和表单处理方式。',95);
    return book.confirm(taskControl,rows);
  }
  const matched = new Set(rows.flatMap(item=>item.source_requirement_id?.split(',') || []));
  const missing = scores.filter(row=>!matched.has(row.id)).map(rule=>rule.title);
  const scoreMatches = scores.filter(rule=>matched.has(rule.id));
  const clauseMatches = clauses.filter(rule=>matched.has(rule.id));
  const linked = rows.filter(item=>item.indicatorIds?.length).length;
  log('提示词已生成，等待核对后应用。',95);
  const review = await taskControl.ask({id:'review-document-'+Date.now(), documentStage:'review',items:rows,
    indicators:[...scoreMatches,...clauseMatches], unmatched:missing,
    message:`${name} · ${rows.length} 项。${summary ? `已为 ${linked} 项关联指标，覆盖 ${scoreMatches.length} 个评分项和 ${clauseMatches.length} 条技术与交付要求。` : '已按项目资料生成。'}${plan.outlineData ? '应用将替换原目录，并清空旧事实大纲、正文和生成缓存。' : '应用后可在目录详情继续编辑。'}`});
  await taskControl.checkpoint();
  return buildTree(review.items);
}
module.exports = { generateDocumentOutline, documentAnswer };
