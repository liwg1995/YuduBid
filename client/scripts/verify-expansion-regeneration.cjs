// 隔离的 Electron 工作区。仅模拟模型回复和保存对话框，实际生成图片并读取导出的 Word 正文。
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Zip = require('adm-zip');
const { Document, Packer, Paragraph, Table, TableCell, TableRow, HeadingLevel, ImageRun } = require('docx');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'整节重写回归-'));
app.setPath('userData',root);
// Windows 退出前仍持有 Chromium 的缓存文件，独立目录由验收进程退出后清理。
if (process.env.VISIO_TEST_SESSION_DIR) app.setPath('sessionData',process.env.VISIO_TEST_SESSION_DIR);
const service = name=>require('../electron/services/'+name+'.cjs');

async function verify() {
  const file=path.join(root,'原稿.docx');
  const image=require('@napi-rs/canvas').createCanvas(64,40).toBuffer('image/png');
  const original=await Packer.toBuffer(new Document({sections:[{children:[
    new Paragraph({text:'交付准备',heading:HeadingLevel.HEADING_1}),
    new Paragraph('原有交付要求'),new Paragraph('表 1 原稿清单'),
    new Table({rows:[new TableRow({children:[new TableCell({children:[new Paragraph('原有表格记录')]})]})]}),
    new Paragraph({children:[new ImageRun({type:'png',data:image,transformation:{width:64,height:40}})]}),
    new Paragraph('图 1 原有插图'),
    new Paragraph({text:'验收复核',heading:HeadingLevel.HEADING_1}),
    new Paragraph('原有验收要求'),
  ]}]}));
  fs.writeFileSync(file,original);
  const state={originalPlanFile:{sourcePath:file},workflowKind:'existing-plan-expansion'};
  const store={loadTechnicalPlan:()=>state,updateTechnicalPlan:patch=>Object.assign(state,structuredClone(patch))};
  service('planExpansion').prepareExpansion(store);
  const [first,second]=state.outlineData.outline;
  first.content='上版独有正文\n\n| 上版清单 |\n| --- |\n| 上版记录 |\n\n![上版插图](yibiao-asset://knowledge-images/old.png)';
  const style={font:'song',look:'technical',size:10,caption:'outside',numbering:'continuous',aspect:'wide',color:'#285575'};
  const payload={targetItemIds:[first.id,second.id],replaceExisting:true,draft:{existingMode:'replace'},
    generationOptions:{useSvgImages:true,svgMode:'cycle',figureTheme:'engineering',figureStyle:style,imageQuantity:100,
      maxFiguresPerSection:1,useMermaidImages:true,tableRequirement:'heavy',contentConcurrency:1,enableConsistencyAudit:true}};
  const examples=[
    {name:'交付准备',text:'交付负责人按版本清单核对安装包、配置文件与操作手册，记录每项材料的版本和保管位置。移交前由接收人核对签收清单，缺少的材料由交付负责人补齐。',items:['清点材料','核对版本','办理移交'],row:['材料清点','交付负责人','移交清单']},
    {name:'验收复核',text:'验收人员依据清单逐项检查签收结果。发现差异后，记录涉及的版本和问题，交由责任人整改。整改完毕后重新核对，直至确认问题关闭。',items:['检查签收','登记差异','整改复核'],row:['差异复查','验收人员','复核记录']},
  ];
  let written=0,drawn=0,audits=0;
  const aiService={collectJsonResponse:async ({logTitle,messages})=>{
    if (logTitle==='方案扩写-一致性审计') { audits++;return {conflicts:[]}; }
    if (logTitle==='配图正文复核') {
      assert(messages.at(-1).content.includes(examples[drawn-1].name+'要点'));
      return {issues:[],refs:[]};
    }
    if (logTitle==='SVG 配图') {
      const data=examples[drawn++];
      return {title:data.name+'要点',items:data.items.map(label=>({label,detail:data.name+'阶段'}))};
    }
    assert.equal(logTitle,'方案扩写');
    assert.doesNotMatch(JSON.stringify(messages),/上版独有正文|上版清单/);
    const data=examples[written++];
    return {paragraphs:[data.text],tables:[{headers:['事项','负责人','交付记录'],rows:[data.row]}]};
  }};
  const run=(request,previewOnly=false)=>service('planExpansionTask').runPlanExpansionTask({
    app,workspaceStore:store,aiService,updateTask:patch=>patch,payload:request,previewOnly});
  const plan=await run(payload,true);
  assert.deepEqual(plan.rows.map(r=>[r.retained,r.mode,r.table]),[[0,'重新生成','heavy'],[0,'重新生成','heavy']]);
  Object.assign(plan.rows[0],{figure:'svg',svgMode:'cards'});
  await run({...payload,confirmedPlan:plan});
  assert.deepEqual([written,drawn,audits],[2,2,2]);
  const outline=state.outlineData.outline;
  const assets=outline.map((item,i)=>{
    assert(item.sourceReplaced);
    const ref=item.content.match(/yibiao-asset:[^)]+/)?.[0];
    assert(ref,'本节缺少 SVG 结果');
    const png=service('exportService').resolveAssetImagePath(ref);
    const {draft}=service('bidFigure').metadata(png);
    assert.equal(draft.kind,i?'cycle':'cards');
    assert.equal(draft.theme,'engineering');
    assert.deepEqual(draft.style,style);
    assert.equal(draft.title,examples[i].name+'要点');
    assert(fs.statSync(png).size>5000);
    return fs.readFileSync(png);
  });
  const exporter=service('exportService').createExportService({
    getTemplateStore:()=>({get:()=>({templateId:'test',config:service('bidTemplateFormat').cloneDefaultBidExportTemplate()})}),
    configStore:{load:()=>({skill_settings:{skills:{'word-optimization':{enabled:true}}}})},
  });
  for(const mode of ['original-template','custom-template','word-optimization','basic']){
    const target=path.join(root,mode+'.docx');
    dialog.showSaveDialog=async()=>({filePath:target});
    const result=await exporter.exportWord({outline,templateId:'test',workflowKind:'existing-plan-expansion',documentScope:'bid',figureIndex:true,
      originalTemplatePath:file,originalSourceMarker:state.outlineData.project_overview,exportMode:mode,preserveOriginalFormat:mode==='original-template'});
    assert(result.success,result.message);
    const doc=new Zip(target),xml=doc.readAsText('word/document.xml'),rels=doc.readAsText('word/_rels/document.xml.rels');
    assert.doesNotMatch(xml,/原有|原稿清单|上版|yibiao-asset/);
    if (mode==='word-optimization') assert.match(xml,/插图清单/);
    if (mode==='original-template' || mode==='basic') assert.doesNotMatch(xml,/插图清单/);
    for(const data of examples) {
      assert.equal(xml.split(data.text).length-1,1,mode+' 新正文');
      const tables=xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g)?.join('') || '';
      for(const key of data.row) assert.equal(tables.split(key).length-1,1,mode+' 表格内容 '+key);
    }
    assert.equal(xml.match(/<w:tbl>/g)?.length,2);
    const ids=[...xml.matchAll(/r:embed="([^"]+)"/g)].map(match=>match[1]);
    assert.equal(ids.length,2);
    for(const [i,id] of ids.entries()){
      const rel=rels.match(/<Relationship\b[^>]+>/g).find(r=>r.includes('Id="'+id+'"'));
      const bytes=doc.readFile('word/'+rel.match(/Target="([^"]+)"/)[1]);
      assert(bytes && bytes.equals(assets[i]),mode+' 图片内容必须与当前章节一致');
    }
    console.log(mode,'已核对两节新正文、两张可编辑表格和两个新图的实际图片数据');
  }
  // 同一份扩写稿混排 SVG 与 Visio。原稿和重排模式均保留 Visio 对象。
  const {figureMarkdown}=require('../src/shared/utils/figureDocument.mjs');
  const draft={type:'flow',title:'验收复核',rows:examples[1].items.map(label=>({items:[label]}))};
  const drawing=await service('visioFigure').drawVisio({app,aiService:{collectJsonResponse:async({logTitle,messages})=>{
    if (logTitle==='Visio 配图') return draft;
    assert.equal(logTitle,'配图正文复核');
    assert(messages.at(-1).content.includes(draft.title));
    return {issues:[],refs:[]};
  }},
    title:draft.title,content:examples[1].text,settings:{type:'flow'}});
  const mixed=outline.map((item,i)=>i===1 ? {...item,content:examples[1].text+'\n\n'+figureMarkdown(drawing)} : item);
  const preview=fs.readFileSync(service('exportService').resolveAssetImagePath(drawing.url));
  for (const mode of ['original-template','custom-template','word-optimization','basic']) {
    const target=path.join(root,'混排-'+mode+'.docx');
    dialog.showSaveDialog=async()=>({filePath:target});
    const result=await exporter.exportWord({outline:mixed,templateId:'test',workflowKind:'existing-plan-expansion',
      documentScope:'bid',originalTemplatePath:file,originalSourceMarker:state.outlineData.project_overview,
      exportMode:mode,preserveOriginalFormat:mode==='original-template'});
    assert(result.success,result.message);
    const doc=new Zip(target), xml=doc.readAsText('word/document.xml');
    const media=doc.getEntries().filter(entry=>entry.entryName.startsWith('word/media/'));
    assert(media.some(entry=>entry.getData().equals(preview)), mode+' Visio 预览缺失');
    assert(media.some(entry=>entry.getData().equals(assets[0])), mode+' SVG 预览缺失');
    assert.equal((xml.match(/Type="Embed"/g)||[]).length,1,mode);
    assert.doesNotMatch(xml,/yibiao-asset|yibiao-illustration/);
  }
  console.log('扩写混排 SVG、Visio 的四种 Word 导出通过');
  assert.deepEqual(fs.readFileSync(file),original);
}
app.whenReady().then(verify).finally(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}))
  .then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
