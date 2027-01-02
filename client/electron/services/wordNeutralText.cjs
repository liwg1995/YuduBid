const AdmZip = require('adm-zip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const { legacyName: LEGACY_NAME, neutralName: NEUTRAL_NAME, neutralText: neutralWordText } = require('../../src/shared/utils/neutralText.mjs');

function hasWordSignature(zip) {
  return zip.getEntries().some(entry => /^_xmlsignatures\//i.test(entry.entryName));
}

function signedWordError(action) {
  return new Error(`原件含数字签名，${action}会使签名失效，请先提供未签名的 DOCX 副本。`);
}

function neutralizeWordPackage(zip) {
  const signed = hasWordSignature(zip);
  let updated = false;
  for (const entry of zip.getEntries()) {
    if (!/^(?:word\/(?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml|docProps\/(?:core|app)\.xml)$/.test(entry.entryName)) continue;
    const xml = zip.readAsText(entry, 'utf8');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    let changed = false;
    const replaceNode = (node) => {
      const text = neutralWordText(node.data);
      if (text === node.data) return;
      node.data = node.nodeValue = text;
      changed = true;
    };
    for (const paragraph of Array.from(doc.getElementsByTagNameNS(WORD, 'p'))) {
      const spans = [];
      let text = '';
      for (const element of Array.from(paragraph.getElementsByTagNameNS(WORD, 't'))) {
        let parent = element.parentNode;
        while (parent && !(parent.namespaceURI === WORD && parent.localName === 'p')) parent = parent.parentNode;
        if (parent !== paragraph) continue;
        for (const node of Array.from(element.childNodes)) {
          if (node.nodeType !== 3) continue;
          spans.push({ node, start: text.length, end: text.length + node.data.length });
          text += node.data;
        }
      }
      for (const match of [...text.matchAll(LEGACY_NAME)].reverse()) {
        const start = match.index;
        const end = start + match[0].length;
        for (const span of spans) {
          if (span.end <= start || span.start >= end) continue;
          const value = span.node.data.slice(0, Math.max(0, start - span.start))
            + (span.start <= start ? NEUTRAL_NAME : '')
            + span.node.data.slice(Math.min(span.end, end) - span.start);
          span.node.data = span.node.nodeValue = value;
        }
        changed = true;
      }
    }

    for (const element of Array.from(doc.getElementsByTagName('*'))) {
      for (const attr of Array.from(element.attributes)) {
        if (!['descr', 'title', 'alt'].includes(attr.localName)) continue;
        const text = neutralWordText(attr.value);
        if (text === attr.value) continue;
        element.setAttributeNS(attr.namespaceURI, attr.name, text);
        changed = true;
      }
      if (entry.entryName.startsWith('docProps/') || (element.namespaceURI === WORD && element.localName === 'delText')) {
        for (const node of Array.from(element.childNodes)) {
          if (node.nodeType === 3) replaceNode(node);
        }
      }
    }
    if (changed) {
      if (signed) throw signedWordError('替换文档中的旧名称');
      zip.updateFile(entry.entryName, Buffer.from(new XMLSerializer().serializeToString(doc), 'utf8'));
      updated = true;
    }
  }
  return updated;
}

function neutralizeWordBuffer(buffer) {
  const zip = new AdmZip(buffer);
  // 原文无需处理时避免重新压缩，尤其要保留只读合并的已签名商务卷原字节。
  return neutralizeWordPackage(zip) ? zip.toBuffer() : buffer;
}

module.exports = { neutralWordText, neutralizeWordBuffer, neutralizeWordPackage, hasWordSignature, signedWordError };
