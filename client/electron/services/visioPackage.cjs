const AdmZip = require('adm-zip');
const { escapeXml, paths, noFill, routing } = require('../../src/shared/utils/visioLayout.mjs');

const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const ns = `xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="${rel}" xml:space="preserve"`;
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const inch = mm => Number((mm / 25.4).toFixed(10));
const cell = (name, value, formula) => `<Cell N="${name}" V="${value}"${formula ? ` F="${formula}"` : ''}/>`;
const cells = entries => Object.entries(entries).map(([name, value]) => cell(name, value)).join('');

function geometry(width, height, shape, route, empty=false) {
  const sections = route ? [routing(route)] : paths(shape);
  let index = 0;
  const rows = sections.flatMap(points => points.map(([fx, fy, dx=0], i) => {
    // 布局以左上角为原点，连接线自身的宽高则已经带方向。
    const x = Number(fx.toFixed(8));
    const y = Number((route ? fy : 1 - fy).toFixed(8));
    return `<Row T="${i ? 'LineTo' : 'MoveTo'}" IX="${++index}">${cell('X', inch(width * x + dx), 'Width*' + x + (dx ? (dx>0 ? '+' : '') + inch(dx) : ''))
      + cell('Y', inch(height * y), 'Height*' + y)}</Row>`;
  }));
  return '<Section N="Geometry" IX="0">' + cells({ NoFill: Number(empty || !!route || noFill(shape)),
    NoLine: Number(shape === 'text'), NoShow: 0, NoSnap: 0, NoQuickDrag: 0 }) + rows.join('') + '</Section>';
}

function nodeXml(node, height, font, children, parent, media) {
  const x=node.x-(parent?.x || 0), y=node.y-(parent?.y || 0);
  const { id, w, h, ports, stroke, fill, ink, pt, bold, lines } = node;
  const position = cells({ PinX: inch(x + w / 2), PinY: inch(height - y - h / 2), Width: inch(w), Height: inch(h) })
    + cell('LocPinX', inch(w / 2), 'Width*0.5') + cell('LocPinY', inch(h / 2), 'Height*0.5');
  if (node.image) {
    const imageId = media.get(node.image);
    return `<Shape ID="${id}" Type="Foreign" LineStyle="0" FillStyle="0" TextStyle="0">${position}`
      + cells({LinePattern:0,FillPattern:0,ImgOffsetX:0,ImgOffsetY:0,LockAspect:1})
      + cell('ImgWidth',inch(w),'Width') + cell('ImgHeight',inch(h),'Height')
      + geometry(w,h,'text')
      + `<ForeignData ForeignType="Bitmap" CompressionType="${node.image.format.toUpperCase()}"><Rel r:id="${imageId}"/></ForeignData></Shape>`;
  }
  const style = cells({
    ...(children && {DisplayMode:1, SelectMode:1}),
    Angle: 0, FlipX: 0, FlipY: 0, ResizeMode: 0, ObjType: 1,
    LineWeight: inch(node.weight), LineColor: stroke, LinePattern: node.weight ? node.shape === 'lifeline' ? 2 : 1 : 0,
    FillPattern: node.noFill || noFill(node.shape) ? 0 : 1, FillForegnd: fill, Rounding: inch(node.round),
    LeftMargin: inch(node.leftInset || 0), RightMargin: 0, TopMargin: inch(node.topInset || 0), BottomMargin: 0, VerticalAlign: 1,
  });
  const connections = ports.map(({ fx, fy }, i) =>
    `<Row IX="${i}" T="Connection">${cell('X', inch(w * fx), 'Width*' + fx)}${
      cell('Y', inch(h * (1-fy)), 'Height*' + (1-fy))}${cells({ DirX: 0, DirY: 0, Type: 0, AutoGen: 1 })}</Row>`);
  const character = cells({ Font: font, Color: ink, Style: Number(bold), FontScale: 1, AsianFont: font, LangID: 'zh-CN' });
  const paragraph = cells({ IndFirst: 0, IndLeft: 0, IndRight: 0, SpLine: -1.25, SpBefore: 0, SpAfter: 0, HorzAlign: 1 });
  return `<Shape ID="${id}" Type="${children ? 'Group' : 'Shape'}" LineStyle="0" FillStyle="0" TextStyle="0">${position}${style}`
    + `<Section N="Character"><Row IX="0">${character}<Cell N="Size" V="${pt / 72}" U="PT"/></Row></Section>`
    + `<Section N="Paragraph"><Row IX="0">${paragraph}</Row></Section>`
    + (ports.length ? `<Section N="Connection">${connections.join('')}</Section>` : '')
    + geometry(w, h, node.shape, undefined, node.noFill) + `<Text><cp IX="0"/><pp IX="0"/>${escapeXml(lines.join('\n'))}\n</Text>`
    + (children ? '<Shapes>' + children.map(child => nodeXml(child, h, font, child.children, node, media)).join('') + '</Shapes>' : '')
    + '</Shape>';
}

// Visio 以左下为原点。连接线的宽高是有符号的端点差，移动节点时折点随之重算。
function connectorXml(id, { start, end, route, arrow: directed, reply }, { height, arrow }, connects) {
  const w = end.x - start.x, h = start.y - end.y;
  const position = cell('PinX', inch((start.x + end.x) / 2), 'GUARD((BeginX+EndX)/2)')
    + cell('PinY', inch(height - (start.y + end.y) / 2), 'GUARD((BeginY+EndY)/2)')
    + cell('Width', inch(w), 'GUARD(EndX-BeginX)') + cell('Height', inch(h), 'GUARD(EndY-BeginY)')
    + cell('LocPinX', inch(w / 2), 'GUARD(Width*0.5)') + cell('LocPinY', inch(h / 2), 'GUARD(Height*0.5)');
  const ends = [start, end].map((port, i) => {
    const prefix = i ? 'End' : 'Begin';
    const row = port.index + 1;
    const ref = `Sheet.${port.id}!Connections.`;
    const formula = `PAR(PNT(${ref}X${row},${ref}Y${row}))`;
    connects.push(`<Connect FromSheet="${id}" FromCell="${prefix}X" FromPart="${i ? 12 : 9}" ToSheet="${port.id}" ToCell="Connections.X${row}" ToPart="${100 + port.index}"/>`);
    return cell(prefix + 'X', inch(port.x), formula) + cell(prefix + 'Y', inch(height - port.y), formula)
      + cell(i ? 'EndTrigger' : 'BegTrigger', 2, `_XFTRIGGER(Sheet.${port.id}!EventXFMod)`);
  });
  const style = cells({ ObjType: 2, NoAlignBox: 1, GlueType: 2, ConFixedCode: 2, ShapeRouteStyle: 1,
    LinePattern: reply ? 2 : 1, LineColor: arrow, LineWeight: inch(.42), EndArrow: reply ? 1 : directed ? 4 : 0, EndArrowSize: 1, FillPattern: 0 });
  return `<Shape ID="${id}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">${position}${ends.join('')}${style}${geometry(w, h, 'line', route)}</Shape>`;
}

function buildVisio(layout) {
  const zip = new AdmZip();
  const font = layout.font.split(',')[0];
  const add = (name, data) => zip.addFile(name, Buffer.from(xml + data, 'utf8'));
  function relationship(name, type, target, extra = '') {
    add(name, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/${type}" Target="${target}"/>${extra}</Relationships>`);
  }
  add('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/>'
    + '<Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>'
    + '<Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>'
    + '<Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/></Types>');
  relationship('_rels/.rels', 'document', 'visio/document.xml');
  relationship('visio/_rels/document.xml.rels', 'pages', 'pages/pages.xml',
    '<Relationship Id="rId2" Type="http://schemas.microsoft.com/visio/2010/relationships/windows" Target="windows.xml"/>');
  add('visio/windows.xml', `<Windows ${ns} ClientWidth="0" ClientHeight="0"/>`);
  relationship('visio/pages/_rels/pages.xml.rels', 'page', 'page1.xml');
  add('visio/document.xml', `<VisioDocument ${ns}><DocumentSettings TopPage="0" DefaultTextStyle="0" DefaultLineStyle="0" DefaultFillStyle="0"><GlueSettings>9</GlueSettings></DocumentSettings>`
    + '<FaceNames><FaceName NameU="' + font + '" Flags="324" CharSets="536936959 539492352"/></FaceNames>'
    + '<StyleSheets><StyleSheet ID="0" NameU="No Style" Name="无样式">'
    + cells({ EnableLineProps: 1, EnableFillProps: 1, EnableTextProps: 1, VerticalAlign: 1 })
    + '</StyleSheet></StyleSheets></VisioDocument>');
  const page = cells({ PageWidth: inch(layout.width), PageHeight: inch(layout.height), PageScale: inch(1),
    DrawingScale: inch(1), DrawingResizeType: 0, OnPage: 1, PagesX: 1, PagesY: 1 });
  add('visio/pages/pages.xml', `<Pages ${ns}><Page ID="0" NameU="Page-1" Name="图稿"><PageSheet>${page}</PageSheet><Rel r:id="rId1"/></Page></Pages>`);
  const media = new Map();
  const refs = [];
  for (const {image} of layout.nodes) {
    if (!image || media.has(image)) continue;
    const id = 'rId'+(media.size+1);
    const name = 'device'+(media.size+1)+'.'+image.format;
    zip.addFile('visio/media/'+name,Buffer.from(image.data,'base64'));
    refs.push(`<Relationship Id="${id}" Type="${rel}/image" Target="../media/${name}"/>`);
    media.set(image,id);
  }
  if (refs.length) add('visio/pages/_rels/page1.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${refs.join('')}</Relationships>`);
  const connects = [];
  // 只组合明确标记的容器，连接点保留在组上，外部连线仍在页面坐标系中。
  const nested = new Set(layout.nodes.flatMap(node => node.children || []));
  const shapes = layout.nodes.filter(node => !nested.has(node)).map(node => nodeXml(node, layout.height, font, node.children, null, media))
    .concat(layout.edges.map((edge, i) => connectorXml(layout.nodes.length + i + 1, edge, layout, connects)));
  add('visio/pages/page1.xml', `<PageContents ${ns}><Shapes>${shapes.join('')}</Shapes>`
    + (connects.length ? `<Connects>${connects.join('')}</Connects>` : '') + '</PageContents>');
  return zip.toBuffer();
}

module.exports = { buildVisio };
