const Zip=require('adm-zip');
function isDeliverablePath(file){return typeof file==='string'&&Boolean(file)&&!require('node:path').isAbsolute(file)&&!file.split(/[\\/]/).some(part=>!part||part.startsWith('.')||['archive','node_modules','templates','template','table_shapes'].includes(part.toLowerCase()));}
function inspectWord(bytes){
 const zip=new Zip(bytes),entry=zip.getEntry('word/document.xml');
 if(!zip.getEntry('[Content_Types].xml')||!entry||entry.header.size>8*1024*1024)throw Error('Word正文无效或超过检查限制。');
 const xml=zip.readAsText(entry);if(!/<w:document\b/.test(xml))throw Error('Word正文无效。');
 const cheerio=require('cheerio'),$=cheerio.load(xml,{xmlMode:true});
 const paragraphs=$('w\\:p').map((_index,node)=>$(node).find('w\\:t').text()).get().filter(Boolean),text=paragraphs.join('\n');
 if(!text.trim()&&!/<w:(?:drawing|pict)\b/.test(xml))throw Error('文档没有正文，空白表格或表格样式不能作为交付物。');
 const parts=[text];for(const item of zip.getEntries())if(/^word\/(?:header|footer)\d*\.xml$/.test(item.entryName)){if(item.header.size>1024*1024)throw Error('Word页眉页脚超过检查限制。');const section=cheerio.load(zip.readAsText(item),{xmlMode:true});parts.push(section('w\\:p').map((_i,node)=>section(node).find('w\\:t').text()).get().join('\n'));}
 const unresolved=[...new Set(parts.join('\n').match(/\{\{\s*(?:PROJECT_CODE|DOC_CODE|VERSION|SOFTWARE_NAME|DOC_TITLE|COMPANY|DATE)\s*\}\}/g)||[])];
 if(unresolved.length)throw Error('文档仍有未填充的模板占位符：'+unresolved.join('、')+'。请先运行技能生成正文。');
 return {paragraphs,text,head:paragraphs.slice(0,18).join('\n')};
}
module.exports={isDeliverablePath,inspectWord};
