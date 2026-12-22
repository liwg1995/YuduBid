const { createTableFormatter } = require('./planExpansionTableFormatting.cjs');
const cheerio = require('cheerio');
const { readCaption } = require('./planExpansionReferences.cjs');
const { createHeadingNumbering } = require('./planExpansionPreview.cjs');
const escape = value => String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');

function createExpansionFormatter(source) {
  const $ = cheerio.load(source.xml, {xmlMode:true,withStartIndices:true});
  const numbers = createHeadingNumbering(source);
  const formatTable = createTableFormatter($);
  const captions = $('w\\:body').children('w\\:p').toArray().flatMap(node => {
    const p = $(node), xml = $.xml(node), text = p.find('w\\:t').text().trim();
    const sequence = p.find('w\\:instrText').text() || p.find('w\\:fldSimple').attr('w:instr') || '';
    const resolved = numbers.resolve({headingXml:xml,level:1});
    const pattern = resolved && numbers.numbering(numbers.definition(resolved.numId,resolved.ilvl)).children('w\\:lvlText').attr('w:val');
    const field = sequence.match(/\bSEQ\s+"?(图|表|(?:YDB)?Figure|(?:YDB)?Table)"?(?=\s|$)/i);
    const list = pattern?.match(/^\s*([图表])\s*%/);
    const manual = !sequence && !list && readCaption(text[0], text);
    const label = field?.[1] || list?.[1] || (manual?.number && text[0]);
    if (!label) return [];
    const kind = /^(图|(?:YDB)?Figure)$/i.test(label) ? '图' : '表';
    return [{
      kind, offset:node.startIndex, pPr:p.children('w\\:pPr').toString(),
      rPr:p.find('w\\:rPr').last().toString(), numbered:Boolean(list),
      identifier:field?.[1] || kind, manualNumber:manual?.number,
    }];
  });
  const inserted = { 图:0, 表:0 };
  // 纯手写题注不参与 SEQ 计数。按图、表分别识别，遇到列表或域继续沿用模板。
  const manualNumbers = new Map();
  for (const kind of ['图', '表']) {
    const group = captions.filter(entry => entry.kind === kind);
    if (group.length && group.every(entry => /^\d+$/.test(entry.manualNumber))) {
      manualNumbers.set(kind, new Set(group.map(entry => Number(entry.manualNumber))));
    }
  }
  const bodyStyle = anchor => ({pPr:anchor.pPr,rPr:anchor.rPr});
  const byChapter=new Map();
  const caption = (anchor, kind, title, chapter=0, explicitNumber) => {
    const candidates = captions.filter(entry => entry.kind === kind);
    const preceding = candidates.filter(entry => entry.offset < anchor.insertion);
    const template = preceding.at(-1) || candidates[0];
    const pPr = template?.pPr || `<w:pPr><w:keepNext w:val="${kind === '表' ? 1 : 0}"/><w:jc w:val="center"/></w:pPr>`;
    const rPr = template?.rPr || anchor.rPr || '';
    const run = text => `<w:r>${rPr}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
    if(chapter){
      const index=(byChapter.get(chapter)||0)+1;
      byChapter.set(chapter,index);
      return '<w:p>'+pPr.replace(/<w:numPr\b[^>]*>[\s\S]*?<\/w:numPr>/g,'')+run('图 '+chapter+'-'+index+' '+title)+'</w:p>';
    }
    const occupied = manualNumbers.get(kind);
    if (occupied) {
      // 沿用手写模式。没有明确号码或旧号已被占用时，跳过原稿和本次新增内容用过的号码。
      let value = explicitNumber && /^\d+$/.test(explicitNumber) ? Number(explicitNumber) : 0;
      const keep = Number.isSafeInteger(value) && value > 0 && !occupied.has(value);
      if (!keep) {
        do { value = ++inserted[kind]; } while (occupied.has(value));
      }
      occupied.add(value);
      return '<w:p>'+pPr+run(kind+' '+(keep ? explicitNumber : value)+' '+title)+'</w:p>';
    }
    const value = preceding.length + ++inserted[kind];
    if (template?.numbered) return `<w:p>${pPr}${run(title)}</w:p>`;
    const instruction = `SEQ ${template?.identifier || kind} \\* ARABIC`;
    return `<w:p>${pPr}${run(kind+' ')}<w:fldSimple w:instr="${instruction}" w:dirty="true">${run(value)}</w:fldSimple>${run(' '+title)}</w:p>`;
  };
  return (fragment, anchor, title,styles=[],chapter=1) => {
    const doc = cheerio.load(`<root>${fragment}</root>`,{xmlMode:true,decodeEntities:false});
    const decode = text => text.includes('&') ? cheerio.load(`<t>${text}</t>`, {xmlMode:true})('t').text() : text;
    const paragraphs = doc('root').children('w\\:p').toArray();
    // 仅合并紧邻图表的独立题注，保留普通说明段落和原稿内容。
    const takeCaption = (p, kind) => {
      if (!p.is('w\\:p') || p.find('w\\:drawing,w\\:pict,w\\:outlineLvl').length) return;
      const match = readCaption(kind, decode(p.find('w\\:t').text().trim()));
      if (!match?.title) return;
      p.remove();
      return match;
    };
    for (const node of doc('root').children('w\\:tbl,w\\:p').toArray()) {
      const block = doc(node);
      if (node.name === 'w:tbl') {
        formatTable(doc, block, anchor);
        const following = block.next();
        const name = takeCaption(block.prev(), '表') ||
          (!following.next().is('w\\:tbl') && takeCaption(following, '表'));
        block.before(caption(anchor, '表', name?.title || `${title}明细表`, 0, name?.number));
      } else if (block.find('w\\:drawing,w\\:pict').length) {
        const props = block.find('wp\\:docPr');
        const alt = decode(props.attr('descr') || props.attr('title') || '').trim();
        // 长 Mermaid 可能分片跨页，最后一片才添加题注，避免同一幅图占用多个编号。
        const slice = alt.match(/^(.+)（(\d+)\/(\d+)）$/u);
        const found=styles.findIndex(s=>s.alt===alt || (s.mermaid && s.alt===slice?.[1]));
        const splitDiagram = slice && styles[found]?.mermaid && styles[found].alt === slice[1];
        if (splitDiagram && Number(slice[2]) < Number(slice[3])) continue;
        const style=found<0?undefined:styles.splice(found,1)[0].style;
        if(style?.caption==='inside')continue;
        const requested = takeCaption(block.next(), '图');
        const name = requested?.title || (splitDiagram ? slice[1] : /^(图片|文档图片|image)$/i.test(alt) ? '' : alt);
        const part = splitDiagram ? '' : alt.match(/（\d+\/\d+）/u)?.[0] || '';
        const label = name.replace(/^图\s*[:：]\s*/, '') || `${title}示意图`;
        block.after(caption(anchor, '图', label.includes(part) ? label : label + part,style?.numbering==='chapter'?chapter:0,requested?.number));
      }
    }
    for (const node of paragraphs) {
      const p = doc(node);
      if (!node.parent || p.find('w\\:drawing,w\\:pict').length) continue;
      const styleId = p.children('w\\:pPr').children('w\\:pStyle').attr('w:val');
      const isHeading = p.children('w\\:pPr').children('w\\:outlineLvl').length || /heading|标题/i.test(styleId || '');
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
