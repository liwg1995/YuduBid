// 只用当前工作区的原文与正文引用，不读取或下载图片。
const assert = require('node:assert/strict');
const { materialAction } = require('../electron/services/originalPlanMaterials.cjs');
const { reviewOriginalImages } = require('../electron/services/originalPlanImages.cjs');

const first = '![部署](yibiao-asset://imported-images/team/a.png)';
const second = '<img alt="验收" src="yibiao-asset://imported-images/test/a.png">';
const table = '| 人员 | 安排 |\n| --- | --- |\n| 甲 | 验收 |';
const markdown = ['# 部署实施', first, table, second].join('\n');
const outline = [{id:'1',title:'部署实施'}, {id:'2',title:'操作培训'}];
const plan = {projectId:'sample',originalPlanFile:{},outlineData:{outline}};
const store = {
  loadTechnicalPlan:()=>plan,
  readOriginalPlanMarkdown:()=>markdown,
  readTenderMarkdownForGeneration:()=>'',
  updateTechnicalPlan:patch=>Object.assign(plan,patch),
};
const preview = () => materialAction(store,{projectId:'sample',action:'preview'});
(async()=>{
  const start = await preview();
  assert.equal(start.rows.length,1);
  assert.match(start.rows[0].imageReview,/暂无正文/);
  assert.equal(start.rows[0].text,markdown.split('\n').slice(1).join('\n'));
  const id = start.rows[0].id;
  let suggestionCalled=false;
  await materialAction(store,{projectId:'sample',action:'suggest',id,version:start.version},{
    collectJsonResponse:async req=>{
      assert.equal(req.interactive,true);
      suggestionCalled=true;
      return req.normalizer({ids:['1']});
    },
  });
  assert(suggestionCalled);
  await materialAction(store,{projectId:'sample',action:'save',version:start.version,overrides:{[id]:['1','2']}},null,()=>false);
  outline[0].content = [first,table,'![新增](extra.png)',second].join('\n\n');
  outline[1].content = [first,'~~~md',second,'~~~'].join('\n');
  const before = structuredClone(plan);
  const result = await preview();
  assert.deepEqual(before,plan);
  assert.equal(result.rows[0].imageReview,'1 部署实施 · 已引用 2/2 张\n2 操作培训 · 已引用 1/2 张 · 未见原稿第 6 行图片');
  outline[1].content = [second,table,first].join('\n\n');
  const reversed = await preview();
  assert.match(reversed.rows[0].imageReview,/2 操作培训 · 已引用 2\/2 张 · 原稿第 6 行图片顺序变化/);
  assert.equal(reversed.version,result.version);
  const blocks = [first,second,first].map((text,index)=>({assigned:['A'],text,start:index+8}));
  reviewOriginalImages(blocks,[{id:'A',title:'引用顺序',content:[second,first,'示例 `'+first+'`'].join('\n\n')}]);
  assert.match(blocks[1].imageReview,/第 9 行图片顺序变化/);
  assert.match(blocks[2].imageReview,/未见原稿第 10 行图片/);
  const duplicate = [{assigned:['1'],start:1,text:first+'\n'+second}];
  reviewOriginalImages(duplicate,[{id:'1',title:'允许重复',content:[second,first,second].join('\n\n')}]);
  assert.equal(duplicate[0].imageReview,'1 允许重复 · 已引用 2/2 张');
  console.log('两图一表、跨章复用、漏图行号、引用顺序、重复地址、代码示例和只读核对通过');
})().catch(error=>{console.error(error);process.exitCode=1;});
