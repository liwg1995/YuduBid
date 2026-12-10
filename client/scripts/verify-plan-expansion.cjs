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
    assert.equal(normalizeExpansionOptions({contentConcurrency:20}).contentConcurrency,8);
    assert(tableMarkdown([{headers:['步骤','验收'],rows:[['部署','检查']]}],'moderate').includes('| 部署 | 检查 |'));
    assert.throws(()=>tableMarkdown([{headers:['步骤'],rows:[['部署']]}],'none'),/未启用/);

    const { createAiService } = require('../electron/services/aiService.cjs');
    const profile = { provider: 'custom', base_url: 'https://plan-expansion.example.invalid/v1', api_key: 'fixture', model_name: 'fixture', api_protocol: 'chat' };
    const configStore = { load: () => ({ ...profile, text_model_provider: 'custom', text_model_profiles: { custom: profile }, skill_settings: { skills: { 'technical-diagram': { enabled: true } } } }) };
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
    const styledParagraph=styledXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(xml=>xml.includes('新增正文样式验证'));
    assert(styledParagraph.includes(source.sections[0].pPr),'含表格的扩写正文继承所选章节段距与缩进');
    assert.match(styledParagraph, /w:sz w:val="28"/,'含表格的扩写正文继承原稿字号');
    assert.match(styledParagraph,/仿宋/,'含表格的扩写正文继承原稿字体');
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
