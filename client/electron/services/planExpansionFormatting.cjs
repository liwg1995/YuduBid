const cheerio = require('cheerio');
const { createHeadingNumbering } = require('./planExpansionPreview.cjs');
const escape = value => String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');

function createExpansionFormatter(source) {
  const $ = cheerio.load(source.xml, {xmlMode:true,withStartIndices:true});
  const numbers = createHeadingNumbering(source);
  const captions = $('w\\:body').children('w\\:p').toArray().flatMap(node => {
    const p = $(node), xml = $.xml(node), text = p.find('w\\:t').text();
    const sequence = p.find('w\\:instrText').text() || p.find('w\\:fldSimple').attr('w:instr') || '';
    const resolved = numbers.resolve({headingXml:xml,level:1});
    const pattern = resolved && numbers.numbering(numbers.definition(resolved.numId,resolved.ilvl)).children('w\\:lvlText').attr('w:val');
    if (!/SEQ\s+(?:图|Figure)(?=\s|$)/i.test(sequence) && !/^图\s*%/.test(pattern || '') && !/^图\s*\d/.test(text)) return [];
    return [{offset:node.startIndex,pPr:p.children('w\\:pPr').toString(),rPr:p.find('w\\:rPr').last().toString(),sequence,numbered:Boolean(resolved && /^图/.test(pattern || ''))}];
  });
  let insertedCaptions = 0;
  const bodyStyle = anchor => ({pPr:anchor.pPr,rPr:anchor.rPr});
  const caption = (anchor, title) => {
    const template = captions.filter(entry=>entry.offset<=anchor.insertion).at(-1) || captions[0];
    const value = captions.filter(entry=>entry.offset<anchor.insertion).length + ++insertedCaptions;
    const pPr = template?.pPr || '<w:pPr><w:jc w:val="center"/><w:keepNext w:val="0"/></w:pPr>';
    const rPr = template?.rPr || anchor.rPr;
    const run = text => `<w:r>${rPr}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
    if (template?.numbered) return `<w:p>${pPr}${run(title)}</w:p>`;
    const instruction = /SEQ\s+/.test(template?.sequence || '') ? template.sequence.trim() : 'SEQ 图 \\* ARABIC';
    return `<w:p>${pPr}${run('图 ')}<w:fldSimple w:instr="${escape(instruction)}" w:dirty="true">${run(value)}</w:fldSimple>${run(' '+title)}</w:p>`;
  };
  return (fragment, anchor, title) => {
    const doc = cheerio.load(`<root>${fragment}</root>`,{xmlMode:true,decodeEntities:false});
    for (const node of doc('root').children('w\\:p').toArray()) {
      const p = doc(node), image = p.find('w\\:drawing,w\\:pict').length;
      const styleId = p.children('w\\:pPr').children('w\\:pStyle').attr('w:val');
      const isHeading = p.children('w\\:pPr').children('w\\:outlineLvl').length || /heading|标题/i.test(styleId || '');
      if (image) {
        const description = p.find('wp\\:docPr').attr('descr') || p.find('wp\\:docPr').attr('title') || '';
        const part = description.match(/（\d+\/\d+）/u)?.[0] || '';
        p.after(caption(anchor, `${title}示意图${part}`));
        continue;
      }
      if (isHeading) continue;
      const body = bodyStyle(anchor);
      p.children('w\\:pPr').remove();p.prepend(body.pPr);
      for (const node of p.find('w\\:r').toArray()) {
        const run = doc(node), original = run.children('w\\:rPr');
        const emphasis = original.children('w\\:b,w\\:i,w\\:u,w\\:strike,w\\:vertAlign').toArray().map(entry=>doc.xml(entry));
        original.remove();
        const properties = cheerio.load(`<root>${body.rPr || '<w:rPr/>'}</root>`,{xmlMode:true,decodeEntities:false});
        const rPr = properties('w\\:rPr');
        for (const mark of emphasis) { const name=mark.match(/^<([\w:]+)/)?.[1]; if(name)rPr.children().filter((_,entry)=>entry.name===name).remove();rPr.append(mark); }
        run.prepend(properties('root').html() || '');
      }
    }
    return doc('root').html();
  };
}
module.exports={createExpansionFormatter};
