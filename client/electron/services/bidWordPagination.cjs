// 只调整签章栏的分页属性。保留原文、空行、手动分页和签章图片。
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const elements = node => Array.from(node.childNodes).filter(child => child.nodeType === 1);
const is = (node, name) => node.namespaceURI === WORD && node.localName === name;
const has = (node, name) => node.getElementsByTagNameNS(WORD, name).length > 0;
const role = /^(?:投标人|响应人|竞标人|供应商|投标单位|响应单位|单位名称|法定代表人(?:或其?授权(?:委托)?(?:代表|代理人))?|授权(?:委托)?(?:代理人|代表)|委托代理人|被授权人|负责人|项目负责人|签字人|签名|签字|签章|盖章)(?:名称)?(?:[：:]|[（(](?:签|盖|公章))/;
const seal = /(?:^|[（(])(?:签字|签名|签章|盖章|加盖公章|盖公章|公章)(?:或(?:盖章|签章|签字|签名))?[）)]?[：:]?[_＿]*$/;
const date = /^(?:(?:投标|签署|签字|填报|填写|递交)?日期[：:][\d_＿年月日./－—-]*|[\d_＿]*年[\d_＿]*月[\d_＿]*日)$/;

function hasBidSignatureLabel(value) {
  const text = value.replace(/\s/g, '');
  return role.test(text) || seal.test(text);
}

function classify(block) {
  if (!is(block, 'p') || ['sectPr', 'pageBreakBefore', 'numPr', 'outlineLvl', 'drawing', 'object', 'pict', 'fldChar'].some(name => has(block, name))) return null;
  if (Array.from(block.getElementsByTagNameNS(WORD, 'br')).some(br => ['page', 'column'].includes(br.getAttributeNS(WORD, 'type')))) return null;
  const text = Array.from(block.getElementsByTagNameNS(WORD, 't'), t => t.textContent).join('').replace(/\s/g, '');
  if (!text) return 'blank';
  if (text.length > 160) return null;
  if (date.test(text)) return 'date';
  if (hasBidSignatureLabel(text) && !/[。！？；]/.test(text)) return 'signature';
  return 'prose';
}

function keep(block, name) {
  const doc = block.ownerDocument;
  let props = elements(block).find(node => is(node, 'pPr'));
  if (!props) props = block.insertBefore(doc.createElementNS(WORD, 'w:pPr'), block.firstChild);
  const children = elements(props);
  if (children.some(node => is(node, name))) return false;
  const next = children.find(node => !is(node, 'pStyle') && !is(node, 'keepNext'));
  props.insertBefore(doc.createElementNS(WORD, 'w:' + name), next || null);
  return true;
}

function keepBidSignatures(doc) {
  const body = doc.getElementsByTagNameNS(WORD, 'body')[0];
  const blocks = elements(body);
  const types = blocks.map(classify);
  let changed = false;
  for (let i = 0; i < blocks.length; i++) {
    if (types[i] !== 'signature') continue;
    let last = i;
    // 短签章组可含少量留白，遇日期或独立块即结束，不能把整份表单锁在一页。
    for (let j = i + 1; j < Math.min(i + 8, blocks.length); j++) {
      if (types[j] === 'blank' && j - last <= 2) continue;
      if (types[j] !== 'signature' && types[j] !== 'date') break;
      last = j;
      if (types[j] === 'date') break;
    }
    if (last === i && !/签字|签名|签章|盖章|公章/.test(blocks[i].textContent.replace(/\s/g, ''))) continue;
    const previous = types[i - 1] === 'blank' ? i - 2 : i - 1;
    if (types[previous] === 'prose') {
      for (let j = previous; j < i; j++) changed = keep(blocks[j], 'keepNext') || changed;
    }
    for (let j = i; j <= last; j++) {
      if (j < last) changed = keep(blocks[j], 'keepNext') || changed;
      changed = keep(blocks[j], 'keepLines') || changed;
    }
    i = last;
  }
  return changed;
}

module.exports = { keepBidSignatures, hasBidSignatureLabel };
