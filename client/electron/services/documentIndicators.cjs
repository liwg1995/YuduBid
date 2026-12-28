const { scoringRules, scoringPoints } = require('../../src/shared/utils/scoringRules.mjs');
const { bidScope } = require('./bidScopeWorkflow.cjs');
const { chapterIndicatorText } = require('../../src/shared/prompts/documentOutline.cjs');

const technicalHeading = /技术(?:指标|要求|参数|规格|标准|需求)|性能(?:要求|指标)|功能(?:要求|需求|指标)|采购需求|建设内容|验收|交付要求|服务(?:要求|标准)|安全要求/;
const otherHeading = /评审|评分|评标|报价|投标人须知|资格|商务|招标公告|合同条款/;
const threshold = /[≥≤><]|至少|不得[低少高多]于|不[少低小大高多]于|不超过|以上|以内|并发|吞吐量|响应时间|可用性|验收|应(?:当|具备|提供|支持|满足)|须(?:具备|提供|支持|满足)/;
const excluded = /评分|得\s*[\d.]+\s*分|分值|预算|单价|报价|保证金|投标人资格|联系人|联系电话|开户行|电子邮箱|身份证|统一社会信用代码/;

const deliveryLabels = {
  implementation_period: '交付期限', delivery_scope: '交付范围', delivery_location: '交付地点',
  acceptance_requirements: '验收要求', warranty_period: '质保期', after_sales_service: '售后服务',
  response_time: '响应时限', training_requirements: '培训要求', documentation_requirements: '文档交付要求',
};

function addClause(clauses, title, standard) {
  if (!clauses.has(standard)) clauses.set(standard, { id: 'T' + (clauses.size + 1), title: title.slice(0, 36), standard });
}

function collectDelivery(text, clauses) {
  let facts;
  try { facts = JSON.parse(text); } catch { return collectClauses(text, clauses); }
  for (const [key, title] of Object.entries(deliveryLabels)) {
    const value = String(facts?.[key] ?? '').trim();
    if (!value || /^(?:原文|招标文件)?(?:未提及|没有提及|未明确|无|暂无)[。.]?$/.test(value)) continue;
    addClause(clauses, title, title + '\n' + value);
  }
}

const splitRow = line => line.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());

// 只读取工作区已选标段。技术参数常以表格表达，保留列名、单位和所属小节。
function collectClauses(markdown, clauses) {
  const input = String(markdown || '').replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, table => {
    const $ = require('cheerio').load(table);
    return '\n' + $('tr').toArray().map(row =>
      '| ' + $(row).children('th,td').toArray().map(cell => $(cell).text().trim()).join(' | ') + ' |').join('\n') + '\n';
  });
  const headings = [];
  let header = '';
  const lines = input.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim().replace(/\*{2}|<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
    if (!line || /^!\[/.test(line)) { header = ''; continue; }
    const heading = line.match(/^(#{1,6})\s*(.+)$/);
    const table = line.includes('|');
    if (!table) header = '';
    if (heading || (!table && line.length < 36 && /(?:要求|参数|规格|指标|标准|需求|须知|条款)[：:]?$/.test(line))) {
      const level = heading?.[1].length || 1;
      headings.length = level - 1;
      headings.push(heading?.[2] || line);
      continue;
    }
    if (table && /^[|:\s-]+$/.test(line)) continue;
    if (table && !header && (/^\s*\|?[\s:-]+\|[\s|:-]+$/.test(lines[index + 1] || '') ||
      /指标名称|参数名称|技术要求|指标值|验收标准|最低要求|规格型号|序号/.test(line) && !/[≥≤<>]|\d/.test(line))) {
      header = line;
      continue;
    }
    const topic = headings.findLast(part => technicalHeading.test(part) || otherHeading.test(part)) || '';
    if (otherHeading.test(topic) || excluded.test(line) || excluded.test(header)) continue;
    if (!topic && !technicalHeading.test(line + header) && !threshold.test(line)) continue;
    if (line.length < 4 || /^[-_\s]+$/.test(line)) continue;
    const section = headings.filter(Boolean).slice(-2).join(' / ');
    const cells = splitRow(line);
    const name = cells.find(cell => cell && !/^[\d.、]+$/.test(cell)) || line;
    const columns = header && splitRow(header);
    const detail = columns && columns.length === cells.length
      ? cells.map((cell, i) => cell && [columns[i], cell].filter(Boolean).join('　')).filter(Boolean).join('\n')
      : [header, line].filter(Boolean).join('\n');
    const title = name.replace(/^(?:[-*•]\s*|\d+[.、]\s*)/, '').split(/[，。；：:]/)[0] || section || name;
    addClause(clauses, title, [section, detail].filter(Boolean).join('\n'));
  }
}

function documentIndicators(plan, tender) {
  const scope = bidScope(plan.contentGenerationOptions);
  const technical = plan.techRequirements || plan.bidAnalysisTasks?.techRequirements?.content || '';
  const business = plan.bidAnalysisTasks?.businessScoring?.content || '';
  const scoreText = scope === 'business' ? business : scope === 'complete' ? [technical, business].join('\n') : technical;
  const scores = scoringRules(scoreText).map(({ title, standard, details }, i) => {
    const weight = details.match(/【权重\/分值】[ \t*]*[:：][ \t*]*([^\n]+)/)?.[1].trim();
    return { id: 'R' + (i + 1), title, standard: standard ? [weight, standard].filter(Boolean).join('\n') : details };
  });
  const delivery = plan.bidAnalysisTasks?.deliveryAndServiceRequirements?.content || '';
  const clauses = new Map();
  if (scope !== 'business') {
    if (plan.tenderFile?.writing) {
      for (const line of tender.split('\n')) {
        const match = line.match(/^【(?:技术要求|强制参数|交付验收|编制格式|技术评分)】(.+)$/);
        if (match) addClause(clauses, match[1].split(/[：:　]/)[0], line);
      }
    } else collectClauses(tender, clauses);
    if (delivery) collectDelivery(delivery, clauses);
    if (!scores.length && technical) collectClauses(technical, clauses);
  }
  const requirements = !scores.length ? scoreText : scope === 'complete' && !scoringRules(business).length ? business : '';
  return { scores, clauses: [...clauses.values()], requirements, delivery };
}

// 超长技术清单按本批标题、上级路径和下级主题的词组重合度选取，保留条文原文。
function batchIndicators({ scores, clauses }, chapters) {
  let budget = 16000;
  const sizeOf = rule => rule.title.length + rule.standard.length + 45;
  if (clauses.reduce((sum, rule)=>sum + sizeOf(rule), 0) <= budget) return [...scores, ...clauses];
  const terms = new Set();
  for (const chapter of chapters) {
    for (const name of [chapter.title, ...chapter.parents, ...chapter.children]) {
      for (let i = 1; i < name.length; i++) terms.add(name.slice(i - 1, i + 1).toLowerCase());
    }
  }
  const weighted = clauses.map(rule => {
    const text = rule.standard.toLowerCase();
    let weight = 0;
    const seen = new Set();
    for (let i = 1; i < text.length; i++) {
      const term = text.slice(i - 1, i + 1);
      if (terms.has(term) && !seen.has(term)) { seen.add(term); weight++; }
    }
    return { rule, weight };
  });
  const selected = [...scores];
  for (const { rule } of weighted.sort((a, b) => b.weight - a.weight)) {
    const size = sizeOf(rule);
    if (size > budget) continue;
    selected.push(rule);
    budget -= size;
  }
  return selected;
}

// 自动目录的大类编号由模型给出，细项使用独立命名空间，只引用当前工作区的原文。
function technicalPoints(plan, tender = '', technicalOnly = false) {
  const rules = scoringRules(plan.techRequirements || plan.bidAnalysisTasks?.techRequirements?.content);
  if (technicalOnly || !rules.length) return documentIndicators(plan, tender).clauses;
  return scoringPoints(rules);
}

// 只增强发给模型的章节副本。重读后校验索引与标题，避免把变动后的条文串到旧章节。
function chapterWithIndicators(plan, workspaceStore, chapters) {
  const ids = chapters.map(({ item }) => item.source_requirement_id || '');
  if (!ids.some(value => /(?:^|,)[RTS]\d+/.test(value))) return item => item;
  const tender = ids.some(value => /(?:^|,)T\d+/.test(value)) ? workspaceStore.readTenderMarkdownForGeneration?.() : '';
  const { scores, clauses } = documentIndicators(plan, tender);
  const points = ids.some(value => /(?:^|,)S\d+/.test(value)) ? technicalPoints(plan, tender) : [];
  const byId = new Map([...scores, ...clauses, ...points].map(rule => [rule.id, rule]));
  return item => {
    if (!item.source_requirement_id) return item;
    const linked = item.source_requirement_id.split(',').map(id => byId.get(id));
    if (linked.some(rule => !rule) || linked.map(rule => rule.title).join('、') !== item.source_requirement_title) return item;
    return { ...item, description: [item.description, chapterIndicatorText(linked)].filter(Boolean).join('\n') };
  };
}

module.exports = { technicalPoints, documentIndicators, batchIndicators, chapterWithIndicators };
