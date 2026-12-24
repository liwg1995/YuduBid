// electron scripts/verify-preserved-visio.cjs，VISIO_SAMPLE_DIR 可保留独立的 Word 验收样本。
const { app, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const Zip = require('adm-zip');
const { Document, Packer, Paragraph, TextRun, Header, Footer, Table, TableRow, TableCell, HeadingLevel, ImageRun } = require('docx');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '扩写原格式-'));
app.setPath('userData', root);
// Windows 的 Chromium 缓存直到进程退出才解锁，可交由测试运行器统一清理。
if (process.env.VISIO_TEST_SESSION_DIR) app.setPath('sessionData', process.env.VISIO_TEST_SESSION_DIR);
app.on('window-all-closed', () => {});
const { editVisio } = require('../electron/services/visioFigure.cjs');
const { registerVisio, embedVisio } = require('../electron/services/visioWord.cjs');
const { createExportService, resolveAssetImagePath } = require('../electron/services/exportService.cjs');
const { prepareExpansion } = require('../electron/services/planExpansion.cjs');
const { figureMarkdown } = require('../src/shared/utils/figureDocument.mjs');

async function draw(draft, icons, size = 11) {
  const { figure } = await editVisio({ app }, {
    action: 'render', visioDraft: draft, visioStyle: { type: draft.type, icons, iconSet: 'auto', size },
  }, {});
  return figure;
}

async function verify() {
  const { keepLongTableRows } = require('../electron/services/planExpansionTableFormatting.cjs');
  const row = (text, props = '') => '<w:tr>' + props + '<w:tc><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:tc></w:tr>';
  const tall = row('文'.repeat(241));
  const explicit = row('允许跨页', '<w:trPr><w:cantSplit w:val="0"/></w:trPr>');
  const xmlIn = '<w:body><w:p><w:pPr/><w:r><w:t>表 2 验收清单</w:t></w:r></w:p><w:tbl>' +
    row('表头', '<w:trPr><w:tblHeader/></w:trPr>') + row('内容','<w:trPr/>') + row('其他').repeat(4) +
    tall + explicit + '</w:tbl></w:body>';
  const adjusted = keepLongTableRows(xmlIn);
  assert.equal((adjusted.match(/<w:cantSplit\/>/g)||[]).length,6);
  assert(adjusted.includes(tall) && adjusted.includes(explicit));
  assert(adjusted.includes('<w:keepNext/>') && adjusted.includes('<w:cantSplit/><w:tblHeader/>'));
  assert.equal(keepLongTableRows(adjusted), adjusted);
  const { printCollaboration } = require('../electron/services/bidFigure.cjs');
  const chain = ['模型训练推理数据管理板块','训练框架','集群资源管理','模型评测服务','模型资源管理','统一调度接口'];
  const draft = { title:'训练框架协作图', kind:'collaboration', theme:'software', style:{size:9},
    items:chain.map((from,i)=>({from,to:chain[(i+1)%chain.length],label:'消息'+i,detail:'核对训练数据及模型资源情况'})) };
  const print = await printCollaboration(draft,520,800);
  assert(print.buffer.length && print.metrics.minText * .75 * Math.min(520/print.metrics.width,800/print.metrics.height) >= 9);
  assert.equal(await printCollaboration(draft,180,360),undefined,'窄栏保留原图和提示');
  await assert.rejects(printCollaboration({...draft,title:'<非法标题>'},520,800));
  const file = path.join(root, '原方案.docx');
  const output = path.join(root, '保留原稿格式.docx');
  const flow = (title, names) => ({ title, type: 'flow', rows: names.map(name => ({items:[name]})) });
  const old = await draw(flow('原有评审流程', ['受理申请','方案评审','归档']), false);
  const delivery = await draw(flow('云平台交付流程', ['需求确认','环境部署','联调测试','现场验收','资料移交']), true);
  // 用旧版算法实际生成图稿和匹配的预览，确认 Word 同步重排两者而不改写缓存。
  const { layoutVisio, visioForWord } = require('../electron/services/visioFigure.cjs');
  const { preview } = require('../src/shared/utils/visioLayout.mjs');
  const { rasterize } = require('../electron/services/bidFigure.cjs');
  // 窄版心也要补偿独立字号的连线说明，且只更新打印副本。
  const compact = await draw({
    type:'architecture', title:'质量核验',
    vertices:['采集','核验','学习'].map(name=>({name,items:[name+'记录']})),
    links:[['采集','核验','采集结果送审'],['核验','学习','通过后供训练'],['核验','采集','缺失则补采']],
  }, true, 9);
  const compactFile = resolveAssetImagePath(compact.url);
  const source = fs.readFileSync(compactFile);
  const paper = await visioForWord(compactFile, source, {width:553,height:800});
  assert(paper.reflow && !paper.png.equals(source));
  assert(paper.layout.nodes.some(n=>n.lines.join('')==='通过后供训练'));
  for (const n of paper.layout.nodes.filter(n=>n.lines.length)) {
    assert(n.pt * 553 * 25.4 / (96 * paper.layout.width) >= 8.95);
  }
  assert(paper.png.equals(await rasterize(preview(paper.layout))));
  for (const width of [180,589]) {
    const untouched = await visioForWord(compactFile, source, {width,height:800});
    assert(untouched.png.equals(source) && untouched.layout.pt === 9);
  }
  assert(fs.readFileSync(compactFile).equals(source));
  const legacyFile = resolveAssetImagePath(delivery.url);
  const legacyMeta = legacyFile.replace(/\.png$/,'.json');
  const saved = JSON.parse(fs.readFileSync(legacyMeta,'utf8'));
  const originalLayout = layoutVisio(saved.draft,saved.style,false,6);
  const bytes = await rasterize(preview(originalLayout));
  saved.version = 6;
  saved.pngHash = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(legacyFile, bytes);
  fs.writeFileSync(legacyMeta, JSON.stringify(saved), 'utf8');
  const upgraded = await visioForWord(legacyFile, bytes);
  assert(!upgraded.png.equals(bytes));
  assert.equal(preview(upgraded.layout), preview(layoutVisio(saved.draft,saved.style)));
  const network = await draw({ title:'接入网络拓扑', type:'network',
    tiers:[['接入路由器'],['边界防火墙'],['核心交换机'],['业务服务器','存储服务器']].map(items=>({items})),
    links:[['接入路由器','边界防火墙'],['边界防火墙','核心交换机'],['核心交换机','业务服务器'],['核心交换机','存储服务器']],
  }, true);
  const images = new Map();
  const png = resolveAssetImagePath(old.url);
  const data = fs.readFileSync(png);
  const width = 410;
  const height = Math.round(width * data.readUInt32BE(20) / data.readUInt32BE(16));
  const {name} = registerVisio(images, png, data, width, height);
  const heading = text => new Paragraph({text, heading:HeadingLevel.HEADING_1});
  const header = new Header({children:[new Paragraph('云平台建设方案  /  交付管理')]});
  const footer = new Footer({children:[new Paragraph('项目办公室  ·  验收样稿')]});
  const table = new Table({rows:[['评审对象','归口部门'],['建设方案','项目办公室']].map(cells=>new TableRow({
    children:cells.map(text=>new TableCell({children:[new Paragraph(text)]})),
  }))});
  const original = embedVisio(await Packer.toBuffer(new Document({sections:[{
    headers:{default:header}, footers:{default:footer}, properties:{page:{margin:{left:1700,right:1700}}},
    children:[
      heading('评审要求'),
      new Paragraph({children:[new TextRun({text:'原稿保留的评审记录',bold:true,color:'235780'})]}),
      table, new Paragraph({children:[new ImageRun({data,type:'png',transformation:{width,height},
        altText:{name,title:old.title,description:old.title}})]}), new Paragraph('图 1 原有评审流程'),
      heading('交付管理'),new Paragraph('各阶段成果经确认后方可进入下一阶段。'),
    ],
  }]})), images);
  fs.writeFileSync(file,original);
  const state={originalPlanFile:{sourcePath:file}};
  prepareExpansion({loadTechnicalPlan:()=>state,updateTechnicalPlan:p=>Object.assign(state,p)});
  const {outline,project_overview} = state.outlineData;
  outline[1].content='交付包含需求确认、环境部署、联调测试、现场验收和资料移交。\n\n'+figureMarkdown(delivery);
  outline.push({id:'expansion-new-'+randomUUID(),title:'网络接入',description:'说明接入路径',expansionLevel:1,
    content:'接入路由器经边界防火墙连接核心交换机，分别接入业务服务器和存储服务器。\n\n'+figureMarkdown(network)});
  dialog.showSaveDialog=async()=>({filePath:output});
  const exporter=createExportService({configStore:{load:()=>({})}});
  const exportFile=()=>exporter.exportWord({workflowKind:'existing-plan-expansion',documentScope:'bid',outline,
    originalTemplatePath:file,originalSourceMarker:project_overview,exportMode:'original-template',preserveOriginalFormat:true});
  const result=await exportFile();
  assert(result.success,result.message);
  const before=new Zip(original), after=new Zip(output);
  const xml=after.readAsText('word/document.xml');
  const rels=after.readAsText('word/_rels/document.xml.rels');
  assert.equal((xml.match(/ProgID="Visio.Drawing.15"/g)||[]).length,3);
  const added = (xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || []).filter(p => p.includes('ProgID="Visio.Drawing.15"')).slice(1);
  assert.equal(added.length, 2);
  for (const image of added) assert.match(image, /<w:keepNext\s*\/>/, '保留原稿时新增 Visio 与下方图题同页');
  const widths = Array.from(xml.matchAll(/<w:object\b[^>]*w:dxaOrig="(\d+)"/g), m=>Number(m[1]));
  assert.deepEqual(widths, [410*15,8505,8505], '原图尺寸不变，新增图限制在 8506 twip 版心内');
  assert(!result.warnings.some(w=>w.includes('静态预览')));
  for(const attr of ['ShapeID','ObjectID','r:id']) {
    const values=Array.from(xml.matchAll(/<o:OLEObject\b[^>]+>/g),m=>m[0].split(attr+'="')[1].split('"')[0]);
    assert.equal(new Set(values).size,3);
  }
  for(const part of before.getEntries().filter(e=>/^word\/(?:header|footer|media\/|embeddings\/)/.test(e.entryName) && !e.isDirectory))
    assert(after.readFile(part.entryName).equals(part.getData()),part.entryName);
  for(const tag of ['tbl','sectPr']) {
    const block=before.readAsText('word/document.xml').split('<w:'+tag+'>')[1].split('</w:'+tag+'>')[0];
    assert(xml.includes(block),tag);
  }
  assert(xml.includes('235780') && xml.includes(delivery.title) && xml.includes(network.title));
  assert(!after.readAsText('word/settings.xml').includes('w:updateFields'));
  for(const i of [1,2,3]){
    const target='embeddings/VisioDrawing'+i+'.vsdx';
    assert(rels.includes('Target="'+target+'"'));
    assert(after.readAsText('[Content_Types].xml').includes('/word/'+target));
    const page=new Zip(after.readFile('word/'+target)).readAsText('visio/pages/page1.xml');
    assert.equal((page.match(/<Connect /g)||[]).length,i===1?4:8);
    if(i>1) assert.equal((page.match(/Type="Group"/g)||[]).length,5);
  }
  if (process.env.VISIO_SAMPLE_DIR) {
    fs.mkdirSync(process.env.VISIO_SAMPLE_DIR,{recursive:true});
    for(const f of [file,output]) fs.copyFileSync(f,path.join(process.env.VISIO_SAMPLE_DIR,path.basename(f)));
  }
  fs.unlinkSync(resolveAssetImagePath(network.url).replace(/\.png$/,'.json'));
  const fallback=await exportFile();
  assert(fallback.success && fallback.warnings.some(w=>w.includes(network.title) && w.includes('静态预览')));
  assert.equal((new Zip(output).readAsText('word/document.xml').match(/<o:OLEObject\b/g)||[]).length,2);
  assert(fs.readFileSync(legacyFile).equals(bytes));
  assert.deepEqual(JSON.parse(fs.readFileSync(legacyMeta,'utf8')),saved);
  assert(fs.readFileSync(file).equals(original));
  console.log('通过 原稿页眉页脚、表格、分节、已有对象、追加和新增章节 Visio、损坏图稿告警');
}
app.whenReady().then(verify).finally(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}))
  .then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);});
