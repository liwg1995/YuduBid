const { createHash, randomUUID } = require('node:crypto');
const { scopeInstruction, normalizeSectionPurpose } = require('./bidScopeWorkflow.cjs');
const { bookMessages } = require('../../src/shared/prompts/bidBook.cjs');

const formatHeading = /^(?:.{0,18}?(?:投标|响应|报价|商务|资格审查|磋商|谈判)(?:标|函)?(?:文件|部分|资料)?(?:的)?(?:组成及)?(?:格式|格式及附件|格式与要求|组成|格式范本|格式模板|目录|格式及要求|表单))(?:[（(].+[）)])?[：:]?$/;
const technical = /技术(?:标|文件|方案|部分|卷|册|响应|建议书)|施工组织|实施方案|实施计划|监理大纲|服务方案|保障方案|培训方案|设计方案/;
const pricing = /报价|开标一览|价格(?:卷|标|表|部分|文件)|已标价|工程量清单|分项价/;
const response = /偏[离差]|逐条(?:应答|响应)|响应表|应答表|对照表/;
const form = /(?:表|函|书|清单|一览|声明|承诺|证明|简历|授权委托|委托代理|保证金|明细|原件|复印件|扫描件)(?:[（(].*[）)])?[：:]?$|附表|签[章字]|盖章|按原表|按表填写/;
const manual = /营业执照|证书|资质|资格|资信|身份证|封面|目录|业绩|财务|商务|附件材料/;
const formCondition = /必交|必填|必须|须提交|须提供|须填写|须填报|应提交|应当提交|不得缺|未提供|未提交|无需|无须|可不|如有|若有|适用|选填|选交|可选|免交|免于提交|仅限|联合体|签字|盖章|签章|签署|按原表|按表填写/;
const postAward = /(?:中标|成交|签订合同)(?:通知书发出|通知书下发|人确定)?(?:以)?后.{0,25}(?:提供|报送|提交|递交|补交|出具|资料|材料|填写|办理)|(?:由|仅限)(?:中标人|成交人).{0,12}(?:提交|提供)|投标时(?:无需|不需)提供/;
const separate = /(?:单独|独立|另行|分别)(?:装订|密封|成册|提交|封装|分册|成卷|递交)|另册|独立报价卷|单独报价卷|另行报价|另附报价/;
function separatePricing(value) {
  return value.split(/[。；，,\n]/).find(clause=>pricing.test(clause) && separate.test(clause) &&
    !/(?:不|无需|不得|不需要|不必|无须)(?:再)?(?:单独|独立|另行|分别)/.test(clause));
}
const instructions = {
  form: '按招标原表填写并核对签章，保留原表结构。',
  manual: '请人工填写或补入所需资料，核对后再导出。',
  respond: '请对照原表逐条应答，核对偏离情况和证明材料。',
  group: '仅保留标题，内容按下级目录分别处理。',
};

// 在原文位置建立层级。同名标题可在同一文件或不同附件中重复出现。
function heading(line) {
  const raw = line.trim().replace(/^\*\*(.*?)\*\*$/, '$1');
  const mark = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw);
  const title = (mark ? mark[2] : raw).replace(/^\*\*(.*?)\*\*$/, '$1').trim();
  if (!title || title.length > 160 || /[。；;|]|[.．·…]{3}|^<|^!\[/.test(title)) return;
  const numeric = /^(\d+(?:\.\d+)+)(?:\s|[、.．])/.exec(title);
  const depth = mark ? mark[1].length : /^第[一二三四五六七八九十百\d]+[章卷篇]/.test(title) ? 1
    : /^(?:第[一二三四五六七八九十百\d]+部分|[一二三四五六七八九十]+[、．.]|附件\s*[\d一二三四五六七八九十])/.test(title) ? 2
    : numeric ? numeric[1].split('.').length + 2
    : /^(?:[（(][一二三四五六七八九十\d]+[）)]|\d+[、.．]|附表\s*[\d一二三四五六七八九十])/.test(title) ? 3 : 0;
  if (!mark && /^(?:注|说明|备注|要求|提示|填写说明)\s*[:：]/.test(title)) return;
  if (!depth && !formatHeading.test(title) && !(title.length < 50 && (form.test(title) || technical.test(title)))) return;
  return { title, depth:depth || (formatHeading.test(title) ? 1 : 2) };
}

function primaryTree(markdown, file) {
  const roots = [], stack = [];
  let fence;
  markdown.split(/\r?\n/).forEach((line,index)=>{
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = undefined;
      return;
    }
    if (fence || !line.trim()) return;
    const row = heading(line);
    if (!row) {
      const current = stack.at(-1);
      if (current && /^\s*(?:\||<table\b)/i.test(line)) current.table = true;
      if (current && (postAward.test(line) || separate.test(line) || formCondition.test(line) && current.notes.length < 5)) {
        current.notes.push('第 ' + (index+1) + ' 行 ' + line.trim().slice(0,250));
      }
      return;
    }
    while (stack.length && stack.at(-1).depth >= row.depth) stack.pop();
    const node = {...row, citation:file + ' · 第 ' + (index + 1) + ' 行', notes:[], children:[]};
    (stack.at(-1)?.children || roots).push(node);
    stack.push(node);
  });
  return roots;
}

// 核对过多文件时只使用生效条款的路径和文字，不能回读被舍弃的附件内容。
function confirmedTree(entries) {
  const files = new Map();
  for (const entry of entries) {
    entry.sources.forEach((source,i)=>{
      if (!files.has(source.fileId)) files.set(source.fileId, []);
      files.get(source.fileId).push({source, citation:entry.citations[i], text:entry.text});
    });
  }
  const roots = [];
  for (const rows of files.values()) {
    const stack = [];
    const line = row => row.source.line ?? row.source.excel?.row ?? 0;
    for (const {source,citation,text} of rows.sort((a,b)=>line(a)-line(b))) {
      const path = (source.heading || '').split(' / ').filter(Boolean);
      let common = 0;
      while (common < path.length && stack[common]?.title === path[common]) common++;
      stack.length = common;
      const append = title => {
        const node = {title,citation,notes:[],children:[]};
        (stack.at(-1)?.children || roots).push(node);
        return node;
      };
      for (const title of path.slice(common)) stack.push(append(title));
      if (source.table && stack.length) stack.at(-1).table = true;
      const row = heading(text);
      if (row && !source.table && row.title !== stack.at(-1)?.title) append(row.title);
      else if (stack.length && (postAward.test(text) || separate.test(text) || !stack.at(-1).notes.length || formCondition.test(text) && stack.at(-1).notes.length < 5)) {
        stack.at(-1).notes.push(text.slice(0,250));
      }
    }
  }
  return roots;
}

// 保留各附件自己的父子关系。不能将不同文件的“附表一”按名称去重。
function formatSections(roots) {
  const nodes = [];
  let foundFormat = false;
  function visit(node) {
    if (formatHeading.test(node.title) && node.children.length) {
      nodes.push(...node.children);
      foundFormat = true;
    } else if ((/^(?:附件|附表|附录)/.test(node.title) && (node.children.length || form.test(node.title) || node.table))
        || (node.table && (form.test(node.title) || response.test(node.title)))) {
      nodes.push(node);
    } else {
      node.children.forEach(visit);
    }
  }
  roots.forEach(visit);
  return {nodes,foundFormat};
}

function readInputs(plan,store,fromDocument=false,reviewOnly=false) {
  const basis = store.readWritingBasis?.();
  if (plan.tenderFile?.writing && basis?.id !== plan.tenderFile.writing.id) throw Error('写作依据已变化，请重新核对招标要求。');
  const requirements = plan.responseFileRequirements || plan.bidAnalysisTasks?.responseFileRequirements?.content || '';
  if (!fromDocument && !requirements.trim()) throw Error('请先重新运行招标文件解析，提取当前范围的响应文件要求。');
  const markdown = basis ? '' : store.readTenderMarkdownForGeneration?.({keepLineNumbers:true}) || '';
  // 文件的 updatedAt 跟随整个项目的元数据变化。仅核对与本次生成和替换有关的输入。
  const fileKey = file=>[file?.fileName,file?.contentHash,file?.importedAt];
  const key = !reviewOnly && createHash('sha256').update(JSON.stringify([fileKey(plan.tenderFile),plan.selectedBidSectionId,basis?.id,markdown,requirements,
    plan.projectOverview, plan.contentGenerationOptions, plan.outlineData, plan.globalFacts, fileKey(plan.originalPlanFile)])).digest('hex');
  const file = plan.tenderFile?.fileName || '招标文件';
  let priceRule;
  if (basis) {
    for (const entry of basis.entries) {
      const rule = separatePricing(entry.text);
      if (rule) { priceRule = entry.citations.join('、') + ' · ' + rule; break; }
    }
  } else {
    const lines = markdown.split(/\r?\n/);
    const index = lines.findIndex(line=>separatePricing(line));
    if (index >= 0) priceRule = file + ' · 第 ' + (index+1) + ' 行 · ' + lines[index].trim();
  }
  const derived = separatePricing(requirements);
  if (!priceRule && derived) priceRule = '响应文件要求 · ' + derived;
  return {key, basis, markdown, requirements, file, priceRule:priceRule?.slice(0,400)};
}

function modelOutline(result) {
  let total = 0;
  function visit(nodes, depth) {
    if (!Array.isArray(nodes) || depth > 6 && nodes.length) throw Error('整册目录层级无效。');
    return nodes.map(node=>{
      const title = typeof node?.title === 'string' && node.title.trim();
      if (!title || title.length > 200 || /[\r\n]/.test(title) || ++total > 1000) throw Error('整册目录标题或数量无效。');
      return { title, id:String(node.id || ''), notes:[], purpose:normalizeSectionPurpose(node.section_purpose),
        description:typeof node.description === 'string' ? node.description.trim().slice(0,4000) : '',
        children:visit(node.children ?? [],depth+1) };
    });
  }
  return {outline:visit(result?.outline,1)};
}

function classify(nodes, scope, separatePrice, parent, rows = []) {
  nodes.forEach((node,i)=>{
    const id = (parent ? parent.id + '.' : '') + (i+1);
    const {title, citation, notes=[]} = node;
    const originalTitle = node.originalTitle || title;
    const text = [originalTitle,...notes].join(' ');
    const label = originalTitle === title ? title : originalTitle + ' ' + title;
    const purpose = pricing.test(label) ? 'pricing' : technical.test(label) ? 'technical'
      : manual.test(title) || form.test(title) || response.test(title) ? 'business'
      : node.purpose || parent?.purpose || 'general';
    const excluded = parent?.excluded || (postAward.test(text) ? '中标或成交后提交'
      : purpose === 'pricing' && (separatePrice || separatePricing(label)) ? '报价单独成册'
      : scope === 'business' && purpose === 'technical' ? '技术内容不纳入商务标' : undefined);
    const fixed = form.test(title) || form.test(originalTitle) || purpose === 'pricing' || node.table || /按原表|按表填写/.test(text);
    const locked = response.test(label) ? 'respond' : fixed ? 'form' : parent?.locked;
    // 原件中的嵌套附表按原层级保留。模型给表单追加的普通说明小节没有原文依据。
    const children = locked && !citation
      ? node.children.filter(child=>form.test(child.title) || response.test(child.title))
      : node.children;
    const mode = locked || (children.length ? 'group' : purpose === 'technical' && scope === 'complete' ? 'write' : 'manual');
    const row = {id,title,originalTitle,mode,purpose,excluded,locked,citation,quote:text.slice(0,450),
      description:purpose === 'technical' && !locked ? node.description || '结合招标要求，编写“' + title + '”的具体实施内容。' : instructions[mode]};
    rows.push(row);
    classify(children,scope,separatePrice,row,rows);
  });
  return rows;
}

// 整册检查沿用目录生成的来源、标段、分册与原表判断。只读取当前生效的依据。
function bookSourceKey(plan, scope) {
  return createHash('sha256').update(JSON.stringify([
    scope, plan.tenderFile?.contentHash, plan.selectedBidSectionId || '', plan.tenderFile?.writing?.id,
  ])).digest('hex');
}
function bookSourceRows(plan, store, scope) {
  const {basis, markdown, file, priceRule} = readInputs(plan,store,true,true);
  const roots = basis ? confirmedTree(basis.entries) : primaryTree(markdown,file);
  return classify(formatSections(roots).nodes,scope,!!priceRule);
}

function bookAnswer(question,answer) {
  const decisions = answer.bookDecisions;
  if (answer.action !== 'apply' || !Array.isArray(decisions) || !decisions.length) throw Error('请至少保留一项本册目录。');
  if (decisions.some(row=>typeof row?.id !== 'string')) throw Error('无效的整册目录项。');
  const choices = new Map(decisions.map(row=>[row.id,row]));
  const parents = new Map(), outline = [];
  for (const row of question.book.rows) {
    const choice = choices.get(row.id);
    if (!choice) continue;
    const parentId = row.id.split('.').slice(0,-1).join('.');
    const parent = parents.get(parentId);
    if (parentId && !parent) throw Error('请同时保留所选项的上级目录。');
    const mode = choice.mode;
    if (row.excluded || !['write','form','manual','respond','group'].includes(mode) ||
      (mode === 'write' && (row.locked || row.purpose !== 'technical' || question.book.scope !== 'complete'
        || parent && !['write','group'].includes(parent.book.mode)))) throw Error('该目录项不允许纳入本册或自动撰写。');
    const children = parent?.children || outline;
    const id = (parent ? parent.id + '.' : '') + (children.length+1);
    const description = mode === 'write' ? String(choice.description ?? row.description).trim() : instructions[mode];
    if (!description || description.length > 4000) throw Error('请填写 1–4000 字的技术撰写要点。');
    const node = {id,title:row.title,description,section_purpose:row.purpose,children:[],
      ...(mode === 'write' && row.source_requirement_id && {source_requirement_id:row.source_requirement_id,source_requirement_title:row.source_requirement_title}),
      book:{mode,citation:row.citation,quote:row.quote,originalTitle:row.originalTitle || row.title,basis:row.citation ? question.book.basis : '响应文件要求'}};
    children.push(node);
    parents.set(row.id,node);
  }
  if (parents.size !== decisions.length) throw Error('整册目录已变化或存在重复选择，请重新核对。');
  // 只存一次确认时排除的原表，保留原始位置。分册规则本身排除的项不作为用户取消。
  const omitted = question.book.rows.filter(row=>!choices.has(row.id) && !row.excluded
    && ['form','respond'].includes(row.mode) && row.citation)
    .map(({title,originalTitle,citation,quote,mode})=>({title:originalTitle || title,citation,quote,mode}));
  if (question.book.sourceKey) outline[0].book.formSelection = {sourceKey:question.book.sourceKey, omitted};
  return outline;
}

// 从文档识别沿用本地选中的层级，按导入时的原始编号定位。用户改名不能把固定表单变成自动撰写项。
function prepareDocumentBook(plan,store,scope,name,nodes) {
  const {key,requirements,priceRule} = readInputs(plan,store,true);
  const rows = classify(nodes,scope,!!priceRule);
  const byId = new Map(rows.map(row=>[row.id,row]));
  return {
    writable:id=>byId.get(id)?.mode === 'write' && !byId.get(id).excluded,
    async confirm(taskControl,directions) {
      for (const {id,description,source_requirement_id,source_requirement_title} of directions) {
        Object.assign(byId.get(id),{description,source_requirement_id,source_requirement_title});
      }
      const outline = await taskControl.ask({id:randomUUID(),message:name+' · 依据所选文档目录，位置为导入时的目录编号。请与当前招标格式核对。',
        book:{scope,sourceKey:bookSourceKey(plan,scope),rows,basis:'导入目录',priceRule,requirements:requirements.slice(0,6000)}});
      await taskControl.checkpoint();
      if (readInputs(store.loadTechnicalPlan(),store,true).key !== key) throw Error('依据或现有稿件已变化，请重新识别文档。');
      return outline;
    },
  };
}

async function generateBook({aiService,scope,plan,store,taskControl,log,original}) {
  const {key,basis,markdown,requirements,file,priceRule} = readInputs(plan,store);
  const roots = basis ? confirmedTree(basis.entries) : primaryTree(markdown,file);
  const {nodes:originals,foundFormat:located} = formatSections(roots);
  let nodes = originals;
  const rows = classify(nodes,scope,!!priceRule);
  const chapters = !located ? [] : rows.filter(row=>!row.excluded && row.mode === 'write').map(({id,title})=>({id,title}));
  if (!located || chapters.length) {
    log(located ? '按原文目录补充技术撰写要点。' : '未定位到明确格式，按响应文件要求拟定目录。',30);
    const proposal = await aiService.collectJsonResponse({
      messages:bookMessages({instruction:scopeInstruction(scope),overview:plan.projectOverview,requirements,chapters,original}),
      temperature:0.2,normalizer:modelOutline,validator:value=>{
        if (!value?.outline?.length) throw Error('未返回整册目录，请重新生成。');
      },
      progressLabel:'响应文件目录',failureMessage:'响应文件目录结构无效，请重试',
    });
    if (!located) {
      const actual = new Set(originals.map(node=>node.title));
      nodes = [...proposal.outline.filter(node=>!actual.has(node.title)),...originals];
    } else {
      // 仅允许为确定的技术叶子补充建议。相同标题按原编号分别绑定，原文节点不交给模型重排。
      const attach = (items,prefix='')=>items.forEach((node,index)=>{
        const id = prefix + (index+1);
        if (node.children.length) return attach(node.children,id+'.');
        if (!chapters.some(row=>row.id === id)) return;
        const matches = proposal.outline.filter(item=>item.id === id && item.title === node.title);
        if (matches.length !== 1) return;
        node.description = matches[0].description;
        node.children = matches[0].children;
      });
      attach(nodes);
    }
  }
  await taskControl.checkpoint();
  const draft = classify(nodes,scope,!!priceRule);
  if (!draft.length) throw Error('没有可供核对的整册目录，请检查响应文件要求。');
  log('等待核对原文层级、提交范围和表单处理方式。',85);
  const outline = await taskControl.ask({id:randomUUID(), message:located
    ? '按当前招标格式排列。请逐项核对文件和位置，拟定项需人工确认。仅技术撰写会自动生成正文。'
    : '未识别到明确的整册格式，按响应文件要求拟定目录。已定位的附件单独列出，请对照原件核对。',
    book:{scope,sourceKey:bookSourceKey(plan,scope),rows:draft,basis:'招标格式',priceRule,requirements:requirements.slice(0,6000)}});
  await taskControl.checkpoint();
  if (readInputs(store.loadTechnicalPlan(),store).key !== key) throw Error('依据、设置或现有稿件已变化。已保留当前内容，请重新生成目录。');
  return outline;
}
module.exports = { generateBook, bookAnswer, prepareDocumentBook, bookSourceKey, bookSourceRows };
