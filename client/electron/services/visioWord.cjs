const { randomUUID } = require('node:crypto');
const AdmZip = require('adm-zip');
const { readVisio } = require('./visioFigure.cjs');
const { buildVisio } = require('./visioPackage.cjs');

const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// 仅替换此次导出登记过的 drawing。即使图片相同，每次插入也要有独立的编辑对象。
function registerVisio(objects, file, preview, width, height, layout = readVisio(file, preview)) {
  const name = 'visio-' + randomUUID();
  objects.set(name, { data: buildVisio(layout), width, height });
  return { name, pt: Math.min(...layout.nodes.filter(n=>n.lines.length).map(n=>n.pt)) };
}

function objectXml({ width, height }, index, imageRid, objectRid, includeType) {
  const id = '_x0000_i' + (1024 + index);
  const style = `width:${width * .75}pt;height:${height * .75}pt`;
  return `<w:object xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="${relationships}" w:dxaOrig="${width * 15}" w:dyaOrig="${height * 15}">`
    + (includeType ? '<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f">'
      + '<v:stroke joinstyle="miter"/><v:formulas>'
      + ['if lineDrawn pixelLineWidth 0', 'sum @0 1 0', 'sum 0 0 @1', 'prod @2 1 2',
        'prod @3 21600 pixelWidth', 'prod @3 21600 pixelHeight', 'sum @0 0 1', 'prod @6 1 2',
        'prod @7 21600 pixelWidth', 'sum @8 21600 0', 'prod @7 21600 pixelHeight', 'sum @10 21600 0']
        .map(eqn => `<v:f eqn="${eqn}"/>`).join('')
      + '</v:formulas><v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/><o:lock v:ext="edit" aspectratio="t"/></v:shapetype>' : '')
    + `<v:shape id="${id}" type="#_x0000_t75" style="${style}" o:ole=""><v:imagedata r:id="${imageRid}" o:title="Visio"/></v:shape>`
    + `<o:OLEObject Type="Embed" ProgID="Visio.Drawing.15" ShapeID="${id}" DrawAspect="Content" ObjectID="_${1541368300 + index}" r:id="${objectRid}"/></w:object>`;
}

function embedVisio(buffer, objects) {
  if (!objects.size) return buffer;
  const zip = new AdmZip(buffer);
  embedVisioInZip(zip, objects);
  return zip.toBuffer();
}

// 原方案可能已有嵌入对象、图片和同名关系。保留其编号、目标路径及文件内容。
function embedVisioInZip(zip, objects) {
  if (!objects.size) return;
  const xml = zip.readAsText('word/document.xml');
  const relationshipsXml = zip.readAsText('word/_rels/document.xml.rels');
  const used = new Set([...xml.matchAll(/\b(?:id|ObjectID|ShapeID)=["']([^"']+)["']/g),
    ...relationshipsXml.matchAll(/\bId=["']([^"']+)["']/g)].map(match => match[1]));
  const paths = new Set(zip.getEntries().map(entry => entry.entryName.toLowerCase()));
  let index = 0;
  const rels = [], types = [];
  const document = xml.replace(/<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>/g, drawing => {
    const key = drawing.match(/<wp:docPr\b[^>]*\bname="(visio-[\da-f-]{36})"/)?.[1];
    const object = objects.get(key);
    if (!object) return drawing;
    const imageRid = drawing.match(/<a:blip\b[^>]*\br:embed="([\w-]+)"/)?.[1];
    if (!imageRid) throw Error('Visio 预览图关系缺失，无法嵌入可编辑图稿');
    do { index++; } while (used.has('rIdVisio'+index) || used.has('_x0000_i'+(1024+index)) ||
      used.has('_'+(1541368300+index)) || paths.has('word/embeddings/visiodrawing'+index+'.vsdx'));
    const target = `embeddings/VisioDrawing${index}.vsdx`;
    const rid = `rIdVisio${index}`;
    zip.addFile('word/' + target, object.data);
    rels.push(`<Relationship Id="${rid}" Type="${relationships}/package" Target="${target}"/>`);
    types.push(`<Override PartName="/word/${target}" ContentType="application/vnd.ms-visio.drawing"/>`);
    objects.delete(key);
    return objectXml(object, index, imageRid, rid, rels.length === 1 && !used.has('_x0000_t75'));
  });
  if (objects.size) throw Error('Word 文档未能定位全部 Visio 对象，请重新导出');
  zip.updateFile('word/document.xml', Buffer.from(document));
  for (const [file, tag, items] of [
    ['word/_rels/document.xml.rels', '</Relationships>', rels],
    ['[Content_Types].xml', '</Types>', types],
  ]) {
    const content = zip.readAsText(file);
    if (!content.includes(tag)) throw Error('Word 文件缺少 Visio 嵌入所需的文档结构');
    zip.updateFile(file, Buffer.from(content.replace(tag, items.join('') + tag)));
  }
  const settings = zip.readAsText('word/settings.xml');
  if (settings && settings.includes('<w:updateFields')) {
    zip.updateFile('word/settings.xml', Buffer.from(settings.replace(/<w:updateFields\b[^>]*(?:\/>|>[\s\S]*?<\/w:updateFields>)/g, '')));
  }
}

module.exports = { registerVisio, embedVisio, embedVisioInZip };
