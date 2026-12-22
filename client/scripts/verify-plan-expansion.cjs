const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, Header, Footer, HeadingLevel, ImageRun } = require('docx');
const { inspectOriginalDocx, prepareExpansion, buildPreservedDocx, validateAdditions, saveExpansionChapter } = require('../electron/services/planExpansion.cjs');
const { runPlanExpansionTask } = require('../electron/services/planExpansionTask.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '方案原格式扩写-'));
  try {
    const file = path.join(root, '中文 原稿.docx');
    const {augmentExpansion,confirmedFacts,normalizeExpansionOptions,tableMarkdown}=require('../electron/services/planExpansionOptions.cjs');
    assert.deepEqual(confirmedFacts([{id:'unknown',content:'运维期：【待填写】'},{id:'known',content:'技术方法：容器部署\n工期：未提供'}]).map(item=>item.content),['技术方法：容器部署'],'未知事实可忽略，不阻止扩写');
    assert.equal(normalizeExpansionOptions({contentConcurrency:20}).contentConcurrency,20);
    assert(tableMarkdown([{headers:['步骤','验收'],rows:[['部署','检查']]}],'moderate').includes('| 部署 | 检查 |'));
    assert.equal(tableMarkdown([{headers:['步骤'],rows:[['部署']]}],'none'),'');
    assert.equal(tableMarkdown([{headers:['步骤']}],'light'),'| 步骤 |\n| --- |');
    assert.equal(tableMarkdown({headers:['项目'],rows:[['部署','通过'],['回退']]},'heavy'),
      '| 项目 |  |\n| --- | --- |\n| 部署 | 通过 |\n| 回退 |  |');
    assert.equal(tableMarkdown([{rows:[{名称:'检查',数量:0}]}],'moderate'),'| 名称 | 数量 |\n| --- | --- |\n| 检查 | 0 |');
    const warnings = [];
    assert.equal(tableMarkdown([null,{headers:['阶段'],rows:[['测试']]}],'moderate',message=>warnings.push(message)),
      '| 阶段 |\n| --- |\n| 测试 |');
    assert.equal(warnings.length,1);

    const { createAiService } = require('../electron/services/aiService.cjs');
    const profile = { provider: 'custom', base_url: 'https://plan-expansion.example.invalid/v1', api_key: 'fixture', model_name: 'fixture', api_protocol: 'chat' };
    const configStore = { load: () => ({ ...profile, image_model:{status:'available',api_key:'fixture',model_name:'fixture',base_url:profile.base_url,provider:'custom'}, text_model_provider: 'custom', text_model_profiles: { custom: profile }, skill_settings: { skills: { 'technical-diagram': { enabled: true } } } }) };
    const app = { getPath: () => root };
    const originalFetch = global.fetch;
    const requests = [];
    global.fetch = async (url, options) => {
      assert.equal(String(url), profile.base_url + '/chat/completions');
      const body = JSON.parse(options.body);
      requests.push(body);
      if (body.response_format?.type === 'json_object' && !body.messages.some(message => /json/i.test(message.content))) {
        return new Response("data: {\"error\":{\"code\":\"invalid_parameter_error\",\"message\":\"messages must contain the word json to use json_object\"}}", { status: 400, headers: { 'content-type': 'text/event-stream' } });
      }
      return Response.json({ choices: [{ message: { content: '{"needed":false}' }, finish_reason: 'stop' }] });
    };
    try {
      const originalContent = '按阶段部署并验收。';
      const result = await augmentExpansion({
        app, configStore, aiService: createAiService({ app, configStore }),
        item: { title: '实施方案' }, content: originalContent, index: 0, stopped: () => false,
        options: { useMermaidImages: true, useTechnicalDiagrams: true, useAiImages: true, maxAiImages: 1 },
      });
      assert.deepEqual(result, { content: originalContent, conflicts: [] });
      assert.equal(requests.length, 3);
      assert(requests.every(body => body.response_format?.type === 'json_object'));
    } finally {
      global.fetch = originalFetch;
    }

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=', 'base64');
    const doc = new Document({ sections: [{ properties: { page: { margin: { top: 1400, left: 1700 } } }, headers: { default: new Header({ children: [new Paragraph('原有页眉')] }) }, footers: { default: new Footer({ children: [new Paragraph('原有页脚')] }) }, children: [
      new Paragraph({ text: '实施方案', heading: HeadingLevel.HEADING_1 }),
      new Paragraph({ children: [new TextRun({ text: '原有加粗', bold: true, font: '仿宋', size: 28 }), new TextRun({ text: '与斜体', italics: true, color: '445566' })], spacing: { line: 360, after: 100 } }),
      new Paragraph({ text: '原有编号内容', bullet: { level: 0 } }),
      new Table({ rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph('原有表格单元格')] })] })] }),
      new Paragraph({ children: [new ImageRun({ type: 'png', data: png, transformation: { width: 20, height: 20 } })] }),
      new Paragraph({ text: '验收方案', heading: HeadingLevel.HEADING_2 }),
      new Paragraph('原有验收说明。'),
    ] }] });
    fs.writeFileSync(file, await Packer.toBuffer(doc));
    const original = fs.readFileSync(file);
    const source = inspectOriginalDocx(file);
    assert.equal(source.sections.length, 2);
    let state = { workflowKind: 'existing-plan-expansion', projectName: '方案扩写验证', originalPlanFile: { sourcePath: file, fileName: '原稿.docx', sourceExt: '.docx' }, contentGenerationSections: {} };
    const store = { loadTechnicalPlan: () => structuredClone(state), updateTechnicalPlan: update => { Object.assign(state, structuredClone(update)); return structuredClone(state); } };
    prepareExpansion(store);
    assert.deepEqual(buildPreservedDocx(file,state.outlineData),original,'尚未扩写时可导出原稿，文件内容完整保留');
    assert.deepEqual(await require('../electron/services/planExpansionRichExport.cjs').buildRichPreservedDocx(file,state.outlineData),original,'富内容导出入口也允许尚未扩写的原稿');

    const {readPlanExpansionPreview}=require('../electron/services/planExpansionPreview.cjs');
    const preview=readPlanExpansionPreview(state,source.sections[0].id);
    assert.deepEqual(preview.sections.map(section=>section.level),[1,2],'保留原稿标题级别');
    assert(preview.blocks.some(block=>block.type==='table'&&block.rows[0].cells[0].blocks.some(part=>part.parts?.some(run=>run.text==='原有表格单元格'))),'表格单元格内容可预览');
    assert(preview.blocks.some(block=>block.type==='paragraph'&&block.parts.some(part=>part.type==='image'&&part.src.startsWith('data:image/png;base64,'))),'图片读取自原稿ZIP');
    assert.throws(()=>readPlanExpansionPreview(state,'unknown'),/未找到/);
    const styledOutline=structuredClone(state.outlineData);
    styledOutline.outline[0].content='新增正文样式验证。\n\n| 项目 | 内容 |\n| --- | --- |\n| A | B |';
    const styledZip=new AdmZip(await require('../electron/services/planExpansionRichExport.cjs').buildRichPreservedDocx(file,styledOutline));
    const styledXml=styledZip.readAsText('word/document.xml');
    assert.match(styledXml, /SEQ 表 [^>]+>[\s\S]*?明细表[\s\S]*?<w:tbl>/, '新增表格上方自动补题注');
    const styledParagraph=styledXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml=>xml.includes('新增正文样式验证'));
    assert(styledParagraph.includes(source.sections[0].pPr),'含表格的扩写正文继承所选章节段距与缩进');
    assert.match(styledParagraph, /w:sz w:val="28"/,'含表格的扩写正文继承原稿字号');
    assert.match(styledParagraph,/仿宋/,'含表格的扩写正文继承原稿字体');
    // 用实际 DOCX 导出路径验证表格属性与单元格直接格式。
    const tableFile = path.join(root, '自定义表格.docx');
    const tableZip = new AdmZip(original);
    const sampleRow = (header) => '<w:tr><w:trPr>' + (header ? '<w:tblHeader/>' : '') + '</w:trPr>' +
      ['甲','乙'].map(value => '<w:tc><w:tcPr><w:shd w:fill="' + (header ? '123456' : 'EEEEEE') +
        '"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr>' +
        '<w:r><w:rPr><w:rFonts w:eastAsia="楷体"/><w:sz w:val="' + (header ? 26 : 20) +
        '"/></w:rPr><w:t>原表' + value + '</w:t></w:r></w:p></w:tc>').join('') + '</w:tr>';
    const sampleTable = '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblBorders><w:top w:val="double" w:sz="8" w:color="456789"/></w:tblBorders></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="2500"/><w:gridCol w:w="6000"/></w:tblGrid>' + sampleRow(true) + sampleRow(false) + '</w:tbl>';
    tableZip.updateFile('word/document.xml',Buffer.from(tableZip.readAsText('word/document.xml').replace(/<w:tbl>[\s\S]*?<\/w:tbl>/,sampleTable)));
    fs.writeFileSync(tableFile,tableZip.toBuffer());
    const tableSourceDoc = inspectOriginalDocx(tableFile);
    const tableOutline = { project_overview:tableSourceDoc.marker, outline:tableSourceDoc.sections.map((section,i)=>({
      ...section,content:i ? '| 一 | 二 | 三 |\n|---|---|---|\n| A | B | C |' : '| 项目 | 标准 |\n|---|---|\n| 校验 | 达标 |'
    }))};
    const resultZip = new AdmZip(await require('../electron/services/planExpansionRichExport.cjs').buildRichPreservedDocx(tableFile,tableOutline));
    const resultXml = resultZip.readAsText('word/document.xml');
    assert(resultXml.includes(sampleTable),'原表 XML 保持不变');
    const read = require('cheerio').load(resultXml,{xmlMode:true});
    const tables = read('w\\:body').children('w\\:tbl');
    assert.equal(tables.length,3);
    for (const i of [1,2]) {
      const table = tables.eq(i);
      assert.equal(table.find('w\\:tblStyle').attr('w:val'),'TableGrid');
      assert.equal(table.find('w\\:tblBorders w\\:top').attr('w:color'),'456789');
      assert.equal(table.find('w\\:tr').first().find('w\\:shd').attr('w:fill'),'123456');
      assert.equal(table.find('w\\:tr').last().find('w\\:shd').attr('w:fill'),'EEEEEE');
      assert.equal(table.find('w\\:rFonts').attr('w:eastAsia'),'楷体');
      assert.equal(table.find('w\\:sz').first().attr('w:val'),'26');
      assert.equal(table.find('w\\:sz').last().attr('w:val'),'20');
      assert.equal(table.find('w\\:jc').attr('w:val'),'center');
      assert.equal(table.find('w\\:gridCol').length,i+1);
      assert.equal(table.find('w\\:t').text(),i===1?'项目标准校验达标':'一二三ABC');
    }
    assert.equal(tables.eq(1).find('w\\:tcW').first().attr('w:w'),'2500');
    assert.equal(tables.eq(1).find('w\\:gridCol').last().attr('w:w'),'6000');
    const localTable = sampleTable.replaceAll('123456','ABCD00');
    const multiXml = tableSourceDoc.xml.replace('<w:sectPr',localTable + '<w:sectPr');
    const multiSource = {...tableSourceDoc, xml:multiXml};
    const formatLocal = require('../electron/services/planExpansionFormatting.cjs').createExpansionFormatter(multiSource);
    const newTable = '<w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>';
    assert.match(formatLocal(newTable,tableSourceDoc.sections[0],'第一节'),/123456/);
    assert.match(formatLocal(newTable,{...tableSourceDoc.sections[1],insertion:multiXml.indexOf('<w:sectPr')},'第二节'),/ABCD00/);
    const imageOutline=structuredClone(state.outlineData);
    imageOutline.outline[0].content=`![流程图](data:image/png;base64,${png.toString('base64')})\n\n*图：业务流程图*\n\n图后说明。`;
    const imageZip=new AdmZip(await require('../electron/services/planExpansionRichExport.cjs').buildRichPreservedDocx(file,imageOutline));
    const imageXml=imageZip.readAsText('word/document.xml');
    assert.equal(imageXml.split('业务流程图').length,2);
    assert.match(imageXml,/SEQ 图 [^>]+>[\s\S]*?业务流程图[\s\S]*?图后说明/);
    assert.doesNotMatch(imageXml,/图：业务流程图/);

    const emptyFile=path.join(root,'空章节样式.docx');
    fs.writeFileSync(emptyFile,await Packer.toBuffer(new Document({sections:[{children:[new Paragraph({text:'有正文',heading:HeadingLevel.HEADING_1}),new Paragraph({children:[new TextRun({text:'统一正文格式',font:'楷体',size:32})],spacing:{line:400}}),new Paragraph({text:'空章节',heading:HeadingLevel.HEADING_1})]}]})));
    const emptySource=inspectOriginalDocx(emptyFile);
    assert.deepEqual([emptySource.sections[1].pPr,emptySource.sections[1].rPr],[emptySource.sections[0].pPr,emptySource.sections[0].rPr],'没有正文时继承文档中的正文样式');
    const captionZip=new AdmZip(original);
    const captionXml='<w:p><w:pPr><w:jc w:val="center"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="99"/></w:numPr></w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="黑体"/><w:sz w:val="22"/></w:rPr><w:t>原稿图示</w:t></w:r></w:p>';
    captionZip.updateFile('word/document.xml',Buffer.from(captionZip.readAsText('word/document.xml').replace(/<w:sectPr\b/,captionXml+'<w:sectPr'),'utf8'));
    captionZip.updateFile('word/numbering.xml',Buffer.from(captionZip.readAsText('word/numbering.xml').replace('</w:numbering>','<w:abstractNum w:abstractNumId="99"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="图 %1"/></w:lvl></w:abstractNum><w:num w:numId="99"><w:abstractNumId w:val="99"/></w:num></w:numbering>'),'utf8'));
    const formatter=require('../electron/services/planExpansionFormatting.cjs').createExpansionFormatter({...source,zip:captionZip,xml:captionZip.readAsText('word/document.xml')});
    const formattedImage=formatter('<w:p><w:r><w:drawing/></w:r></w:p>',source.sections[0],'实施方案');
    assert.match(formattedImage,/w:numId w:val="99"/,'新增图题注接入原稿编号列表');
    assert.match(formattedImage,/w:sz w:val="22"/,'新增图题注继承原稿字号');
    assert.match(formattedImage,/实施方案示意图/,'新增题注包含章节语义');

    const formattedPair=formatter(
      '<w:p><w:r><w:drawing><wp:docPr descr="验证流程图"/></w:drawing></w:r></w:p>'+
      '<w:p><w:r><w:t>图：</w:t></w:r><w:r><w:t>智能演示验证环境业务流程图</w:t></w:r></w:p>'+
      '<w:p><w:r><w:t>表：输入&amp;输出</w:t></w:r></w:p><w:tbl/><w:tbl/>',
      source.sections[0],'概述');
    assert.equal(formattedPair.split('智能演示验证环境业务流程图').length,2,'实际图题仅出现一次');
    assert.doesNotMatch(formattedPair,/概述示意图|图：|表：|amp;amp/);
    assert.match(formattedPair,/输入&amp;输出<\/w:t><\/w:r><\/w:p><w:tbl/);
    assert.equal(formattedPair.match(/SEQ 表/g).length,2);
    assert.match(formattedPair,/>2<\/w:t>.*概述明细表/);
    const tableSource=captionZip.readAsText('word/document.xml').replace('<w:sectPr',
      '<w:p><w:pPr><w:pStyle w:val="TableCaption"/></w:pPr><w:fldSimple w:instr="SEQ Table \\* ARABIC"/></w:p><w:sectPr');
    const tableFormatter=require('../electron/services/planExpansionFormatting.cjs').createExpansionFormatter({...source,zip:captionZip,xml:tableSource});
    assert.match(tableFormatter('<w:tbl/>',source.sections[0],'清单'),/TableCaption.*SEQ Table.*清单明细表/,'单独沿用表题样式及序列');

    const numberedFile=path.join(root,'带自动编号.docx'), numberedZip=new AdmZip(original);
    let numberedXml=numberedZip.readAsText('word/document.xml');
    numberedXml=numberedXml.replace('<w:pStyle w:val="Heading1"/>','<w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="42"/></w:numPr>').replace('<w:pStyle w:val="Heading2"/>','<w:pStyle w:val="Heading2"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="42"/></w:numPr>');
    numberedZip.updateFile('word/document.xml',Buffer.from(numberedXml,'utf8'));
    numberedZip.updateFile('word/numbering.xml',Buffer.from('<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="42"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="第%1章"/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%2、"/></w:lvl></w:abstractNum><w:num w:numId="42"><w:abstractNumId w:val="42"/></w:num></w:numbering>','utf8'));
    fs.writeFileSync(numberedFile,numberedZip.toBuffer());
    const numberedSource=inspectOriginalDocx(numberedFile);
    const numberedPreview=readPlanExpansionPreview({originalPlanFile:{sourcePath:numberedFile},outlineData:{project_overview:numberedSource.marker}});
    assert.equal(numberedPreview.sections[0].title,'第一章 实施方案','显示原稿自动章节编号');
    assert.equal(numberedPreview.sections[1].title,'1、 验收方案');
    const linkedState = { originalPlanFile: { sourcePath: numberedFile }, outlineData: {
      project_overview: numberedSource.marker, outline: numberedSource.sections.map(({id,title,description}) => ({id,title,description,content:''})),
    } };
    linkedState.outlineData = saveExpansionChapter(linkedState, {position:'sibling',anchorId:numberedSource.sections[1].id,title:'关联编号章节',prompt:'补充实施说明。'}).outlineData;
    const linkedBuffer = buildPreservedDocx(numberedFile, linkedState.outlineData);
    const linkedZip = new AdmZip(linkedBuffer);
    const linkedParagraph = linkedZip.readAsText('word/document.xml').match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml => xml.includes('关联编号章节'));
    assert.match(linkedParagraph, /<w:ilvl w:val="1"\/><w:numId w:val="42"\/>/, '新增标题接入原稿同一个多级编号列表');
    assert.match(linkedParagraph, /<w:t xml:space="preserve">关联编号章节<\/w:t>/, '自动编号不写入标题文字');
    assert.equal(linkedZip.readAsText('word/numbering.xml'), numberedZip.readAsText('word/numbering.xml'), '原编号定义保持原样');
    const linkedExport = path.join(root,'关联编号导出.docx');fs.writeFileSync(linkedExport,linkedBuffer);
    assert.equal(require('../electron/services/planExpansionPreview.cjs').headingLabels(inspectOriginalDocx(linkedExport)).at(-1).title,'2、 关联编号章节','新增标题通过同一编号计数器接续为第二项');
    const richOutline=structuredClone(linkedState.outlineData);richOutline.outline.at(-1).content='| 步骤 | 检查 |\n| --- | --- |\n| 部署 | 核对状态 |';
    const richNumbered=new AdmZip(await require('../electron/services/planExpansionRichExport.cjs').buildRichPreservedDocx(numberedFile,richOutline));
    const richHeading=richNumbered.readAsText('word/document.xml').match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml=>xml.includes('关联编号章节'));
    assert.match(richHeading, /<w:ilvl w:val="1"\/><w:numId w:val="42"\/>/, '含表格的原格式导出同样关联原稿编号');

    const inheritedFile = path.join(root, '样式继承编号.docx'), inheritedZip = new AdmZip(numberedZip.toBuffer());
    inheritedZip.updateFile('word/document.xml', Buffer.from(numberedXml.replace(/<w:numPr>[\s\S]*?<\/w:numPr>/g,''), 'utf8'));
    inheritedZip.updateFile('word/styles.xml', Buffer.from(inheritedZip.readAsText('word/styles.xml').replace(/(<w:style\b[^>]*w:styleId="Heading([12])"[^>]*>)([\s\S]*?)(<\/w:style>)/g, (text, start, digit, body, end) => start + body.replace(/<w:pPr>[\s\S]*?<\/w:pPr>|<w:pPr\/>/g,'') + `<w:pPr><w:numPr><w:ilvl w:val="${Number(digit)-1}"/><w:numId w:val="42"/></w:numPr></w:pPr>` + end), 'utf8'));
    fs.writeFileSync(inheritedFile,inheritedZip.toBuffer());
    const inheritedSource = inspectOriginalDocx(inheritedFile);
    const inheritedState = { originalPlanFile:{sourcePath:inheritedFile}, outlineData:{project_overview:inheritedSource.marker,outline:inheritedSource.sections.map(({id,title,description})=>({id,title,description,content:''}))} };
    inheritedState.outlineData=saveExpansionChapter(inheritedState,{position:'sibling',anchorId:inheritedSource.sections[1].id,title:'样式编号章节',prompt:'补充实施说明。'}).outlineData;
    const inheritedXml=new AdmZip(buildPreservedDocx(inheritedFile,inheritedState.outlineData)).readAsText('word/document.xml');
    assert.match(inheritedXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml=>xml.includes('样式编号章节')), /<w:ilvl w:val="1"\/><w:numId w:val="42"\/>/, '识别标题样式中的自动编号');


    // A third-level style supplies ilvl, while numId comes from its base style.
    const partialFile=path.join(root,'部分编号继承.docx'),partialZip=new AdmZip(inheritedZip.toBuffer());
    const childHeading=(title,properties='')=>`<w:p><w:pPr><w:pStyle w:val="PartialHeading3"/>${properties}</w:pPr><w:r><w:t>${title}</w:t></w:r></w:p>`;
    partialZip.updateFile('word/document.xml',Buffer.from(partialZip.readAsText('word/document.xml').replace(/<w:sectPr\b/,childHeading('实物成果')+childHeading('技术文件')+childHeading('软著和专利')+childHeading('禁用编号','<w:numPr><w:numId w:val="0"/></w:numPr>')+'<w:sectPr'),'utf8'));
    partialZip.updateFile('word/styles.xml',Buffer.from(partialZip.readAsText('word/styles.xml').replace('</w:styles>','<w:style w:type="paragraph" w:styleId="PartialHeading3"><w:basedOn w:val="Heading3Base"/><w:pPr><w:numPr><w:ilvl w:val="2"/></w:numPr><w:outlineLvl w:val="2"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading3Base"><w:basedOn w:val="Heading2"/></w:style></w:styles>'),'utf8'));
    partialZip.updateFile('word/numbering.xml',Buffer.from(partialZip.readAsText('word/numbering.xml').replace('chineseCounting','decimal').replace('</w:abstractNum>','<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2.%3"/></w:lvl></w:abstractNum>'),'utf8'));
    fs.writeFileSync(partialFile,partialZip.toBuffer());
    const partialSource=inspectOriginalDocx(partialFile),{headingLabels}=require('../electron/services/planExpansionPreview.cjs');
    assert.deepEqual(headingLabels(partialSource).slice(-4).map(item=>item.title),['1.1.1 实物成果','1.1.2 技术文件','1.1.3 软著和专利','禁用编号'],'合并分散在多级样式中的编号属性，并尊重显式禁用');
    const restartedZip=new AdmZip(partialZip.toBuffer());
    restartedZip.updateFile('word/numbering.xml',Buffer.from(restartedZip.readAsText('word/numbering.xml').replace('<w:num w:numId="42"><w:abstractNumId w:val="42"/></w:num>','<w:num w:numId="42"><w:abstractNumId w:val="42"/><w:lvlOverride w:ilvl="2"><w:startOverride w:val="4"/></w:lvlOverride></w:num>'),'utf8'));
    assert.equal(headingLabels({...partialSource,zip:restartedZip}).find(item=>item.title.endsWith('实物成果')).title,'1.1.4 实物成果','遵循原稿自定义编号起始值');
    const partialState={originalPlanFile:{sourcePath:partialFile},outlineData:{project_overview:partialSource.marker,outline:partialSource.sections.map(({id,title,description})=>({id,title,description,content:''}))}};
    partialState.outlineData=saveExpansionChapter(partialState,{position:'sibling',anchorId:partialSource.sections.at(-2).id,title:'新增三级章节',prompt:'补充实施说明。'}).outlineData;
    const partialExport=new AdmZip(buildPreservedDocx(partialFile,partialState.outlineData));
    const partialHeading=partialExport.readAsText('word/document.xml').match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml=>xml.includes('新增三级章节'));
    assert.match(partialHeading, /<w:ilvl w:val="2"\/><w:numId w:val="42"\/>/, '新增三级章节与识别结果使用同一继承规则');
    assert.equal(partialExport.readAsText('word/numbering.xml'),partialZip.readAsText('word/numbering.xml'),'导出保留原稿编号定义');

    assert.throws(()=>readPlanExpansionPreview({...state,outlineData:{project_overview:'different'}},source.sections[0].id),/已变化/);
    const outline = structuredClone(state.outlineData);
    outline.outline[0].content = '新增实施细节。'; outline.outline[1].content = '新增验收步骤。';
    const buffer = buildPreservedDocx(file, outline);
    const before = new AdmZip(original), after = new AdmZip(buffer);
    for (const entry of before.getEntries()) if (entry.entryName !== 'word/document.xml') assert.deepEqual(after.readFile(entry.entryName), entry.getData(), entry.entryName + '不变');
    const xml = after.readAsText('word/document.xml');
    assert(xml.includes(source.xml.slice(0, source.sections[0].insertion)));
    const injectedParts = source.sections.map((section, index) => `<w:p>${section.pPr}<w:r>${section.rPr}<w:t xml:space="preserve">${index ? '新增验收步骤。' : '新增实施细节。'}</w:t></w:r></w:p>`);
    assert.equal(injectedParts.reduce((result, part) => result.replace(part, ''), xml), source.xml, '原有document.xml字节只插入、不重写');
    assert(xml.indexOf('新增实施细节。') < xml.indexOf('验收方案'));
    assert.deepEqual(fs.readFileSync(file), original, '原稿不被改写');
    assert.throws(() => buildPreservedDocx(file, { ...outline, outline: outline.outline.toReversed() }), /结构已变化/);
    assert.throws(() => buildPreservedDocx(file, { ...outline, project_overview: 'invalid' }), /不匹配/);
    assert.throws(() => validateAdditions({ operation: 'replace', content: '改写原文' }), /纯文字新增/);
    assert.throws(() => validateAdditions({ paragraphs: ['# 新标题'] }), /纯文字新增/);
    assert.throws(() => validateAdditions({ paragraphs: ['| 表格 |'] }), /纯文字新增/);
    assert.throws(() => inspectOriginalDocx(path.join(root, '原稿.pdf')), /DOCX/);
    state.projectOverview = '解析的项目概述'; state.techRequirements = '技术要求：分阶段验收'; state.globalFacts = [{id:'delivery',title:'交付',content:'30天'}];
    let paused = false, calls = 0, current = {};
    const published = [];
    const updateTask = (partial, snapshot, patch) => {
      current = { ...current, ...partial };
      if (snapshot) published.push({ progress: current.progress, status: current.status, section: patch?.contentSection });
      return current;
    };
    const { runGlobalFactsTask } = require('../electron/services/globalFactsTask.cjs');
    const factsState = {
      workflowKind: 'existing-plan-expansion',
      originalPlanFile: { fileName: '原方案.docx' },
      outlineData: { outline: [{ title: '实施方案', description: '原稿正文在大纲中的副本' }] },
      globalFacts: [{ id: 'old', title: '旧事实', content: '保留至请求成功' }],
    };
    const factsRequests = [];
    await runGlobalFactsTask({
      aiService: { collectJsonResponse: async request => {
        factsRequests.push(request.messages);
        assert.equal(factsState.globalFacts[0].id, 'old');
        return request.normalizer({ groups: [
          { id: 'known', title: '验收要求', content: '- 现场验收。\n- 运维期：【待填写】' },
          { id: 'unknown', title: '人员', content: '人数【待填写】' },
        ] });
      } },
      workspaceStore: {
        loadTechnicalPlan: () => factsState,
        updateTechnicalPlan: patch => Object.assign(factsState, patch),
        readTenderMarkdownForGeneration: () => '按要求现场验收',
        readOriginalPlanMarkdown: () => '计划完成现场验收',
      },
      updateTask: partial => partial,
    });
    assert.equal(factsRequests.length, 1, '方案扩写事实大纲只请求一次');
    assert(!factsRequests[0].some(message => message.content.includes('原稿正文在大纲中的副本')));
    assert.deepEqual(factsState.globalFacts, [{ id: 'known', title: '验收要求', content: '- 现场验收。' }]);
    assert.equal(factsState.globalFactsTask.status, 'success');
    const ai = { collectJsonResponse: async request => { calls++; assert(request.messages[0].content.includes('原有')); assert(request.messages[0].content.includes('分阶段验收')); assert(request.messages[0].content.includes('30天')); assert(request.messages[0].content.includes('900')); assert(request.messages[0].content.includes('补充测试'));  paused = true; return { paragraphs: [`第${calls}次新增实施说明。`], notes: '' }; } };
    await runPlanExpansionTask({ aiService: ai, workspaceStore: store, updateTask, payload: { targetItemIds: source.sections.map(section => section.id), sectionOptions: Object.fromEntries(source.sections.map(section => [section.id, {words:900,direction:'补充测试'}])) }, taskControl: { isPauseRequested: () => paused } });
    assert.equal(state.projectOverview, '解析的项目概述', '扩写方向不覆盖解析概述');
    assert.equal(state.contentGenerationRuntime.sectionOptions[source.sections[0].id].words, 900);
    await assert.rejects(runPlanExpansionTask({aiService:ai,workspaceStore:store,updateTask,payload:{targetItemIds:[source.sections[0].id],sectionOptions:{[source.sections[0].id]:{words:-10,direction:''}}}}),/100–5000/);
    assert.equal(state.contentGenerationTask.status, 'paused'); assert.equal(calls, 1); assert(state.outlineData.outline[0].content.includes('新增'));
    assert(published.some(entry => entry.status === 'running' && entry.progress > 0 && entry.progress < 100 && entry.section?.content?.includes('新增实施说明')), '扩写段落落盘时同时发布中间进度和正文');
    const pausedProgress = state.contentGenerationTask.progress;
    assert(pausedProgress > 0 && pausedProgress < 100);
    paused = false; ai.collectJsonResponse = async () => { calls++; return { paragraphs: ['继续新增验收说明。'] }; };
    await runPlanExpansionTask({ aiService: ai, workspaceStore: store, updateTask, payload: { resume: true }, taskControl: {} });
    assert.equal(calls, 2, '继续时不重做已完成章节'); assert.equal(state.contentGenerationTask.status, 'success');
    assert.equal(state.contentGenerationTask.progress, 100);
    assert(published.every((entry, index) => index === 0 || entry.progress >= published[index - 1].progress), '暂停继续期间进度不倒退');
    const final = buildPreservedDocx(file, state.outlineData); assert(new AdmZip(final).readAsText('word/document.xml').includes('继续新增验收说明。'));
    const beforeRewrite = structuredClone(state);
    const rewriteId = source.sections[0].id;
    const rewrite = { targetItemIds: [rewriteId], rewriteDirection: '强调回退检查', requirement: '原全局方向' };
    const runRewrite = (payload, collectJsonResponse, taskControl = {}) =>
      runPlanExpansionTask({ workspaceStore: store, updateTask, payload, aiService: { collectJsonResponse }, taskControl });
    state.tenderFile = {writing:{id:'v2'}};
    store.readWritingBasis = () => ({title:'第一标段', entries:[
      {title:'交付',text:'交付期限：45日',category:'交付验收',citations:['补遗.md v2'],sources:[{heading:'第一标段'}]},
    ]});
    assert(await runPlanExpansionTask({previousState:structuredClone(state),payload:rewrite,previewOnly:true}));
    await assert.rejects(runRewrite({resume:true}),/写作依据/);
    await assert.rejects(runRewrite(rewrite, async ({messages}) => {
      assert.match(JSON.stringify(messages), /45日/);
      assert.match(JSON.stringify(messages), /补遗.md v2/);
      throw Error('验证扩写引用后停止');
    }), /验证扩写引用后停止/);
    delete store.readWritingBasis;
    state = structuredClone(beforeRewrite);
    await assert.rejects(runRewrite({ ...rewrite, rewriteDirection: ' ' }), /请填写重新扩写方向/);
    await assert.rejects(runRewrite({ ...rewrite, targetItemIds: source.sections.map(item => item.id) }), /只能选择一个小节/);
    await assert.rejects(runRewrite(rewrite, async () => { throw Error('模拟生成失败'); }), /模拟生成失败/);
    assert.deepEqual(state.outlineData, beforeRewrite.outlineData);
    let pauseRewrite = false;
    await runRewrite(rewrite, async request => {
      assert(request.messages[0].content.includes('强调回退检查'));
      assert(request.messages[0].content.includes(beforeRewrite.outlineData.outline[0].content));
      pauseRewrite = true;
      return { paragraphs: ['回退后检查服务状态。'] };
    }, { isPauseRequested: () => pauseRewrite });
    assert.deepEqual(state.outlineData, beforeRewrite.outlineData, '草稿不覆盖当前正文');
    await runRewrite({ resume: true }, async () => assert.fail('已生成草稿不重复请求'));
    assert.equal(state.contentGenerationTask.status, 'success');
    assert.equal(state.contentGenerationRuntime.requirement, '原全局方向');
    assert.equal(state.outlineData.outline[0].content, '回退后检查服务状态。');
    assert.equal(state.contentGenerationSections[rewriteId].content, '回退后检查服务状态。');
    assert.deepEqual(state.outlineData.outline.slice(1), beforeRewrite.outlineData.outline.slice(1));
    state = structuredClone(beforeRewrite);
    const chapterPayload = {
      targetItemIds: source.sections.map(section => section.id),
      generationOptions: { autoSubchapters: true, contentConcurrency: 2, minimumWords: 600 },
    };
    const sectionsAI = async request => {
      if (request.logTitle === '方案扩写') return { paragraphs: ['本节概述。', '准备工作。'.repeat(60), '核验工作。'.repeat(60)] };
      assert.equal(request.logTitle, '方案扩写-下级目录');
      return { headings: [{ title: '工作准备', start: 2 }, { title: '结果核验', start: 3 }] };
    };
    await runRewrite(chapterPayload, sectionsAI);
    assert.deepEqual(state.outlineData.outline.slice(2).map(item => item.expansionLevel), [3, 3, 2, 2]);
    assert.equal(state.outlineData.outline[0].content, beforeRewrite.outlineData.outline[0].content + '\n\n本节概述。');
    assert.equal(state.outlineData.outline[2].content, '准备工作。'.repeat(60));
    assert.equal(state.contentGenerationSections[state.outlineData.outline[5].id].content, '核验工作。'.repeat(60));
    assert.equal(state.contentGenerationTask.status, 'success', '下级章节正文计入总字数');
    state = structuredClone(beforeRewrite);
    let pausedForSplit = false;
    const countedPayload = subchapterCount => ({
      targetItemIds: [rewriteId], generationOptions: { autoSubchapters: true, subchapterCount },
    });
    await runRewrite(countedPayload(2), async request => {
      pausedForSplit = true;
      return sectionsAI(request);
    }, { isPauseRequested: () => pausedForSplit });
    assert.equal(state.contentGenerationTask.status, 'paused');
    await runRewrite({ resume: true }, async request => {
      assert.equal(request.logTitle, '方案扩写-下级目录');
      assert(request.messages[0].content.includes('严格划分为 2 个'));
      return sectionsAI(request);
    });
    assert.equal(state.outlineData.outline.length, 4);
    assert.equal(state.outlineData.outline[0].content, beforeRewrite.outlineData.outline[0].content + '\n\n本节概述。');
    state = structuredClone(beforeRewrite);
    await runRewrite(chapterPayload, async request => request.logTitle === '方案扩写'
      ? sectionsAI(request) : { headings: [{ title: '无效', start: 2 }, { title: '重叠', start: 2 }] });
    assert.equal(state.outlineData.outline.length, 2);
    assert(state.outlineData.outline[0].content.endsWith('核验工作。'.repeat(60)), '分组无效时完整保留正文');
    for (const invalid of [0, 1.5, 9]) await assert.rejects(runRewrite(countedPayload(invalid), sectionsAI), /下级目录数量/);
    for (const count of [1, 3, 8]) {
      state = structuredClone(beforeRewrite);
      let requests = 0;
      await runRewrite(countedPayload(count), async request => {
        if (request.logTitle === '方案扩写') {
          assert(request.messages[0].content.includes(`按 ${count} 个不同主题`));
          return { paragraphs: ['概述。', ...Array.from({ length: count }, (_, i) => `主题内容${i}。`)] };
        }
        if (++requests === 1) return { headings: [] };
        return { headings: Array.from({ length: count }, (_, i) => ({ title: `主题${i}`, start: i + 2 })) };
      });
      assert.equal(requests, 2);
      assert.equal(state.outlineData.outline.length, 2 + count);
    }
    state = structuredClone(beforeRewrite);
    await runRewrite(countedPayload(1), sectionsAI);
    assert.equal(state.outlineData.outline.length, 2, '数量不符不写入目录');
    assert(state.contentGenerationTask.logs.at(-1).includes('未能按指定数量'));
    state = structuredClone(beforeRewrite);
    await runRewrite(countedPayload(''), sectionsAI);
    assert.equal(state.outlineData.outline.length, 4, '清空数量恢复自动分组');
    // 同名小节并发扩写时，切换模型只重发当前请求，不重复执行已完成小节。
    const { createTextModelRouter, consumeRoutingAttempt } = require('../electron/services/textModelRouting.cjs');
    const route = createTextModelRouter();
    const routing = {
      model_name: 'primary', text_model_routing: { enabled: true, backup_ids: ['backup'] },
      text_model_presets: { entries: [{ id: 'backup', config: { provider: 'custom', model_name: 'backup', api_key: 'fixture', base_url: 'https://example.invalid' } }] },
    };
    const batch = structuredClone(beforeRewrite);
    for (let n = 0; n < 10; n++) {
      batch.outlineData = saveExpansionChapter(batch, { position: 'root', title: '技术途径', prompt: '分段说明实施要求' }).outlineData;
    }
    state = batch;
    const targets = batch.outlineData.outline.map(item => item.id);
    const counts = [], callsBySection = new Map();
    let previousProgress = 0;
    await runPlanExpansionTask({
      workspaceStore: store,
      payload: { targetItemIds: targets, generationOptions: { contentConcurrency: 3, minimumWords: 3600 } },
      updateTask: (partial, snapshot, patch) => {
        if (partial.stats) {
          const stats = partial.stats.content;
          assert.equal(stats.expansion_total, 12);
          assert(partial.progress >= previousProgress);
          previousProgress = partial.progress;
          counts.push(stats.expansion_completed);
        }
        return updateTask(partial, snapshot, patch);
      },
      aiService: { collectJsonResponse: request => {
        const label = state.contentGenerationTask.logs.at(-1);
        const number = Number(label.match(/所选第 (\d+) 节/)[1]);
        return route(routing, request, async config => {
          consumeRoutingAttempt();
          const calls = callsBySection.get(number) || [];
          calls.push(config.model_name);
          callsBySection.set(number, calls);
          if (number === 4 && config.model_name === 'primary') {
            consumeRoutingAttempt();
            throw Object.assign(new Error('网关暂时不可用'), { status: 502 });
          }
          return { paragraphs: ['按要求核验。'.repeat(60)] };
        });
      } },
    });
    assert.deepEqual([...new Set(counts)], Array.from({ length: 13 }, (_, i) => i));
    for (let n = 1; n <= 12; n++) {
      assert.deepEqual(callsBySection.get(n), n === 4 ? ['primary', 'backup'] : ['primary']);
    }
    assert.equal(state.contentGenerationRuntime.completed_item_ids.length, 12);
    assert(state.contentGenerationTask.logs.some(log => log.includes('所选第 4 节') && log.includes('已自动切换')));
    state = structuredClone(beforeRewrite);
    let failedRequests = 0;
    await assert.rejects(runRewrite({ targetItemIds: targets.slice(0, 2), generationOptions: { contentConcurrency: 1 } }, async () => {
      if (++failedRequests === 1) return { paragraphs: ['已完成第一节。'] };
      throw Object.assign(new Error('模型服务返回了网页（HTTP 502）'), { code: 'MODEL_ROUTING_EXHAUSTED' });
    }), /所选第 2 节.*HTTP 502.*已完成 1\/2/);
    assert.deepEqual(state.contentGenerationRuntime.completed_item_ids, [targets[0]]);
    await runRewrite({ resume: true }, async request => {
      assert(request.messages[0].content.includes('验收方案'));
      failedRequests++;
      return { paragraphs: ['第二节恢复完成。'] };
    });
    assert.equal(failedRequests, 3, '网关异常恢复只补第二节');
    assert.deepEqual(state.contentGenerationRuntime.completed_item_ids, targets.slice(0, 2));
    state = beforeRewrite;
    let invalidCalls = 0; const saved = structuredClone(state.outlineData);
    await assert.rejects(runPlanExpansionTask({ aiService: { collectJsonResponse: async () => { invalidCalls++; return { operation: 'replace', content: '改写原文' }; } }, workspaceStore: store, updateTask, payload: { targetItemIds: [source.sections[0].id] }, taskControl: {} }), /纯文字新增/);
    assert.equal(invalidCalls, 2); assert.deepEqual(state.outlineData, saved, '无效返回不覆盖已完成结果');
    let stop = false;
    await runPlanExpansionTask({ aiService: { collectJsonResponse: async () => { stop = true; return { paragraphs: ['停止后的响应不应保存。'] }; } }, workspaceStore: store, updateTask, payload: { targetItemIds: [source.sections[0].id] }, taskControl: { isStopRequested: () => stop } });
    assert.deepEqual(state.outlineData, saved, '停止后不写入返回内容');
    await assert.rejects(runPlanExpansionTask({ aiService: { collectJsonResponse: async () => { fs.appendFileSync(file, ' '); return { paragraphs: ['原稿变化后的响应不应保存。'] }; } }, workspaceStore: store, updateTask, payload: { targetItemIds: [source.sections[0].id] }, taskControl: {} }), /原稿在扩写期间发生变化/);
    fs.writeFileSync(file, original);
    assert.deepEqual(state.outlineData, saved);
    state.contentGenerationTask = { task_id: 'interrupted', type: 'content-generation', status: 'running' };
    const { createTaskService } = require('../electron/services/taskService.cjs');
    const projectStore = { listProjects: kind => ({ projects: kind === 'existing-plan-expansion' ? [{ id: 'project-1' }] : [] }), readPlanExpansionRecoveryTask: () => structuredClone(state.contentGenerationTask), loadTechnicalPlan: payload => typeof payload === 'object' && payload.workflowKind === 'existing-plan-expansion' ? structuredClone(state) : {}, updateTechnicalPlan: partial => { const { workflowKind, projectId, ...changes } = partial; Object.assign(state, changes); return structuredClone(state); } };
    const taskService = createTaskService({ app: { getPath: () => root }, technicalPlanStore: projectStore, rejectionCheckStore: { loadRejectionCheck: () => ({}) }, duplicateCheckStore: { loadDuplicateCheck: () => ({}) } });
    taskService.getActiveTasks();
    assert.equal(state.contentGenerationTask.status, 'paused', '重新打开后中断的扩写恢复为可继续状态');
    assert.deepEqual(state.outlineData, saved, '恢复状态不清空已完成内容');
    const add = (form) => {
      const result = saveExpansionChapter(state, form);
      state.outlineData = result.outlineData;
      return result.id;
    };
    assert.throws(() => add({ position: 'root', title: '缺少提示词', prompt: ' ' }), /正文生成提示词/);
    const sibling = add({ position: 'sibling', anchorId: source.sections[0].id, title: '部署管理', prompt: '说明部署步骤。' });
    const child = add({ position: 'child', anchorId: sibling, title: '回滚计划', prompt: '说明回滚条件。' });
    const grandchild = add({ position: 'child', anchorId: child, title: '验证步骤', prompt: '说明验证顺序。' });
    const rootChapter = add({ position: 'root', title: '交付与验收', prompt: '说明交付流程。' });
    assert.deepEqual(state.outlineData.outline.map(item => item.id), [source.sections[0].id, source.sections[1].id, sibling, child, grandchild, rootChapter]);
    assert.deepEqual(state.outlineData.outline.slice(2).map(item => item.expansionLevel), [1, 2, 3, 1]);
    assert.deepEqual(state.outlineData.outline.slice(0, 2), saved.outline, '新增目录保留原章节及扩写结果');
    add({ id: grandchild, title: '验证步骤', prompt: '说明回滚后的数据恢复验收。' });
    await runPlanExpansionTask({
      aiService: { collectJsonResponse: async request => {
        assert(request.messages[0].content.includes('本章正文生成提示词：说明回滚后的数据恢复验收。'));
        return { paragraphs: ['先核对恢复状态，再执行验证。'] };
      } },
      workspaceStore: store, updateTask, payload: { targetItemIds: [grandchild] }, taskControl: {},
    });
    const supplemented = new AdmZip(buildPreservedDocx(file, state.outlineData)).readAsText('word/document.xml');
    const order = ['验收方案', '部署管理', '回滚计划', '验证步骤', '先核对恢复状态，再执行验证。', '交付与验收'].map(text => supplemented.indexOf(text));
    assert(order[0] >= 0 && order.every((offset, index) => index === 0 || offset > order[index - 1]), '原格式导出依次放置新增标题和正文');
    assert(supplemented.includes('<w:outlineLvl w:val="2"/>'));
    assert(supplemented.includes('2 部署管理') && supplemented.includes('2.1 回滚计划') && supplemented.includes('2.1.1 验证步骤'), '多级新增章节原格式导出带编号');
    const { expansionChapterLabels } = require('../src/shared/utils/expansionChapterLabels.mjs');
    assert.deepEqual(expansionChapterLabels([
      { id:'a', title:'需求分析' }, { id:'b', title:'汇总' }, { id:'c', title:'追踪' },
      { id:'new', title:'知识库选型', expansionLevel:2 }, { id:'d', title:'系统组成' },
    ], [{id:'a',title:'1 需求分析',level:1},{id:'b',title:'1.7 汇总',level:2},{id:'c',title:'1.7.2 追踪',level:3},{id:'d',title:'2 系统组成',level:1}]).map(item=>item.title),
    ['1 需求分析','1.7 汇总','1.7.2 追踪','1.8 知识库选型','2 系统组成'], '根据原稿已有编号生成新增章节号');

    assert(!supplemented.includes('说明回滚后的数据恢复验收。'), '生成提示词不进入正文');
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), source.hash);
    console.log('通过：DOCX原文XML仅插入、全部其他包文件不变（样式/编号/表格图片/页眉页脚）、章节位置、原稿保护、错误结构拒绝、暂停继续、逐节保存、无效返回有限重试。');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
