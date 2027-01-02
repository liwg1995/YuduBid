const AdmZip = require('adm-zip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { keepBidSignatures } = require('./bidWordPagination.cjs');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

function readXml(zip, name) {
  const entry = zip.getEntry(name);
  const fail = () => { throw new Error('Word 文档结构无效'); };
  if (!entry) fail();
  return new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } })
    .parseFromString(zip.readAsText(entry, 'utf8'), 'application/xml');
}

function openBusinessWord(buffer) {
  try {
    const zip = new AdmZip(buffer);
    const doc = readXml(zip, 'word/document.xml');
    if (!doc.getElementsByTagNameNS(WORD, 'body').length) throw new Error('缺少正文');
    readXml(zip, '[Content_Types].xml');
  } catch {
    throw new Error('请选择可打开的商务标 .docx 文件');
  }
}

const children = node => Array.from(node?.childNodes || []).filter(child => child.nodeType === 1);
const childNamed = (node, name) => children(node).find(child => child.namespaceURI === WORD && child.localName === name);

// 主文档最后的 sectPr 始终属于最后一节。把技术卷的分节属性移到卷末段，
// 商务卷的纸张和页边距独立设置，不将附件内的页眉页脚关系 ID 复制到主文档。
function separateVolumes(doc, body, businessBody) {
  const section = childNamed(body, 'sectPr');
  const businessSection = childNamed(businessBody, 'sectPr');
  const last = children(body).filter(node => node !== section).at(-1);
  let properties = childNamed(last, 'pPr');
  if (last?.namespaceURI !== WORD || last.localName !== 'p' || childNamed(properties, 'sectPr')) {
    const boundary = body.insertBefore(doc.createElementNS(WORD, 'w:p'), section || null);
    properties = boundary.appendChild(doc.createElementNS(WORD, 'w:pPr'));
    const spacing = properties.appendChild(doc.createElementNS(WORD, 'w:spacing'));
    for (const [key, value] of Object.entries({ before: '0', after: '0', line: '1', lineRule: 'exact' })) {
      spacing.setAttributeNS(WORD, 'w:' + key, value);
    }
  } else if (!properties) {
    properties = last.insertBefore(doc.createElementNS(WORD, 'w:pPr'), last.firstChild);
  }
  properties.insertBefore(section || doc.createElementNS(WORD, 'w:sectPr'), childNamed(properties, 'pPrChange') || null);
  const final = body.appendChild(doc.createElementNS(WORD, 'w:sectPr'));
  final.appendChild(doc.createElementNS(WORD, 'w:type')).setAttributeNS(WORD, 'w:val', 'nextPage');
  for (const name of ['pgSz', 'pgMar', 'paperSrc', 'pgNumType', 'cols', 'vAlign', 'textDirection', 'docGrid']) {
    const prop = childNamed(businessSection, name) || (['pgSz', 'pgMar'].includes(name) && childNamed(section, name));
    if (prop) final.appendChild(doc.importNode(prop, true));
  }
  return final;
}

function combineBidWord(technicalBuffer, businessBuffer) {
  const zip = new AdmZip(technicalBuffer);
  const doc = readXml(zip, 'word/document.xml');
  const relationships = readXml(zip, 'word/_rels/document.xml.rels');
  const types = readXml(zip, '[Content_Types].xml');
  const body = doc.getElementsByTagNameNS(WORD, 'body')[0];
  const business = new AdmZip(businessBuffer);
  const businessDoc = readXml(business, 'word/document.xml');
  const section = separateVolumes(doc, body, businessDoc.getElementsByTagNameNS(WORD, 'body')[0]);
  const existingIds = new Set(Array.from(relationships.getElementsByTagNameNS(PACKAGE_REL, 'Relationship'))
    .map((item) => item.getAttribute('Id')));
  let sequence = 1;
  while (existingIds.has(`rIdBusinessVolume${sequence}`) || zip.getEntry(`word/business-volume-${sequence}.docx`)) sequence += 1;
  const id = `rIdBusinessVolume${sequence}`;
  const target = `business-volume-${sequence}.docx`;

  const rel = relationships.createElementNS(PACKAGE_REL, 'Relationship');
  rel.setAttribute('Id', id);
  rel.setAttribute('Type', `${OFFICE_REL}/aFChunk`);
  rel.setAttribute('Target', target);
  relationships.documentElement.appendChild(rel);

  const type = types.createElementNS(TYPES, 'Override');
  type.setAttribute('PartName', `/word/${target}`);
  type.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  types.documentElement.appendChild(type);

  const chunk = doc.createElementNS(WORD, 'w:altChunk');
  chunk.setAttributeNS(OFFICE_REL, 'r:id', id);
  body.insertBefore(chunk, section || null);

  const serializer = new XMLSerializer();
  // 只改嵌入副本，不破坏已带数字签名的包，保留原卷内部各节及其资源。
  if (!business.getEntries().some(entry => /^_xmlsignatures\//i.test(entry.entryName)) && keepBidSignatures(businessDoc)) {
    business.updateFile('word/document.xml', Buffer.from(serializer.serializeToString(businessDoc), 'utf8'));
    businessBuffer = business.toBuffer();
  }
  for (const [name, xml] of [
    ['word/document.xml', doc],
    ['word/_rels/document.xml.rels', relationships],
    ['[Content_Types].xml', types],
  ]) zip.updateFile(name, Buffer.from(serializer.serializeToString(xml), 'utf8'));
  zip.addFile(`word/${target}`, businessBuffer);
  return zip.toBuffer();
}

module.exports = { combineBidWord, openBusinessWord };
