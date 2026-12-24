const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const cheerio=require('cheerio');
const AdmZip=require('adm-zip');
const {inspectOriginalDocx,planExpansionLayout,expansionHeadingXml,expansionInsertion,insertExpansionXml}=require('./planExpansion.cjs');
const escape=value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
function appendXml(xml,root,addition) {
  const closing=new RegExp(`</(?:[\\w.-]+:)?${root}>\\s*$`);
  if(closing.test(xml))return xml.replace(closing,match=>addition+match);
  return xml.replace(/\/>\s*$/,`>${addition}</${root}>`);
}
// Word 将分节设置放在该节末尾。按插入位置选取版心，分栏时按最窄栏等比缩放。
function sectionWidths(xml) {
  const $=cheerio.load(xml,{xmlMode:true,withStartIndices:true});
  return $('w\\:sectPr').toArray().filter(node=>!$(node).parents('w\\:sectPrChange').length).map(node=>{
    const section=$(node), margin=section.children('w\\:pgMar'), cols=section.children('w\\:cols');
    const page=Number(section.children('w\\:pgSz').attr('w:w'));
    const inner=page-Number(margin.attr('w:left'))-Number(margin.attr('w:right'))-Number(margin.attr('w:gutter')||0);
    const count=Number(cols.attr('w:num'))||1;
    const sizes=cols.children('w\\:col').toArray().map(col=>Number($(col).attr('w:w'))).filter(n=>n>0);
    const available=sizes.length?Math.min(...sizes):(inner-(count-1)*Number(cols.attr('w:space')??720))/count;
    // 为题注和段落间距预留 25 mm。
    const height=Number(section.children('w\\:pgSz').attr('w:h'))-Number(margin.attr('w:top'))-Number(margin.attr('w:bottom'))-1418;
    return {offset:node.startIndex,height:height>0?Math.floor(height/15):undefined,width:available>0?Math.max(1,Math.floor(available/15)):undefined};
  });
}
async function buildRichPreservedDocx(file,outlineData,options={}) {
  const source=inspectOriginalDocx(file),layout=planExpansionLayout(source,outlineData);
  const pendingVisio = new Map();
  const widths = layout.some(({item})=>item.content?.includes('yibiao-asset://generated-images/'))
    ? sectionWidths(source.xml) : [];
  const formatFragment=require('./planExpansionFormatting.cjs').createExpansionFormatter(source);
  let relations=source.zip.readAsText('word/_rels/document.xml.rels')||'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  let types=source.zip.readAsText('[Content_Types].xml');
  let styles=source.zip.readAsText('word/styles.xml');
  const originalStyles=styles;
  let xml=source.xml, additions=[],namespaces=new Map(),drawingId=1;
  for(const match of xml.matchAll(/<(?:wp:docPr|pic:cNvPr)\b[^>]*\bid="(\d+)"/g))drawingId=Math.max(drawingId,Number(match[1])+1);
  const total = layout.filter(({ item }) => String(item.content || '').trim()).length;
  let processed = 0,chapter=0;
  for(let index=0;index<layout.length;index++) {
    const {item,anchor,level,added,numberedTitle}=layout[index];
    if(level===1||!chapter)chapter++;
    const {originalFigures}=require('../../src/shared/utils/figureDocument.mjs');
    const {content,replacements}=originalFigures(item.content||'');
    if(replacements.length && !item.summaryOnly && !item.sourceReplaced){
      const {readOriginalBlocks}=require('./planExpansionPreview.cjs');
      const {pictures}=require('./bidFigureOrigin.cjs');
      const {fitReplacementImage}=require('./exportService.cjs');
      const originals=new Map(added?[]:pictures(readOriginalBlocks(source,anchor)).map(p=>[p.imageKey,p.alt]));
      for(const {originalKey,url,title} of replacements){
        const originalTitle=originals.get(originalKey);
        if(!originals.delete(originalKey) || !/^yibiao-asset:\/\/generated-images\/(?:figure|visio)-[\da-f-]{36}\.png$/.test(url))
          throw Error('原稿图片位置已变化，请重新核对本节配图。');
        const offset=Number(originalKey.split('_')[0]);
        const tag=xml.slice(offset,xml.indexOf('>',offset)+1);
        if(!/^<(a:blip|v:imagedata)\b/.test(tag) || !/\br:(embed|id)="[^"]+"/.test(tag))
          throw Error('不能定位原稿图片，已停止导出。');
        // 单独建立图片关系，避免同一张素材的其他引用也被替换。
        const name='ybedit'+crypto.randomBytes(12).toString('hex');
        const area=widths.find(section=>section.offset>=offset);
        const drawing=await fitReplacementImage(url,title,area,pendingVisio,options.warnings);
        const bytes=drawing.buffer;
        source.zip.addFile('word/media/'+name+'.png',bytes);
        relations=appendXml(relations,'Relationships',`<Relationship Id="rId${name}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}.png"/>`);
        const nextTag=tag.replace(/\br:(embed|id)="[^"]+"/, `r:$1="rId${name}"`);
        // 只修改这一次引用。行内图同时更新外框和内部绘图区，避免按原图纵横比拉伸。
        const start=xml.lastIndexOf('<w:drawing',offset);
        const end=xml.indexOf('</w:drawing>',offset);
        const inline=start>=0 && end>=0 && !xml.slice(start,offset).includes('</w:drawing>') &&
          /<wp:inline\b/.test(xml.slice(start,offset));
        const editable=pendingVisio.has(drawing.name);
        if (!inline) {
          if (editable) throw Error('原稿中的浮动图片暂不支持替换为 Visio，请先在 Word 中改为嵌入型。');
          additions.push({offset,end:offset+tag.length,xml:nextTag});
          continue;
        }
        const section=xml.slice(start,end);
        if ((section.match(/<a:blip\b/g)||[]).length!==1) throw Error('原稿组合图片无法单独替换，请先拆分。');
        const resized=section.replace(tag,nextTag)
          .replace(/<(?:wp:extent|a:ext)\b[^>]*>/g,extent=>extent
            .replace(/\bcx="\d+"/,`cx="${drawing.width*9525}"`)
            .replace(/\bcy="\d+"/,`cy="${drawing.height*9525}"`))
          .replace(/<wp:docPr\b[^>]*>/,props=>props.replace(/\bname="[^"]*"/,()=>`name="${escape(drawing.name)}"`));
        additions.push({offset:start,end,xml:resized});
        // 图型变更只同步紧邻、题名完全匹配的题注，保留原有 SEQ 域和书签。
        if (originalTitle && title && title!==originalTitle) {
          const next=xml.indexOf('</w:p>',end);
          const caption=next>=0 ? xml.slice(next+6,xml.indexOf('</w:p>',next+6)) : '';
          const old=escape(originalTitle);
          if (/^\s*<w:p\b/.test(caption) && /\bSEQ\s+图(?:\s|<)/.test(caption)) {
            const at=caption.indexOf(old+'</w:t>');
            if(at>=0 && caption.lastIndexOf(old)===at) {
              const position=next+6+at;
              additions.push({offset:position,end:position+old.length,xml:escape(title)});
            }
          }
        }
      }
      if(!/<Default\b[^>]*\bExtension="png"/i.test(types))
        types=appendXml(types,'Types','<Default Extension="png" ContentType="image/png"/>');
    }
    const heading=added?expansionHeadingXml(source,level,item.title,anchor,numberedTitle):'';
    if(!content.trim()){
      if(replacements.length)processed++;
      if(heading)additions.push({offset:anchor.insertion,xml:heading});
      continue;
    }
    const reportSection = (percent) => options.onProgress?.({
      phase: 'running',
      progress: 5 + Math.round(((processed + percent / 100) / total) * 85),
      message: `正在处理第 ${processed + 1} / ${total} 节：${item.title}`,
    });
    reportSection(0);
    const {buildDocxBuffer}=require('./exportService.cjs');
    const area=widths.find(section=>section.offset>=anchor.insertion);
    const buffer=await buildDocxBuffer({documentScope:'bid',exportMode:'basic',outline:[{id:item.id,title:item.title,content}]},{
      fragmentOnly:true, pendingVisio, warnings:options.warnings,
      fragmentWidth:area?.width, fragmentHeight:area?.height,
      onProgress: event => reportSection(event.progress),
    });
    reportSection(100);
    processed++;
    const fragmentZip=new AdmZip(buffer),fragmentXml=fragmentZip.readAsText('word/document.xml');
    const $=cheerio.load(fragmentXml,{xmlMode:true,withStartIndices:true,withEndIndices:true});
    for(const [key,value] of Object.entries($('w\\:document')[0]?.attribs||{}))if(key.startsWith('xmlns:'))namespaces.set(key,value);
    let fragment=$('w\\:body').children().toArray().filter(node=>node.name!=='w:sectPr').map(node=>fragmentXml.slice(node.startIndex,node.endIndex+1)).join('');
    const nonce=`ybexp${index}_${crypto.randomBytes(6).toString('hex')}`;
    const rel=cheerio.load(fragmentZip.readAsText('word/_rels/document.xml.rels'),{xmlMode:true});
    for(const node of rel('Relationship').toArray()) {
      const oldId=rel(node).attr('Id');
      if(!fragment.includes(`="${oldId}"`))continue;
      const target=rel(node).attr('Target'),type=rel(node).attr('Type');
      if(rel(node).attr('TargetMode')==='External'||!type?.endsWith('/image'))throw new Error('新增内容包含不支持的外部关系，未导出。');
      const originalPath=path.posix.normalize(path.posix.join('word',target));
      const bytes=fragmentZip.readFile(originalPath);if(!bytes)throw new Error('新增图片资源缺失，未导出。');
      const extension=path.posix.extname(originalPath).slice(1),newTarget=`media/${nonce}_${path.posix.basename(originalPath)}`,newId=`rId${nonce}_${oldId}`;
      source.zip.addFile(`word/${newTarget}`,bytes);
      relations=appendXml(relations,'Relationships',`<Relationship Id="${escape(newId)}" Type="${escape(type)}" Target="${escape(newTarget)}"/>`);
      fragment=fragment.split(`="${oldId}"`).join(`="${newId}"`);
      const contentTypes=cheerio.load(types,{xmlMode:true});
      if(!contentTypes('Default').toArray().some(entry=>contentTypes(entry).attr('Extension')===extension)) {
        const fragmentTypes=cheerio.load(fragmentZip.readAsText('[Content_Types].xml'),{xmlMode:true});
        const entry=fragmentTypes('Default').toArray().find(entry=>fragmentTypes(entry).attr('Extension')===extension);
        if(!entry)throw new Error('新增图片类型缺失，未导出。');
        types=appendXml(types,'Types',`<Default Extension="${escape(extension)}" ContentType="${escape(fragmentTypes(entry).attr('ContentType'))}"/>`);
      }
    }
    // Import only missing styles; existing source styles are never replaced.
    const generatedStyles=cheerio.load(fragmentZip.readAsText('word/styles.xml'),{xmlMode:true});
    for(const match of [...fragment.matchAll(/w:(?:pStyle|rStyle|tblStyle)\b[^>]*w:val="([^"]+)"/g)]) {
      const id=match[1],existing=cheerio.load(styles,{xmlMode:true});
      if(existing('w\\:style').toArray().some(entry=>existing(entry).attr('w:styleId')===id))continue;
      const definition=generatedStyles('w\\:style').toArray().find(entry=>generatedStyles(entry).attr('w:styleId')===id);
      if(definition)styles=appendXml(styles,'styles',generatedStyles.xml(definition));
    }
    // Independent fragments must not refer to generated numbering definitions.
    fragment=fragment.replace(/<w:numPr\b[^>]*>[\s\S]*?<\/w:numPr>/g,'');
    const {illustrationBlocks}=require('../../src/shared/utils/figureDocument.mjs');
    const figureStyles=illustrationBlocks(content).map(block=>({alt:block.title,mermaid:block.mermaid,style:block.mermaid
      ? require('../../src/shared/utils/mermaidSource.mjs').mermaidStyle(block.block)
      : require('./exportService.cjs').figureExportStyle(block.url)}));
    fragment=formatFragment(fragment,anchor,item.title,figureStyles,chapter);
    fragment=fragment.replace(/<(wp:docPr|pic:cNvPr)\b([^>]*?)\bid="\d+"/g,(_match,name,attributes)=>`<${name}${attributes}id="${drawingId++}"`);
    additions.push(...expansionInsertion(item,anchor,heading+fragment));
  }
  if(!additions.length)return fs.readFileSync(file);
  const insertedRanges=[];
  xml=insertExpansionXml(xml,additions,insertedRanges);
  const hasVisio = pendingVisio.size > 0 || /\bProgID=["']Visio\.Drawing/i.test(xml);
  if (hasVisio) xml = require('./planExpansionFormatting.cjs').refreshCaptionNumbers(xml,insertedRanges);
  xml = require('./planExpansionTableFormatting.cjs').keepLongTableRows(xml);
  const root=/<w:document\b[^>]*>/;
  xml=xml.replace(root,tag=>{for(const [name,value] of namespaces)if(!tag.includes(name+'='))tag=tag.replace(/>$/,' '+name+'="'+escape(value)+'">');return tag;});
  if(!hasVisio && additions.some(entry=>/<w:fldSimple\b/.test(entry.xml))) {
    const settings=source.zip.readAsText('word/settings.xml');
    if(settings)source.zip.updateFile('word/settings.xml',Buffer.from(settings.replace(/<w:updateFields\b[^>]*\/>/g,'').replace('</w:settings>','<w:updateFields w:val="true"/></w:settings>'),'utf8'));
  }
  source.zip.updateFile('word/document.xml',Buffer.from(xml,'utf8'));
  source.zip.updateFile('word/_rels/document.xml.rels',Buffer.from(relations,'utf8'));
  source.zip.updateFile('[Content_Types].xml',Buffer.from(types,'utf8'));
  if(styles!==originalStyles)source.zip.updateFile('word/styles.xml',Buffer.from(styles,'utf8'));
  require('./visioWord.cjs').embedVisioInZip(source.zip,pendingVisio);
  return source.zip.toBuffer();
}
module.exports={buildRichPreservedDocx};
