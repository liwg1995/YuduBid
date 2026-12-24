// Electron 隐藏窗口渲染，隔离项目、模拟 HTML 回复，不使用用户配置或模型。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, session, nativeImage } = require('electron');
const Zip = require('adm-zip');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '统一配图-'));
app.setPath('userData', root);
const { illustrationBlocks, figureMarkdown } = require('../src/shared/utils/figureDocument.mjs');
const { styleMermaid, mermaidRenderCandidates, mermaidAppearance } = require('../src/shared/utils/mermaidSource.mjs');
const { figureAction } = require('../electron/services/bidFigure.cjs');
const { generateHtmlIllustration, renderHtmlToPng } = require('../electron/services/htmlIllustrationService.cjs');
const { createLocalImageRenderService } = require('../electron/services/localImageRenderService.cjs');
const { getGeneratedImagesDir } = require('../electron/utils/paths.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { createExpansionFormatter } = require('../electron/services/planExpansionFormatting.cjs');

async function checkSplitCaption(theme,style) {
  const chain = Array.from({length:20},(_,i)=>'N'+i+'[核验第'+(i+1)+'批]').join(' --> ');
  const code = styleMermaid('flowchart TB\n'+chain,theme,style);
  const content = '```mermaid\n'+code+'\n```\n\n*图：分批核验*';
  const result = await buildDocxResult({documentScope:'bid',exportMode:'basic',outline:[{id:'1',title:'移交',content}]},
    {fragmentOnly:true});
  assert.deepEqual(result.warnings,[]);
  const zip = new Zip(result.buffer);
  const fragment = zip.readAsText('word/document.xml').match(/<w:body>([\s\S]*?)<\/w:body>/)[1];
  assert((fragment.match(/<w:drawing>/g)||[]).length>1,'长图未触发分页');
  const format = createExpansionFormatter({xml:'<w:document><w:body/></w:document>',zip});
  const xml = format(fragment,{pPr:'<w:pPr/>',rPr:'<w:rPr/>',insertion:0},'移交',
    [{alt:'分批核验',mermaid:true,style}],3);
  const text = xml.replace(/<[^>]+>/g,'');
  assert.equal(text.trim(),'图 3-1 分批核验');
  assert(xml.lastIndexOf('<w:drawing>') < xml.indexOf('图 3-1'));
}

async function hasColor(buffer, rgb) {
  const image = await loadImage(buffer);
  const ctx = createCanvas(image.width,image.height).getContext('2d');
  ctx.drawImage(image,0,0);
  const {data} = ctx.getImageData(0,0,image.width,image.height);
  let pixels = 0;
  for (let i=0; i<data.length; i+=4) {
    if (rgb.every((v,j)=>Math.abs(data[i+j]-v)<5) && ++pixels>=30) return true;
  }
  return false;
}

async function verify() {
  const theme = 'engineering';
  const style = {font:'song',size:11,numbering:'chapter'};
  const code = 'flowchart LR\nA["接收清册"] --> B["核验批次"] --> C["签收归档"]';
  const styled = styleMermaid(code,theme,style);
  assert.equal(styleMermaid(styled,theme,style),styled);
  assert.equal(mermaidRenderCandidates(styled)[0],code);
  assert.deepEqual(mermaidAppearance(code),{});
  assert(!styleMermaid(code,'invalid',{color:'url(external)',font:'</style>'}).includes('external'));
  assert.equal(illustrationBlocks('~~~~text\n```mermaid\n'+code+'\n```\n~~~~').length,0);
  const renderer = createLocalImageRenderService();
  const svg = await renderer.renderMermaidToSvg(styled);
  assert(svg.includes('Songti SC') && svg.toLowerCase().includes('#126c67'));
  assert(!(await renderer.renderMermaidToSvg(code)).includes('Songti SC'));
  const html = `<style>body{padding:60px}h1{color:#19324a;margin:0 0 50px;font-size:42px}
    section{background:#2454a5;color:white;padding:30px 48px;margin-bottom:24px;font-size:34px;border-radius:18px}
    strong{background:#bc2525;padding:6px 14px;border-radius:8px}</style>
    <h1>移交批次核验要点</h1>
    <section>01　接收清册　　登记批次编号与移交范围</section>
    <section>02　逐项核对　　记录核验人和差异条目</section>
    <section>03　差异处理　　<strong>退回</strong>　复点后再次核验</section>
    <section>04　签收归档　　双方确认并保存移交清册</section>`;
  const original = await generateHtmlIllustration({app,aiService:{chat:async()=>html},title:'移交核验',chartType:'流程图',content:'移交清册'});
  const oldPng = fs.readFileSync(original.file_path);
  const item = {id:'1',title:'档案移交方案',content:'档案按清册移交，逐项复核后归档。'};
  const store = {loadTechnicalPlan:()=>({outlineData:{outline:[item]}})};
  const action = input=>figureAction({app,store},{nodeId:item.id,expected:item.content,theme,style,...input});
  const draft = {kind:'flow',title:'档案移交步骤',items:[
    {label:'接收',detail:'清点档案'},{label:'核对',detail:'处理差异'},{label:'签收',detail:'确认归档'}]};
  const {figure} = await action({action:'render',draft});
  item.content += '\n\n'+figureMarkdown(figure)+'\n\n```mermaid\n'+code+'\n```\n\n*图：核验批次流程*\n\n'+
    '<!-- yibiao-illustration:html -->\n![移交核验要点]('+original.asset_url+')\n\n*图：移交核验要点*';
  const rows = illustrationBlocks(item.content);
  assert.equal(rows.length,3);
  const [,diagram,chart] = rows;
  assert.equal(diagram.block,code);
  assert.equal(chart.url,original.asset_url);
  const dir = getGeneratedImagesDir(app);
  const before = fs.readdirSync(dir);
  const mermaid = await action({action:'preview',mermaidStart:diagram.start});
  assert.notEqual(mermaid.preview,mermaid.originalPreview);
  assert.deepEqual(mermaid.notices, []);
  const dense = 'sequenceDiagram\n' + Array.from({length:12}, (_,i)=>'N'+i+'->>N'+(i+1)+': 第'+(i+1)+'批验收档案').join('\n');
  const small = await renderer.previewMermaidForDocument(styleMermaid(dense,theme,style));
  assert.match(small.notices.join(''), /磅/);
  await checkSplitCaption(theme,style);
  // 模拟合成器在换色后仍交出上一帧，预览必须等到新画面稳定。
  const partition = session.fromPartition('html-illustration-renderer');
  const contents = BrowserWindow.getAllWindows().find(win=>win.webContents.session===partition).webContents;
  const capture = contents.capturePage;
  let frames = 0, preview;
  contents.capturePage = async (...args) => ++frames === 1 ? nativeImage.createFromBuffer(oldPng) : capture.apply(contents,args);
  try {
    preview = await action({action:'preview',url:chart.url});
  } finally {
    contents.capturePage = capture;
  }
  assert(frames >= 3, '换色前的旧帧不能直接用于预览');
  const png = Buffer.from(preview.preview.split(',')[1],'base64');
  assert(await hasColor(png,[18,108,103]),'HTML 主色未更新');
  assert(await hasColor(png,[188,37,37]),'风险色丢失');
  const gray = await action({action:'preview',url:chart.url,theme:'mono'});
  assert(!await hasColor(Buffer.from(gray.preview.split(',')[1],'base64'),[188,37,37]),'黑白打印仍有彩色');
  const fixed = '<div style="padding-top:470px"><div style="margin:auto;font-size:24px;white-space:nowrap;overflow:hidden;width:102px;height:45px">核验移交</div></div>';
  const appearance = {figureTheme:theme,figureStyle:style};
  const roomy = await renderHtmlToPng(fixed.replace('102px','320px'),undefined,appearance);
  assert(roomy.smallestFont>24);
  const fitted = await renderHtmlToPng(fixed,undefined,appearance);
  assert.equal(fitted.smallestFont,24,'放大后溢出应恢复安全字号');
  assert.deepEqual(fs.readdirSync(dir),before);
  await assert.rejects(action({action:'restyle',url:chart.url,expected:'过期'}),/正文已变化/);
  await assert.rejects(action({action:'preview',mermaidStart:0}),/找不到/);
  await assert.rejects(action({action:'restyle',url:chart.url.replace('html-','html-0')}),/当前章节/);
  const changed = await action({action:'restyle',url:chart.url});
  const next = path.join(dir, path.basename(changed.figure.url));
  assert.notEqual(changed.figure.url,chart.url);
  assert(fs.readFileSync(original.file_path).equals(oldPng));
  assert(fs.readFileSync(next).equals(png),'预览图与写入结果不同');
  item.content = item.content.replace(code,styled).replace(chart.url,changed.figure.url);
  for (const exportMode of ['basic','word-optimization','continuous']) {
    const continuous = exportMode === 'continuous';
    if (continuous) {
      const settings = {...style, numbering:'continuous'};
      const svg2 = await action({action:'render',draft,style:settings});
      const html2 = await action({action:'restyle',url:changed.figure.url,style:settings});
      item.content = item.content.replace(figure.url,svg2.figure.url).replace(styled,styleMermaid(code,theme,settings))
        .replace(changed.figure.url,html2.figure.url);
    }
    const result = await buildDocxResult({documentScope:'bid',exportMode:continuous?'word-optimization':exportMode,figureIndex:true,outline:[item]},
      {config:{skill_settings:{skills:{'word-optimization':{enabled:true}}}}});
    assert.deepEqual(result.warnings,[]);
    const zip = new Zip(result.buffer);
    const xml = zip.readAsText('word/document.xml');
    const text = xml.replace(/<[^>]+>/g,'');
    console.log(exportMode,text.slice(0,230));
    assert.equal((xml.match(/<w:drawing>/g)||[]).length,3);
    assert(!text.includes('yibiao-style'));
    for (const [i,title] of ['档案移交步骤','核验批次流程','移交核验要点'].entries()) {
      const number = '图 '+(continuous?'':'1-')+(i+1);
      assert.equal(text.split(number+' '+title).length-1,1,title);
      assert.equal(text.split(number+'  '+title).length-1, exportMode==='basic'?0:1,title);
    }
    if (process.env.FIGURE_SAMPLES) fs.writeFileSync(path.join(process.env.FIGURE_SAMPLES,exportMode+'.docx'),result.buffer);
  }
  item.content = item.content.replace(illustrationBlocks(item.content)[2].url,changed.figure.url);
  fs.unlinkSync(next.replace(/\.png$/,'.html'));
  await assert.rejects(action({action:'preview',url:changed.figure.url}),/源图缺失/);
  fs.writeFileSync(next.replace(/\.png$/,'.html'),'<script>throw Error()</script>','utf8');
  await assert.rejects(action({action:'preview',url:changed.figure.url}),/脚本/);
  renderer.dispose();
  console.log('通过 SVG、Mermaid、HTML 混排、换色预览、源图保护及 Word 编号');
}
app.whenReady().then(verify).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
app.on('will-quit',()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
