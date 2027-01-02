// 本地临时项目，复用真实的目录确认、模板准备和 Word 输出。无模型、网络或用户工作区访问。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'),[__filename],{
    env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit',
  });
  process.exit(result.status ?? 1);
}
const { Document, Paragraph, HeadingLevel, Packer, Table, TableRow, TableCell } = require('docx');
const AdmZip = require('adm-zip');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createBusinessTemplateService } = require('../electron/services/businessTemplateService.cjs');
const { bookAnswer, bookSourceKey, bookSourceRows } = require('../electron/services/bidBookOutline.cjs');
const { bookFormVersion, inspectBookForms } = require('../electron/services/bidFormIntegrity.cjs');
const { createQualityService } = require('../electron/services/bidQuality.cjs');
const { qualityBlocks } = require('../electron/services/bidQualityWord.cjs');
const { preflight, bindOutput } = require('../electron/services/bidOutput.cjs');
const { seed } = require('./verify-form-integrity-desktop.cjs');

function confirmBook(state, store, keep = ()=>true) {
  const scope = state.contentGenerationOptions.bidGenerationScope;
  const rows = bookSourceRows(state,store,scope);
  const book = {scope,rows,basis:'招标格式',sourceKey:bookSourceKey(state,scope)};
  const bookDecisions = rows.filter(row=>!row.excluded && keep(row)).map(({id,mode})=>({id,mode}));
  const outline = bookAnswer({book},{action:'apply',bookDecisions});
  return {...state, outlineData:{outline}};
}
const asWord = children => Packer.toBuffer(new Document({sections:[{children}]}));
const heading = text => new Paragraph({heading:HeadingLevel.HEADING_1,text});
const rowFor = (result,title='投标函') => [...result.issues,...result.records].find(row=>row.title.endsWith(' · '+title));

async function verifyQuality(store) {
  seed(store);
  const state = store.loadTechnicalPlan();
  const quality = createQualityService(()=>store);
  const report = await quality.inspect('default');
  const forms = report.issues.filter(row=>row.category==='forms');
  assert.deepEqual(forms.map(row=>row.formKind),['missing','unfilled','conditional','manual']);
  assert.match(forms[0].source,/整册依据.md · 第 3 行/);
  assert.match(forms[0].references[0].quote,/必须提交/);
  assert.equal(forms[0].level,'important');
  assert.match(forms[0].detail,/未保留/);
  assert.equal(forms[1].places[0].id,'1.1');
  assert.match(forms[1].places[0].quote,/合同编号/);
  assert.equal(report.formRecords[0].formKind,'exempt');
  assert.equal(report.sections.find(row=>row.category==='forms').count,4);
  assert(!report.issues.some(row=>["正文仍有待填项","小节正文为空","原表填写待核对"].includes(row.title) && row.places[0]?.id==='1.1'));
  const word = new AdmZip(await asWord(qualityBlocks(report))).readAsText('word/document.xml');
  for (const expected of ['整册表单','第 3 行','必须提交','表单仍有待填项','签署待核实','财务报表','无需纳入本册']) assert(word.includes(expected),expected);
  assert.deepEqual(store.loadTechnicalPlan().outlineData,state.outlineData);
  assert.equal((await quality.inspect('default')).fingerprint,report.fingerprint);
  assert.equal((await quality.inspect('default',{legacy:true})).formRecords,undefined);
  const old = structuredClone(state);
  delete old.outlineData.outline[0].book.formSelection;
  assert.equal(rowFor(await inspectBookForms(store,old)).formKind,'missing');
  const changed = {...state,selectedBidSectionId:'different'};
  const stale = await inspectBookForms(store,changed);
  assert.equal(stale.issues.length,1);
  assert.equal(stale.issues[0].level,'pending');
  assert.match(stale.issues[0].detail,/已变化/);
  for (const plan of [{...state,contentGenerationOptions:{}},{...state,outlineData:{outline:[{id:'1',title:'旧目录'}]}}]) {
    assert.equal(bookFormVersion(store,plan),'');
    assert.equal(await inspectBookForms(store,plan),null);
  }
  console.log('通过 整册漏交、原文行号、手填定位、适用条件、免交、签署、旧项目兼容和只读 Word 报告');
}

async function verifyTemplate(app,store) {
  const file = path.join(app.getPath('userData'),'商务原件.docx');
  const original = await asWord([heading('投标函'),new Paragraph('投标人：{{单位名称}}'),
    heading('投标人业绩表'),new Paragraph('项目名称：'+ '保留原件'.repeat(350)),new Paragraph('合同号：{{合同编号}}')]);
  fs.writeFileSync(file,original);
  const service = createBusinessTemplateService({showOpenDialog:()=>({filePaths:[file]})},null,app,null,
    ()=>({markdown:store.readPrimaryTenderForSection(),name:'整册依据.md'}));
  const state = store.loadTechnicalPlan(), sender = {}, key='technical-plan:default';
  const quality = createQualityService(()=>store);
  const before = await quality.inspect('default');
  const inspect = includeBusiness=>inspectBookForms(store,state,{includeBusiness});
  const first = bookFormVersion(store,state);
  await service.loadSession(sender,key);
  const source = await service.inspectTenderForms(sender,key);
  const id = source.candidates.find(entry=>entry.title==='投标函').id;
  const save = values=>service.saveSession(sender,key,{values,formSourceActive:true,selectedForms:[id]});
  await save({});
  assert.notEqual(bookFormVersion(store,state),first);
  await assert.rejects(quality.save({projectId:'default',fingerprint:before.fingerprint}),/已变化/);
  assert.match(rowFor(await inspect()).detail,/只选中/);
  await service.select(sender);
  await save({});
  assert.match(rowFor(await inspect()).detail,/模板已选/);
  const values = {单位名称:'测试单位'};
  await save(values);
  assert.match(rowFor(await inspect()).detail,/模板已填写/);
  await service.export(sender,values,null,key);
  const prepared = await inspect(true);
  assert.equal(rowFor(prepared).formKind,'present');
  assert.match(rowFor(prepared).title,/已准备合并/);
  const unused = await inspect(false);
  assert.notEqual(prepared.version,unused.version);
  assert.match(rowFor(unused).detail,/未选择合并/);
  const noBody = structuredClone(state);
  noBody.outlineData.outline[0].children[0].content='';
  const blank = rowFor(await inspectBookForms(store,noBody),'投标人业绩表');
  assert.equal(blank.formKind,'unfilled');
  assert.match(blank.title,/待填项/);
  const optedOut = await preflight(store);
  assert(optedOut.issues.some(issue=>issue.detail.includes('未选择合并')));
  const optedIn = await preflight(store,undefined,{businessProjectKey:key});
  assert(!optedIn.issues.some(issue=>issue.detail.includes('投标函')));
  assert.notEqual(optedOut.stamp,optedIn.stamp);
  const files = store.businessReviewFiles();
  fs.appendFileSync(files.prepared,'changed');
  const stale = await inspect();
  assert(stale.issues.some(issue=>issue.level==='pending' && /过期/.test(issue.detail)));
  assert.notEqual(rowFor(stale).formKind,'present');
  assert.throws(()=>bindOutput(store,{outline:state.outlineData.outline,businessProjectKey:key,preflightStamp:optedIn.stamp}),/已变化/);
  assert.deepEqual(fs.readFileSync(file),original);
  assert.deepEqual(store.loadTechnicalPlan().outlineData,state.outlineData);
  console.log('通过 仅选择、提取模板、部分填写、长表与跨表隔离、准备与合并选项、预检后文件变更拦截');
  await service.export(sender,values,null,key);
}

async function verifyBatchForms(app,store) {
  seed(store);
  const {outlineData} = store.loadTechnicalPlan();
  outlineData.outline[0].children[0].content = '';
  const state = store.updateTechnicalPlan({outlineData});
  const table = rows => new Table({rows:rows.map(cells => new TableRow({
    children:cells.map(text => new TableCell({children:[new Paragraph(text)]})),
  }))});
  const original = await asWord([
    heading('投标函'),
    table([
      ['序号','设备名称','单位','数量','单价','合价'],
      ['1','{{设备名称}}','套','{{数量}}','{{单价}}','{{合价}}'],
      ['2','____','套','____','____','____'],
      ['合计','','','','','{{投标总价}}'],
    ]),
    heading('投标人业绩表'),
    new Paragraph('本次投标项目：{{项目名称}}'),
    table([['项目名称','合同金额'],['{{项目名称}}','{{合同金额}}']]),
  ]);
  const file = path.join(app.getPath('userData'),'批量原表.docx');
  fs.writeFileSync(file,original);
  const service = createBusinessTemplateService({showOpenDialog:()=>({filePaths:[file]})},null,app,null,
    ()=>({markdown:store.readPrimaryTenderForSection(),name:'整册依据.md'}));
  const key = 'technical-plan:default', sender = {};
  const inspect = () => inspectBookForms(store,state,{includeBusiness:true});
  await service.loadSession(sender,key);
  const {tables} = await service.select(sender);
  const rows = [
    {id:tables[0].id,rows:[['设备甲','2','3','6']]},
    {id:tables[1].id,rows:[['项目甲','100'],['项目乙','200']]},
  ];
  const save = (values,tableRows = rows) => service.saveSession(sender,key,{values,tableRows,selectedForms:[]});
  await save({});
  const incomplete = await inspect();
  assert.match(rowFor(incomplete).detail,/部分填写/,'清单不能替代表尾合计');
  assert.match(rowFor(incomplete,'投标人业绩表').detail,/部分填写/,'清单外的同名字段仍须填写');
  const values = {项目名称:'示范项目',投标总价:'6'};
  await save(values);
  const draft = await inspect();
  for (const title of ['投标函','投标人业绩表']) assert.match(rowFor(draft,title).detail,/模板已填写，尚未准备合并/);
  const missing = structuredClone(rows);
  missing[1].rows[1][1] = '';
  await save(values,missing);
  assert.match(rowFor(await inspect(),'投标人业绩表').detail,/部分填写/);
  await save(values);
  // 刻意让实际准备的内容与草稿不同，验证合并预检以 Word 中的新增行空白为准。
  await service.export(sender,values,null,key,missing);
  const partial = await inspect();
  assert.equal(rowFor(partial).formKind,'present','原表备用行的固定单位和下划线不是待填内容');
  assert.match(rowFor(partial,'投标人业绩表').title,/仍有待填项/);
  const pending = await preflight(store,undefined,{businessProjectKey:key});
  assert(pending.issues.some(issue=>issue.stage==='表单' && /投标人业绩表/.test(issue.detail)));
  // 已准备 Word 比工作草稿多一条明细，不能只扫描草稿对应的前两行。
  const expanded = structuredClone(rows);
  expanded[1].rows.push(['项目丙','']);
  await service.export(sender,values,null,key,expanded);
  assert.match(rowFor(await inspect(),'投标人业绩表').title,/仍有待填项/);
  await service.export(sender,values,null,key,rows);
  const preparedBefore = await service.getPrepared(key);
  const prepared = await inspect();
  for (const title of ['投标函','投标人业绩表']) assert.equal(rowFor(prepared,title).formKind,'present');
  const checks = await preflight(store,undefined,{businessProjectKey:key});
  assert(!checks.issues.some(issue=>issue.stage==='表单' && /投标函|投标人业绩表/.test(issue.detail)));
  assert.deepEqual(await service.getPrepared(key),preparedBefore);
  assert.deepEqual(fs.readFileSync(file),original);
  const { session } = store.businessReviewFiles();
  const current = fs.readFileSync(session);
  const old = new AdmZip(current);
  const data = JSON.parse(old.readAsText('session.json','utf8'));
  data.values.项目名称 = '另一个草稿';
  old.updateFile('session.json',Buffer.from(JSON.stringify(data),'utf8'));
  fs.writeFileSync(session,old.toBuffer());
  const stale = await inspect();
  assert(stale.issues.some(issue=>issue.level==='pending' && /过期/.test(issue.detail)));
  assert.notEqual(rowFor(stale).formKind,'present');
  fs.writeFileSync(session,current);
  assert.deepEqual(await service.getPrepared(key),preparedBefore);
  console.log('通过 批量草稿与已准备原表、跨表同名字段、表尾合计、新增行实际空白及固定单位备用行');
}

async function verifySources(store) {
  const state = store.loadTechnicalPlan();
  const entries = ['甲','乙'].map((fileId,i)=>({text:'说明：必须提交。',citations:[fileId+'.md · 第 '+(i+5)+' 行'],
    sources:[{fileId,line:i+5,heading:'投标文件格式 / 商务文件 / 投标函',table:true}]}));
  const multi = {...store,readWritingBasis:()=>({id:'bundle',entries})};
  const basis = {...state,tenderFile:{...state.tenderFile,writing:{id:'bundle',title:'第一标段'}}};
  const plan = confirmBook(basis,multi,row=>!row.citation.startsWith('乙') || row.mode==='group');
  const form = plan.outlineData.outline[0].children[0];
  form.content='本单位参加第二标段。';
  const report = await inspectBookForms(multi,plan);
  assert.equal(report.total,2);
  assert(report.issues.some(issue=>issue.source.startsWith('甲') && issue.title.includes('标段待核实')));
  assert(report.issues.some(issue=>issue.source.startsWith('乙') && issue.title.includes('同名表单')));
  assert.equal(report.matched,0);
  form.content='本单位参加第一标段。';
  form.title='改名后仍用原文判断';
  const current = await inspectBookForms(multi,plan);
  assert.equal(current.matched,1);
  assert.equal(current.records[0].places[0].title,form.title);
  const stale = await inspectBookForms({...multi,readWritingBasis:()=>({id:'changed',entries})},plan);
  assert.equal(stale.total,0);
  assert.equal(stale.issues[0].level,'pending');
  console.log('通过 同名附件逐份核对、标段错配、人工改名、过期写作依据隔离');
}

async function verifyRules() {
  const markdown = [
    '# 投标文件格式','## 商务文件','### 授权委托书','说明：非法定代表人参加时须提交。',
    '### 财务情况表','说明：本表为非必交项。','### 证明函','说明：本表应当提交，无需提供原件。',
    '### 履约保证书','说明：由中标人提交。','### 投标函','### 承诺书','### 申请表','说明：若已在线填报可不提交。',
    '### 业绩表','### 其他说明表','### 投标报价表','说明：报价单独装订。',
  ].join('\n');
  const local = {readTenderMarkdownForGeneration:()=>markdown};
  const plan = confirmBook({tenderFile:{fileName:'条款.md'},contentGenerationOptions:{bidGenerationScope:'business'}},local,
    row=>row.title!=='证明函');
  const children = plan.outlineData.outline[0].children;
  const write = (title,content)=>{children.find(item=>item.title===title).content=content;};
  write('投标函','投标人：\n签名：____');
  write('承诺书','我方承诺按时完成。\n签名：____');
  write('业绩表','| 项目 | 内容 |\n| --- | --- |\n| 项目名称 | |');
  write('其他说明表','无其他说明。\n备选（选填）：____');
  const result = await inspectBookForms(local,plan);
  const check = (title,kind)=>assert.equal(rowFor(result,title).formKind,kind,title);
  check('证明函','missing');
  assert.equal(rowFor(result,'证明函').level,'important');
  check('授权委托书','conditional');
  check('财务情况表','exempt');
  check('履约保证书','exempt');
  check('投标报价表','exempt');
  check('投标函','unfilled');
  check('承诺书','manual');
  check('申请表','conditional');
  check('业绩表','unfilled');
  check('其他说明表','present');
  console.log('通过 商务标免交和条件判断、报价另册、中标后提交、字段占位和备用行');
}

async function verifyReorder(store) {
  const before = store.loadTechnicalPlan().outlineData;
  const [oldRoot] = before.outline;
  const selection = structuredClone(oldRoot.book.formSelection);
  const first = { id:'1',title:'手工添加的材料',description:'人工填写',children:[] };
  oldRoot.id = '2';
  oldRoot.children.forEach((node,index)=>{node.id='2.'+(index+1);});
  oldRoot.book.formSelection.omitted = [];
  const moved = store.saveOutline({...before,outline:[first,oldRoot]});
  assert.deepEqual(moved.outlineData.outline[0].book.formSelection,selection);
  assert.equal(moved.outlineData.outline[1].book.formSelection,undefined);
  const report = await inspectBookForms(store,moved,{includeBusiness:false});
  assert.match(rowFor(report).detail,/未保留/);
  console.log('通过 手动换序和首章变化后保留确认记录，忽略界面传来的旧表单状态');
}

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'整册表单-'));
  const app = {getPath:()=>root,once(){}};
  const database = createSqliteDatabase(app);
  try {
    const store = createTechnicalPlanStore({app,db:database.db});
    await verifyQuality(store);
    await verifyTemplate(app,store);
    await verifySources(store);
    await verifyRules();
    await verifyReorder(store);
    await verifyBatchForms(app,store);
  } finally {
    database.db.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
