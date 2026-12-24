const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const AdmZip = require('adm-zip');
const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableCell, TableRow, HeadingLevel } = require('docx');
const { inspectOriginalDocx, expansionHeadingXml } = require('../electron/services/planExpansion.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');

async function verify(root) {
  const file = path.join(root, '原方案.docx');
  const target = path.join(root, '输出.docx');
  // 在独立 Node 进程里只替换文件选择框，走实际导出入口。
  const electron = require.resolve('electron');
  // 不能先加载 Electron，离线 CI 未安装桌面运行时，首次 require 会尝试下载。
  require.cache[electron] = {
    id: electron, filename: electron, loaded: true,
    exports: { app: { getPath: () => root }, dialog: { showSaveDialog: async () => ({ filePath: target }) } },
  };
  const { createExportService } = require('../electron/services/exportService.cjs');
  const {refreshCaptionNumbers} = require('../electron/services/planExpansionFormatting.cjs');
  const simple = '<w:p><w:fldSimple w:instr="SEQ 图 \\* ARABIC"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>';
  const complex = '<w:p><w:r><w:t>图 </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r><w:instrText> SEQ 图 \\* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t> 原图</w:t></w:r></w:p>';
  const captions='<w:body>'+simple+complex+simple.replace('SEQ 图','SEQ 表')+'</w:body>';
  assert.equal(refreshCaptionNumbers(captions),captions.replace(complex,complex.replace('>1<','>2<')));
  for (const special of [captions.replace('SEQ 图','SEQ 图 \\r 10'),captions.replace('w:instr=', 'w:fldLock="1" w:instr=')])
    assert.equal(refreshCaptionNumbers(special),special);
  const captionReference='<w:p><w:r><w:t>参见图 </w:t></w:r><w:r><w:t>1，施工图1张。</w:t></w:r></w:p>';
  const mixedCaptions='<w:body>'+simple+complex+captionReference+'</w:body>';
  const ranges=[{start:8,end:8+simple.length}];
  assert(refreshCaptionNumbers(mixedCaptions,ranges).includes('>2，施工图1张。<'));
  assert(refreshCaptionNumbers(mixedCaptions.replace(complex,complex+complex),ranges).includes(captionReference),'重复原号保留原引用');
  const config = cloneDefaultBidExportTemplate();
  const service = createExportService({
    getTemplateStore: () => ({ get: () => ({ templateId: 'test', config }) }),
    configStore: { load: () => ({ skill_settings: { skills: { 'word-optimization': { enabled: true } } } }) },
  });
  const png = require('@napi-rs/canvas').createCanvas(100, 40).toBuffer('image/png');
  const picture = () => new ImageRun({ type:'png', data:png, transformation:{ width:100, height:40 } });
  const cell = (text, props = {}) => new TableCell({ children:[new Paragraph(text)], ...props });
  const doc = new Document({ sections:[{ children:[
    new Paragraph({ text:'原稿四级', heading:HeadingLevel.HEADING_4, indent:{ left:0, firstLine:0 } }),
    new Paragraph({ text:'父级', heading:HeadingLevel.HEADING_3 }),
    new Paragraph('原稿前文'), new Paragraph({ children:[picture()] }), new Paragraph('图 1 设计示意'),
    new Paragraph('表 1 工作清单'),
    new Table({ rows:[
      new TableRow({ children:[cell('原稿合并表头', { columnSpan:2 })] }),
      new TableRow({ children:[cell('第一项', {rowSpan:2}), new TableCell({children:[new Paragraph({children:[picture()]})]})] }),
      new TableRow({ children:[cell('第二项')] }),
    ] }),
    new Paragraph('原稿尾段'),
  ] }] });
  const zip = new AdmZip(await Packer.toBuffer(doc));
  zip.updateFile('word/document.xml', Buffer.from(zip.readAsText('word/document.xml').replace('w:firstLine="0"', 'w:firstLine="0" w:firstLineChars="0"')));
  fs.writeFileSync(file, zip.toBuffer());
  const source = inspectOriginalDocx(file);
  const noPeer = expansionHeadingXml(source, 5, '无同级参考', source.sections[1]);
  assert.match(noPeer, /w:left="0" w:firstLine="0" w:firstLineChars="0"/);
  const linked = new AdmZip(zip.toBuffer());
  linked.updateFile('word/numbering.xml', Buffer.from(
    '<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"/><w:lvl w:ilvl="3"><w:pStyle w:val="Heading4"/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="7"/></w:num></w:numbering>'));
  const peer = { ...source.sections[0], headingXml:source.sections[0].headingXml.replace('</w:pPr>', '<w:numPr><w:numId w:val="7"/></w:numPr></w:pPr>') };
  const numbered = expansionHeadingXml({ ...source, zip:linked, sections:[peer] }, 4, '自动编号标题', peer);
  assert.match(numbered, /w:ilvl w:val="3".*w:numId w:val="7"/);
  assert.match(numbered, /w:firstLineChars="0"/);
  for (const style of ['<w:ind w:left="1080" w:leftChars="450" w:hanging="360"/>', '']) {
    const inherited = { ...peer, headingXml:peer.headingXml.replace(/<w:ind\b[^>]*\/>/, style + '<w:tabs><w:tab w:val="num" w:pos="1080"/></w:tabs><w:jc w:val="center"/>') };
    const heading = expansionHeadingXml({ ...source, zip:linked, sections:[inherited] }, 4, '  新增四级标题', inherited);
    assert.match(heading, /w:ilvl w:val="3".*w:numId w:val="7"/);
    assert.match(heading, /w:left="0".*w:firstLineChars="0".*w:leftChars="0".*w:jc w:val="left"/);
    assert.doesNotMatch(heading, /w:hanging|w:tabs|1080|  新增四级标题/);
  }
  const imageDir = require('../electron/utils/paths.cjs').getKnowledgeImageLibraryDir({getPath:()=>root});
  fs.mkdirSync(imageDir,{recursive:true});
  fs.writeFileSync(path.join(imageDir,'图库.png'),png);
  const reference = '![图库引用](yibiao-asset://knowledge-images/'+encodeURIComponent('图库.png')+')';
  const outline = source.sections.map(({id,title}) => ({id,title,content:''}));
  outline.push({ id:'expansion-new-'+randomUUID(), expansionLevel:4, title:'自动子标题', description:'内部提示词', content:'新增正文\n\n| 新增表头 | 名称 |\n| --- | --- |\n| 数据 | 结果 |' });
  for (const mode of ['original-template','custom-template','word-optimization','basic']) {
    const result = await service.exportWord({ outline, templateId:'test', workflowKind:'existing-plan-expansion', documentScope:'bid',
      originalTemplatePath:file, originalSourceMarker:source.marker, exportMode:mode, preserveOriginalFormat:mode==='original-template' });
    assert(result.success);
    const out = new AdmZip(target);
    const xml = out.readAsText('word/document.xml');
    const heading = xml.match(/<w:p>[\s\S]*?<\/w:p>/g).find(p=>p.includes('自动子标题'));
    const count = regex => xml.match(regex)?.length || 0;
    console.log(mode, { drawings:count(/<w:drawing>/g), tables:count(/<w:tbl>/g), indent:heading.match(/<w:ind\b[^>]*>/)?.[0] });
    if (mode==='original-template') {
      assert.match(xml, /表 2 自动子标题明细表/, '自动补充的表题跳过手写表 1，刷新域后也不重号');
      assert.match(heading, /w:firstLineChars="0"/);
      assert.match(heading, /w:pStyle w:val="Heading4"/);
      assert.match(heading, /w:leftChars="0"/);
      const tables = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g);
      assert.doesNotMatch(tables[1], /<w:gridCol w:w="100"/, '新增表格不把自动列宽的占位值作为固定宽度');
    }
    if (mode === 'basic') {
      const $ = require('cheerio').load(xml, {xmlMode:true});
      const body = $('w\\:body');
      const para = text => body.find('w\\:p').filter((_, p) => $(p).find('w\\:t').text().includes(text)).first();
      const props = text => para(text).children('w\\:pPr').toString();
      assert.match(props('原稿前文'), /w:firstLine="480"/);
      assert.equal(props('原稿前文'), props('新增正文'));
      assert.equal(props('原稿合并表头'), props('新增表头'));
      assert.equal(props('第二项'), props('结果'));
      for (const name of ['设计示意', '工作清单']) {
        assert.match(props(name), /w:jc w:val="center"/);
        assert.doesNotMatch(props(name), /w:firstLine="480"/);
        assert.equal(para(name).find('w\\:rFonts').first().attr('w:eastAsia'), '黑体');
        assert.equal(para(name).find('w\\:sz').first().attr('w:val'), '21');
      }
      assert.match(para('设计示意').prev().toString(), /w:keepNext.*w:jc w:val="center".*w:drawing/);
      assert.match(props('工作清单'), /w:keepNext/);
      assert.equal(body.children('w\\:tbl').find('w\\:tblHeader').length, 2);
    }
    assert.equal(count(/<w:drawing>/g),2);
    assert.equal(count(/<wp:extent cx="952500" cy="381000"/g), 2);
    assert.equal(count(/<w:tbl>/g), 2);

    assert.match(xml, /w:gridSpan w:val="2"/);
    assert.match(xml, /w:vMerge w:val="restart"/);
    assert.match(xml, /w:vMerge w:val="continue"/);
    assert.equal(count(/>新增表头<\/w:t>/g), 1);
    assert.doesNotMatch(xml, /原有表格|内部提示词/);
    for (const text of ['设计示意','工作清单','原稿合并表头','第二项','新增正文']) assert.equal(xml.split(text).length,2,text);
    assert(xml.indexOf('原稿前文') < xml.indexOf('<w:drawing>') && xml.indexOf('<w:drawing>') < xml.indexOf('<w:tbl>') && xml.indexOf('<w:tbl>') < xml.indexOf('原稿尾段'));
    const rels = out.readAsText('word/_rels/document.xml.rels');
    for (const [,id] of xml.matchAll(/r:embed="([^"]+)"/g)) {
      const rel = rels.match(/<Relationship\b[^>]+>/g).find(r=>r.includes('Id="'+id+'"'));
      assert(out.readFile('word/'+rel.match(/Target="([^"]+)"/)[1]));
    }
    const revised=structuredClone(outline);
    Object.assign(revised[1],{summarySourceWords:8,content:'新概述\n\n'+reference});
    const saved = await service.exportWord({outline:revised,templateId:'test',workflowKind:'existing-plan-expansion', documentScope:'bid',
      originalTemplatePath:file,originalSourceMarker:source.marker,exportMode:mode,preserveOriginalFormat:mode==='original-template'});
    assert(saved.success);
    const changed=new AdmZip(target).readAsText('word/document.xml');
    assert.doesNotMatch(changed,/原稿前文|原稿尾段/);
    assert.match(changed,/新概述/);
    assert.match(changed,/设计示意/);
    assert.equal(changed.match(/<w:drawing>/g)?.length,3,mode+' 应保留原图并插入知识库图片');
    assert.equal(changed.match(/<w:tbl>/g)?.length,2);
    // 旧版局部概述继续保留原图表，新确认的整节概述只保留新内容与下级。
    Object.assign(revised[1],{summaryOnly:true,content:'新概述正文'});
    const clean=await service.exportWord({outline:revised,templateId:'test',workflowKind:'existing-plan-expansion',documentScope:'bid',
      originalTemplatePath:file,originalSourceMarker:source.marker,exportMode:mode,preserveOriginalFormat:mode==='original-template'});
    assert(clean.success);
    const summaryXml=new AdmZip(target).readAsText('word/document.xml');
    assert.doesNotMatch(summaryXml,/原稿前文|原稿尾段|设计示意|工作清单|原稿合并表头|<w:drawing\b/);
    assert.match(summaryXml,/新概述正文/);
    assert.match(summaryXml,/自动子标题/);
    assert.match(summaryXml,/新增表头/);
    assert.equal(summaryXml.match(/<w:tbl>/g)?.length,1);
  }

  // 原稿手写号不参与 Word 的 SEQ 计数，刷新域不能让明确的“表 53”重回 1。
  const manualFile = path.join(root, '手写题注.docx');
  const manualZip = new AdmZip(zip.toBuffer());
  manualZip.updateFile('word/document.xml', Buffer.from(manualZip.readAsText('word/document.xml')
    .replace('表 1 工作清单','表 52 工作清单')));
  fs.writeFileSync(manualFile, manualZip.toBuffer());
  const manual = inspectOriginalDocx(manualFile);
  const manualAdded = {...outline.at(-1), content:'表 53 所示为新增任务。\n\n表 53 任务管理\n\n| 模块 | 功能 |\n| --- | --- |\n| 调度 | 分发任务 |'};
  const preserved = await service.exportWord({
    outline:[...manual.sections.map(({id,title})=>({id,title,content:''})),manualAdded],
    workflowKind:'existing-plan-expansion', documentScope:'bid', originalTemplatePath:manualFile,
    originalSourceMarker:manual.marker, exportMode:'original-template', preserveOriginalFormat:true,
  });
  assert(preserved.success);
  const preservedXml = new AdmZip(target).readAsText('word/document.xml');
  assert.match(preservedXml, /表 52 工作清单/);
  assert.match(preservedXml, /表 53 所示为新增任务。/);
  assert.match(preservedXml, /表 53 任务管理/,'手写题注原稿中新增明确编号应保留，不能改成从 1 开始的序列域');
  assert.doesNotMatch(preservedXml, /SEQ 表/);

  // 模拟原稿中无可见序号的 SEQ 域和编号列表，混排新增的手写图题、表题及普通说明。
  const packet = new AdmZip(zip.toBuffer());
  const xml = packet.readAsText('word/document.xml')
    .replace('原稿前文','　　原稿前文')
    .replace('</w:drawing></w:r></w:p><w:p>', '</w:drawing></w:r><w:r><w:br/></w:r>')
    .replace(/<w:r><w:t[^>]*>图 1 设计示意<\/w:t><\/w:r>/,
      '<w:r><w:t>图 </w:t></w:r><w:fldSimple w:instr="SEQ Figure \\* ARABIC"/><w:r><w:t> 设计示意</w:t></w:r>')
    .replace(/<w:r><w:t[^>]*>表 1 工作清单<\/w:t><\/w:r>/,
      '<w:pPr><w:numPr><w:numId w:val="8"/></w:numPr></w:pPr><w:r><w:t>工作清单</w:t></w:r>');
  assert.match(xml, /<\/w:drawing>.*?<w:br\/>.*?SEQ Figure/);
  packet.updateFile('word/document.xml', Buffer.from(xml,'utf8'));
  packet.updateFile('word/numbering.xml',Buffer.from('<w:numbering><w:abstractNum w:abstractNumId="8"><w:lvl w:ilvl="0"><w:lvlText w:val="表 %1"/></w:lvl></w:abstractNum><w:num w:numId="8"><w:abstractNumId w:val="8"/></w:num></w:numbering>','utf8'));
  const autoFile = path.join(root,'自动题注.docx');
  fs.writeFileSync(autoFile, packet.toBuffer());
  const auto = inspectOriginalDocx(autoFile);
  const added = { ...outline.at(-1), content:[
    '新增正文', reference, '*图：新增配图*', '表：新增清单', outline.at(-1).content.split('\n\n')[1], reference,
    '图 1 展示了接收与分发的完整过程。'
  ].join('\n\n') };
  const result = await service.exportWord({
    outline:[...auto.sections.map(({id,title}) => ({id,title,content:''})), added],
    workflowKind:'existing-plan-expansion', documentScope:'bid', originalTemplatePath:autoFile,
    originalSourceMarker:auto.marker, exportMode:'basic',
  });
  assert(result.success);
  const $ = require('cheerio').load(new AdmZip(target).readAsText('word/document.xml'), {xmlMode:true});
  const rows = $('w\\:body').children('w\\:p');
  const labels = rows.filter((_, p) => $(p).find('w\\:fldSimple').length).toArray().map(p=>$(p).find('w\\:t').text());
  assert.deepEqual(labels, ['图 1 设计示意','表 1 工作清单','图 2 新增配图','表 2 新增清单']);
  const prose = rows.filter((_, p)=>$(p).find('w\\:t').text().startsWith('图 2 展示了'));
  assert.match(prose.toString(), /w:firstLine="480"/);
  assert.doesNotMatch(rows.text(), /　　原稿前文/);
  assert.equal($('w\\:drawing').length, 4);
  // 原稿和新增章都有旧图号 147。此处还覆盖域缓存、分段数字、先引用后插图与编号互换。
  const refs = new AdmZip(zip.toBuffer());
  refs.updateFile('word/document.xml', Buffer.from(refs.readAsText('word/document.xml')
    .replace('原稿前文', '原稿前文如图 </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>14</w:t></w:r><w:r><w:t>7 所示，对照表２－１。')
    .replace('图 1 设计示意', '图 147 设计示意')
    .replace('表 1 工作清单', '表2.1 工作清单')
    .replace('第一项', '第一项见图147、表 2-1')
    .replace(/<w:r><w:t[^>]*>图 147/, '<w:bookmarkStart w:id="9" w:name="_Ref9"/><w:r><w:t>图 147')
    .replace('设计示意</w:t></w:r>', '设计示意</w:t></w:r><w:bookmarkEnd w:id="9"/>')
    .replace('原稿尾段', '原稿尾段见</w:t></w:r><w:fldSimple w:instr=" REF _Ref9 \\h "><w:r><w:t>图 99</w:t></w:r></w:fldSimple>' +
      '<w:r><w:t>和图</w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF _Ref9 </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>98</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>。')));
  const mixedFile = path.join(root,'混合引用.docx');
  const input = refs.toBuffer();
  fs.writeFileSync(mixedFile,input);
  const mixed = inspectOriginalDocx(mixedFile);
  const appended = { ...added, content:[
    '新增前文如图 **147** 与表9，复核原稿表2-1。', reference, '图 147 新增配图',
    '表 9 新增清单', outline.at(-1).content.split('\n\n')[1],
    '列表147、报表9、完成率为 90%，无法确认的见图888。'
  ].join('\n\n') };
  const mixedOutline = [...mixed.sections.map(({id,title})=>({id,title,content:''})), appended];
  const snapshot = structuredClone(mixedOutline);
  const mixedResult = await service.exportWord({outline:mixedOutline, workflowKind:'existing-plan-expansion',
    documentScope:'bid',originalTemplatePath:mixedFile,originalSourceMarker:mixed.marker,exportMode:'basic'});
  assert(mixedResult.success);
  const read = require('cheerio').load(new AdmZip(target).readAsText('word/document.xml'), {xmlMode:true});
  const paragraphs = read('w\\:p').toArray().map(p=>read(p).find('w\\:t').text());
  for (const expected of ['原稿前文如图 1 所示，对照表1。','第一项见图1、表 1','原稿尾段见图 1和图1。',
    '新增前文如图 2 与表2，复核原稿表1。','列表147、报表9、完成率为 90%，无法确认的见图888。',
    '图 1 设计示意','表 1 工作清单','图 2 新增配图','表 2 新增清单']) {
    assert(paragraphs.includes(expected), expected + ' ' + JSON.stringify(paragraphs));
  }
  assert.match(mixedResult.warnings.join(''), /图 888/);
  assert.deepEqual(mixedOutline,snapshot);
  assert.deepEqual(fs.readFileSync(mixedFile),input);
  // 原稿第一张表的整节被重写。第二张表的旧编号仍应按原始列表从 41 计数。
  const listFile = path.join(root,'列表与重复编号.docx');
  const listCaption = text => new Paragraph({ text, numbering:{reference:'表题',level:0} });
  const table = text => new Table({rows:[new TableRow({children:[cell(text)]})]});
  const heading = text => new Paragraph({text,heading:HeadingLevel.HEADING_1});
  fs.writeFileSync(listFile, await Packer.toBuffer(new Document({
    numbering:{config:[{reference:'表题', levels:[{level:0,format:'decimal',text:'表 %1',start:41}]}]},
    sections:[{children:[heading('替换节'),listCaption('旧清单'),table('旧项'),
      heading('保留节'),new Paragraph('详见表42，另见表41。'),listCaption('保留清单'),table('保留项'),
      new Paragraph('两表原编号重复，参见表75。'),new Paragraph('表75 甲'),table('甲项'),new Paragraph('表75 乙'),table('乙项')]}],
  })));
  const lists = inspectOriginalDocx(listFile);
  const listResult = await service.exportWord({workflowKind:'existing-plan-expansion', documentScope:'bid',
    originalTemplatePath:listFile,originalSourceMarker:lists.marker,exportMode:'basic',
    outline:[...lists.sections.map(({id,title}, i)=>({id,title,content:i?'':'概述内容。',summaryOnly:i===0})),
      // 新增表和已删除的原表同号。只有新增章的本地引用可以指向它，原稿旧引用须提示失效。
      {...added,content:['如图 2、1 所示，详见表42。',reference,'图 2 前图',reference,'图 1 后图',
        '新增事项见表41。','表41 新增事项','| 新增列 A | 新增列 B |\n|---|---|\n| 内容 | 资料 |'].join('\n\n')}]});
  assert(listResult.success);
  const ordered = require('cheerio').load(new AdmZip(target).readAsText('word/document.xml'),{xmlMode:true});
  const values = ordered('w\\:p').toArray().map(p=>ordered(p).find('w\\:t').text());
  for (const expected of ['详见表1，另见表41。','表 1 保留清单','两表原编号重复，参见表75。','表 2 甲',
    '表 3 乙','如图 1、2 所示，详见表1。','图 1 前图','图 2 后图','新增事项见表4。','表 4 新增事项']) {
    assert(values.includes(expected), expected + ' ' + JSON.stringify(values));
  }
  assert.match(listResult.warnings.join(''),/表 41.*表 75/);
  // 同号数量与图表引用混排。对照最终 XML，不能仅看警告计数。
  const quantityFile = path.join(root,'交付数字与并列引用.docx');
  const quantities = [
    '本期须提交施工图7张、设备清单表5份。',
    '原始施工图7,000张，清单表5,000份。核对表5名称。',
    '另附效果图 ８ 幅，统计表 6 套，见图7和8。',
    '见图7，8人负责验收，另见表5及6个验收指标。',
    '详见图7，8%为预留量。见表5，6月复查。',
    '见图7，8:30开始测试。','见图7，8GB内存。','图7，8号楼为新建设施。',
    '见表5，6、7号设备均需改造。','参考图7时，参照图8本身。','见图7，8，9。',
    '参见图7和8，核对表5及6。', '详见图7、8及9。', '见图7与8对照。',
    '参见图7，8和9。', '对照图7、图8、图9。', '参见图7～9及表5至6。',
  ];
  const inputDoc = await Packer.toBuffer(new Document({sections:[{children:[
    heading('原有章节'), ...quantities.map(line=>new Paragraph(line)),
    new Paragraph({children:[new TextRun('施工图'),new TextRun('7'),new TextRun('张，见图7和'),new TextRun({text:'8',bold:true}),new TextRun('。')]}),
    ...[7,8,9].flatMap(i=>[new Paragraph({children:[picture()]}),new Paragraph('图 '+i+' 设计'+i)]),
    ...[5,6].flatMap(i=>[new Paragraph('表 '+i+' 验收'+i),table('表内见图7及8，交付施工图7张。')]),
  ]}]}));
  fs.writeFileSync(quantityFile,inputDoc);
  const original = inspectOriginalDocx(quantityFile);
  const quantityResult = await service.exportWord({workflowKind:'existing-plan-expansion',documentScope:'bid',
    originalTemplatePath:quantityFile,originalSourceMarker:original.marker,exportMode:'basic',
    outline:[...original.sections.map(({id,title})=>({id,title,content:''})),{...added,expansionLevel:2,content:[
      '新增部分详见图11和12。','新增部分详见图11、12。','交付施工图11张和示意图12幅。',
      reference,'图 11 采购',reference,'图 12 交付'].join('\n\n')}]});
  assert(quantityResult.success);
  const view = require('cheerio').load(new AdmZip(target).readAsText('word/document.xml'),{xmlMode:true});
  const outputText = view('w\\:p').toArray().map(p=>view(p).find('w\\:t').text());
  for (const expected of [quantities[0], '原始施工图7,000张，清单表5,000份。核对表1名称。', '另附效果图 ８ 幅，统计表 6 套，见图1和2。',
    '见图1，8人负责验收，另见表1及6个验收指标。','详见图1，8%为预留量。见表1，6月复查。',
    '见图1，8:30开始测试。','见图1，8GB内存。','图1，8号楼为新建设施。',
    '见表1，6、7号设备均需改造。','参考图1时，参照图2本身。','见图1，2，3。',
    '参见图1和2，核对表1及2。','详见图1、2及3。','见图1与2对照。','参见图1，2和3。',
    '对照图1、图2、图3。','参见图1～3及表1至2。','施工图7张，见图1和2。',
    '表内见图1及2，交付施工图7张。','新增部分详见图4和5。','新增部分详见图4、5。',
    '交付施工图11张和示意图12幅。','图 4 采购','图 5 交付','表 2 验收6']) {
    assert(outputText.includes(expected),expected+' '+JSON.stringify(outputText));
  }
  assert.deepEqual(quantityResult.warnings, []);
  assert.deepEqual(fs.readFileSync(quantityFile),inputDoc);
  console.log('通过 交付数量、原稿和新增并列引用、跨样式与表内文字保护');
  console.log('通过 自动列表起始值、整节重写、重复与失效题注、并列引用与图号对调');
  console.log('通过 原稿和新增章同号、混合样式、表格内引用、跨节引用、书签与未知编号保护');
  console.log('通过 原稿和新增章节统一正文、图表和题注，保留普通说明与合并单元格');
}
const root = fs.mkdtempSync(path.join(os.tmpdir(),'扩写图表-'));
verify(root).finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(error=>{console.error(error);process.exitCode=1;});
