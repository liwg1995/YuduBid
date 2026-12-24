const { buildTypoCheckMessages, buildLogicCheckMessages, buildLanguageCheckMessages } = require('../../src/shared/prompts/rejectionTypoPrompts.cjs');
const { findTypoPosition, describeTypoPosition, groupTypoFindings } = require('../../src/shared/utils/typoGrouping.mjs');
const { normalizeReviewOptions, reviewModes } = require('../../src/shared/utils/rejectionModes.mjs');
const { separateFindings } = require('../../src/shared/utils/rejectionRisk.mjs');
const { reviewRequirements } = require('./rejectionRequirementReview.cjs');
const crypto = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');
const { runInvalidBidAndRejectionItemsExtraction } = require('./bidAnalysisTask.cjs');
const { isSelfRefutingLogicFinding } = require('./logicFindingPolicy.cjs');

const { createReviewRequester, hash, mapLimited } = require('./rejectionReviewPerformance.cjs');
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
    ask: (content, label, options) => runJson(aiService, {
      messages: [{ role: 'user', content }], temperature: 0.1, schemaName: 'TenderRequirementReview',
      max_retries: label === '建立招标要求清单' ? 1 : 0, fail_on_truncated_output: true,
      retry_empty_output: options?.retryEmptyOutput, split_on_invalid_json: options?.splitOnInvalidJson,
      failureMessage: `${label}格式无效`,
    }, onProgress, label),
    normalize: (key, payload) => normalizers[key](payload),
  });
}

// 只在两个检查都启用且都未命中缓存时共享初筛。复核、进度、失败状态仍分开。
function languagePlan(bidContent, combine, concurrency) {
  const segments = splitUserTextByContextLimit(bidContent);
  let cursor = 0;
  const parts = segments.map((segment, index) => {
    const offset = bidContent.indexOf(segment, cursor); // 分段器会跳过纯空白段
    cursor = offset + segment.length;
    const text = segments.length > 1 ? '【投标文件分段 ' + (index+1) + '/' + segments.length + '】\n' + segment : segment;
    return { segment, offset, text, key:hash(text) };
  });
  return { parts, combine:combine && segments.length > 1, concurrency, failed:new Set() };
}

async function jointScreen(aiService, part, onProgress) {
  try {
    return await runJson(aiService, {
      messages:buildLanguageCheckMessages({ bidContent:part.text }),
      temperature:0.1, schemaName:'BidLanguageFindings', progressLabel:'错别字与逻辑联合初查',
      max_retries:0, fail_on_truncated_output:true, split_on_invalid_json:true,
      failureMessage:'联合初查结果格式无效',
    }, onProgress, '错别字与逻辑联合初查');
  } catch (error) {
    if (!['JSON_OUTPUT_TRUNCATED','JSON_STRUCTURE_INVALID'].includes(error.code)) throw error;
    return null;
  }
}

function validScreenRows(typo, rows) {
  return Array.isArray(rows) && rows.every(row => {
    const fields = typo ? ['wrongText','correctText','originalExcerpt'] : ['title','originalText','fallacyReason'];
    return fields.every(key => typeof row?.[key] === 'string' && row[key].trim());
  });
}

async function runLanguageCheck(kind, aiService, input, onProgress, save, cache, plan = languagePlan(input.bidContent, false, 1)) {
  const typo = kind === 'typo';
  const other = typo ? 'logic' : 'typo';
  const label = typo ? '错别字检查' : '逻辑谬误检查';
  const { parts } = plan;
  const completed = new Map();
  function findingsInOrder() {
    const seen = new Set();
    const findings = [];
    for (const [, rows] of [...completed].sort(([a],[b]) => a-b)) {
      for (const item of rows) {
        const identity = typo ? JSON.stringify([item.wrongText, item.correctText, item.startOffset ?? item.id])
          : JSON.stringify([item.title, item.fallacyReason]);
        if (!seen.has(identity)) findings.push(item);
        seen.add(identity);
      }
    }
    return findings;
  }
  await mapLimited(parts, plan.concurrency, async (part, index) => {
    const { segment, offset, key, text } = part;
    const name = '第 ' + (index + 1) + '/' + parts.length + ' 段';
    const normalize = candidates => typo
      ? normalizeTypoCheckFindings(candidates, input.bidContent, { segmentContent:segment, segmentOffset:offset, fileName:input.fileName })
      : normalizeLogicCheckFindings(candidates);
    try {
      const cached = cache?.get(kind, key);
      let rows;
      if (Array.isArray(cached)) {
        onProgress('复用' + name + '已完成的' + label + '结果。');
        // 缓存错字候选而非绝对坐标。上文、文件名变化后按本次原文重新定位。
        rows = typo ? normalize(cached) : cached;
      } else {
        let candidates;
        if (plan.combine && (part.screen || (!plan.failed.has(other) && !Array.isArray(cache?.get(other,key))))) {
          onProgress(name + '正在联合检查错别字和逻辑。');
          part.screen ??= jointScreen(aiService, part, onProgress);
          const result = await part.screen;
          const list = result?.[typo ? 'typos' : 'logic'];
          if (validScreenRows(typo, list)) candidates = list;
          else onProgress(name + '联合初查未完整返回' + label + '，单独补查。');
        }
        if (!candidates) {
          onProgress('正在进行' + name + label + '。');
          const payload = await runJson(aiService, {
            messages:(typo ? buildTypoCheckMessages : buildLogicCheckMessages)({ bidContent:text }),
            temperature:0.1, schemaName:typo ? 'TypoCheckFindings' : 'LogicCheckFindings',
            progressLabel:label + '（' + name + '）', fail_on_truncated_output:true,
            failureMessage:label + '结果格式无效，请重新检查',
          }, onProgress, label);
          const keys = typo ? ['findings','items','typos'] : ['findings','items','risks','issues'];
          if (!Array.isArray(payload) && !keys.some(field => Array.isArray(payload?.[field]))) {
            throw new Error(label + '结果格式无效，请重新检查');
          }
          candidates = getArrayPayload(payload, keys);
        }
        const initial = normalize(candidates);
        rows = typo ? initial : await reviewLogicCheckFindings(aiService, segment, initial, onProgress);
        if (initial.length === candidates.length) cache?.set(kind, key, typo ? candidates : rows);
      }
      completed.set(index, rows);
      if (parts.length > 1) {
        const progressMessage = label + '已完成 ' + completed.size + '/' + parts.length + ' 段。';
        onProgress(progressMessage, { fraction:completed.size / parts.length });
        save?.({ findings:findingsInOrder(), progressMessage });
      }
    } catch (error) {
      plan.failed.add(kind);
      throw error;
    }
  });
  return findingsInOrder();
}
const runTypoCheck = (...args) => runLanguageCheck('typo', ...args);
const runLogicCheck = (...args) => runLanguageCheck('logic', ...args);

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
  if (kind === 'finding' && item.id?.startsWith('requirement_')) return item.id;
  if (kind === 'finding') return `${normalizeText(item.title)}\u0000${normalizeText(item.requirement)}`;
  if (kind === 'scoring') return `${normalizeText(item.scoringItem)}\u0000${normalizeText(item.scoringRule)}`;
  if (kind === 'compliance') return `${item.kind}\u0000${normalizeText(item.requirement)}\u0000${item.requirementSource?.includes('★ 条款 ·') ? item.requirementSource : ''}`;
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
  if (taskPartial.status === 'running' && !partial.checkOptions && workspaceStore.saveReviewProgress) {
    const patch = { ...partial, checkTask: task };
    workspaceStore.saveReviewProgress(patch);
    updateTask(taskPartial, patch, { rejectionCheckPatch: patch });
    return;
  }
  const rejectionCheck = workspaceStore.updateRejectionCheck({ ...partial, checkTask: task });
  updateTask(taskPartial, rejectionCheck);
  return rejectionCheck;
}

async function runRejectionCheckTask({ aiService, workspaceStore, updateTask, payload, taskControl }) {
  const state = workspaceStore.loadRejectionCheck ? workspaceStore.loadRejectionCheck() : {};
  const previousRejectionResult = state.rejectionCheckResult || {};
  const options = normalizeReviewOptions(payload?.checkOptions || state.checkOptions);
  const runOptions = payload?.runOptions || options;
  const mode = options.mode;
  const modeLabel = reviewModes[mode].label;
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
  const rejectionInputSignature = String(workspaceStore.createRejectionCheckInputSignature(currentBidDocument, invalidBidAndRejectionItems, customCheckItems, tenderContent, mode) || '');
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

  const recheckId = payload?.recheckId;
  if (recheckId && (!runOptions.rejectionCheck || enabledTasks.length!==1 ||
    previousRejectionResult.status!=='success' || previousRejectionResult.inputSignature!==rejectionInputSignature ||
    !previousRejectionResult.complianceMatrix?.some(r=>r.kind==='mandatory' && r.id===recheckId && r.status!=='met'))) {
    throw Error('检查范围或材料已变化，请重新检查全部条款。');
  }
  const logs = [`开始${modeLabel}。`];
  const diagnostics = [];
  const initialPartial = { checkOptions: options };
  if (runOptions.rejectionCheck) initialPartial.rejectionCheckResult = createRunningResult(rejectionInputSignature, '第一轮：正在分析检查范围。');
  if (runOptions.typoCheck) initialPartial.typoCheckResult = createRunningResult(bidSignature, '正在识别错别字候选。');
  if (runOptions.logicCheck) initialPartial.logicCheckResult = createRunningResult(bidSignature, '正在检查逻辑谬误。');
  const workFractions = Object.fromEntries(enabledTasks.map(kind => [kind, 0]));
  // 进度条展示平均进度，估时取最慢的并行分支。启动和收尾预留的百分比不参与测速。
  let reviewWork;
  function updateMeterWork() {
    if (enabledTasks.length === 1 && reviewWork?.length && workFractions.rejection < 1) {
      taskControl?.setMeterWork?.(reviewWork);
      return;
    }
    taskControl?.setMeterWork?.([{
      stage: 'rejection-check', total: 1, completed: Math.min(...Object.values(workFractions)),
      concurrency: 1, fractional: true,
    }]);
  }
  updateMeterWork();
  updateCheckWorkspace(workspaceStore, updateTask, { status: 'running', progress: 5, logs }, initialPartial);

  let lastProgress = 5, savedProgress = 5, lastProgressWrite = 0, pendingCount = 0;
  const pendingResults = {};
  let flushTimer;
  function flushProgress() {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!Object.keys(pendingResults).length) return;
    savedProgress = lastProgress;
    lastProgressWrite = Date.now();
    pendingCount = 0;
    updateCheckWorkspace(workspaceStore, updateTask, { status: 'running', progress: lastProgress, logs: [...logs] }, { ...pendingResults });
    for (const key of Object.keys(pendingResults)) delete pendingResults[key];
  }
  function updateOverall(label, partial, force = false) {
    Object.assign(pendingResults, partial);
    if (taskControl?.isStopRequested()) return;
    logs.push(label);
    if (logs.length > 120) logs.splice(1, logs.length - 120);
    if (label.includes('耗时诊断') || label.includes('应答归属诊断') || label.includes('引用校验诊断') || label.includes('招标依据校验') || label.includes('单项定稿诊断') || label.includes('自动切换') || label.includes('暂时避开') || label.includes('失败')) diagnostics.push(label);
    updateMeterWork();
    const fraction = Object.values(workFractions).reduce((sum, value) => sum + value, 0) / enabledTasks.length;
    lastProgress = Math.max(lastProgress, Math.min(95, Math.round(5 + fraction * 90)));
    const delay = 750 - (Date.now() - lastProgressWrite);
    if (force || lastProgress - savedProgress >= 20 || pendingCount >= 32 || delay <= 0) flushProgress();
    else if (!flushTimer) {
      // 同一批请求可能连续返回；下一批较慢时也要及时显示本批最后的用量和结果。
      flushTimer = setTimeout(() => {
        if (taskControl?.isStopRequested()) return;
        try { flushProgress(); }
        catch (error) { console.warn('[rejection-checkpoint]', error.code); }
      }, delay);
    }
  }

  async function runOne(kind, label, runner, resultKey, inputSignature) {
    let checkpoint;
    try {
      const runnerResult = await runner((message, detail) => {
        if (kind === 'rejection' && detail?.work) reviewWork = detail.work;
        if (Number.isFinite(detail?.fraction)) workFractions[kind] = Math.max(workFractions[kind], Math.min(1, detail.fraction));
        updateOverall(`${label}：${message}`, { [resultKey]: { ...createRunningResult(inputSignature, message), ...checkpoint, progressMessage: message } });
      }, (saved) => {
        const firstRow = saved.complianceMatrix?.some(row => row.kind === 'mandatory') && !checkpoint?.complianceMatrix?.some(row => row.kind === 'mandatory');
        checkpoint = saved;
        pendingCount++;
        updateOverall(saved.progressMessage, { [resultKey]: { ...createRunningResult(inputSignature, saved.progressMessage), ...saved } }, firstRow);
      });
      taskControl?.signal?.throwIfAborted();
      if (recheckId) {
        const updated = runnerResult.complianceMatrix.find(r=>r.id===recheckId);
        if (!updated) throw Error('未能确认复核条款，已保留原结果');
        runnerResult.complianceMatrix = previousRejectionResult.complianceMatrix.map(r=>r.id===recheckId ? updated : r);
        runnerResult.findings = [...(previousRejectionResult.findings || []).filter(r=>r.id!==recheckId),...runnerResult.findings];
        runnerResult.reviewScope = previousRejectionResult.reviewScope;
        for (const key of ['qualificationChecks','scoringMatrix','factConsistencyChecks'])
          runnerResult[key] = previousRejectionResult[key] || [];
      }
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
      const standaloneCount = resultKey === 'rejectionCheckResult' ? separateFindings(runnerResult).standalone.length : findings.length;
      const issueCount = standaloneCount + (complianceMatrix || []).filter((item) => item.status !== 'met').length + (qualificationChecks || []).filter((item) => item.status !== 'met').length + (scoringMatrix || []).filter((item) => item.status !== 'covered').length + (factConsistencyChecks || []).filter((item) => item.status !== 'consistent').length;
      workFractions[kind] = 1;
      updateOverall(`${label}完成。`, {
        [resultKey]: {
          status: 'success',
          findings,
          ...(resultKey === 'rejectionCheckResult' ? { reviewScope: runnerResult.reviewScope, complianceMatrix: complianceMatrix || [], scoringMatrix: scoringMatrix || [], qualificationChecks: qualificationChecks || [], factConsistencyChecks: factConsistencyChecks || [], resolutions } : {}),
          inputSignature,
          activeFindingId: findings[0]?.id,
          progressMessage: typoStats ? `${typoStats.groupCount} 类疑似问题，${typoStats.locatedCount} 处已定位，${typoStats.unlocatedCount} 条待确认定位` : issueCount ? `${label}发现 ${issueCount} 项异常或待核验` : `${label}在已核验范围内未发现异常`,
          updatedAt: now(),
        },
      }, true);
      return { kind, status: 'success' };
    } catch (error) {
      if (recheckId) {
        updateOverall('单项复核未完成，保留上次结果。',{[resultKey]:previousRejectionResult},true);
        return {kind,status:taskControl?.isStopRequested()?'stopped':'error',error:error.message};
      }
      if (taskControl?.isStopRequested()) return { kind, status: 'stopped' };
      flushProgress();
      workFractions[kind] = 1;
      const message = error.message || `${label}失败`;
      updateOverall(`${label}失败：${message}`, {
        [resultKey]: { findings: [], ...checkpoint, status: 'error', inputSignature, error: message, progressMessage: `${message}${checkpoint ? '；已保存已完成结果，可复核已完成部分。' : ''}`, updatedAt: now() },
      }, true);
      return { kind, status: 'error', error: message };
    }
  }

  const tasks = [];
  const profile = aiService.reviewProfile?.() || { key: 'default', concurrency: 3 };
  const cache = workspaceStore.createReviewCache?.(profile.key);
  const requester = createReviewRequester(aiService, taskControl, profile.concurrency, flushProgress);
  if (runOptions.rejectionCheck) {
    const reviewPerformance = { concurrency: profile.concurrency, cache };
    tasks.push(runOne('rejection', modeLabel, (onProgress, onCheckpoint) => runRejectionItemCheck(requester, { mode, recheckId, invalidBidAndRejectionItems, customCheckItems, tenderContent, bidContent }, onProgress, onCheckpoint, reviewPerformance), 'rejectionCheckResult', rejectionInputSignature));
  }
  const language = (runOptions.typoCheck || runOptions.logicCheck)
    ? languagePlan(bidContent, runOptions.typoCheck && runOptions.logicCheck, profile.concurrency) : undefined;
  if (language?.combine) logs.push('语言检查诊断：共 ' + language.parts.length + ' 段，共享错别字与逻辑初查，逻辑候选独立复核。');
  if (runOptions.typoCheck) {
    tasks.push(runOne('typo', '错别字检查', (onProgress, save) => runTypoCheck(requester, { bidContent, fileName: currentBidDocument.fileName }, onProgress, save, cache, language), 'typoCheckResult', bidSignature));
  }
  if (runOptions.logicCheck) {
    tasks.push(runOne('logic', '逻辑谬误检查', (onProgress, save) => runLogicCheck(requester, { bidContent }, onProgress, save, cache, language), 'logicCheckResult', bidSignature));
  }

  const results = await Promise.all(tasks).finally(() => clearTimeout(flushTimer));
  if (taskControl?.isStopRequested()) {
    const current = workspaceStore.loadRejectionCheck();
    const interrupted = {};
    for (const key of ['rejectionCheckResult', 'typoCheckResult', 'logicCheckResult']) {
      const latest = pendingResults[key] || current[key];
      if (latest?.status === 'running') interrupted[key] = {
        ...latest, status: 'stopped', updatedAt: now(), progressMessage: '检查已停止，仅保留已完成部分。',
      };
    }
    updateCheckWorkspace(workspaceStore, updateTask, {
      status: 'stopped', pause_requested: false, stop_requested: false, error: undefined,
      logs: [...logs.slice(-30), '检查已停止，仅保留已完成部分。'],
    }, { ...pendingResults, ...interrupted });
    return;
  }
  const failed = results.filter((item) => item.status === 'error');
  updateCheckWorkspace(workspaceStore, updateTask, {
    status: failed.length ? 'error' : 'success', pause_requested: false,
    progress: 100,
    logs: [...diagnostics.slice(-30), ...failed.map((item) => `${item.kind}：${item.error}`), failed.length ? `检查完成，${failed.length} 个任务失败。` : '检查完成。'],
    error: failed.length ? `${failed.length} 个检查任务失败` : undefined,
  }, {});
}

module.exports = {
  runRejectionItemsExtractionTask,
  runRejectionCheckTask,
  __test__: { languagePlan, normalizeLogicCheckFindings, reviewLogicCheckFindings, runLogicCheck, normalizeScoringMatrix, runRejectionItemCheck, normalizeTypoCheckFindings, runTypoCheck },
};
