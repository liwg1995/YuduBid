// 真实 SQLite、Word 导出和隐藏分页引擎。仅在空白临时目录内操作。
const root = require('./bid-test-directory.cjs')(__filename, '整本复验-');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const { app, dialog } = require('electron');
const { createCanvas } = require('@napi-rs/canvas');
const { getGeneratedImagesDir } = require('../electron/utils/paths.cjs');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createExportService } = require('../electron/services/exportService.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');
const { review, preflight, bindOutput } = require('../electron/services/bidOutput.cjs');
app.setPath('userData', root);
let database, store;
function open() {
  database = createSqliteDatabase(app);
  store = createTechnicalPlanStore({ app, db: database.db });
}
const target = name => path.join(root, name + '.docx');
const last = () => review(store, { action:'last-export' });
const word = file => new AdmZip(file).readAsText('word/document.xml');
async function verify() {
  open();
  store.importTenderMarkdown({ fileName:'招标资料.md',markdown:'# 施工要求\n设备按交付清单验收。' });
  const config = cloneDefaultBidExportTemplate();
  config.template_name = '现场施工模板';
  config.cover.enabled = true;
  config.page.two_column = true;
  config.page.margin_left_cm = 3.25;
  config.body_text.font = '仿宋';
  const imageDir = getGeneratedImagesDir(app);
  fs.mkdirSync(imageDir, { recursive:true });
  const canvas = createCanvas(160, 68);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#28787c';
  ctx.fillRect(6,6,148,56);
  fs.writeFileSync(path.join(imageDir,'工程节点.png'), canvas.toBuffer('image/png'));
  const paragraphs = Array.from({length:20},(_,i) => '第'+(i+1)+'批设备由施工班组和驻场人员共同验收，核对规格、数量、进场日期及运行记录。完成设备交接后，由项目负责人签字归档。');
  const outline = [
    { id:'1', title:'实施计划', content:'初稿标记甲\n\n|名称|数量|说明|\n|---|---|---|\n|泵组|2|按图安装|\n|阀门|3|现场清点|\n\n'+paragraphs.join('\n\n') },
    { id:'2', title:'交付验收', content:'![工程节点](yibiao-asset://generated-images/工程节点.png)\n\n'+paragraphs.join('\n\n') },
  ];
  store.updateTechnicalPlan({step:'content-edit',outlineData:{project_name:'整本复验样例',outline}});
  database.db.exec('ALTER TABLE technical_plan_meta DROP COLUMN word_recheck_json; PRAGMA user_version=44');
  database.close();
  open();
  assert.equal(last(), null);
  assert.equal(database.db.pragma('user_version',{simple:true}), database.schemaVersion);
  let selected = target('整本初稿'), templates = 0;
  dialog.showSaveDialog = async () => selected ? {filePath:selected,canceled:false} : {canceled:true};
  const service = createExportService({getTemplateStore:()=>({get:id=>{
    templates++;
    assert.equal(id,'施工');
    return { templateId:id, config };
  }})});
  async function request(extra={}) {
    const pre = await preflight(store);
    assert(!pre.issues.some(item=>item.blocking), JSON.stringify(pre.issues));
    return {project_name:'整本复验样例',workflowKind:'technical-plan',projectId:'default',documentScope:'bid',
      exportMode:'custom-template', templateId:'施工', wholeBook:true, singleColumn:true, includeToc:true,
      figureIndex:true, preflightStamp:pre.stamp, outline:store.loadTechnicalPlan().outlineData.outline,...extra};
  }
  const run = payload => service.exportWord(payload,undefined,undefined,{bidOutput:bindOutput(store,payload)});
  const initial = await run(await request());
  assert.equal(initial.layoutAudit?.renderer,'内置分页预检',initial.layoutError || initial.layoutAudit?.note);
  const bytes = fs.readFileSync(selected);
  const first = last();
  assert(first.id && first.audit);
  assert.equal(first.page.two_column,false);
  assert.equal(first.page.margin_left_cm,3.25);
  assert(!JSON.stringify(store.readWordRecheck()).includes('初稿标记甲'));
  const oldRequest=await request({recheckId:first.id});
  const media = await preflight(store, undefined, { original:true, repeat:true });
  assert.deepEqual(media.issues.filter(item=>item.blocking && item.stage==='原方案格式').map(item=>item.id),['1','2']);
  database.close();
  open();
  assert.deepEqual(last(),first);
  config.page.margin_left_cm = 1.5;
  config.body_text.font = '黑体';
  store.saveChapterContent({nodeId:'1', content:outline[0].content.replace('初稿标记甲','修订标记乙')});
  const changed = store.loadTechnicalPlan().outlineData;
  assert.throws(()=>bindOutput(store,oldRequest),/变化/);
  const repeat = await request({recheckId:first.id,templateId:undefined,includeToc:false,figureIndex:false,singleColumn:false});
  await assert.rejects(run(repeat), /不会覆盖/);
  assert.deepEqual(fs.readFileSync(selected), bytes);
  selected = undefined;
  assert((await run(repeat)).canceled);
  assert.deepEqual(last(),first);
  selected = target('整本复验');
  const result = await run(repeat);
  assert.deepEqual(result.previousAudit,first.audit);
  assert.equal(result.layoutAudit.renderer,'内置分页预检',result.layoutAudit.note);
  assert.equal(result.layoutAudit.checkedPages,result.layoutAudit.pageCount);
  assert.equal(templates,1,'复验不能重新读取已修改的模板');
  assert.equal(last().page.margin_left_cm,3.25);
  assert.notEqual(last().id,first.id);
  assert.throws(()=>bindOutput(store,repeat), /变化/);
  const xml=word(selected);
  assert(xml.includes('修订标记乙') && !xml.includes('初稿标记甲'));
  for (const token of ['TOC ', '仿宋', '<w:tbl>', '<w:drawing>', '整本复验样例']) assert(xml.includes(token),token);
  assert.deepEqual(xml.match(/<w:pgMar\b[^>]*>/g),word(initial.path).match(/<w:pgMar\b[^>]*>/g));
  assert.deepEqual(fs.readFileSync(initial.path),bytes);
  assert.deepEqual(store.loadTechnicalPlan().outlineData,changed);
  if (process.env.BID_CHECK_OUTPUT) {
    for (const file of [initial.path,result.path]) {
      fs.copyFileSync(file,path.join(process.env.BID_CHECK_OUTPUT,path.basename(file)),fs.constants.COPYFILE_EXCL);
    }
  }
  const pending = bindOutput(store,await request({recheckId:last().id}));
  store.saveChapterContent({nodeId:'2',content:'另一次修改。'});
  assert.throws(()=>pending.beforeWrite(),/变化/);
  store.updateTechnicalPlan({outlineData:{outline:[changed.outline[1]]}});
  assert.equal(last(),null);
  console.log('44 升级、跨重启、同配置复验、目录和图表保留、取消、同名保护、过期拒绝通过',first.audit);
}
app.on('window-all-closed', () => {});
app.whenReady().then(verify).finally(() => database?.close())
  .then(() => app.exit(0), error => { console.error(error); app.exit(1); });
