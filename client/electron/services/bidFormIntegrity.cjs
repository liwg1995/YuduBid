const { createHash } = require('node:crypto');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const { bidScope } = require('./bidScopeWorkflow.cjs');
const { lotNumbers } = require('./bidSectionSelection.cjs');
const { bookSourceKey, bookSourceRows } = require('./bidBookOutline.cjs');
const { fileVersion, readTemplates, label, pending, signature } = require('./bidFormTemplates.cjs');

const isForm = row => ['form','respond'].includes(row?.mode);
const mandatory = /(?<!非)必交|必须(?:提供|递交|提交|填写|附)|(?<!无)须(?:提交|提供|填报|填写)|应(?:当)?提交|未(?:提供|提交).{0,15}(?:无效|否决)|不得缺/;
const exempt = /非必交|本表(?:为)?(?:选填|非必填|可选)|可选表|选交|免交|[（(](?:选填|可选|非必填)[）)]|(?:无需|无须|可不|免于)(?:提交|提供|填报|填写)(?:此表|本表)?(?=[（）。；，,、\s)]|$)|不适用本项目|本项目不适用/;
const conditional = /如有|如适用|若有|仅限|视情况|适用时|(?:如|若|(?<!应)当|属于|未参加|非联合体|参加时|投标时方|受托人|委托代理人参加).{0,25}(?:须|应|提交|提供|填写)|符合.{0,15}条件/;

function obligation(row) {
  if (row.excluded) return 'exempt';
  const text = row.quote || row.title;
  const optional = exempt.test(text);
  const required = mandatory.test(text);
  // 条件免交或互相冲突的说明需要人工判定，不自动当作免交。
  if (conditional.test(text) || optional && required) return 'conditional';
  if (optional) return 'exempt';
  if (/联合体协议/.test(row.title)) return 'conditional';
  return required ? 'required' : 'review';
}

// 只标记明确的输入占位或带字段名的空白。表尾备用行和签字栏另行处理。
function firstBlank(text) {
  const emptyLabel = /^(?:投标人(?:名称)?|单位名称|项目名称|合同编号|统一社会信用代码|法定代表人|投标报价|投标总价|联系人|联系电话|工期|质保期|日期)[：:]$/;
  for (const line of text.split(/\r?\n/)) {
    if (/如有|选填|非必填|可不填/.test(line)) continue;
    const fields = line.split(/[；;|｜]/).map(value=>value.replace(/\*\*/g,'').trim());
    if (fields.some(value=>!signature.test(value) && (pending.test(value) || emptyLabel.test(value)))) return line;
    if (fields[0]==='' && fields.at(-1)==='' && fields.length===4 && emptyLabel.test(fields[1]+'：') && !fields[2]) return line;
  }
}

const notApplicable = /^(?:本项|本表|本项目)?(?:不适用|无需提交|无需提供|无此项)[。.]?$/;
const sourceId = row => JSON.stringify([row.citation || '',row.originalTitle || row.title]);
const selectedScope = state => state.tenderFile?.writing?.title ||
  state.bidSections?.find(section=>section.id===state.selectedBidSectionId)?.title || '';

// 预检和正式写入复用相同版本。只对整册项目读取固定的三个本地文件属性。
function bookFormVersion(store, state, {outline = state.outlineData?.outline || [], includeBusiness = true} = {}) {
  const scope = bidScope(state.contentGenerationOptions);
  if (scope === 'technical' || state.workflowKind === 'existing-plan-expansion' || !outline.length) return '';
  const chapters = contentChapters(state.outlineData?.outline || []);
  if (!chapters.some(item=>item.book)) return '';
  const hash = createHash('sha256');
  hash.update(JSON.stringify([bookSourceKey(state,scope),selectedScope(state),state.tenderFile?.fileName,
    state.responseFileRequirements,outline.map(item=>item.id),includeBusiness,fileVersion(store)]));
  for (const item of chapters) {
    hash.update(JSON.stringify([item.id,item.chapterKey,item.title,item.book]));
    if (item.book && item.book.mode !== 'write') hash.update(item.content || '');
  }
  return hash.digest('hex');
}

function candidates(store, state, scope, chapters) {
  const selection = chapters.find(item=>item.book?.formSelection)?.book.formSelection;
  const outdated = selection && selection.sourceKey !== bookSourceKey(state,scope);
  const unselected = !state.tenderFile?.writing && state.bidSections?.length > 1 && !selectedScope(state);
  if (outdated || unselected) return {rows:[],warning:unselected
    ? '当前招标文件有多个标段，请先确认适用标段。' : '原目录对应的文件、标段或编制依据已变化，请重新核对整册目录。'};
  const rows = new Map();
  try {
    for (const row of bookSourceRows(state,store,scope)) {
      if (isForm(row)) rows.set(sourceId(row),row);
    }
  } catch {
    return {rows:[],warning:'当前招标依据已变化或不可用，未采用旧目录推断缺表。请确认文件和标段后重查。'};
  }
  for (const row of selection?.omitted || []) {
    const key = sourceId(row);
    rows.set(key,{...(rows.get(key) || row), omitted:true});
  }
  const byTitle = new Map();
  for (const row of rows.values()) {
    const name = label(row.title);
    if (!byTitle.has(name)) byTitle.set(name,[]);
    byTitle.get(name).push(row);
  }
  // 原表优先按来源位置和标题匹配。仅导入目录和无原文位置的拟定项允许唯一标题辅助定位。
  for (const chapter of chapters) {
    const book = chapter.book;
    if (!book) continue;
    const id = sourceId({...book,title:chapter.title});
    let row = rows.get(id);
    if (!row && !isForm(book)) continue;
    if (!row && (!book.citation || book.basis==='导入目录')) {
      const hits = byTitle.get(label(book.originalTitle || chapter.title));
      if (hits?.length===1 && !hits[0].chapter && !hits[0].omitted) row=hits[0];
    }
    if (row && !row.chapter) row.chapter=chapter;
    else rows.set('chapter:'+chapter.id,{...book,title:book.originalTitle || chapter.title,chapter});
  }
  return {rows:[...rows.values()]};
}

function reviewRow(row, {templates,names,selected,includeBusiness,lot}) {
  const item = row.chapter;
  const present = item && selected.has(item.id);
  const content = present ? (item.content || '').trim() : '';
  const place = item ? {id:item.id,title:item.title,quote:''} : null;
  const text = [row.title,row.quote].filter(Boolean).join(' ');
  const make = (kind,level,title,detail,quote='') => ({
    category:'forms',formKind:kind,level,title:title+' · '+row.title,detail,
    source:row.citation || item?.book?.basis || '已确认整册目录',
    places:place ? [{...place,quote:quote.slice(0,240)}] : [],
    ...(row.quote && {references:[{kind:'tender',title:row.citation || '目录依据',quote:row.quote}]}),
  });
  const rule = obligation(row);
  if (rule==='exempt') return make('exempt','traced','无需纳入本册',row.excluded || '原文说明可不提交，请按实际投标条件核对。');
  const name = label(row.title);
  const matches = templates.forms.get(name) || [];
  const prepared = matches.filter(hit=>hit.kind==='prepared');
  const ambiguous = matches.length && (names.get(name)>1 || prepared.length>1);
  const template = prepared[0] || matches.find(hit=>hit.kind==='template') || matches[0];
  const merged = includeBusiness && !ambiguous && template?.kind==='prepared';
  const supplied = content || (merged ? template.content : '');
  const source = row.omitted ? '确认目录时未保留此表。' : item && !present ? '本次导出未选择对应章节。' : '';
  if (rule==='conditional' && (!supplied || notApplicable.test(content))) return make('conditional','review','适用条件待确认',
    source+'请先核对适用对象、联合体或附件要求，适用时补交，确不适用时核实说明。',content);
  if (present && !isForm(item.book) && item.book.mode!=='manual') return make('manual','review','处理方式需核对',
    '原表在目录中改为其他处理方式，请确认完整表单和填报位置。');
  if (!content && ambiguous) return make('manual','review','同名表单待核对',
    source+'多份表单名称相同，不能用同一商务模板代替不同来源的原表。请按文件和位置逐份核对。');
  if (!content && template && !merged) {
    const detail = template.kind==='selected' ? '只选中了原表，尚未提取为模板。'
      : template.kind==='prepared' ? '商务部分已准备，但本次未选择合并。'
      : template.filled && !template.missing ? '模板已填写，尚未准备合并。'
      : template.filled ? '模板已部分填写，仍有待填字段，尚未准备合并。' : '模板已选，尚未核实填写或准备合并。';
    return {...make('unfilled','review','商务表单未纳入',source+detail+'请在生成设置中核实并准备商务部分，或在对应章节填写。'),action:'settings'};
  }
  if (!present && !merged) return make('missing',rule==='required'?'important':'review',
    rule==='required' ? '未找到必交表' : '原表去向待核对',
    source+'未在本册目录和可合并商务部分中定位到对应原表，请对照招标依据补齐或确认另册提交。');
  if (notApplicable.test(content)) return make('conditional','review','不适用说明待核实','请根据原件核实本项目是否允许免交。',content);
  if (!supplied || label(supplied)===name) return make('unfilled','important','原表待填写',
    (merged ? '商务部分只定位到标题，' : '当前章节尚无可核实的填写内容，')+'请检查是否需要补充表单、证明或签章。');
  const lots = lotNumbers(supplied);
  if (lot.length && lots.length && !lot.some(number=>lots.includes(number))) {
    return make('manual','important','表单标段待核实','表内标段或包号与当前选择不一致，请核对原件和填报对象。',content);
  }
  const blank = firstBlank(supplied);
  if (blank || (merged && template.missing)) return make('unfilled','important','表单仍有待填项',
    (blank && content ? '原表中存在空白标记，请按原文要求补齐并核对各行。' : '商务部分仍有未填写字段，请核对模板各行后重新准备。')
    + (content && merged ? '另有同名商务表单，请核实是否重复。' : ''),content && blank || '');
  if (content && merged) return make('manual','review','正文与商务部分同名',
    '两处均有同名表单，请按来源核对是否重复提交，保留各自应交的原件。');
  if (signature.test(text) || signature.test(supplied)) return make('manual','review','签署待核实',
    '已定位表单内容，请对照原件确认签字、盖章和日期。文字不能证明已完成签署。',content.split(/\r?\n/).find(line=>signature.test(line)));
  return make('present','traced',merged ? '已准备合并' : '正文已定位',
    merged ? '在当前有效商务文件中找到唯一同名表单，合并前请核对原件。' : '对应章节存在内容，请按招标原表核对完整性。');
}

async function inspectBookForms(store, state, options = {}) {
  const version = bookFormVersion(store,state,options);
  if (!version) return null;
  const all = contentChapters(state.outlineData.outline);
  const scope = bidScope(state.contentGenerationOptions);
  const {rows,warning} = candidates(store,state,scope,all);
  const issues = [], records = [], handledIds = new Set();
  const names = new Map();
  if (warning) for (const item of all) if (isForm(item.book)) handledIds.add(item.id);
  for (const row of rows) {
    if (row.chapter) handledIds.add(row.chapter.id);
    const key=label(row.title);
    names.set(key,(names.get(key)||0)+1);
  }
  const templates = warning ? {warnings:[warning]} : await readTemplates(store,names).catch(()=>({forms:new Map(),warnings:['无法读取本项目的商务部分，请人工核对。']}));
  for (const detail of templates.warnings) issues.push({category:'forms',formKind:'manual',level:'pending',title:'商务依据待核对',detail,source:selectedScope(state),places:[],action:'settings'});
  const selected = new Set(contentChapters(options.outline || state.outlineData.outline).map(item=>item.id));
  const context = {templates,names,selected,lot:lotNumbers(selectedScope(state)),includeBusiness:options.includeBusiness!==false};
  for (const row of rows) {
    const result = reviewRow(row,context);
    (result.level==='traced' ? records : issues).push(result);
  }
  if (version!==bookFormVersion(store,state,options)) throw Error('核查期间商务文件已变化，请重新检查。');
  const matched=records.filter(row=>row.formKind==='present').length;
  const total=rows.length-records.filter(row=>row.formKind==='exempt').length;
  const summary=warning ? '依据待核对' : total ? '已定位 '+matched+' / '+total : rows.length ? '无需纳入本册' : '未识别到原表';
  return {version,summary,total,matched,issues,records,handledIds};
}
module.exports = { inspectBookForms, bookFormVersion };
