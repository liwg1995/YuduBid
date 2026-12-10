const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const cheerio=require('cheerio');
const AdmZip=require('adm-zip');
const {inspectOriginalDocx,planExpansionLayout,expansionHeadingXml,insertExpansionXml}=require('./planExpansion.cjs');
const escape=value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
function appendXml(xml,root,addition) {
  const closing=new RegExp(`</(?:[\\w.-]+:)?${root}>\\s*$`);
  if(closing.test(xml))return xml.replace(closing,match=>addition+match);
  return xml.replace(/\/>\s*$/,`>${addition}</${root}>`);
}
async function buildRichPreservedDocx(file,outlineData,options={}) {
  const source=inspectOriginalDocx(file),layout=planExpansionLayout(source,outlineData);
  const formatFragment=require('./planExpansionFormatting.cjs').createExpansionFormatter(source);
  let relations=source.zip.readAsText('word/_rels/document.xml.rels')||'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  let types=source.zip.readAsText('[Content_Types].xml');
  let styles=source.zip.readAsText('word/styles.xml');
  const originalStyles=styles;
  let xml=source.xml, additions=[],namespaces=new Map(),drawingId=1;
  for(const match of xml.matchAll(/<(?:wp:docPr|pic:cNvPr)\b[^>]*\bid="(\d+)"/g))drawingId=Math.max(drawingId,Number(match[1])+1);
  const total = layout.filter(({ item }) => String(item.content || '').trim()).length;
  let processed = 0;
  for(let index=0;index<layout.length;index++) {
    const {item,anchor,level,added,numberedTitle}=layout[index];
    const heading=added?expansionHeadingXml(source,level,item.title,anchor,numberedTitle):'';
    if(!String(item.content||'').trim()){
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
    const buffer=await buildDocxBuffer({documentScope:'bid',exportMode:'basic',outline:[{id:item.id,title:item.title,content:item.content}]},{
      fragmentOnly:true,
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
    fragment=formatFragment(fragment,anchor,item.title);
    fragment=fragment.replace(/<(wp:docPr|pic:cNvPr)\b([^>]*?)\bid="\d+"/g,(_match,name,attributes)=>`<${name}${attributes}id="${drawingId++}"`);
    additions.push({offset:anchor.insertion,xml:heading+fragment});
  }
  if(!additions.length)return fs.readFileSync(file);
  xml=insertExpansionXml(xml,additions);
  const root=/<w:document\b[^>]*>/;
  xml=xml.replace(root,tag=>{for(const [name,value] of namespaces)if(!tag.includes(`${name}=`))tag=tag.replace(/>$/,` ${name}="${escape(value)}">`);return tag;});
  if(additions.some(entry=>/<w:fldSimple\b/.test(entry.xml))) {
    const settings=source.zip.readAsText('word/settings.xml');
    if(settings)source.zip.updateFile('word/settings.xml',Buffer.from(settings.replace(/<w:updateFields\b[^>]*\/>/g,'').replace('</w:settings>','<w:updateFields w:val="true"/></w:settings>'),'utf8'));
  }
  source.zip.updateFile('word/document.xml',Buffer.from(xml,'utf8'));
  source.zip.updateFile('word/_rels/document.xml.rels',Buffer.from(relations,'utf8'));
  source.zip.updateFile('[Content_Types].xml',Buffer.from(types,'utf8'));
  if(styles!==originalStyles)source.zip.updateFile('word/styles.xml',Buffer.from(styles,'utf8'));
  return source.zip.toBuffer();
}
module.exports={buildRichPreservedDocx};
