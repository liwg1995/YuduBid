// 只核对项目已选资料中的文字出处，不把招标门槛、模型摘要、全局事实或其他章节当成证明。
const { bidScope } = require('./bidScopeWorkflow.cjs');
const { performanceValue } = require('./bidConsistency.cjs');
const { materialWarning } = require('../../src/shared/utils/bidderMaterials.mjs');

const titles = { certificate: '企业资质', project: '项目业绩', product: '产品参数' };
const suggestions = {
  certificate: '请核对本企业的有效证书原件、证书名称和编号。',
  project: '请核对项目全称、合同、验收记录及业绩归属。',
  product: '请核对同型号的产品手册或检测报告，确认参数、单位和测试条件。',
};
const clean = s => s.normalize('NFKC').replace(/[\s*]/g, '').toUpperCase();
const ignored = /招标(?:人|文件|要求|原文|条款)|采购(?:需求|文件|要求)|(?:投标人|供应商|产品|系统|设备)(?:应(?!用)|须|需|必须)|资格要求|评分标准|技术要求|最低要求|不具备|不具有|未(?:取得|获得|通过|完成|持有|达到)|不支持|尚未|计划|拟申请|拟取得|拟获得|将(?:完成|承建|承担|取得|实施|通过)|将于|预期|目标值|待(?:定|填|确认|核实)|【待|^示例|^例如|^引用|^假设|^参考案例/;
const holder = /(?:我方|我们|我单位|我司|我公司|本公司|本单位|本企业|投标人|本投标人|公司)(?:已|曾|先后|已经|目前|现)?/;
const certification = /(?:取得|获得|持有|拥有|具备|具有|通过|获评|获颁)(?:了)?(.{1,85}?(?:认证|资质|证书|许可证|高新技术企业)|(?:ISO(?:\/IEC)?\d{4,5}|CMMI\d|高新技术企业))/i;
const caseName = /(?:承担|承建|实施|完成|承接|交付|建设)(?:了|过|的)?[《“「]?([^，,；。》”」]{2,70}?(?:项目|工程|系统|平台))(?:[》”」]|[，,|:(]|$|已|[一二三四五]期)/;
const model = /(?<![A-Z0-9-])(?=[A-Z0-9-]{2,30}(?![A-Z0-9-]))[A-Z][A-Z0-9]*-?\d[A-Z0-9-]*(?![A-Z0-9-])/g;
const metricPattern = /(并发用户数?|并发人数|并发请求数?|并发|平均响应时间|响应时间|可用率|可用性|吞吐量|QPS|TPS|内存容量|内存|存储容量|硬盘容量|带宽|功耗|核心数|端口数|容量)[:|]?(?:为|是|达(?:到)?|支持)?(不低于|不少于|至少|≥|>=|不超过|不高于|至多|≤|<=|最多)?(\d{1,9}(?:\.\d{1,6})?)(个用户|用户|人|次\/秒|次\/S|次|个|毫秒|秒|MS|S|%|QPS|TPS|[KMGT]B(?:PS|\/S)?|W|核)?(?![A-Z\d.])/g;

function* sentences(content) {
  let fence, comment = false, line = 0;
  for (const raw of content.split(/\r?\n/)) {
    line++;
    const mark = raw.match(/^\s*(`{3,}|~{3,})/);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1].startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence) continue;
    if (comment || raw.includes('<!--')) {
      comment = raw.lastIndexOf('-->') <= raw.lastIndexOf('<!--');
      continue;
    }
    if (/^\s*(?:>|#|<)|`|!?\[[^\]]*\]\(/.test(raw)) continue;
    for (const fragment of raw.split(/[。；;！？]/)) {
      const quote = fragment.trim();
      if (quote.length < 4 || quote.length > 400 || ignored.test(quote)) continue;
      yield { quote, line, text: clean(quote) };
    }
  }
}

function* parameters(text) {
  // 型号和数值不能跨行拼接。共用一致性检查中的秒/毫秒、并发人数等换算。
  const normalized = text.replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(?:CPU|处理器)(?:为|:)?(\d+)核/g, '核心数$1核')
    .replace(/(\d+)并发用户/g, '并发用户数$1人')
    .replace(/支持(\d+(?:个用户|用户|人))(?:并发(?:访问)?|同时在线)/g, '并发用户数$1');
  const ids = [...new Set(normalized.match(model))].filter(id => !/^(?:QPS|TPS)\d+$/.test(id));
  for (const [, metric, bound = '', digits, unit = ''] of normalized.matchAll(metricPattern)) {
    let result = performanceValue(metric, bound + digits + unit);
    if (!result && /^(?:内存容量|内存|存储容量|硬盘容量|带宽|功耗|核心数|端口数|容量)$/.test(metric) && unit) {
      const sign = !bound ? '' : /^(不低于|不少于|至少|≥|>=)$/.test(bound) ? '≥' : '≤';
      result = { metric: metric === '内存容量' ? '内存' : metric, display: sign + Number(digits) + unit };
    }
    if (result) yield { metric: result.metric, display: result.display, ids };
  }
}

function* claims({ quote, text }, title) {
  const subject = text.match(holder);
  const assertion = subject ? text.slice(subject.index + subject[0].length) : text;
  const cert = assertion.match(certification);
  const listed = /^\|?(?:企业资质|证书名称|资质名称|持有证书)[:|]/.test(text) || /资质|证书/.test(title);
  if ((subject && cert) || (listed && /认证|资质|证书|许可证|ISO\d{4,5}|CMMI\d/.test(text))) {
    const label = cert?.[1] || text.replace(/^\|?(?:企业资质|证书名称|资质名称)[:|]/, '').split(/[,|]/).find(Boolean);
    if (label && !/^(?:证书名称|资质名称|资质证书)$/.test(label)) yield { kind: 'certificate', label };
  }
  const project = assertion.match(caseName);
  if (subject && /(?:完成|承建|承担|拥有|交付|实施).{0,18}[\d一二三四五六七八九十百]+(?:个|项|家|例).{0,15}(?:案例|项目|业绩|工程)/.test(text)) {
    yield { kind: 'project', label: '业绩数量', aggregate: true };
  } else if (subject && project) yield { kind: 'project', label: project[1] };
  else if (/^(?:项目业绩|合同业绩|成功案例|类似业绩|典型案例)[:|]/.test(text) ||
    (/业绩|成功案例/.test(title) && /项目|工程|合同金额/.test(text) && !/项目名称\|/.test(text))) {
    yield { kind: 'project', label: quote.slice(0, 42) };
  }
  if (/产品|系统|平台|设备|服务器|一体机|交换机|路由器|网关|型号|软件|数据库|存储阵列|性能指标|技术参数|并发用户|QPS|TPS/.test(text + title)) {
    for (const param of parameters(text)) yield { kind: 'product', label: param.metric, ...param };
  }
}

function supportingValues(text) {
  return text.match(/[A-Z]*-?\d[\dA-Z.-]*(?:万元|亿元|元|年|月|日|项|个)?/g) || [];
}

function matchMaterial(item, claim, text) {
  const name = clean(item.title);
  const detail = clean(item.detail || '');
  const standard = name.match(/ISO(?:\/IEC)?\d{4,5}|CMMI\d/)?.[0];
  const full = name.length >= 3 && text.includes(name);
  const standards = text.match(/ISO(?:\/IEC)?\d{4,5}|CMMI\d/g) || [];
  if (!full && !(standard && standards.includes(standard))) return;
  const ref = { kind: 'material', title: item.title, quote: (item.detail || item.title).slice(0, 300) };
  // 同名不能证明金额、验收状态或证书编号。必须匹配完整值，防止 150 万元误证 50 万元。
  const rest = text.replace(full ? name : standard, '');
  const savedValues = new Set(supportingValues(detail));
  let status = supportingValues(rest).every(value => savedValues.has(value)) ? 'found' : 'missing';
  if (claim.kind === 'certificate') {
    const code = text.match(/(?:证书)?编号[:为]?([A-Z0-9-]+)/)?.[1];
    const saved = detail.match(/编号:([A-Z0-9-]+)/)?.[1];
    if (/有效期:待核实/.test(detail) || /[一二三四五甲乙丙特]级/.test(rest) ||
        standards.length > 1 || /[、及和].{1,40}(?:证书|认证|资质)/.test(rest)) status = 'missing';
    if (code && code !== saved) status = saved ? 'conflict' : 'missing';
    if (code && saved) ref.value = saved;
  } else {
    const client = text.match(/(?:客户|甲方|业主|采购单位)(?:名称)?[:为]([^,|]{2,60})/)?.[1];
    const saved = detail.match(/客户:([^,]+)/)?.[1];
    const accepted = /已验收|通过验收|验收合格/.test(text);
    if (claim.aggregate || /[一二三四五六七八九十]期|[和及、].{1,35}(?:项目|工程)/.test(rest)) status = 'missing';
    if (accepted && !/已验收|通过验收|验收合格/.test(detail)) status = 'missing';
    if (accepted && /未(?:通过)?验收|验收不合格|验收未通过/.test(detail)) status = 'conflict';
    if (client && client !== saved) status = saved ? 'conflict' : 'missing';
  }
  return { status, ref };
}

const pause = () => new Promise(resolve => setImmediate(resolve));

async function productIndex(state, materials, wanted, readDocument, issues) {
  const index = new Map();
  if (!wanted.size) return index;
  async function scan(kind, name, content) {
    let scanned = 0;
    for (const { text, line, quote } of sentences(content)) {
      scanned += quote.length;
      if (scanned >= 32000) { await pause(); scanned = 0; }
      for (const param of parameters(text)) {
        if (!wanted.has(param.metric)) continue;
        const key = [param.metric, ...param.ids].join('/');
        if (!index.has(key)) index.set(key, new Map());
        const values = index.get(key);
        if (values.has(param.display)) continue;
        const title = kind === 'knowledge' ? name + ' · 第 ' + line + ' 行' : name;
        values.set(param.display, { kind, title, quote, value: param.display });
      }
    }
  }
  for (const item of materials) {
    if (item.kind === 'capability') await scan('material', item.title, item.detail || '');
  }
  for (const id of new Set(state.referenceKnowledgeDocumentIds || [])) {
    let doc;
    try { doc = await readDocument?.(id); } catch { /* 删除或读取失败时按不可用提示，不回退到其他文件。 */ }
    if (!doc?.text?.trim()) {
      issues.push({ category: 'facts', level: 'pending', title: '参考资料不可用',
        detail: '无法读取「' + (state.referenceKnowledgeNames?.[id] || '所选知识库文档') + '」的原文，产品参数核对可能不完整。请检查文档状态后刷新。',
        source: '', places: [] });
      continue;
    }
    if (!/招标文件|采购需求|招标要求|评分标准/.test(doc.name)) await scan('knowledge', doc.name, doc.text);
  }
  return index;
}

function productMatches(claim, index) {
  const values = index.get([claim.metric, ...claim.ids].join('/'));
  if (!values || claim.ids.length > 1) return [];
  const result = [];
  for (const [display, ref] of values) {
    result.push({ status: display === claim.display ? 'found' : 'conflict', ref });
    if (result.length === 3) break;
  }
  return result;
}

async function checkEvidence(state, chapters, issues, readDocument) {
  const options = state.contentGenerationOptions || {};
  const materials = bidScope(options) === 'technical' ? [] : (options.bidderMaterials || []).filter(item =>
    options.bidderCompanyId && item.companyId === options.bidderCompanyId && !materialWarning(item));
  const groups = new Map(), wanted = new Set(), traced = [];
  let scanned = 0;
  for (const chapter of chapters.values()) {
    for (const row of sentences(chapter.content || '')) {
      scanned += row.quote.length;
      if (scanned >= 32000) { await pause(); scanned = 0; }
      for (const claim of claims(row, chapter.title || '')) {
        if (claim.metric) wanted.add(claim.metric);
        const key = [claim.kind, claim.label, claim.display, row.quote].join('\n');
        if (!groups.has(key)) groups.set(key, { claim, text: row.text, places: [] });
        const { places } = groups.get(key);
        if (places.at(-1)?.id !== chapter.id) places.push({
          id: chapter.id, title: chapter.title || chapter.id, quote: row.quote, value: claim.display,
        });
      }
    }
  }
  const index = await productIndex(state, materials, wanted, readDocument, issues);
  for (const { claim, text, places } of groups.values()) {
    const { kind, label } = claim;
    const matches = kind === 'product' ? productMatches(claim, index) : materials
      .filter(item => item.kind === kind).map(item => matchMaterial(item, claim, text)).filter(Boolean);
    const status = matches.some(m => m.status === 'conflict') ? 'conflict'
      : matches.some(m => m.status === 'found') ? 'found' : 'missing';
    const found = status === 'found';
    const tag = found ? '找到出处' : status === 'conflict' ? '资料不一致' : '缺少佐证';
    let detail = '在所选资料中找到对应文字。请对照原件核实真实性及适用范围。';
    if (status === 'conflict') {
      const comparison = kind === 'product'
        ? '正文为 ' + claim.display + '，资料中为 ' + matches.map(m => m.ref.value).join('、') + '。'
        : '正文与所选资料中的信息不一致。';
      detail = comparison + suggestions[kind];
    } else if (!found) {
      detail = kind !== 'product' && bidScope(options) === 'technical'
        ? '技术标不引入企业资信，请人工核实该表述。' : '所选资料不足以佐证这项陈述。' + suggestions[kind];
    }
    (found ? traced : issues).push({
      category: 'facts', level: found ? 'traced' : status === 'conflict' ? 'important' : 'review',
      title: (found ? '' : tag + ' · ') + titles[kind] + ' · ' + label.slice(0, 48), detail, source: '', places,
      evidence: { kind, status }, references: matches.slice(0, 3).map(m => m.ref),
    });
  }
  return traced;
}

module.exports = { checkEvidence };
