const { mapLimited, hash } = require('./rejectionReviewPerformance.cjs');
const { prepareCommitment, checkCommitment } = require('./rejectionCommitment.cjs');
const { adjudicateRequirement, collections, pendingRequirement, isRecoverableResponseError } = require('./rejectionVerdict.cjs');
const { verifyEntries, createQuoteVerifier } = require('./rejectionEvidence.cjs');
const crypto = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');

const { buildRequirementCatalogPrompt, buildRequirementEvidencePrompt } = require('../../src/shared/prompts/rejectionRequirementPrompts.cjs');
const chunks = (text) => splitUserTextByContextLimit(text, { triggerChars: 24000, maxChars: 24000 });
const str = (value) => typeof value === 'string' ? value.trim() : '';
const MISSING_TENDER_BASIS = '招标文件未找到相关内容，请手动查验';
function missingBasisRow(req) {
  const common = { id: `basis_${crypto.randomUUID()}`, requirementSource: MISSING_TENDER_BASIS, evidence: MISSING_TENDER_BASIS, risk: MISSING_TENDER_BASIS };
  if (req.kind === 'scoring') return { ...common, category: '招标依据待查验', scoringItem: str(req.title) || '评分依据', scoringRule: MISSING_TENDER_BASIS, response: MISSING_TENDER_BASIS, status: 'unclear', gap: MISSING_TENDER_BASIS, suggestion: '请核对招标文件原件中的评分规则。' };
  if (req.kind === 'qualification') return { ...common, requirement: req.requirement, category: '招标依据待查验', status: 'manual', subject: '', certificate: '', validity: '', suggestion: '请核对招标文件原件中的资格审查要求。' };
  return { ...common, kind: req.kind === 'format' ? 'format' : 'mandatory', requirement: req.requirement, response: MISSING_TENDER_BASIS, status: 'unclear' };
}

async function reviewRequirements({ input, ask, onProgress, normalize, onCheckpoint, cache, concurrency = 3 }) {
  const requirements = [];
  const result = { findings: [], complianceMatrix: [], qualificationChecks: [], scoringMatrix: [], factConsistencyChecks: [] };
  let processed = 0, reused = 0;
  const bidHash = hash(input.bidContent || '');
  const standardHash = hash(JSON.stringify([input.tenderContent || '', input.invalidBidAndRejectionItems || '', input.customCheckItems || '']));
  const publish = () => onCheckpoint?.({ ...Object.fromEntries(Object.entries(result).map(([key, rows]) => [key, [...rows]])), progressMessage: requirements.length ? `已保存 ${processed}/${requirements.length} 项招标要求的结论，含待核验项。` : '已保存人工查验提示。' });
  const missingBasis = [];
  const standard = String(input.tenderContent || '');
  const verifyTender = createQuoteVerifier(standard);
  const seen = new Set();
  const tenderSegments = [['招标原文', input.tenderContent], ['已提取无效与废标项', input.invalidBidAndRejectionItems], ['用户补充项', input.customCheckItems]].flatMap(([label, text]) => {
    const parts = chunks(text || '').filter((part) => part.trim());
    return parts.map((part, index) => ({ label, content: (index ? parts[index - 1].slice(-2000) : '') + part + (parts[index + 1]?.slice(0, 2000) || '') }));
  });
  let catalogDone = 0;
  const catalog = await mapLimited(tenderSegments, concurrency, async (_segment, index) => {
    onProgress(`建立招标要求清单：${index + 1}/${tenderSegments.length} 段。`);
    const prompt = buildRequirementCatalogPrompt(tenderSegments, index);
    const key = hash(prompt);
    const restored = cache?.get('catalog', key);
    if (restored) reused++;
    const payload = restored || await ask(prompt, '建立招标要求清单');
    if (!Array.isArray(payload?.requirements)) throw new Error('招标要求清单格式无效，请重新检查');
    if (payload.requirements.every(row => row && ['format', 'qualification', 'mandatory', 'scoring', 'fact'].includes(row.kind) && str(row.requirement) && verifyTender(str(row.quote)))) cache?.set('catalog', key, payload);
    catalogDone++;
    onProgress(`要求清单提取：已完成 ${catalogDone}/${tenderSegments.length} 段。`, { fraction: 0.15 * catalogDone / Math.max(1, tenderSegments.length) });
    return payload;
  });
  for (let index = 0; index < catalog.length; index++) {
    for (const row of catalog[index].requirements) {
      if (!row || !['format', 'qualification', 'mandatory', 'scoring', 'fact'].includes(row.kind) || !str(row.requirement)) throw new Error('招标要求条目不完整，请重新提取');
      // Only the actual tender can establish a binding requirement. Extracted text and
      // user concerns are search leads, never a substitute for tender evidence.
      const verified = str(row.quote) ? verifyTender(str(row.quote)) : null;
      if (!verified) {
        missingBasis.push(row);
        onProgress(`招标依据校验：第${index + 1}段有一项要求未在招标原文定位，保留为人工查验。`);
        continue;
      }
      const key = `${row.kind}\0${verified.replace(/\s/g, '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      requirements.push({ ...row, commitment: prepareCommitment({ ...row, quote: verified }), requirement: verified, quote: verified, id: `requirement_${hash(key).slice(0, 32)}`, source: `招标原文第${standard.slice(0, standard.indexOf(verified)).split('\n').length}行 · ${str(row.source)}`, maxScore: row.maxScore == null ? undefined : row.maxScore });
    }
  }
  for (const req of missingBasis) {
    const key = `${req.kind}\0${str(req.requirement)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const collection = req.kind === 'scoring' ? 'scoringMatrix' : req.kind === 'qualification' ? 'qualificationChecks' : 'complianceMatrix';
    result[collection].push(missingBasisRow(req));
  }
  for (const [kind, title] of [['format', '格式与框架要求'], ['qualification', '资格审查要求'], ['mandatory', '实质性响应要求']]) {
    const collection = kind === 'qualification' ? 'qualificationChecks' : 'complianceMatrix';
    if (!requirements.some((item) => item.kind === kind) && !result[collection].some((item) => kind === 'qualification' || item.kind === kind)) result[collection].push(missingBasisRow({ kind, requirement: title }));
  }
  publish();
  const bidParts = chunks(input.bidContent);
  const bidSegments = bidParts.map((part, index) => (index ? bidParts[index - 1].slice(-1500) : '') + part + (bidParts[index + 1]?.slice(0, 1500) || ''));
  const bidVerifiers = bidSegments.map(createQuoteVerifier);
  onProgress(`要求清单已建立：${requirements.length}项；开始检索整份投标文件的${bidSegments.length}段证据。`);
  let evidenceDone = 0;
  const evidenceTotal = Math.ceil(requirements.length / 6) * bidSegments.length;
  const emitWork = () => onProgress(`核验进度：全文证据 ${evidenceDone}/${evidenceTotal} 组，要求定稿 ${processed}/${requirements.length} 项，复用已完成步骤 ${reused} 项。`, { fraction: 0.15 + 0.65 * evidenceDone / Math.max(1, evidenceTotal) + 0.2 * processed / Math.max(1, requirements.length) });
  for (let offset = 0; offset < requirements.length; offset += 6) {
    const batch = requirements.slice(offset, offset + 6);
    const evidence = new Map(batch.map((row) => [row.id, []]));
    const unverified = new Set();
    async function retrieve(batchToRead, part, retry = false) {
      try {
        return await ask(buildRequirementEvidencePrompt(batchToRead, bidSegments, part, retry), retry ? '重取未匹配的投标证据' : '检索投标全文证据');
      } catch (error) {
        if (!isRecoverableResponseError(error)) throw error;
        onProgress(`引用校验诊断：投标第${part + 1}段证据响应不是有效JSON，${retry ? '将相关要求保留为待核验' : '准备重新提取一次'}。`);
        return { evidence: [] };
      }
    }
    await mapLimited(bidSegments, concurrency, async (_segment, part) => {
      onProgress(`全文证据核验：要求 ${offset + 1}—${offset + batch.length}/${requirements.length}，投标文件 ${part + 1}/${bidSegments.length} 段。`);
      const evidenceKey = hash(buildRequirementEvidencePrompt(batch, bidSegments, part));
      const cachedEntries = cache?.get('evidence', evidenceKey);
      if (cachedEntries) reused++;
      const payload = cachedEntries ? { evidence: cachedEntries } : await retrieve(batch, part);
      let entries = verifyEntries(payload, batch, bidSegments[part], true, bidVerifiers[part]);
      const retryBatch = batch.filter((req) => entries.find((entry) => entry.id === req.id)?.invalid);
      if (retryBatch.length) {
        onProgress(`引用校验诊断：投标第${part + 1}段、${retryBatch.length}项要求的证据响应不完整或引用未匹配，正在重新提取连续原文。`);
        const retried = await retrieve(retryBatch, part, true);
        const retryEntries = verifyEntries(retried, retryBatch, bidSegments[part], true, bidVerifiers[part]);
        entries = entries.map((entry) => {
          const next = retryEntries.find((row) => row.id === entry.id);
          if (!next) return entry;
          // A failed quote cannot silently disappear on retry and become an absence verdict.
          if (next.invalid || !next.quotes.length) unverified.add(entry.id);
          return { ...next, quotes: [...new Set([...entry.quotes, ...next.quotes])] };
        });
      }
      if (entries.every(row => !row.invalid && !unverified.has(row.id))) cache?.set('evidence', evidenceKey, entries);
      for (const row of entries) {
        if (row.invalid) unverified.add(row.id);
        if (row.quotes.length) evidence.get(row.id).push({ part: part + 1, location: str(row.location), quotes: row.quotes, note: str(row.note), commitmentQuotes: row.commitmentQuotes || [] });
      }
      if (unverified.size) onProgress(`引用校验诊断：本组${unverified.size}项要求仍有无法核实的引用，将保留为待核验，继续检查其他要求。`);
      evidenceDone++; emitWork();
    });
    await mapLimited(batch, concurrency, async req => {
      onProgress(`缺项复核与定稿：${offset + batch.indexOf(req) + 1}/${requirements.length} 项。`);
      const records = evidence.get(req.id).sort((a, b) => a.part - b.part);
      const key = collections[req.kind];
      // Oversized evidence remains unjudged rather than being silently truncated.
      const verdictKey = hash(JSON.stringify({ req, records, bid: bidHash, standard: standardHash, unresolved: unverified.has(req.id) }));
      const restored = cache?.get('verdict', verdictKey);
      if (restored) reused++;
      const row = restored || (JSON.stringify(records).length > 90000
        ? pendingRequirement(req, '本项证据过长，未完成自动定稿，请依据完整材料手动查验。')
        : await adjudicateRequirement({ ask, normalize, req, records, bidSegments, onProgress, index: offset + batch.indexOf(req) + 1, total: requirements.length }));
      row.requirementSource = req.source;
      if (key !== 'factConsistencyChecks') {
        row.evidence = records.length
          ? records.map((record) => `投标第${record.part}段 · ${record.location}：${record.quotes.map((quote) => quote.length > 180 ? `${quote.slice(0, 180)}…` : quote).join('；')}`).join('\n')
          : `已检索投标全文${bidSegments.length}段，未检索到可读的提交证据`;
      }
      if (key === 'complianceMatrix' || key === 'qualificationChecks') row.requirement = req.requirement;
      if (records.length && row.status === 'missing') row.status = key === 'qualificationChecks' ? 'manual' : 'unclear';
      if (key === 'complianceMatrix') row.kind = req.kind;
      if (key === 'scoringMatrix') {
        row.scoringItem = str(req.title) || row.scoringItem;
        row.scoringRule = req.quote;
        row.maxScore = typeof req.maxScore === 'number' && req.maxScore >= 0 ? req.maxScore : undefined;
        if (row.estimatedScore !== undefined && (!records.length || row.status === 'unclear' || row.maxScore === undefined || row.estimatedScore > row.maxScore)) row.estimatedScore = undefined;
      }
      // No evidence is never a verified pass, even if the model says otherwise.
      if (!records.length && ['met', 'covered', 'consistent'].includes(row.status)) row.status = key === 'qualificationChecks' ? 'manual' : 'unclear';
      if (unverified.has(req.id)) {
        row.status = key === 'qualificationChecks' ? 'manual' : 'unclear';
        row.estimatedScore = undefined;
        const reason = '本项证据响应不完整或部分引用经重取仍无法核实，需人工核验，不能据此判断满足或缺失。';
        row.evidence = [row.evidence, reason].filter(Boolean).join('\n');
        row.risk = reason;
        if (key === 'complianceMatrix') row.response = reason;
        if (key === 'scoringMatrix') { row.gap = reason; row.suggestion = '根据招标规则和原始材料人工核验本项。'; }
      }
      checkCommitment({ req, row, records, bidContent: input.bidContent || '', unverified: unverified.has(req.id) });
      if (row.commitmentCheck) onProgress(`承诺逐字核验：${row.commitmentCheck.status === 'exact' ? '固定正文一致' : row.commitmentCheck.status === 'mismatch' ? '正文不一致或不完整' : row.commitmentCheck.status === 'missing' ? '缺少承诺正文' : '待人工核验'}。`);
      if (!restored && !unverified.has(req.id) && !['manual', 'unclear'].includes(row.status) && row.commitmentCheck?.status !== 'unverifiable') cache?.set('verdict', verdictKey, row);
      result[key].push(row);
      processed += 1;
      emitWork();
      publish();
    });
  }
  const order = new Map(requirements.map((req, index) => [req.id, index]));
  Object.values(result).forEach(rows => rows.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1)));
  publish();
  onProgress(`核验完成：格式/响应 ${result.complianceMatrix.length}项、资格 ${result.qualificationChecks.length}项、评分 ${result.scoringMatrix.length}项；正常项保留但默认隐藏。`);
  return result;
}
module.exports = { reviewRequirements };
