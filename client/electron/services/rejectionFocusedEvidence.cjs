const { indexResponseSections } = require('../../src/shared/utils/rejectionSections.mjs');
const { isStarRequirement } = require('../../src/shared/utils/rejectionRisk.mjs');
const { bodyBlocks, metricText, normalizeClause, phrases, responseRows } = require('../../src/shared/utils/bidText.mjs');

const { subjectHeader, requirementScope, scopeState, rowDetails, noteText, explicitlyAbsent, includedValue } = require('./rejectionResponseScope.cjs');
const proof = /实测|证明|佐证|检测报告|测试报告|截图|附件|样品|证书|签章|承诺函|逐字/;
const conditional = /仅当|如需|若有|如有|适用时|可选|除外|视情况/;
const negative = /部分满足|不予响应|负偏离|不满足|不支持|无法实现|不符合|不能实现|未实现|未响应|暂不提供|超出限制/;
const numeric = /(?:为|达到|:|(?<![<>])=)?(\d+(?:\.\d+)?)(%|毫秒|秒|分钟|小时|天|年|个|台|次|ms|s|Gbps|Mbps|GB|MB|TB)$/i;
const bound = /(不低于|不少于|不小于|至少|不超过|不得超过|不高于|不大于|至多|大于|小于|≥|≤|>=|<=|>|<)$/;

const timeUnits = { 毫秒:1, ms:1, 秒:1000, s:1000, 分钟:60000, 小时:3600000 };
const synonyms = [
  ['切换时间','切换耗时','切换时长','倒换时间','倒换耗时','倒换时长'],
  ['响应时间','响应耗时','响应时长','响应延迟','响应时延'],
  ['恢复时间','恢复耗时','恢复时长','恢复用时'],
  ['吞吐量','吞吐率'], ['可用性','可用率'],
];
function metricNames(subject) {
  for (const group of synonyms) {
    const suffix = group.find(item => subject.endsWith(item));
    if (suffix) {
      const base = subject.slice(0,-suffix.length);
      const aliases = /(?:虚拟?ip|vip)$/.test(base) ? ['虚ip','虚拟ip','vip'].map(name =>
        base.replace(/(?:虚拟?ip|vip)$/, name)) : [base];
      return aliases.flatMap(prefix => group.map(item => prefix + item));
    }
  }
  return [subject];
}

// 仅比较单一、同名同单位的指标。低于下限和高于上限都必须有明确应答，不能从标题或要求列推断。
function quantity(raw) {
  // 单位保留大小写，MB 与 Mb 不互换。多指标、区间和复合承诺交给模型核对。
  const text = metricText(raw).replace(/^\(?\d+(?:\.\d+)*[)、]/, '').replace(/[;。]+$/, '');
  const match = text.match(numeric);
  if (!match || /\d/.test(text.slice(0, match.index)) || match[1].replace(/[.]/g,'').length > 15) return;
  const before = text.slice(0, match.index);
  const operator = before.match(bound)?.[1] || '';
  const subject = before.slice(0, before.length - operator.length).toLowerCase().replace(/^(?:我方|实际响应|实际|本系统|本产品)[:：]?/,'').replace(/(?:要求|应|须)$/, '');
  if (subject.length < 2 || /[。;]|并且|同时|不保证|无法|暂不|负偏离|不满足|[~～±-]/.test(subject)) return;
  const value = Number(match[1]);
  const direction = /^(?:不低于|不少于|不小于|至少|≥|>=|大于|>)$/.test(operator) ? 1 : operator ? -1 : 0;
  return { subject, value, decimal:match[1], unit:match[2], direction, strict:/^(?:大于|小于|>|<)$/.test(operator) };
}

function meetsBound(a, b) {
  // 不用浮点乘除换算时间，避免 1.001 秒在严格边界上被当成小于 1001 毫秒。
  if (a.unit !== b.unit && timeUnits[a.unit] && timeUnits[b.unit]) {
    const scale = (x, places) => BigInt(x.decimal.replace('.','')) * BigInt(timeUnits[x.unit]) * 10n ** BigInt(places);
    const fraction = x => x.decimal.split('.')[1]?.length || 0;
    const diff = scale(b,fraction(a)) - scale(a,fraction(b));
    return diff === 0n ? !a.strict || b.strict : (diff > 0n) === (a.direction > 0);
  }
  const delta = (b.value - a.value) * a.direction;
  return delta > 0 || (delta === 0 && (!a.strict || b.strict));
}

function compareQuantity(standard, answer) {
  const a = quantity(standard), b = quantity(answer);
  if (!a?.direction || !b || (a.unit !== b.unit && !(timeUnits[a.unit] && timeUnits[b.unit])) ||
      a.subject !== b.subject ||
      (b.direction && a.direction !== b.direction)) return;
  return meetsBound(a, b);
}

// 采购文件可能将几十个子项合并在一个表格单元格。只认同一编号、同一行的应答。
function numbered(text) {
  const parts = [...text.matchAll(/(?:^|[；;。\n：:]\s*)[（(]?(\d+)[)）、]\s*/g)];
  return parts.map((part, i) => ({
    number: part[1], text: text.slice(part.index + part[0].length, parts[i+1]?.index).trim(),
  }));
}

function indexRows(rows) {
  const index = new Map();
  function add(required, row) {
    const key = normalizeClause(required);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row?.answer.trim() ? { ...row, required } : null);
  }
  for (const row of rows) {
    const items = numbered(row.required);
    if (items.length <= 1) {
      add(row.required, row);
      continue;
    }
    const answers = new Map(), numbers = new Set();
    for (const item of numbered(row.answer)) {
      answers.set(item.number, answers.has(item.number) ? null : item.text);
    }
    for (const item of items) {
      if (numbers.has(item.number)) answers.set(item.number, null);
      numbers.add(item.number);
    }
    for (const item of items) {
      const answer = answers.get(item.number);
      add(item.text, answer ? { ...row, answer } : null);
    }
  }
  return index;
}

// 全文只在本机建索引。正文中同一指标的异议、限制、反例优先保留，歧义大时回到全文流程。
function bodyIndex(text, targets) {
  const index = new Map();
  for (const { key, threshold } of targets) {
    for (const token of phrases(key, 4)) index.set(token, []);
    if (threshold) for (const name of metricNames(threshold.subject)) index.set(name.slice(-4), []);
  }
  const shortTokens = [...index.keys()].filter(token => token.length < 4);
  const blocks = [];
  let previous, matches;
  const source = bodyBlocks(text);
  for (const [at, block] of source.entries()) {
    if (block.heading) continue;
    // 指标名可能独占标题，下一行只有实际数值或限制说明。
    const shortAnswer = /^(?:(?:实际(?:值|响应)?|实测值?)(?:为|达到|[:：=])?)?\s*\d|^(?:仅|不支持|无法|暂不)/.test(block.text);
    const lookupText = block.section && shortAnswer ? block.section + '：' + block.text : block.text;
    if (previous !== lookupText) {
      previous = lookupText;
      const content = normalizeClause(lookupText);
      matches = new Set();
      // 只保留检查清单用到的词。短指标也要找反例，如“容量仅为…”。
      for (const [word] of content.matchAll(/[\p{L}\d]+/gu)) {
        for (let i = 0; i <= word.length - 4; i++) {
          const token = word.slice(i, i + 4);
          if (index.has(token)) matches.add(token);
        }
      }
      for (const token of shortTokens) if (content.includes(token)) matches.add(token);
    }
    if (!matches.size) continue;
    for (const token of matches) index.get(token).push(blocks.length);
    // 换行的限制或例外不可丢失，也不能拼接为连续原文引用。
    const next = source[at + 1];
    const limited = next && !next.heading && next.line === block.line + 1 &&
      /^(?:但|然而|例外|仅限|前提是|条件为|(?:说明|注|备注)[:：].{0,20}(?:仅|不|未|例外))/.test(next.text);
    const qualified = /空载|测试环境|仅限|选配|条件|假设|例如/.test(block.section) ||
      /空载|测试环境|仅限|选配|条件|假设|例如/.test(source[at-1]?.text || '') ||
      /^(?:备注|说明|实际|实测|生产负载|满载|需另|仅)/.test(next?.text || '');
    blocks.push({ ...block, lookupText, limited, qualified });
  }
  return (key, threshold) => {
    const tokens = phrases(key, 4);
    if (threshold) for (const name of metricNames(threshold.subject)) tokens.add(name.slice(-4));
    const counts = new Map();
    for (const token of tokens) {
      for (const i of index.get(token) || []) counts.set(i,(counts.get(i) || 0) + 1);
    }
    const hits = [];
    for (const [i, score] of counts) {
      const block = blocks[i];
      const caution = negative.test(block.text) || /但仅|暂不|尚未|不能满足|不达标|不保证|无法满足|仅限|例外|不能达到|不承诺|不提供|不具备|未达到/.test(block.text);
      if (score < 2 && key.length > 6 && !caution && !/\d/.test(block.text)) continue;
      hits.push({ ...block, score, caution });
    }
    return hits.sort((a,b) => Number(b.caution)-Number(a.caution) || b.score-a.score);
  };
}

// 技术指标表只取已验证表头的要求列。其他列一旦附带条件或要求提供证明，保留整行走原流程。
function requirementText(req) {
  if (!req.quote.startsWith('|')) return req.quote;
  if (req.offset == null || !req.quote.endsWith('|')) return '';
  const headers = req.source.split(' · ').at(-1).split(' / ');
  const cells = req.quote.slice(1,-1).split('|').map(s => s.trim());
  if (headers.length !== cells.length) return '';
  let metric = '';
  for (const [i, name] of headers.entries()) {
    if (/^(?:指标要求|技术指标要求|技术要求|技术参数(?:要求)?|技术规格(?:要求)?|技术性能要求)$/.test(name)) {
      if (metric) return '';
      metric = cells[i];
    } else if (!subjectHeader.test(name) && !/^(?:序号|编号|项号|重要性|指标项|指标名称|参数名称)$/.test(name) &&
      !/^(?:否|无|不要求|无需|\/|-)?$/.test(cells[i])) return '';
  }
  return metric;
}

// 正文可能在实测值后追加解释。只在同一指标内换算时间，避免误用相邻指标。
function bodyConflict(text, threshold, accepted) {
  return text.split(/[；;。|，,]/).some(part => {
    const actual = quantity(part.trim().replace(/[：:](?=实际|实测)/g, '').replace(/实际响应|实际(?=为|达到)/g, '').replace(/(?:实测值?|测得|测试结果|实际值)(?=为|达到|[:：=]|\d)/g, ''));
    if (!actual) return false;
    const suffix = threshold.subject.slice(-6);
    if (actual.subject !== threshold.subject && (suffix.length < 4 || !actual.subject.endsWith(suffix)) &&
        !metricNames(threshold.subject).some(name => actual.subject.endsWith(name))) return false;
    if (actual.unit !== threshold.unit && !(timeUnits[actual.unit] && timeUnits[threshold.unit])) return true;
    return (actual.direction && actual.direction !== threshold.direction) || meetsBound(threshold, actual) !== accepted;
  });
}

// 只有证明条款明确点名唯一指标时才缩小范围。无法归属或含多个对象时保留全文核验。
function proofScope(tender, standards) {
  const blocked = new Set();
  for (const sentence of tender.split(/[。\n；]/)) {
    if (!requiresProof(sentence, '')) continue;
    const name = sentence.trim().match(/^(?:投标时)?仅(?:针对|对)【([^【】]+)】(?:投标时)?(?:须|需|应)提交(?:实测|测试报告|检测报告|证明材料|截图|佐证)$/)?.[1];
    if (!name) return null;
    const key = normalizeClause(name);
    const matches = standards.filter(text => normalizeClause(text) === key || quantity(text)?.subject === key);
    if (matches.length !== 1) return null;
    blocked.add(matches[0]);
  }
  return blocked;
}

function actualResponse(candidates, threshold, req, key) {
  const feature = !threshold && /^支持[\p{L}]{5,55}$/u.test(key);
  if (!feature && (!threshold?.direction || threshold.subject.length < 4)) return;
  const subject = feature ? key : threshold.subject;
  const matches = candidates.filter(block => normalizeClause(block.text).includes(subject));
  if (matches.length !== 1 || candidates.some(x => x.caution)) return;
  const block = matches[0];
  const scope = requirementScope(req);
  if (scope.length && scopeState(scope,{ sections:[block.section] }) !== 'match') return;
  // 不将目录、示例、背景数据、要求复述、另一设备的参数当作承诺。
  if (!/^(?:我方|实际响应[:：]|本产品|本系统)/.test(block.text) ||
      /招标|采购|现状|示例|历史|对比|参考|原有|需求|要求|附件|目录|偏离|负面/.test(block.section) ||
      /[|★]|要求|假设|预计|可选|建议|实测|条件|如需|除外|不保证|(?<!响)(?:应|须)(?:为|达到|[:：=]|\d)/.test(block.text)) return;
  // 对明确的单项功能承诺只做定位，仍由模型核验。多处相关说明放不下时回到全文。
  if (feature) {
    if (candidates.length > 4 || normalizeClause(block.text).replace(/^(?:我方承诺|我方|本产品|本系统)[:：]?/, '') !== key) return;
    return { ...block, answer:block.text, body:true };
  }
  const actual = quantity(block.text);
  if (!actual || actual.direction || actual.subject !== threshold.subject) return;
  if (actual.unit !== threshold.unit && (!timeUnits[actual.unit] || !timeUnits[threshold.unit] ||
      candidates.length !== 1 || block.qualified)) return;
  return { ...block, answer:block.text, body:true };
}

// 有明确的星标应答章节，但只填了偏离表。单独报告正文缺项，保留表内声明以供人工核对。
const isStar = req => isStarRequirement({requirement:req.requirement || req.quote, requirementSource:req.source});

function chapterReview(section, row, key, binding) {
  if (!section || !row || binding === 'different' || binding === 'unknown') return;
  const repeated = normalizeClause(row.answer) === key;
  if (!repeated && !/^(?:完全)?(?:满足|响应|符合)(?:要求)?[。；]?$/.test(row.answer)) return;
  const otherNotes = row.notes.filter(note => !/^(?:章条号|对应章节页码|对应页码|章节号|响应章节页码)[：:]/.test(note));
  const uncertain = section.media || section.alternate || otherNotes.length > 0 ||
    negative.test(row.compliance + row.deviation);
  if (!section.empty && uncertain) return;
  const table = {part:2,location:['响应表第' + row.line + '行·实际响应',row.compliance,row.deviation,row.location].filter(Boolean).join(' · '),quotes:[row.answer]};
  if (!section.empty) return { records:[table] };
  const description = section.media ? '有图片或附件线索，需核对原件' : '仅有标题或占位内容，未见本项实质应答';
  const location = '投标正文第' + section.line + '行 · ' + section.title + '（' + description + '）';
  const note = repeated ? '响应表仅复述招标要求' : '响应表仅作笼统声明';
  const label = '「' + section.title + '」';
  return {
    sectionGap:true,
    records:[
      {part:1,location,quotes:section.headings},
      table,
    ],
    decision:uncertain
      ? {status:'unclear',response:label + '未定位到明确应答。' + note + '，请核对引用章节、备注或附件。'}
      : {status:'missing',response:label + '正文缺项。' + note + '，其他章节的相关描述不能替代本节应答。', risk:'★ 条款对应章节缺少实质应答，存在废标风险。'},
  };
}

// 仅在正文直接给出唯一同名实值、上下文无限制时作数值比对。不能拿偏离表的要求值补正文。
function chapterValue(review, target, candidates) {
  const {threshold,metric,scope} = target;
  if (!threshold?.direction || scope.length || review.alternate) return;
  const chapter = review.chapter;
  const names = metricNames(threshold.subject);
  const hits = candidates.filter(x => chapter.lines[x.line] && names.some(name=>normalizeClause(x.lookupText).includes(name)));
  if (hits.length !== 1) return;
  const hit = hits[0];
  if (hit.caution || hit.qualified || hit.limited || /假设|示例|原有|测试步骤|招标|对比|条件/.test(hit.section)) return;
  const actual = quantity(hit.text);
  if (!actual || actual.direction || actual.subject !== threshold.subject) return;
  const pass = compareQuantity(metric,hit.text);
  if (pass === undefined) return;
  review.records.unshift({part:1,location:'投标正文第' + hit.line + '行 · ' + chapter.title,quotes:[hit.text]});
  review.decision = pass ? {status:'met',response:'实际应答：' + hit.text}
    : {status:'partial',response:'实际应答：' + hit.text + ' 未达到要求：' + metric,risk:'★ 指标未达标，存在废标风险。'};
}

function focusedEvidence(requirements, tender, bid, recheckId, gapsOnly = false) {
  const found = new Map();
  const hasStars = requirements.some(req => req.kind === 'mandatory' && isStar(req));
  if (gapsOnly && !hasStars) return found;
  const sectionFor = hasStars ? indexResponseSections(tender, bid) : () => undefined;
  const standards = requirements.map(requirementText);
  const blocked = proofScope(tender, standards);
  if (!blocked) return found;
  const keys = standards.map(normalizeClause);
  const thresholds = standards.map(quantity);
  const seen = new Set(), repeated = new Set();
  for (const key of [...keys, ...thresholds.map(t => t?.subject)]) {
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  const targets = [];
  for (const [i, req] of requirements.entries()) {
    const key = keys[i];
    if ((gapsOnly && !isStar(req)) || (recheckId && req.id !== recheckId) || blocked.has(standards[i]) ||
        req.kind !== 'mandatory' || req.commitment?.required ||
        key.length < 5 || key.length > 600 || /[|<>]/.test(key.replace(/[<>]=?\d/g,'')) ||
        proof.test(key) || conditional.test(key)) continue;
    const scope = requirementScope(req);
    if (repeated.has(key) && !scope.length) continue;
    targets.push({ req, key, scope, metric:standards[i], threshold:thresholds[i] });
  }
  if (!targets.length) return found;
  const rows = indexRows(responseRows(bid));
  const eligible = targets.filter(target => {
    const { key, threshold, scope } = target;
    const entries = rows.get(key);
    if (!entries) return !repeated.has(key) && (threshold ? !repeated.has(threshold.subject) : key.startsWith('支持'));
    if (entries.includes(null)) return false;
    const matches = entries.filter(row => scopeState(scope,row) === 'match');
    if (entries.length > 1 || repeated.has(key)) {
      if (matches.length !== 1 || entries.some(row => scopeState(scope,row) === 'unknown')) return false;
    }
    target.row = matches[0] || entries[0];
    return true;
  });
  if (!eligible.length) return found;
  // 先核对章节。空模板无需为每条指标重复检索或发送无关章节。
  const pending = [], chapters = new Map();
  let lines;
  for (const target of eligible) {
    const {req, row, key, scope} = target;
    const section = isStar(req) && sectionFor(req.source, row?.location);
    const review = section && row && chapterReview(section, row, key, scopeState(scope,row));
    if (review && !review.sectionGap) {
      // 同章正文只构造一次。禁止截短后判缺项，超长或含引用材料时继续用原检索流程。
      if (!chapters.has(section.line)) {
        lines ??= bid.split(/\r?\n/);
        const text = lines.slice(section.line,section.end);
        const chapter = {title:section.title, start:section.line, lines:{}};
        for (const [i,line] of text.entries()) {
          if (line.trim()) chapter.lines[section.line+i+1] = line.trim();
        }
        const safe = !/详见|另见|见第.{1,15}[章节]|参见|附录|附件|<table\b|偏离表|招标要求\s*\|/i.test(text.join('\n'));
        chapters.set(section.line, safe && JSON.stringify(chapter).length <= 12000 ? chapter : undefined);
      }
      review.chapter = chapters.get(section.line);
    }
    if (review?.sectionGap || review?.chapter || !gapsOnly) pending.push({...target, section, review});
  }
  if (!pending.length) return found;
  const lookup = bodyIndex(bid, pending);
  for (const target of pending) {
    const { req, key, metric, threshold, scope, section } = target;
    let row = target.row;
    const candidates = lookup(key, threshold);
    if (target.review?.sectionGap || target.review?.chapter) {
      // 对应章为空也要核对独立的明确承诺。其他章节只有同名词、相关流程或验收步骤时，不充当应答。
      const review = target.review;
      const direct = candidates.find(hit => {
        if (hit.line > section.line && hit.line <= section.end) return false;
        if (scope.length && scopeState(scope,{sections:[hit.section]}) !== 'match') return false;
        if (/招标|采购|示例|目录|偏离|现状/.test(hit.section) || /[★|]/.test(hit.text)) return false;
        if (threshold?.direction) {
          const value = quantity(hit.lookupText);
          if (value && !value.direction && metricNames(threshold.subject).includes(value.subject) &&
              (threshold.unit === value.unit || (timeUnits[threshold.unit] && timeUnits[value.unit]))) return true;
        }
        return /^(?:我方|实际响应|本产品|本系统|本平台)/.test(hit.text) &&
          normalizeClause(hit.text).replace(/^(?:我方承诺|我方|实际响应|本产品|本系统|本平台)[:：]?/, '') === key;
      });
      if (review.chapter) {
        if (direct) review.alternate = {part:3,location:'正文第' + direct.line + '行 · ' + direct.section,quotes:[direct.text]};
        chapterValue(review,target,candidates);
      } else if (direct) {
        review.records.push({part:3,location:'正文第' + direct.line + '行 · ' + direct.section,quotes:[direct.text]});
        review.decision = {status:'unclear',response:'「' + section.title + '」正文为空，其他章节有同项指标，请核实适用范围和应答值。'};
      }
      found.set(req.id,review);
      continue;
    }
    if (section) {
      const inSection = hit => hit.line > section.line && hit.line <= section.end;
      candidates.sort((a,b) => Number(inSection(b)) - Number(inSection(a)));
    }
    if (row && threshold && quantity(row.required)?.unit !== threshold.unit) continue;
    if (candidates.some(x => x.limited)) continue;
    if (!row) row = actualResponse(candidates, threshold, req, key);
    if (!row || row.answer.length > 1200 || /^(?:无|[-—/]+|不适用)$|仅见|详见附件|详见图片|见截图|详见第|见附表/.test(row.answer)) continue;
    const binding = row.body ? 'match' : scopeState(scope,row);
    const details = row.body ? [] : rowDetails(row);
    const notes = row.body ? '' : noteText(row);
    const uncertain = /待确认|待核实|待核验|部分响应|未确认|存在偏离|暂未|不确定/.test([row.compliance,row.answer,row.deviation,notes].join(' ')) || /^(?:否|不)$/.test(row.compliance);
    const explicit = row.body || /^(?:满足要求|符合要求|满足|符合|是|完全响应|完全满足)$/.test(row.compliance) ||
      /^(?:无偏离|正偏离|完全响应)$/.test(row.deviation);
    const rejected = negative.test([row.compliance,row.answer,row.deviation].join(' '));
    const same = normalizeClause(row.answer) === key;
    const caution = candidates.filter(x => x.caution);
    if (caution.length > 3 || (!explicit && same && !candidates.length)) continue;
    const value = compareQuantity(metric, row.answer);
    const conflict = value !== undefined && candidates.find(x => bodyConflict(x.lookupText, threshold, value));
    const context = (conflict ? [conflict, ...candidates.filter(x => x !== conflict).slice(0,3)] : candidates.slice(0, 4)).filter(x => !row.body || x.line !== row.line);
    if (context.some(x => x.text.length > 1000)) continue;
    const location = row.body ? `正文第${row.line}行 · ${row.section || '实际响应'}` : [`响应表第${row.line}行·实际响应`, row.compliance, row.deviation, row.location].filter(Boolean).join(' · ');
    const records = [{ part:1, location, quotes:[row.answer, ...details] },
      ...context.map((x, n) => ({part:n+2, location:`正文第${x.line}行 · ${x.section}`,quotes:[x.text]}))];
    let decision;
    const included = includedValue(notes,threshold);
    const restriction = /仅|另购|付费|需购买|额外|报价|本次|除外|仅限|不含|未含|选配|可选|负载|不提供|不包含|不支持|不满足|未响应|未应答|未提供/.test(notes);
    if (binding === 'different' || binding === 'unknown') {
      const absent = binding === 'different' && explicitlyAbsent(scope,notes) && !candidates.length && !uncertain;
      decision = absent
        ? { status:'missing', response:'该行属于其他对象，备注明确说明未提供' + scope.join(' / ') + '的应答。', risk:'招标对象未响应。' }
        : { status:'unclear', response:'该行无法确认属于' + scope.join(' / ') + '，请核对设备、型号和所属章节。' };
    } else if (conflict || uncertain || (rejected && (explicit || value === true)) || (value !== undefined && caution.length)) {
      decision = { status:'unclear', response:'应答、偏离标注或正文存在可能冲突，请对照证据核实。' };
    } else if (included && value !== undefined && !meetsBound(threshold, included) && !candidates.length) {
      decision = { status:'partial', response:'备注限定了实际应答范围（' + included.text + '），未达到要求：' + metric, risk:'本次交付或生产工况的实际指标不达标。' };
    } else if (value === false && (!notes || rejected)) {
      decision = { status:'partial', response:`指标未达要求。招标要求：${req.quote}；实际响应：${row.answer}`, risk:'数值不达标，请核对偏离情况。' };
    } else if (!notes && value === true && (!same || explicit) && !rejected && !caution.length) {
      decision = { status:'met', response:`实际响应：${row.answer}（按应答值核对，未验证实际测试结果）` };
    }
    found.set(req.id,{records,decision,explicit,same,rejected,restriction,bodyCaution:!!caution.length,caution:!!caution.length || restriction, binding, file:row.file, noteReview:!!notes});
  }
  return found;
}

function requiresProof(tender, quote) {
  return proof.test(quote) || /(?:投标时|投标文件中?|随标书|投标阶段|投标人[应须])[^。\n；]{0,60}(?:实测|测试报告|检测报告|证明材料|截图|佐证)/.test(tender);
}

// “缺少实测值”不等于“实测值超标”。原文没有要求投标阶段提供时，不据此报废标风险。
function guardEvidencePhase(row, req, tender, focused) {
  if (focused && ((row.status === 'met' && (focused.rejected || focused.caution)) ||
      (row.status === 'missing' && (focused.explicit || !focused.same)))) {
    row.status = 'unclear';
    row.risk = '实际响应、正文线索和核验结论可能不一致，请人工确认。';
    if (focused.restriction) row.response = '应答行存在限制或偏离说明，请核对本次交付范围。';
    else if (focused.bodyCaution && !focused.rejected) row.response = '相关正文含限制性表述，请对照应答原文核实适用范围。';
    return;
  }
  if (!['missing','partial','unclear'].includes(row.status) || (!focused && requiresProof(tender, req.quote))) return;
  const text = [row.response,row.risk].join(' ');
  if (focused?.explicit && !focused.rejected && !/方案|步骤|设计|实施细节|实现方式|实现方法/.test(req.quote) &&
      /(?:未说明|未提供|未描述|缺少|缺乏)[^。；]{0,25}(?:实施细节|具体实现|实现细节|实施步骤|详细设计)/.test(text) &&
      !/负偏离|不支持|不达标|不足以满足|超过上限/.test(text)) {
    row.status = 'unclear';
    row.risk = '响应表有符合性声明，尚需核实是否提供了所要求的实施说明。';
    return;
  }
  if (!/(?:未|没有|缺少|尚无|缺乏|无|需)[^。；]{0,55}(?:实测|实际.{0,8}(?:数值|时间|测试)|测试报告|验证值|测试记录|检测报告|实测结果|实测值|验证结果)/.test(text)) return;
  if (focused?.rejected || /负偏离|明确不支持|未响应|低于要求|超过上限|高于要求|不达标|未达到要求|不提供该功能/.test(text)) return;
  row.status = 'unclear';
  row.risk = '未定位到投标阶段须提交实测证明的条款，请核对应答本身，勿以缺少验收材料判定负偏离。';
}
module.exports = { metricNames, timeUnits, quantity, requirementText, meetsBound, focusedEvidence, compareQuantity, guardEvidencePhase, requiresProof };
