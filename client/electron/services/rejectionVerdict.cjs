const { matchesEvidence } = require('./rejectionEvidence.cjs');
const { buildChapterVerdictPrompt, evidenceRequirement, buildBatchVerdictPrompt, buildRequirementVerdictPrompt } = require('../../src/shared/prompts/rejectionRequirementPrompts.cjs');
const collections = { format: 'complianceMatrix', mandatory: 'complianceMatrix', qualification: 'qualificationChecks', scoring: 'scoringMatrix', fact: 'factConsistencyChecks' };
const statuses = { complianceMatrix: ['met', 'partial', 'missing', 'unclear'], qualificationChecks: ['met', 'partial', 'missing', 'manual'], scoringMatrix: ['covered', 'partial', 'missing', 'unclear'], factConsistencyChecks: ['consistent', 'conflict', 'unclear'] };
const labels = { format: '格式', mandatory: '实质性响应', qualification: '资格', scoring: '评分', fact: '关键事实' };
function pendingRequirement(req, reason) {
  const common = { id: req.id, requirementSource: req.source, evidence: reason, risk: reason, suggestion: '请依据招标原文与投标材料人工核验本项。' };
  if (req.kind === 'qualification') return { ...common, category: '核验待完成', requirement: req.requirement, status: 'manual', subject: '', certificate: '', validity: '' };
  if (req.kind === 'scoring') return { ...common, category: '核验待完成', scoringItem: req.title || req.requirement, scoringRule: req.quote, response: reason, status: 'unclear', gap: reason, scoreBasis: '未取得有效核验结论，不估分。' };
  if (req.kind === 'fact') return { ...common, category: '核验待完成', label: req.requirement, status: 'unclear', canonicalValue: '', occurrences: [], risk: `${req.source}；${reason}` };
  return { ...common, kind: req.kind, requirement: req.requirement, response: reason, status: 'unclear' };
}
function invalid(message) {
  const error = new Error(message);
  error.code = 'REJECTION_VERDICT_INVALID';
  return error;
}
function readVerdict(payload, req, normalize) {
  const key = collections[req.kind];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid('返回值不是结果对象');
  if (payload.requirementId !== req.id) throw invalid('要求编号缺失或不匹配');
  if (!Array.isArray(payload[key])) throw invalid(`缺少${key}结果数组`);
  if (payload[key].length !== 1) throw invalid(`${key}返回${payload[key].length}条，应为1条`);
  if ([...new Set(Object.values(collections))].some((name) => name !== key && Array.isArray(payload[name]) && payload[name].length)) throw invalid('混入其他类别结论');
  if (!statuses[key].includes(payload[key][0]?.status)) throw invalid('核验状态缺失或无效');
  const required = { complianceMatrix: ['requirement', 'response', 'evidence'], qualificationChecks: ['requirement', 'evidence'], scoringMatrix: ['scoringItem', 'scoringRule', 'evidence'], factConsistencyChecks: ['label'] }[key];
  if (required.some((field) => typeof payload[key][0][field] !== 'string' || !payload[key][0][field].trim())) throw invalid('该项结论的必需字段缺失或类型错误');
  const rows = normalize(key, payload);
  if (rows.length !== 1) throw invalid('该项结论的必需字段不完整');
  return { ...rows[0], id: req.id };
}
function isRecoverableResponseError(error) {
  if (error?.code === 'REJECTION_VERDICT_INVALID') return true;
  // Cancellation, connectivity and provider failures stop the task; they must not
  // become hundreds of artificial manual findings or repeated paid requests.
  if (error?.name === 'AbortError' || /ABORT|CANCEL|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(error?.code || '') || error?.status || error?.statusCode) return false;
  const message = String(error?.message || '');
  if (/取消|停止|网络|超时|fetch failed|network|rate.limit|429|401|403/i.test(message)) return false;
  if (error instanceof SyntaxError) return true;
  return /JSON|格式无效|格式错误|结构无效|未返回内容|返回内容为空/i.test(message);
}
async function adjudicateRequirement({ ask, normalize, req, records, bidSegments, onProgress, index, total, retryOnly = false, targeted = false }) {
  const context = `要求${index}/${total}（${labels[req.kind]}，${String(req.source).match(/招标原文第\d+行/)?.[0] || '已核实招标依据'}，编号${req.id}）`;
  let failure;
  for (let attempt = retryOnly ? 1 : 0; attempt < 2; attempt += 1) {
    try {
      const payload = await ask(buildRequirementVerdictPrompt(bidSegments, req, records, attempt > 0, targeted), attempt ? '重试单项核验定稿' : '缺项复核与评分定稿');
      const row = readVerdict(payload, req, normalize);
      if (attempt) onProgress(`单项定稿诊断：${context}重试成功。`);
      return row;
    } catch (error) {
      if (!isRecoverableResponseError(error)) {
        if (error?.name !== 'AbortError' && !/ABORT|CANCEL/.test(error?.code || '') && !/取消|停止/.test(String(error?.message || ''))) onProgress(`单项定稿诊断：${context}定稿中断，保留此前已完成结果。`);
        throw error;
      }
      failure = error.code === 'REJECTION_VERDICT_INVALID' ? error.message : '模型未返回有效JSON结论';
      onProgress(`单项定稿诊断：${context}第${attempt + 1}次返回无效：${failure}；${attempt ? '保留为待核验，继续其他要求' : '正在重试一次'}。`);
    }
  }
  return pendingRequirement(req, `本项模型核验结论经重试仍无效（${failure}），请手动查验。`);
}
// 只合并同类短项。长证据、逐字承诺、评分和事实比对仍各自定稿。
function verdictGroups(jobs, special = false, technical = false) {
  const groups = [], open = new Map();
  let technicalSize = 0, chapterGroup, chapterSize = 0;
  const included = new Set();
  for (const job of jobs) {
    const { req, records, chapter } = job;
    if (chapter) {
      const size = JSON.stringify(chapter).length;
      if (!chapterGroup || chapterGroup.length >= 10 ||
          chapterSize + req.quote.length + (included.has(chapter) ? 0 : size) > 16000) {
        chapterGroup = [];
        groups.push(chapterGroup);
        included.clear();
        chapterSize = 0;
      }
      chapterSize += req.quote.length + (included.has(chapter) ? 0 : size);
      included.add(chapter);
      chapterGroup.push(job);
      continue;
    }
    // 专项全段无线索时没有长证据要复述，允许中等长度的条款共用一次定稿。
    const compact = technical && req.kind === 'mandatory';
    const quoteLimit = special && !records.length ? 360 : compact ? 800 : 160;
    // 技术定稿只发一次要求原文。按实际传入的证据量控制批次，绝不裁剪正文。
    const size = compact ? JSON.stringify(technicalItem(job)).length : JSON.stringify({ req, records }).length;
    if (!['mandatory', 'format', 'qualification'].includes(req.kind) || req.commitment?.required ||
        req.quote.length > quoteLimit || size > (compact ? 4000 : 1600)) {
      groups.push([job]);
      continue;
    }
    let group = open.get(req.kind);
    if (!group || group.length === (compact ? 10 : 4) || (compact && technicalSize + size > 10000)) {
      if (compact) technicalSize = 0;
      group = [];
      groups.push(group);
      open.set(req.kind, group);
    }
    if (compact) technicalSize += size;
    group.push(job);
  }
  return groups;
}

function evidenceCode(alias, record) {
  return `${alias}-P${record.part}`;
}

// 双重定位：R 编号只在本次检索有效，Q 编号来自已验证招标原文的指纹。
const requirementRef = req => `Q${req.id.slice(-8)}`;
function technicalItem({ req, records, alias }) {
  return {
    ...evidenceRequirement(req), id: alias, ref: requirementRef(req),
    records: records.map(record => ({
      code: evidenceCode(alias, record), quotes: record.quotes,
      location: record.location || undefined, note: record.note || undefined,
    })),
  };
}

function readBatchItem(verdicts, job, normalize, compact, targeted) {
  const { req, records, alias } = job;
  const matches = verdicts.filter(item => item?.requirementId === alias);
  if (matches.length !== 1) throw invalid('要求编号遗漏或重复');
  let item = matches[0];
  if (compact && item.ref !== undefined) {
    if (item.ref !== requirementRef(req)) throw invalid('技术要求引用编号与本项不符');
    if (!item.complianceMatrix) {
      const { status, evidence } = item;
      let { response, risk } = item;
      if (targeted && !response) {
        const record = records.find(r => evidenceCode(alias,r) === evidence);
        if (!record?.quotes[0] || !['met','partial','unclear'].includes(status)) throw invalid('简短结论的证据编号或状态无效');
        const gap = typeof item.gap === 'string' ? item.gap.trim() : '';
        if (status === 'met' ? (gap && gap !== '无') || (risk && risk !== '无') : !gap || gap === '无') throw invalid('结论和差异说明不一致');
        response = status === 'met' ? '实际应答：' + record.quotes[0] : gap;
        risk = status === 'met' ? '' : gap;
      }
      if (item.requirement !== undefined && item.requirement !== req.quote) throw invalid('招标原文与引用编号不符');
      item = { requirementId: alias, complianceMatrix: [{ requirement: req.quote, response, status, evidence, risk }] };
    }
  }
  const row = readVerdict(item, { ...req, id: alias }, normalize);
  const raw = item[collections[req.kind]][0];
  if (raw.requirement.replace(/\s/g, '') !== req.quote.replace(/\s/g, '')) throw invalid('返回的招标要求与本项原文不符');
  const excerpt = raw.evidence.trim();
  // 每个证据编号同时限定要求和正文段，旧式逐字摘录仍需命中本项原文。
  const matched = /^R\d+-P\d+$/.test(excerpt)
    ? records.some(record => evidenceCode(alias, record) === excerpt && record.quotes.length)
    : records.some(record => matchesEvidence(record, excerpt));
  if (records.length ? !matched : excerpt !== '无') {
    throw invalid('定稿引用未在本项证据中找到');
  }
  job.verifiedRef = Boolean(targeted && compact && /^R\d+-P\d+$/.test(excerpt) &&
    matches[0].ref === requirementRef(req));
  return { ...row, id: req.id };
}

// 只有完整、唯一定位的应答章可按缺项定稿。每个结论只能引用本章真实行号。
async function adjudicateChapters(group, {ask,onProgress}, save) {
  const chapters = {}, items = group.map(({alias,req,chapter}) => {
    chapters[chapter.start] = chapter;
    return {id:alias, ref:requirementRef(req), chapter:chapter.start, quote:req.quote};
  });
  onProgress('逐项核对 ' + group.length + ' 条星标要求与 ' + Object.keys(chapters).length + ' 个对应章节的正文。');
  let verdicts = [];
  try {
    const payload = await ask(buildChapterVerdictPrompt(chapters,items),'星标对应章节核验');
    if (Array.isArray(payload?.verdicts)) verdicts = payload.verdicts;
  } catch (error) {
    if (!isRecoverableResponseError(error)) throw error;
  }
  for (const job of group) {
    const {req,chapter,alias,records,alternate} = job;
    const matches = verdicts.filter(v => v?.id === alias);
    const item = matches[0];
    const lines = Array.isArray(item?.lines) ? [...new Set(item.lines.map(n =>
      typeof n === 'string' && /^[1-9]\d*$/.test(n) ? Number(n) : n))] : [];
    const gap = typeof item?.gap === 'string' ? item.gap.trim() : '';
    const valid = matches.length === 1 && item.ref === requirementRef(req) &&
      statuses.complianceMatrix.includes(item.status) && Array.isArray(item.lines) &&
      (item.status === 'met' ? !gap || gap === '无' : gap && gap !== '无') &&
      (item.status === 'missing' ? !lines.length : item.status === 'unclear' || lines.length > 0) &&
      lines.every(n => Number.isSafeInteger(n) && chapter.lines[n] && !/^(?:#+\s|[。…\s]+$)/.test(chapter.lines[n]));
    if (!valid) {
      onProgress('章节引用校验未通过：' + alias + '，保留待核验。');
      save(job,pendingRequirement(req,'对应章节核验结论或行号无效，请核对「' + chapter.title + '」。'));
      continue;
    }
    const quotes = lines.map(n=>chapter.lines[n]);
    let status = item.status;
    let response = '「' + chapter.title + '」' + (status === 'met' ? '已找到对应应答。' : gap);
    // 引用行存在也可能只是标题、相邻参数或问题复述。明确数值要求不能靠无数字的描述通过。
    if (status === 'met' && /(?:不大于|不高于|不低于|不少于|至少|[<>≥≤]=?)\s*\d/.test(req.quote) &&
        !quotes.some(text => /\d/.test(text.replace(/^\s*\d+[）)、.]\s*/,'')))) {
      status = 'unclear';
      response = '引用正文未给出可核实的指标值，请核对应答。';
    }
    if (alternate && status !== 'met') {
      status = 'unclear';
      response += ' 其他章节还有同项指标，请核实适用范围。';
    }
    if (lines.length) {
      records.unshift(...lines.map((n,i)=>({part:1,location:'投标正文第' + n + '行 · ' + chapter.title,quotes:[quotes[i]]})));
    } else {
      records.unshift({part:1,location:'投标正文第' + chapter.start + '行 · ' + chapter.title,quotes:['本节未定位到对应应答，响应表仅作声明。']});
    }
    if (alternate) records.push(alternate);
    save(job,{id:req.id,status,response,risk:['partial','missing'].includes(status) ? '★ 条款应答缺失或不完整，存在废标风险。' : ''});
  }
}

async function adjudicateGroup(group, options, save, mode) {
  if (group[0].chapter) return adjudicateChapters(group,options,save);
  const { ask, normalize, onProgress, bidSegments, total } = options;
  const single = async (job, retryOnly) => {
    onProgress(`缺项复核与定稿：${job.index}/${total} 项。`);
    save(job, await adjudicateRequirement({ ...options, ...job, retryOnly }));
  };
  // 增量检查只剩一行时仍使用相同的短编号协议，失败后只重试这一项。
  if ((group.length === 1 && !group[0].movable) || mode.singleOnly) {
    for (const job of group) await single(job, false);
    return;
  }
  onProgress(`同类要求合并定稿：第 ${group.map(job => job.index).join('、')} 项，共 ${total} 项。`);
  const compact = options.technical && group.every(job => job.req.kind === 'mandatory' && !job.req.commitment?.required);
  const items = compact ? group.map(technicalItem) : group.map(({ req, records, alias }) => ({
    ...evidenceRequirement(req), id: alias,
    records: records.map(record => ({ ...record, code: evidenceCode(alias, record) })),
  }));
  let verdicts = [];
  try {
    const payload = await ask(buildBatchVerdictPrompt(bidSegments.length, items, options.targeted), '同类要求合并定稿');
    if (Array.isArray(payload?.verdicts)) verdicts = payload.verdicts;
  } catch (error) {
    if (!isRecoverableResponseError(error)) throw error;
  }
  // 先落盘所有有效项。若整组格式不可用，本次任务后续改用单项，避免重复付费。
  const retry = [];
  for (const job of group) {
    let row;
    try {
      row = readBatchItem(verdicts, job, normalize, compact, options.targeted);
    } catch (error) {
      if (error.code !== 'REJECTION_VERDICT_INVALID') throw error;
      onProgress(`单项定稿诊断：要求${job.index}/${total}（${labels[job.req.kind]}，${job.req.source.split(' · ')[0]}，编号${job.req.id}）${error.message}，单独重试一次。`);
      retry.push(job);
      continue;
    }
    save(job, row);
  }
  if (retry.length === group.length) mode.singleOnly = true;
  for (const job of retry) await single(job, true);
}

module.exports = { adjudicateRequirement, adjudicateGroup, verdictGroups, pendingRequirement, collections, isRecoverableResponseError };
