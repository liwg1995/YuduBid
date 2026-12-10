const { buildTypoCheckMessages } = require('../../src/shared/prompts/rejectionTypoPrompts.cjs');
const { findTypoPosition, describeTypoPosition, groupTypoFindings } = require('../../src/shared/utils/typoGrouping.mjs');
const { reviewRequirements } = require('./rejectionRequirementReview.cjs');
const crypto = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');
const { runInvalidBidAndRejectionItemsExtraction } = require('./bidAnalysisTask.cjs');
const { isSelfRefutingLogicFinding } = require('./logicFindingPolicy.cjs');

const checkRunStatus = ['idle', 'running', 'success', 'error'];
const typoExcerptRadius = 8;

function now() {
  return new Date().toISOString();
}

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function stripTripleQuoteWrapper(content) {
  const trimmed = String(content || '').trim();
  if (trimmed.startsWith("'''") && trimmed.endsWith("'''")) {
    return trimmed.slice(3, -3).trim();
  }
  return String(content || '');
}

function normalizeText(value) {
  return String(value || '').trim();
}

function getArrayPayload(parsed, keys) {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(parsed[key])) return parsed[key];
  }
  return [];
}

function normalizeFindingType(value) {
  const raw = String(value || '').trim();
  if (raw === 'invalidBid' || raw.includes('无效')) return 'invalidBid';
  return 'rejectionItem';
}

function normalizeSeverity(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'high' || raw.includes('高')) return 'high';
  if (raw === 'low' || raw.includes('低')) return 'low';
  return 'medium';
}

function buildLogicCheckMessages(input) {
  return [
    { role: 'user', content: `【逻辑谬误检查输入 v1｜投标文件原文】
以下是完整投标文件 Markdown 原文。后续只能基于这份投标文件内容进行逻辑一致性检查。

${input.bidContent}` },
    { role: 'user', content: `【逻辑谬误检查任务 v1】
请检查投标文件中的逻辑谬误和前后不一致问题，并输出 JSON。

检查范围：
1. 句子本身存在逻辑漏洞、因果不成立、条件互相矛盾或结论无法由前文推出。
2. 全文前后不一致，包括但不限于处理相同工作的人员名单、设备型号、工期、金额、数量、服务期限、项目名称、技术参数等应高度一致的内容前后不一致。

输出要求：
1. 只保留有明确文本依据的问题，避免泛泛而谈。
2. 问题可能涉及多处原文，originalText 可摘录关键原文，locationHint 写明大概位置、章节、表格或上下文线索。
3. title 必须简短明确，便于作为折叠列表标题。
4. 计算、日期和数值比较必须先自行核算；核算正确的内容不得列为问题。
5. 不把“可能”“通常”“若实际年份不同”等没有原文支持的猜测当作矛盾；不同口径的金额或优于要求的承诺也不能直接判为冲突。
6. 每条原因只写已证实的两处事实及其差异，建议只写一项具体操作；不要写推理过程、假设分支或“撤销此项”。
7. 如果没有明确逻辑谬误，返回 {"findings":[]}。

JSON 格式：{"findings":[{"title":"不超过 28 个中文字符的简短标题","originalText":"关键原文摘录，可包含多处摘录","locationHint":"大概位置、章节、表格或上下文线索","fallacyReason":"谬误原因或前后不一致原因","suggestion":"修改建议"}]}

仅输出 JSON，不要输出 Markdown、代码块或解释。` },
  ];
}

function normalizeRejectionCheckFindings(parsed) {
  return getArrayPayload(parsed, ['findings', 'items', 'risks'])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const title = normalizeText(item.title).slice(0, 80);
      const bidEvidence = normalizeText(item.bidEvidence || item.evidence || item.bid_evidence);
      const riskReason = normalizeText(item.riskReason || item.reason || item.risk_reason);
      return {
        id: normalizeText(item.id) || createId('rejection_finding'),
        type: normalizeFindingType(item.type),
        severity: normalizeSeverity(item.severity),
        title,
        summary: normalizeText(item.summary) || title,
        requirement: normalizeText(item.requirement || item.source) || '未明确引用具体检查依据，请人工复核。',
        bidEvidence,
        riskReason,
        suggestion: normalizeText(item.suggestion) || '请结合招标文件要求和投标文件原文人工复核后处理。',
      };
    })
    .filter((item) => item.title && item.bidEvidence && item.riskReason);
}

function normalizeComplianceMatrix(parsed) {
  return getArrayPayload(parsed, ['complianceMatrix', 'compliance_matrix', 'matrix'])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const rawStatus = normalizeText(item.status).toLowerCase();
      const status = ['met', '满足', '符合'].includes(rawStatus) ? 'met'
        : ['partial', '部分满足', '部分覆盖', '不满足', '不符合'].includes(rawStatus) ? 'partial'
          : rawStatus === 'missing' || rawStatus.includes('缺') ? 'missing' : 'unclear';
      return {
        id: normalizeText(item.id) || createId('compliance'),
        requirement: normalizeText(item.requirement || item.requirementText),
        response: normalizeText(item.response || item.bidResponse),
        evidence: normalizeText(item.evidence || item.bidEvidence),
        status,
        risk: normalizeText(item.risk || item.riskReason),
        sourceFile: normalizeText(item.sourceFile || item.fileName || item.file_name),
      };
    })
    .filter((item) => item.requirement && item.evidence);
}

function normalizeScoringMatrix(parsed) {
  return getArrayPayload(parsed, ['scoringMatrix', 'scoring_matrix', 'scores'])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const rawStatus = normalizeText(item.status).toLowerCase();
      const status = ['covered', '已覆盖', '满足'].includes(rawStatus) ? 'covered'
        : ['partial', '部分满足', '部分覆盖', '不满足', '不符合'].includes(rawStatus) ? 'partial'
          : rawStatus === 'missing' || rawStatus.includes('缺') || rawStatus.includes('未响应') || rawStatus === '未覆盖' ? 'missing' : 'unclear';
      const maxScore = item.maxScore == null && item.max_score == null ? NaN : Number(item.maxScore ?? item.max_score);
      const rawScore = item.estimatedScore ?? item.estimated_score;
      const estimatedScore = typeof rawScore === 'number' ? rawScore : NaN;
      return {
        id: normalizeText(item.id) || createId('scoring'),
        category: normalizeText(item.category) || '其他',
        scoringItem: normalizeText(item.scoringItem || item.scoring_item || item.title),
        maxScore: Number.isFinite(maxScore) && maxScore >= 0 ? maxScore : undefined,
        scoringRule: normalizeText(item.scoringRule || item.scoring_rule || item.rule),
        response: normalizeText(item.response || item.bidResponse),
        evidence: normalizeText(item.evidence || item.bidEvidence),
        status,
        estimatedScore: item.objective === true && normalizeText(item.scoreBasis) && Number.isFinite(estimatedScore) && estimatedScore >= 0 ? estimatedScore : undefined,
        scoreBasis: normalizeText(item.scoreBasis),
        gap: normalizeText(item.gap || item.risk),
        suggestion: normalizeText(item.suggestion || item.recommendation),
      };
    })
    .filter((item) => item.scoringItem && item.scoringRule);
}

function normalizeQualificationChecks(parsed) {
  return getArrayPayload(parsed, ['qualificationChecks', 'qualification_checks', 'qualifications'])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const rawStatus = normalizeText(item.status).toLowerCase();
      const status = ['met', '满足', '符合'].includes(rawStatus) ? 'met'
        : ['partial', '部分满足', '部分覆盖', '不满足', '不符合'].includes(rawStatus) ? 'partial'
          : rawStatus === 'missing' || rawStatus.includes('缺失') ? 'missing' : 'manual';
      return {
        id: normalizeText(item.id) || createId('qualification'),
        category: normalizeText(item.category) || '其他',
        requirement: normalizeText(item.requirement),
        status,
        subject: normalizeText(item.subject),
        certificate: normalizeText(item.certificate || item.material),
        validity: normalizeText(item.validity),
        evidence: normalizeText(item.evidence || item.bidEvidence),
        risk: normalizeText(item.risk || item.reason),
        suggestion: normalizeText(item.suggestion || item.recommendation),
      };
    })
    .filter((item) => item.requirement && item.evidence);
}

function normalizeFactConsistencyChecks(parsed) {
  return getArrayPayload(parsed, ['factConsistencyChecks', 'fact_consistency_checks', 'facts'])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const rawStatus = normalizeText(item.status).toLowerCase();
      const status = rawStatus === 'conflict' || rawStatus.includes('冲突') || rawStatus.includes('不一致') ? 'conflict'
        : rawStatus === 'consistent' || rawStatus.includes('一致') ? 'consistent' : 'unclear';
      const occurrences = (Array.isArray(item.occurrences) ? item.occurrences : [])
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({ value: normalizeText(entry.value), location: normalizeText(entry.location), sourceFile: normalizeText(entry.sourceFile || entry.source_file) || undefined }))
        .filter((entry) => entry.value && entry.location);
      return { id: normalizeText(item.id) || createId('fact'), category: normalizeText(item.category) || '其他', label: normalizeText(item.label || item.title), status, canonicalValue: normalizeText(item.canonicalValue || item.canonical_value), occurrences, risk: normalizeText(item.risk || item.reason), suggestion: normalizeText(item.suggestion || item.recommendation) };
    })
    .filter((item) => item.label && (item.status === 'unclear' || item.occurrences.length));
}

function createVerifiedTypoExcerpt(bidContent, position, wrongText) {
  let start = Math.max(0, position - typoExcerptRadius);
  let end = Math.min(bidContent.length, position + wrongText.length + typoExcerptRadius);
  const startTagOpen = bidContent.lastIndexOf('<', start);
  const startTagClose = bidContent.lastIndexOf('>', start);
  if (startTagOpen > startTagClose) {
    const tagEnd = bidContent.indexOf('>', start);
    if (tagEnd >= 0 && tagEnd < position) start = tagEnd + 1;
  }
  const endTagOpen = bidContent.lastIndexOf('<', end);
  const endTagClose = bidContent.lastIndexOf('>', end);
  if (endTagOpen > endTagClose) {
    const tagEnd = bidContent.indexOf('>', end);
    if (tagEnd >= 0) end = Math.min(bidContent.length, tagEnd + 1);
  }
  return bidContent.slice(start, end).trim();
}

function createLineLocationHint(bidContent, position) {
  const before = bidContent.slice(0, Math.max(0, position));
  return `原文第 ${before.split(/\r\n|\r|\n/).length} 行附近`;
}

function normalizeTypoCheckFindings(parsed, bidContent, options = {}) {
  const seen = new Set();
  const findings = [];
  for (const item of getArrayPayload(parsed, ['findings', 'items', 'typos'])) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const wrongText = normalizeText(item.wrongText || item.wrong_text || item.wrong || item.typo).slice(0, 60);
    const correctText = normalizeText(item.correctText || item.correct_text || item.correct || item.suggestion).slice(0, 60);
    const originalExcerpt = normalizeText(item.originalExcerpt || item.original_excerpt || item.excerpt || item.context);
    const reason = normalizeText(item.reason || item.riskReason || item.detail) || '疑似错别字，请结合原文复核。';
    if (!wrongText || !correctText || wrongText === correctText) continue;
    const segmentOffset = Number(options.segmentOffset || 0);
    const segmentContent = options.segmentContent || bidContent;
    const segmentPosition = findTypoPosition(segmentContent, wrongText, originalExcerpt);
    if (!segmentContent.includes(wrongText)) continue;
    const position = segmentPosition === undefined ? undefined : segmentOffset + segmentPosition;
    const key = position === undefined ? createId('unlocated') : JSON.stringify([wrongText, correctText, position]);
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      id: createId('typo_finding'),
      wrongText,
      correctText,
      originalExcerpt: position === undefined ? (originalExcerpt && segmentContent.includes(originalExcerpt) ? originalExcerpt : wrongText) : createVerifiedTypoExcerpt(bidContent, position, wrongText),
      reason,
      ...(position === undefined ? { locationHint: '原文有多个匹配位置或引用不完整，请手动确认具体位置' } : describeTypoPosition(bidContent, position, options.fileName)),
    });
  }
  return findings;
}

function normalizeLogicCheckFindings(parsed) {
  const seen = new Set();
  const findings = [];
  for (const item of getArrayPayload(parsed, ['findings', 'items', 'risks', 'issues'])) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const title = normalizeText(item.title || item.summary).slice(0, 80);
    const originalText = normalizeText(item.originalText || item.original_text || item.evidence || item.bidEvidence) || '未提供明确原文摘录，请结合位置线索复核。';
    const locationHint = normalizeText(item.locationHint || item.location_hint || item.location || item.position) || '未明确具体位置，请结合原文摘录复核。';
    const fallacyReason = normalizeText(item.fallacyReason || item.fallacy_reason || item.reason || item.riskReason);
    const suggestion = normalizeText(item.suggestion || item.recommendation) || '请结合投标文件上下文人工复核后修改。';
    if (!title || !fallacyReason || isSelfRefutingLogicFinding({ title, fallacyReason, suggestion })) continue;
    const key = `${title}\u0000${fallacyReason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ id: normalizeText(item.id) || createId('logic_finding'), title, originalText, locationHint, fallacyReason, suggestion });
  }
  return findings;
}

function buildLogicReviewMessages(bidContent, findings) {
  const candidates = findings.map((item) => ({
    id: item.id,
    title: item.title,
    locationHint: item.locationHint,
    originalText: item.originalText.slice(0, 800),
    fallacyReason: item.fallacyReason.slice(0, 800),
    suggestion: item.suggestion.slice(0, 300),
  }));
  return [
    { role: 'user', content: `【逻辑问题复核｜投标文件原文】\n${bidContent}` },
    { role: 'user', content: `【待复核候选】\n${JSON.stringify(candidates)}\n\n请逐条独立复核，不沿用候选的结论。每个候选 id 都必须给出 keep 或 dismiss。\n\n仅在投标文件原文中能找到明确、同口径且尚未解释的矛盾时 keep。自行核对加减乘除、单位换算、日期先后和时间区间；计算正确、日期可行、金额口径不同、响应优于招标要求、已满足时间区间要求的，dismiss。仅凭“通常需要多久”“可能是笔误”“假如项目年份不是文件写的年份”或外部事实推测的，dismiss。解析文字疑似错位而原件未核实的，dismiss。建议与标题不对应的，dismiss。\n\nkeep 时重新写 reason 和 suggestion：reason 用不超过 100 个汉字直说两处事实及差异；suggestion 用不超过 60 个汉字写一项可执行的核对或修改动作。不要复述思考过程、假设分支、泛泛建议或“AI 判断”。dismiss 时 reason、suggestion 留空。\n\n只输出 JSON：{"verdicts":[{"id":"候选 id","verdict":"keep 或 dismiss","reason":"简明事实差异","suggestion":"具体处理动作"}]}` },
  ];
}

function conciseReviewText(value, maxLength) {
  const text = normalizeText(value).replace(/\s+/g, ' ').replace(/^\d+[.、]\s*/, '');
  if (text.length <= maxLength) return text;
  const ending = Math.max(text.lastIndexOf('。', maxLength), text.lastIndexOf('；', maxLength));
  return ending >= Math.floor(maxLength / 2) ? text.slice(0, ending + 1) : `${text.slice(0, maxLength - 1)}…`;
}

async function reviewLogicCheckFindings(aiService, bidContent, findings, onProgress) {
  if (!findings.length) return [];
  onProgress(`正在复核 ${findings.length} 项逻辑问题。`);
  const payload = await runJson(aiService, {
    messages: buildLogicReviewMessages(bidContent, findings),
    temperature: 0,
    schemaName: 'LogicCheckReview',
    progressLabel: '逻辑问题复核结果',
    failureMessage: '逻辑问题复核结果格式无效，请重新检查',
  }, onProgress, '逻辑问题复核');
  const verdicts = new Map(getArrayPayload(payload, ['verdicts']).map((item) => [String(item?.id || ''), item]));
  if (findings.some((item) => !['keep', 'dismiss'].includes(verdicts.get(item.id)?.verdict))) {
    throw new Error('逻辑问题复核未覆盖全部候选，请重新检查');
  }
  return findings.flatMap((item) => {
    const verdict = verdicts.get(item.id);
    if (verdict.verdict === 'dismiss') return [];
    const fallacyReason = conciseReviewText(verdict.reason, 160);
    const suggestion = conciseReviewText(verdict.suggestion, 100);
    if (!fallacyReason || !suggestion || isSelfRefutingLogicFinding({ ...item, fallacyReason, suggestion })) return [];
    return [{ ...item, fallacyReason, suggestion }];
  });
}

async function runText(aiService, request, _onProgress, label) {
  const content = await aiService.chat({
    ...request,
    logTitle: request.logTitle || request.log_title || label,
  });
  if (!content.trim()) {
    throw new Error(`${label}未返回内容`);
  }
  return content;
}

async function runJson(aiService, request, onProgress, _label) {
  const jsonRequest = {
    ...request,
    response_format: request.response_format || { type: 'json_object' },
    progressCallback: request.progressCallback || onProgress,
    logTitle: request.logTitle || request.log_title || request.progressLabel || _label,
  };
  return aiService.collectJsonResponse ? aiService.collectJsonResponse(jsonRequest) : aiService.requestJson(jsonRequest);
}

async function runRejectionItemCheck(aiService, input, onProgress, onCheckpoint, performance = {}) {
  const normalizers = { complianceMatrix: normalizeComplianceMatrix, qualificationChecks: normalizeQualificationChecks, scoringMatrix: normalizeScoringMatrix, factConsistencyChecks: normalizeFactConsistencyChecks };
  return reviewRequirements({ input, onProgress, onCheckpoint, ...performance,
    ask: (content, label) => runJson(aiService, { messages: [{ role: 'user', content }], temperature: 0.1, schemaName: 'TenderRequirementReview', failureMessage: `${label}格式无效` }, onProgress, label),
    normalize: (key, payload) => normalizers[key](payload),
  });
}

async function runTypoCheck(aiService, input, onProgress) {
  const segments = splitUserTextByContextLimit(input.bidContent);
  if (segments.length > 1) {
    const findings = [];
    let offset = 0;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      onProgress(`正在识别第 ${index + 1}/${segments.length} 段错别字。`);
      const payload = await runJson(aiService, {
        messages: buildTypoCheckMessages({ bidContent: `【投标文件分段 ${index + 1}/${segments.length}】\n${segment}` }),
        temperature: 0.1,
        schemaName: 'TypoCheckFindings',
        progressLabel: `错别字检查（第 ${index + 1} 段）`,
        failureMessage: '错别字检查结果格式无效，请重新检查',
      }, onProgress, `错别字检查（第 ${index + 1} 段）`);
      findings.push(...normalizeTypoCheckFindings(payload, input.bidContent, { segmentContent: segment, segmentOffset: offset, fileName: input.fileName }));
      offset += segment.length;
    }
    const seen = new Set();
    return findings.filter((item) => {
      const key = JSON.stringify([item.wrongText, item.correctText, item.startOffset ?? item.id]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  onProgress('正在识别错别字候选。');
  const payload = await runJson(aiService, {
    messages: buildTypoCheckMessages({ bidContent: input.bidContent }),
    temperature: 0.1,
    schemaName: 'TypoCheckFindings',
    progressLabel: '错别字检查结果',
    failureMessage: '错别字检查结果格式无效，请重新检查',
  }, onProgress, '错别字检查');
  onProgress('正在校验错别字原文位置。');
  return normalizeTypoCheckFindings(payload, input.bidContent, { fileName: input.fileName });
}

async function runLogicCheck(aiService, input, onProgress) {
  const segments = splitUserTextByContextLimit(input.bidContent);
  if (segments.length > 1) {
    const findings = [];
    for (let index = 0; index < segments.length; index += 1) {
      onProgress(`正在检查第 ${index + 1}/${segments.length} 段逻辑一致性。`);
      const payload = await runJson(aiService, {
        messages: buildLogicCheckMessages({ bidContent: `【投标文件分段 ${index + 1}/${segments.length}】\n${segments[index]}` }),
        temperature: 0.1,
        schemaName: 'LogicCheckFindings',
        progressLabel: `逻辑检查（第 ${index + 1} 段）`,
        failureMessage: '逻辑检查结果格式无效，请重新检查',
      }, onProgress, `逻辑检查（第 ${index + 1} 段）`);
      const candidates = normalizeLogicCheckFindings(payload);
      findings.push(...await reviewLogicCheckFindings(aiService, segments[index], candidates, onProgress));
    }
    const seen = new Set();
    return findings.filter((item) => {
      const key = `${item.title}\u0000${item.fallacyReason}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  onProgress('正在检查逻辑谬误。');
  const payload = await runJson(aiService, {
    messages: buildLogicCheckMessages({ bidContent: input.bidContent }),
    temperature: 0.1,
    schemaName: 'LogicCheckFindings',
    progressLabel: '逻辑谬误检查结果',
    failureMessage: '逻辑谬误检查结果格式无效，请重新检查',
  }, onProgress, '逻辑谬误检查');
  return reviewLogicCheckFindings(aiService, input.bidContent, normalizeLogicCheckFindings(payload), onProgress);
}

function updateExtractionState(workspaceStore, updateTask, taskPartial, extractionPartial) {
  const prev = workspaceStore.loadRejectionCheck() || {};
  const task = updateTask(taskPartial);
  const rejectionCheck = workspaceStore.updateRejectionCheck({
    invalidBidAndRejectionItems: { ...(prev.invalidBidAndRejectionItems || {}), ...extractionPartial },
    extractionTask: task,
  });
  updateTask(taskPartial, rejectionCheck);
  return rejectionCheck;
}

async function runRejectionItemsExtractionTask({ aiService, workspaceStore, updateTask, payload }) {
  const state = workspaceStore.loadRejectionCheck ? workspaceStore.loadRejectionCheck() : {};
  const tenderDocument = state.tenderDocument || null;
  if (typeof workspaceStore.readDocumentMarkdown !== 'function' || typeof workspaceStore.createDocumentSignature !== 'function') {
    throw new Error('废标项检查存储接口尚未初始化');
  }
  const tenderContent = String(workspaceStore.readDocumentMarkdown('tender') || '');
  const tenderSignature = String(workspaceStore.createDocumentSignature({ ...tenderDocument, content: tenderContent }) || '');
  if (!tenderContent.trim() || !tenderSignature) throw new Error('缺少招标文件内容，无法解析无效与废标项');

  const logs = ['开始解析无效与废标项。'];
  updateExtractionState(workspaceStore, updateTask, { status: 'running', progress: 5, logs }, {
    status: 'running',
    content: '',
    source: 'ai',
    tenderSignature,
    error: undefined,
    updatedAt: now(),
  });

  let content = '';
  try {
    content = await runInvalidBidAndRejectionItemsExtraction({
      aiService,
      fileContent: tenderContent,
    });
  } catch (error) {
    const message = error?.message || '无效与废标项解析失败';
    updateExtractionState(workspaceStore, updateTask, {
      status: 'error',
      progress: 100,
      logs: [`无效与废标项解析失败：${message}`],
      error: message,
    }, {
      status: 'error',
      content: '',
      source: 'ai',
      tenderSignature,
      error: message,
      updatedAt: now(),
    });
    return;
  }

  const finalContent = stripTripleQuoteWrapper(content);
  const success = Boolean(finalContent.trim());
  updateExtractionState(workspaceStore, updateTask, {
    status: success ? 'success' : 'error',
    progress: 100,
    logs: success ? ['无效与废标项解析完成。'] : ['无效与废标项解析失败：模型未返回解析内容。'],
    error: success ? undefined : '模型未返回解析内容',
  }, {
    status: success ? 'success' : 'error',
    content: finalContent,
    source: 'ai',
    tenderSignature,
    error: success ? undefined : '模型未返回解析内容',
    updatedAt: now(),
  });
}

function createRunningResult(inputSignature, progressMessage) {
  return { status: 'running', findings: [], inputSignature, progressMessage, updatedAt: now() };
}

function reconciliationKey(kind, item) {
  if (!item) return '';
  if (kind === 'finding') return `${normalizeText(item.title)}\u0000${normalizeText(item.requirement)}`;
  if (kind === 'scoring') return `${normalizeText(item.scoringItem)}\u0000${normalizeText(item.scoringRule)}`;
  if (kind === 'compliance') return `${item.kind}\u0000${normalizeText(item.requirement)}`;
  if (kind === 'qualification') return normalizeText(item.requirement);
  if (kind === 'fact') return `${normalizeText(item.category)}\u0000${normalizeText(item.label)}`;
  return '';
}

function reconcileResolutions(previousResult, nextCollections) {
  const previousResolutions = previousResult?.resolutions || {};
  const previousItems = [
    ['compliance', previousResult?.complianceMatrix || []],
    ['finding', previousResult?.findings || []],
    ['scoring', previousResult?.scoringMatrix || []],
    ['qualification', previousResult?.qualificationChecks || []],
    ['fact', previousResult?.factConsistencyChecks || []],
  ];
  const saved = new Map();
  previousItems.forEach(([kind, items]) => items.forEach((item) => {
    const resolution = previousResolutions[item.id];
    const key = reconciliationKey(kind, item);
    if (resolution && key) saved.set(`${kind}\u0000${key}`, resolution);
  }));
  const reconciled = {};
  nextCollections.forEach(([kind, items]) => items.forEach((item) => {
    const resolution = saved.get(`${kind}\u0000${reconciliationKey(kind, item)}`);
    if (resolution) reconciled[item.id] = resolution;
  }));
  return reconciled;
}

function updateCheckWorkspace(workspaceStore, updateTask, taskPartial, partial) {
  const task = updateTask(taskPartial);
  const rejectionCheck = workspaceStore.updateRejectionCheck({ ...partial, checkTask: task });
  updateTask(taskPartial, rejectionCheck);
  return rejectionCheck;
}

async function runRejectionCheckTask({ aiService, workspaceStore, updateTask, payload }) {
  const state = workspaceStore.loadRejectionCheck ? workspaceStore.loadRejectionCheck() : {};
  const previousRejectionResult = state.rejectionCheckResult || {};
  const options = state.checkOptions || {};
  const runOptions = payload?.runOptions || options;
  const bidDocument = state.bidDocument || null;
  if (typeof workspaceStore.readDocumentMarkdown !== 'function'
    || typeof workspaceStore.createDocumentSignature !== 'function'
    || typeof workspaceStore.createRejectionCheckInputSignature !== 'function') {
    throw new Error('废标项检查存储接口尚未初始化');
  }
  const bidContent = String(workspaceStore.readDocumentMarkdown('bid') || '');
  const tenderContent = String(workspaceStore.readDocumentMarkdown('tender') || '');
  const currentBidDocument = bidDocument ? { ...bidDocument, content: bidContent } : null;
  const invalidBidAndRejectionItems = String(state.invalidBidAndRejectionItems?.content || '');
  const customCheckItems = String(state.customCheckItems ?? '');
  const rejectionInputSignature = String(workspaceStore.createRejectionCheckInputSignature(currentBidDocument, invalidBidAndRejectionItems, customCheckItems, tenderContent) || '');
  const bidSignature = String(workspaceStore.createDocumentSignature(currentBidDocument) || '');
  if (!bidContent.trim() || !bidSignature) throw new Error('缺少投标文件内容，无法开始检查');

  const enabledTasks = [
    runOptions.rejectionCheck ? 'rejection' : '',
    runOptions.typoCheck ? 'typo' : '',
    runOptions.logicCheck ? 'logic' : '',
  ].filter(Boolean);
  if (!enabledTasks.length) throw new Error('请至少启用一种检查');
  if (runOptions.rejectionCheck && (!invalidBidAndRejectionItems.trim() || !rejectionInputSignature)) {
    throw new Error('请先完成无效与废标项解析');
  }

  let completed = 0;
  const logs = ['开始检查投标文件。'];
  const diagnostics = [];
  const initialPartial = { checkOptions: options };
  if (runOptions.rejectionCheck) initialPartial.rejectionCheckResult = createRunningResult(rejectionInputSignature, '第一轮：正在分析检查范围。');
  if (runOptions.typoCheck) initialPartial.typoCheckResult = createRunningResult(bidSignature, '正在识别错别字候选。');
  if (runOptions.logicCheck) initialPartial.logicCheckResult = createRunningResult(bidSignature, '正在检查逻辑谬误。');
  updateCheckWorkspace(workspaceStore, updateTask, { status: 'running', progress: 5, logs }, initialPartial);

  const workFractions = Object.fromEntries(enabledTasks.map(kind => [kind, 0]));
  let lastProgress = 5, lastProgressWrite = 0;
  function updateOverall(label, partial, force = false) {
    logs.push(label);
    if (logs.length > 120) logs.splice(1, logs.length - 120);
    if (label.includes('引用校验诊断') || label.includes('招标依据校验') || label.includes('单项定稿诊断') || label.includes('自动切换') || label.includes('暂时避开') || label.includes('失败')) diagnostics.push(label);
    const fraction = Object.values(workFractions).reduce((sum, value) => sum + value, 0) / enabledTasks.length;
    const progress = lastProgress = Math.max(lastProgress, Math.min(95, Math.round(5 + fraction * 90)));
    const diagnostic = /诊断|失败|自动切换|暂时避开/.test(label);
    if (!force && !diagnostic && Date.now() - lastProgressWrite < 500) return;
    lastProgressWrite = Date.now();
    updateCheckWorkspace(workspaceStore, updateTask, { status: 'running', progress, logs: [...logs] }, partial);
  }

  async function runOne(kind, label, runner, resultKey, inputSignature) {
    let checkpoint;
    try {
      const runnerResult = await runner((message, detail) => {
        if (Number.isFinite(detail?.fraction)) workFractions[kind] = Math.max(workFractions[kind], Math.min(1, detail.fraction));
        updateOverall(`${label}：${message}`, { [resultKey]: { ...createRunningResult(inputSignature, message), ...checkpoint, progressMessage: message } });
      }, (saved) => {
        checkpoint = saved;
        updateOverall(saved.progressMessage, { [resultKey]: { ...createRunningResult(inputSignature, saved.progressMessage), ...saved } }, true);
      });
      const findings = Array.isArray(runnerResult) ? runnerResult : runnerResult.findings || [];
      const complianceMatrix = Array.isArray(runnerResult) ? undefined : runnerResult.complianceMatrix;
      const scoringMatrix = Array.isArray(runnerResult) ? undefined : runnerResult.scoringMatrix;
      const qualificationChecks = Array.isArray(runnerResult) ? undefined : runnerResult.qualificationChecks;
      const factConsistencyChecks = Array.isArray(runnerResult) ? undefined : runnerResult.factConsistencyChecks;
      const resolutions = resultKey === 'rejectionCheckResult' ? reconcileResolutions(previousRejectionResult.inputSignature === inputSignature ? previousRejectionResult : {}, [
        ['compliance', complianceMatrix || []],
        ['finding', findings],
        ['scoring', scoringMatrix || []],
        ['qualification', qualificationChecks || []],
        ['fact', factConsistencyChecks || []],
      ]) : undefined;
      const typoStats = resultKey === 'typoCheckResult' ? groupTypoFindings(findings) : undefined;
      const issueCount = findings.length + (complianceMatrix || []).filter((item) => item.status !== 'met').length + (qualificationChecks || []).filter((item) => item.status !== 'met').length + (scoringMatrix || []).filter((item) => item.status !== 'covered').length + (factConsistencyChecks || []).filter((item) => item.status !== 'consistent').length;
      completed += 1;
      workFractions[kind] = 1;
      updateOverall(`${label}完成。`, {
        [resultKey]: {
          status: 'success',
          findings,
          ...(resultKey === 'rejectionCheckResult' ? { complianceMatrix: complianceMatrix || [], scoringMatrix: scoringMatrix || [], qualificationChecks: qualificationChecks || [], factConsistencyChecks: factConsistencyChecks || [], resolutions } : {}),
          inputSignature,
          activeFindingId: findings[0]?.id,
          progressMessage: typoStats ? `${typoStats.groupCount} 类疑似问题，${typoStats.locatedCount} 处已定位，${typoStats.unlocatedCount} 条待确认定位` : issueCount ? `${label}发现 ${issueCount} 项异常或待核验` : `${label}在已核验范围内未发现异常`,
          updatedAt: now(),
        },
      }, true);
      return { kind, status: 'success' };
    } catch (error) {
      completed += 1;
      workFractions[kind] = 1;
      const message = error.message || `${label}失败`;
      updateOverall(`${label}失败：${message}`, {
        [resultKey]: { findings: [], ...checkpoint, status: 'error', inputSignature, error: message, progressMessage: `${message}${checkpoint ? '；已保存已完成结果，可复核已完成部分。' : ''}`, updatedAt: now() },
      }, true);
      return { kind, status: 'error', error: message };
    }
  }

  const tasks = [];
  if (runOptions.rejectionCheck) {
    const profile = aiService.reviewProfile?.() || { key: 'default', concurrency: 3 };
    const reviewPerformance = { concurrency: profile.concurrency, cache: workspaceStore.createReviewCache?.(profile.key) };
    tasks.push(runOne('rejection', '废标项检查', (onProgress, onCheckpoint) => runRejectionItemCheck(aiService, { invalidBidAndRejectionItems, customCheckItems, tenderContent, bidContent }, onProgress, onCheckpoint, reviewPerformance), 'rejectionCheckResult', rejectionInputSignature));
  }
  if (runOptions.typoCheck) {
    tasks.push(runOne('typo', '错别字检查', (onProgress) => runTypoCheck(aiService, { bidContent, fileName: currentBidDocument.fileName }, onProgress), 'typoCheckResult', bidSignature));
  }
  if (runOptions.logicCheck) {
    tasks.push(runOne('logic', '逻辑谬误检查', (onProgress) => runLogicCheck(aiService, { bidContent }, onProgress), 'logicCheckResult', bidSignature));
  }

  const results = await Promise.all(tasks);
  const failed = results.filter((item) => item.status === 'error');
  updateCheckWorkspace(workspaceStore, updateTask, {
    status: failed.length ? 'error' : 'success',
    progress: 100,
    logs: [...diagnostics.slice(-30), ...failed.map((item) => `${item.kind}：${item.error}`), failed.length ? `检查完成，${failed.length} 个任务失败。` : '检查完成。'],
    error: failed.length ? `${failed.length} 个检查任务失败` : undefined,
  }, {});
}

module.exports = {
  runRejectionItemsExtractionTask,
  runRejectionCheckTask,
  __test__: { normalizeLogicCheckFindings, reviewLogicCheckFindings, runLogicCheck, normalizeScoringMatrix, runRejectionItemCheck, normalizeTypoCheckFindings, runTypoCheck },
};
