// 离线比较同一任务的编排、正文和继续扩写请求。只数消息文本，不估算模型计费或缓存收益。
const assert = require('node:assert/strict');

function verifyLargeExpansion() {
  const siblings = Array.from({length:800}, (_,i)=>({
    id:'1.'+(i+1), title:'实施范围第'+(i+1)+'节', description:'分工要求'+(i+1)+'，'+'复核交接范围。'.repeat(20),
    content:'无关的已写正文'+(i+1),
  }));
  const root = {id:'1', title:'实施管理',description:'上级硬性要求',children:siblings};
  const item = {...siblings[410], description:siblings[410].description+'\n独有验收条款'};
  const messages = buildContentExpansionMessages({outlineData:{outline:[root]}, currentContent:'本节原文',
    selectedFactsText:'强制工期', context:{item,parentChapters:[root],siblingChapters:siblings}});
  const source = messages.map(row=>row.content).join('\n');
  for (const value of ['上级硬性要求','强制工期','独有验收条款','本节原文','实施范围第1节','实施范围第800节',
    siblings[409].description,siblings[410].description,siblings[411].description]) assert(source.includes(value),value);
  assert(!source.includes('无关的已写正文') && !source.includes('分工要求800，'));
  const size = messages.find(row=>row.content.startsWith('目录节选')).content.length;
  assert(size<=8050);
  console.log('800 节扩写保留首尾、上级及本节要求，目录消息字符数',size);
}
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildChapterContentPlanMessages, buildChapterContentMessages, buildContentExpansionMessages } = require('../src/shared/prompts/contentWriting.cjs');
verifyLargeExpansion();
const { AI_IMAGE_STYLES } = require('../electron/services/aiImageStyles.cjs');
const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');

const titles = ['现场勘察','设备部署','数据迁移','接口联调','安全加固','故障演练','用户培训','竣工验收'];
const options = { contentConcurrency:3, imageQuantity:0, useSvgImages:false, useAiImages:false, useMermaidImages:false,
  useHtmlImages:false, useTechnicalDiagrams:false, tableRequirement:'moderate', enableConsistencyAudit:false,
  sectionWords:900, overviewOverrides:{'1':{skip:true}} };
const children = titles.map((title,i) => ({
  id:'1.'+(i+1), title, description:`说明${title}的具体实施步骤、责任分工、交付物和验收方法。结合分区切换、风险防范和现场签认，保留原始记录编号 J-0${i+1}。`,
}));
const items = titles.map((title,i) => ({
  id:'k'+i, title, resume:`对照${title}各阶段的要求复核现场记录，并归档提交。`,
  content:`素材编号 Z-0${i+1}。${title}需落实双人签认，并保留原件。`,
}));
const textOf = messages => messages.map(m=>m.content).join('');
function measure(requests) {
  const total = requests.reduce((sum,messages) => sum + textOf(messages).length,0);
  // 只计角色及内容均相同的完整前置消息，避免把末段相似的几个字统计进去。
  let prefix=0;
  for (const [i,message] of requests[0].entries()) {
    if (!requests.every(list=>list[i]?.role===message.role && list[i]?.content===message.content)) break;
    prefix+=message.content.length;
  }
  return { requests:requests.length, total, prefix };
}

async function exercise(root) {
  const state = {
    workflowKind:'technical-plan', projectId:'sample', contentGenerationOptions:options,
    outlineData:{ project_name:'园区服务', project_overview:'园区服务项目分四个作业区组织实施。各作业区按施工计划依次入场，工作日不得中断原有服务。',
      outline:[{id:'1',title:'技术实施',description:'按现场变更流程实施，维护业务连续性。', children:structuredClone(children)}] },
    bidAnalysisTasks:{deliveryAndServiceRequirements:{status:'success',content:'合同签订后按计划分区实施，验收阶段提交纸质及电子材料各一套。'}},
    referenceKnowledgeDocumentIds:['doc'],
    globalFacts:[{id:'base',title:'工期',content:'项目总工期为90天。'}, ...titles.map((title,i)=>({
      id:'fact'+i,title:title+'负责人',content:`岗位编号 G-0${i+1}。${title}由相应负责人复核落实。`,
    }))],
    globalFactsTask:{status:'success'},
  };
  const groups = {plan:[], write:[], expand:[]};
  const unexpected = [];
  const ids = [];
  const store = {loadTechnicalPlan:()=>state, updateTechnicalPlan:patch=>Object.assign(state,patch)};
  const knowledgeBaseService = {
    getOutlineReferences:()=>({items:items.map(item=>({...item,id:'doc::'+item.id}))}),
    readItems:()=>items, list:()=>({documents:[{id:'doc',file_name:'实施说明.md'}]}),
  };
  const aiService = {
    getImageModelAvailability:()=>({available:false}),
    collectJsonResponse:async req=>{
      const i=titles.findIndex(title=>req.logTitle.endsWith('-'+title));
      if (req.logTitle.startsWith('正文编排-')) {
        groups.plan.push(req.messages);
        const value=req.normalizer({facts:{titles:['工期',titles[i]+'负责人']},knowledge:{item_ids:['doc::k'+i]}});
        req.validator(value);
        return value;
      }
      if (req.logTitle.startsWith('正文扩写-')) {
        groups.expand.push(req.messages);
        return req.normalizer({operation:'insert',anchor:'end',content:titles[i]+'由责任人核实并留底，签认后归档提交。'});
      }
      unexpected.push(req.logTitle);
      throw Error(req.logTitle);
    },
    chat:async req=>{
      groups.write.push(req.messages);
      const i=titles.findIndex(title=>req.logTitle.endsWith('-'+title));
      ids.push(i);
      return `责任岗位 G-0${i+1} 按作业计划核对${titles[i]}材料，交接时双人签认。`;
    },
  };
  async function run(extra={}) {
    await runContentGenerationTask({
      app:{getPath:()=>root},workspaceStore:store,aiService,knowledgeBaseService,payload:{generationOptions:options,...extra},
      updateTask:patch=>({task_id:'demo',status:'running',logs:[],...patch}),
    });
    assert.equal(state.contentGenerationTask.status,'success',state.contentGenerationTask.error);
  }
  await run();
  await run({expandOnly:true,targetItemIds:children.map(item=>item.id)});
  assert.deepEqual(unexpected,[],'不得增加预热或辅助模型请求');
  // 同一组数据在 U5 工作树的实测。缩短规则后，比较完整前置消息占整组输入的比例。
  const before = { plan:[32848,2507], write:[15120,784], expand:[19552,1055] };
  for (const [name,rows] of Object.entries(groups)) {
    const data=measure(rows);
    const [total,prefix]=before[name];
    assert.equal(data.requests,titles.length,name);
    assert(data.total < total && data.prefix/data.total > prefix/total,name + ' 输入或前置消息占比回退');
    console.log(name,data);
    for (const messages of rows) {
      const text=textOf(messages);
      for (const i of titles.keys()) assert.equal(text.split('J-0'+(i+1)).length,2,'目录分工应完整且只出现一次');
      if (name==='plan') {
        assert(!text.includes('engineering_diagram') && !text.includes('diagram.type'));
        assert(!text.includes('Z-0') && !text.includes('G-0'),'编排不应发送知识库正文或全局事实全文');
        assert(text.includes('纸质及电子材料各一套'));
      }
      if (name==='expand') assert.equal((text.match(/岗位编号 G-/g)||[]).length,1);
    }
  }
  for (const [n,messages] of groups.write.entries()) {
    const text=textOf(messages);
    const i=ids[n];
    assert(text.includes('项目总工期为90天'));
    assert(text.includes('各作业区按施工计划依次入场'));
    for (const j of titles.keys()) {
      assert(text.includes('J-0'+(j+1)),'同级分工缺失');
      assert.equal(text.includes('Z-0'+(j+1)),j===i,'知识库串章');
      assert.equal(text.includes('G-0'+(j+1)),j===i,'全局事实串章');
    }
    const node=state.outlineData.outline[0].children[i];
    assert(node.content.includes('G-0'+(i+1)) && node.content.includes('签认后归档提交'));
    assert.equal(state.contentGenerationSections[node.id].knowledgeRefs[0].id,'doc::k'+i);
  }
  return groups;
}
function checkPromptVariants() {
  const original = children[1];
  const chapter = { ...original,description:original.description + '\n只作用于本节的评分依据及补遗要求。' };
  const common = {
    chapter, siblingChapters:children, parentChapters:[], regenerateRequirement:'按现场补充要求重写',
    globalFactTitlesText:'["工期"]', tableRequirement:'none', imageStyles:AI_IMAGE_STYLES,
    mermaidGenerationAvailable:true, technicalDiagramAvailable:true, htmlGenerationAvailable:true,
    imageGenerationAvailable:true, maxAiImages:2, maxTechnicalDiagrams:1, totalSections:8,
  };
  const plan=buildChapterContentPlanMessages(common);
  const write=buildChapterContentMessages({...common,generationScope:'technical',
    knowledgeContents:['完全相同的资料甲','完全相同的资料甲','完全相同的资料乙'],
    originalPlanMarkdown:'原稿里的专属技术要求',selectedFactsText:'工期必须依约落实',
  });
  const expand=buildContentExpansionMessages({
    outlineData:{outline:children},context:{item:chapter,parentChapters:[],siblingChapters:children},
    projectOverview:'示例',currentContent:'现稿',currentWords:2,targetWords:600,expandOnly:true,
  });
  for (const prompt of [plan,write,expand]) {
    const all=textOf(prompt);
    assert.equal(all.split('只作用于本节的评分依据及补遗要求。').length,2);
    assert.equal(all.split(original.description).length,2);
  }
  const rules=textOf(plan);
  for (const key of ['Mermaid','HTML','diagram.type','engineering_diagram','table.needed 必须为 false','按现场补充要求重写']) {
    assert(rules.includes(key),key);
  }
  const body=textOf(write);
  for (const phrase of ['按现场补充要求重写','完全相同的资料甲','完全相同的资料乙','工期必须依约落实','原稿里的专属技术要求']) {
    assert.equal(body.split(phrase).length,2,phrase);
  }
  const single=buildChapterContentMessages({...common,siblingChapters:[original]});
  assert(textOf(single).includes(chapter.description),'单节完整描述不能因没有同级章节而丢失');
  const other=buildChapterContentMessages({...common,chapter:children[4]});
  assert(!textOf(other).includes('只作用于本节') && !textOf(other).includes('原稿里的专属'));
  const files=require('../package.json').build.files;
  for (const prompt of ['contentWriting','consistencyReview','planOverviewPrompts']) {
    const file='src/shared/prompts/'+prompt+'.cjs';
    assert(files.includes(file) && fs.existsSync(path.resolve(__dirname,'..',file)),file+' 未列入打包清单');
  }
  console.log('按需图表、补遗与评分、原稿、单节重写、精确去重和打包清单通过');
}
checkPromptVariants();

const root = fs.mkdtempSync(path.join(os.tmpdir(),'正文输入-'));
exercise(root).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  fs.rmSync(root,{recursive:true,force:true});
});
