// 只替换文本模型。测试真实正文请求中的原文、来源位置、分章隔离和保存后的失效判断。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');
const { sourceBlocks, materialIndex, distribute, materialAction } = require('../electron/services/originalPlanMaterials.cjs');
const { getOriginalPlanSections } = require('../electron/services/originalPlanMapping.cjs');
const { originalOutlineContext } = require('../electron/services/originalOutlineContext.cjs');

function verifyOutlineContext() {
  const titles = Array.from({ length: 800 }, (_, i) => '## 第' + (i + 1) + '节 交付安排与现场施工细则');
  titles[671] = '# 现场培训';
  titles[672] = '## 签到记录';
  titles[673] = '# 接口清单';
  titles[799] = '## 第800节 尾部独有条目_驻点交接清单样例';
  const logs = [];
  const context = originalOutlineContext(titles.join('\r\n') + '\n~~~md\n# 伪标题\n~~~', line => logs.push(line));
  assert.match(logs[0], /800 个标题/);
  const sample = context.overview.trim().split('\n').slice(1);
  assert.equal(sample[0], titles[0]);
  assert.equal(sample.at(-1), titles.at(-1));
  assert(sample.join('\n').length <= 12000 && sample.every(title => titles.includes(title)));
  const training = context.branch({ title: '现场培训' });
  assert.match(training, /# 现场培训\n## 签到记录/);
  assert.doesNotMatch(training, /接口清单|尾部独有条目/);
  assert.match(context.branch({ title: '驻点交接' }), /尾部独有条目/);
  assert.doesNotMatch(context.branch({ title: '接口清单' }), /伪标题/);
  assert.match(context.branch({ title: '其他' }), /尾部独有条目/);
  assert.equal(originalOutlineContext('').branch({ title: '现场培训' }), '');
  assert.match(originalOutlineContext('开头' + '正文'.repeat(6800) + '结尾', () => {}).overview, /开头.*\n…\n.*结尾/);
}

const options = {useMermaidImages:false,useSvgImages:false,useHtmlImages:false,useAiImages:false,useTechnicalDiagrams:false,
  imageQuantity:0,enableConsistencyAudit:false,contentConcurrency:2,minimumWords:0};
const state = {
  projectId:'default',outlineData:{project_name:'取材测试',outline:['终端安装','网络巡检','故障处理'].map((title,i)=>({id:String(i+1),title}))},
  globalFacts:[{id:'a',title:'实施',content:'分阶段交付'}],globalFactsTask:{status:'success'},
  contentGenerationOptions:options,originalPlanFile:{fileName:'demo.md'},
};
const start='安装控制台', middle='巡检粒度为13分钟', end='验收签字表';
const main='# 终端安装\n'+start+'\n'+'应核对终端布置和版本。\n'.repeat(5000);
const centre='\n# 网络巡检\n'+middle+'。\n';
const last='\n# 故障处理\n'+end;
const text = main.slice(0,60000)+centre+'检查流程。\n'.repeat(11000).slice(0,120000-60000-centre.length-last.length)+last;
const store = {
  loadTechnicalPlan:()=>state, updateTechnicalPlan:patch=>Object.assign(state,patch),
  readOriginalPlanMarkdown:()=>text, readTenderMarkdownForGeneration:()=>'',
};
async function verifyWriting() {
  assert.equal(text.length,120000);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'方案取材-'));
  const requests=[];
  try {
    await runContentGenerationTask({
      app:{getPath:()=>dir},workspaceStore:store,payload:{generationOptions:options},
      updateTask:patch=>({task_id:'test',status:'running',logs:[],...patch}),
      aiService:{
        getImageModelAvailability:()=>({available:false}),
        chat:async req=>{
          const prompt=req.messages.map(item=>item.content).join('');
          const i=state.outlineData.outline.findIndex(item=>req.logTitle.includes(item.title));
          requests.push([i,prompt]);
          return [start,middle,end][i]+'，实施时需核对交付记录。';
        },
        collectJsonResponse:async req=>req.normalizer?req.normalizer({}):{},
      },
    });
    assert.equal(state.contentGenerationTask.status,'success');
    assert.equal(requests.length,3);
    for (const [i,prompt] of requests) {
      assert.match(prompt,/【原方案 M\d+ · .+ · 第 \d+–\d+ 行/);
      assert(!prompt.includes('中间内容已省略'));
      for (const [j,marker] of [start,middle,end].entries()) {
        assert.equal(prompt.includes(marker),i===j);
        assert.equal(state.outlineData.outline[i].content.includes(marker),i===j);
      }
    }
    console.log('12 万字符，首中尾三处事实按章送入写作并写回，输入字符数',requests.map(([,s])=>s.length));
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}

async function verifyMaterials() {
  const table='| 名称 | 数值 |\n|---|---|\n'+'| 功能 | 2 |\n'.repeat(800).trimEnd();
  const chart='![巡检](assets/chart.png)\n\n图 1 巡检路径';
  const fence='```md\n# 这是示例\n```';
  let markdown='# 网络巡检\n'+table+'\n'+chart+'\n'+fence+'\n# 其他\n归属不明';
  assert.equal(getOriginalPlanSections(markdown).length,2);
  const blocks=sourceBlocks(markdown);
  for (const marker of [table,chart,fence]) assert(blocks.some(block=>block.text.includes(marker)));
  store.readOriginalPlanMarkdown=()=>markdown;
  const action = input => materialAction(store,input,{ collectJsonResponse:async req=>req.normalizer({ids:['1','2','99'],reason:'示例'}) },()=>false);
  const first=await action({action:'preview'});
  const id=first.rows.at(-1).id;
  assert.deepEqual(first.rows.at(-1).assigned,[]);
  const suggestion=await action({action:'suggest',version:first.version,id});
  assert.deepEqual(suggestion.suggestion.ids,['1','2']);
  await assert.rejects(action({action:'save',version:first.version,overrides:{[id]:['99']}}),/无效来源/);
  await action({action:'save',version:first.version,overrides:{[id]:['1','2']}});
  const snapshot=await action({action:'preview'});
  assert.deepEqual(snapshot.rows.at(-1).assigned,['1','2']);
  await assert.rejects(action({action:'save',version:first.version,overrides:{}}),/变化/);
  const factInputs=[];
  store.readTenderMarkdownForGeneration=()=>'招标文件明确的交接要求';
  await require('../electron/services/globalFactsTask.cjs').runGlobalFactsTask({
    workspaceStore:store, payload:{}, updateTask:patch=>patch,
    aiService:{collectJsonResponse:async req=>{
      factInputs.push(req.messages.map(item=>item.content).join(''));
      const value=req.normalizer({groups:[{id:'1',title:'交接',content:'核对交付记录'}],patches:[]});
      req.validator(value);
      return value;
    }},
  });
  assert.equal(factInputs.length,2);
  assert(factInputs.every(request=>!request.includes('归属不明') && request.includes('assets/chart.png')));
  store.readTenderMarkdownForGeneration=()=>'';
  const linked=distribute(materialIndex(state,store,markdown));
  assert(linked.forChapter('1').includes('归属不明'));
  assert(linked.forChapter('2').includes('归属不明'));
  assert(!linked.forChapter('3').includes('归属不明'));
  for (const change of [{selectedBidSectionId:'Lot2'}, {tenderFile:{writing:{id:'v2'}}}, {projectId:'other'}]) {
    assert.equal(materialIndex({...state,...change},store,markdown).outdated,true);
  }
  markdown+='\n新补充材料';
  assert((await action({action:'preview'})).outdated);
  await assert.rejects(action({action:'save',version:snapshot.version,overrides:{}}),/变化/);

  const same = {...state,outlineData:{outline:[{id:'1',title:'安装'},{id:'2',title:'安装'}]}};
  assert.deepEqual(distribute(materialIndex(same,store,'# 安装\n环境要求')).rows[0].assigned,[]);
  const complete={...state,contentGenerationOptions:{bidGenerationScope:'complete'},outlineData:{outline:[
    {id:'1',title:'技术方案',section_purpose:'technical'}, {id:'2',title:'投标函',section_purpose:'business'},
    {id:'3',title:'报价',section_purpose:'pricing'},{id:'4',title:'商务文件',children:[{id:'4.1',title:'技术方案'}]},
  ]}};
  assert.deepEqual(materialIndex(complete,store,text).chapters.map(item=>item.id),['1']);
  const book = {...complete,outlineData:{outline:[{
    id:'1', title:'技术方案', section_purpose:'technical', book:{mode:'group'},
    children:['manual','form','respond','write'].map((mode,i)=>({
      id:'1.'+(i+1), title:'网络巡检', section_purpose:'technical', book:{mode},
    })),
  }]}};
  const writable = materialIndex(book,store,'# 网络巡检\n网络巡检记录');
  assert.deepEqual(writable.chapters.map(item=>item.id),['1.4']);
  assert.deepEqual(distribute(writable).rows[0].assigned,['1.4']);
  const business={...complete,contentGenerationOptions:{bidGenerationScope:'business'}};
  assert.deepEqual(materialIndex(business,store,text).chapters,[]);
  const plain = '甲'.repeat(60000)+'网络巡检'+middle+'乙'.repeat(95000);
  assert(distribute(materialIndex(state,store,plain)).forChapter('2').includes(middle));
  const long = distribute(materialIndex(state,store,'# 网络巡检\n'+plain));
  assert(long.rows.some(row=>row.over && !row.assigned.length));
  assert(long.forChapter('2').length<=80000);
  store.readTenderMarkdownForGeneration=()=>'# 技术要求\n巡检粒度为10分钟';
  const conflict=distribute(materialIndex(state,store,'# 网络巡检\n'+middle));
  assert.match(conflict.rows[0].conflict,/10分钟/);
  assert(!conflict.forChapter('2'));
  console.log('表格、原图和图注、无标题、同名、跨章共用、过期答复、标段与版本、超长、数值冲突和商务报价隔离通过');
}
verifyOutlineContext();
verifyWriting().then(verifyMaterials).catch(error=>{console.error(error);process.exitCode=1;});
