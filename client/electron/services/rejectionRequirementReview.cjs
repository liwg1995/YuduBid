const { isStarRequirement, starFinding } = require('../../src/shared/utils/rejectionRisk.mjs');
const { splitTechnicalTender, numberedCatalog } = require('./rejectionTechnicalRequirements.cjs');
const { reviewVersion } = require('../../src/shared/utils/rejectionModes.mjs');
const { focusedEvidence, guardEvidencePhase } = require('./rejectionFocusedEvidence.cjs');
const { tenderSignals, reviewScope, isAbsentScope } = require('./rejectionReviewScope.cjs');
const { planSparseReview } = require('./rejectionSparseEvidence.cjs');
const { specialRequirements, indexStars, starKey } = require('./rejectionSpecialRequirements.cjs');
const { mapLimited, runReviewPipeline, hash } = require('./rejectionReviewPerformance.cjs');
const { prepareCommitment, checkCommitment } = require('./rejectionCommitment.cjs');
const { adjudicateGroup, verdictGroups, collections, pendingRequirement, isRecoverableResponseError } = require('./rejectionVerdict.cjs');
const { matchesEvidence, starLimitGap, verifyEntries, createQuoteVerifier, indexEvidence, resolveEvidenceRefs } = require('./rejectionEvidence.cjs');
const crypto = require('node:crypto');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');

const { evidenceRequirement, buildCatalogRepairPrompt, buildRequirementCatalogPrompt, buildRequirementEvidencePrompt } = require('../../src/shared/prompts/rejectionRequirementPrompts.cjs');
const chunks = (text) => splitUserTextByContextLimit(text, { triggerChars: 24000, maxChars: 24000 });
const str = (value) => typeof value === 'string' ? value.trim() : '';
const MISSING_TENDER_BASIS = '招标文件未找到相关内容，请手动查验';
// 只拦截独立的概括性声明。带有具体参数、逐条对应关系或其他实质证据时仍按原有逻辑复核。
function blanketResponse(text) {
  const answer = text.replace(/[\s*。，,；;！!]/g, '');
  return /^(?:我方|本公司|本项目|投标人)?(?:完全|全部|均|无条件)?(?:符合|响应|满足)(?:(?:(?:所有|全部|各项|上述|招标文件|本项目)[\u4e00-\u9fa5、]{0,28})?(?:要求|条款|指标|规定)|招标文件)?(?:无偏离)?$/.test(answer);
}
function missingBasisRow(req) {
  const common = { id: `basis_${crypto.randomUUID()}`, requirementSource: MISSING_TENDER_BASIS, evidence: MISSING_TENDER_BASIS, risk: MISSING_TENDER_BASIS };
  if (req.kind === 'scoring') return { ...common, category: '招标依据待查验', scoringItem: str(req.title) || '评分依据', scoringRule: MISSING_TENDER_BASIS, response: MISSING_TENDER_BASIS, status: 'unclear', gap: MISSING_TENDER_BASIS, suggestion: '请核对招标文件原件中的评分规则。' };
  if (req.kind === 'qualification') return { ...common, requirement: req.requirement, category: '招标依据待查验', status: 'manual', subject: '', certificate: '', validity: '', suggestion: '请核对招标文件原件中的资格审查要求。' };
  return { ...common, kind: req.kind === 'format' ? 'format' : 'mandatory', requirement: req.requirement, response: MISSING_TENDER_BASIS, status: 'unclear' };
}

// 短要求合并检索，长条款与固定承诺预留更多输出空间。绝不截断要求或跳过正文段。
function evidenceBatches(requirements, special = false, technical = false) {
  const batches = [];
  let batch, size = 0, weight = 0, compactBatch = true;
  for (const [index, req] of requirements.entries()) {
    // 按实际发送的短编号计算；长指纹只用于本地存储。
    const length = JSON.stringify(evidenceRequirement(technical ? { ...req, id: `R${index + 1}` } : req)).length;
    const cost = req.commitment?.required || length > 600 ? 6 : length > 260 ? 3 : 2;
    // 技术模式检索只返回片段编号，评分项可共用原文检索，仍须独立定稿。
    // 固定承诺需逐字摘录，独立分组以免整批退回长文本。
    const compact = technical ? !req.commitment?.required : special && isStarRequirement(req) && cost < 6;
    const expanded = compact && compactBatch;
    const weightLimit = expanded ? (technical ? 152 : 108) : 36;
    const charLimit = expanded ? (technical ? 16000 : 12800) : 5200;
    if (!batch || weight + cost > weightLimit || size + length > charLimit ||
        (technical && (compact !== compactBatch || batch.rows.length >= 64))) {
      batch = { offset: index, rows: [] };
      batches.push(batch);
      size = weight = 0;
      compactBatch = true;
    }
    compactBatch = compactBatch && compact;
    size += length;
    weight += cost;
    batch.rows.push(req);
  }
  return batches;
}

async function repairCatalogRows({ originals, rows, numbered, verifyTender, ask, onProgress, segment, hints }) {
  const failed = [];
  const used = new Set();
  for (const [i, row] of rows.entries()) {
    if (row && verifyTender(row.quote)) used.add(row.kind + row.quote);
    else failed.push({ ...originals[i], repairId: `F${i + 1}` });
  }
  if (!failed.length) return rows;
  if (failed.length === rows.length || failed.some(row => !['mandatory','scoring'].includes(row.kind))) return null;
  onProgress(`清单引用诊断：第${segment}段保留 ${rows.length - failed.length} 项，仅重取 ${failed.length} 项引用。`);
  let repairs = [];
  try {
    const payload = await ask(buildCatalogRepairPrompt(numbered.text, failed, hints), '修正技术要求引用',
      { retryEmptyOutput: false, splitOnInvalidJson: true });
    if (Array.isArray(payload?.requirements)) repairs = payload.requirements;
  } catch (error) {
    if (!isRecoverableResponseError(error) && !['JSON_OUTPUT_TRUNCATED', 'JSON_STRUCTURE_INVALID', 'AI_EMPTY_OUTPUT'].includes(error.code)) throw error;
  }
  // 串号、重复或仍无有效原文的引用保留待查验，不能悄悄丢项，也不能当作通过。
  for (const original of failed) {
    const matches = repairs.filter(row => row?.repairId === original.repairId);
    const fixed = matches.length === 1 && matches[0].kind === original.kind && numbered.restore(matches[0]);
    const i = Number(original.repairId.slice(1)) - 1;
    if (fixed && verifyTender(fixed.quote) && !used.has(fixed.kind + fixed.quote)) {
      used.add(fixed.kind + fixed.quote);
      rows[i] = { ...original, quote: fixed.quote, lines: fixed.lines, scope: 'technical', source: str(fixed.source) || original.source };
    } else {
      const label = `${str(original.title) || '技术要求'}（第${segment}段第${i + 1}项引用待查验）`;
      rows[i] = { kind: original.kind, scope: 'technical', title: label, requirement: label };
    }
  }
  return rows;
}

async function modelCatalog({ input, mode, signals, ask, cache, concurrency, verifyTender, onProgress, onReuse }) {
  const local = mode === 'technical' ? splitTechnicalTender(input.tenderContent || '') : null;
  if (local) onProgress(`技术指标诊断：已在本地提取 ${local.rows.length} 条指标，剩余 ${local.remaining.length} 字交给模型补充核对。`);
  const sources = [['招标原文', local?.remaining ?? input.tenderContent]];
  let hints = '';
  for (const [label, text] of [['已提取无效与废标项', input.invalidBidAndRejectionItems], ['用户补充项', input.customCheckItems]]) {
    if (!str(text) || (mode === 'technical' && label === '已提取无效与废标项')) continue;
    // 经验推测不作为招标依据。短线索随单段招标原文一次核实，长文件避免重复附加。
    const hint = mode === 'full' && label === '已提取无效与废标项'
      ? text.split(/^\s*#{1,6}\s*(?:此类标书还可能涉及的|经验补充|潜在风险)/m)[0].trim() : text;
    if (!hint) continue;
    if (sources[0][1]?.trim() && hint.length <= 3000 && (mode !== 'full' || sources[0][1].length <= 24000)) {
      hints += '【' + label + '（仅线索）】\n' + hint + '\n';
    } else sources.push([label, hint]);
  }
  const tenderSegments = sources.flatMap(([label, text]) => {
    const parts = chunks(text || '').filter((part) => part.trim());
    // 很短的尾段合并回上一段，避免两次请求主要传输相同的上下文。
    if (local && parts.length > 1 && parts.at(-1).length <= 1600) {
      const tail = parts.pop();
      parts[parts.length - 1] += tail;
    }
    return parts.map((part, index) => ({ label, content: (index ? parts[index - 1].slice(-2000) : '') + part + (parts[index + 1]?.slice(0, 2000) || '') }));
  });
  async function collect(segments, index, canSplit = true) {
    const segment = segments[index];
    const technical = local && segment.label === '招标原文';
    const numbered = technical ? numberedCatalog(segment.content) : null;
    const prompt = buildRequirementCatalogPrompt(segments, index, mode, hints, numbered?.text, signals);
    const key = hash(prompt);
    const restored = cache?.get('catalog', key);
    if (restored) {
      onReuse();
      return restored;
    }
    let response, split = false;
    const longTechnical = technical && segment.content.length >= 6000;
    try {
      response = await ask(prompt, '建立招标要求清单', longTechnical ? { retryEmptyOutput: false, splitOnInvalidJson: canSplit } : undefined);
      if (longTechnical && !Array.isArray(response?.requirements)) {
        throw Object.assign(new Error('招标要求清单格式无效'), { code: 'JSON_STRUCTURE_INVALID' });
      }
    } catch (error) {
      // 空输出、清单格式错误或被截断时只拆分该段一次，保留边界上下文。网络异常和取消仍交给任务层。
      if (!longTechnical || !canSplit || error.name === 'AbortError' ||
          !['AI_EMPTY_OUTPUT', 'JSON_OUTPUT_TRUNCATED', 'JSON_STRUCTURE_INVALID'].includes(error.code)) throw error;
      onProgress(`清单提取诊断：第${index + 1}段清单为空、被截断或格式无效，改为分两段核对。`);
      const text = segment.content, mid = Math.floor(text.length / 2);
      const before = text.lastIndexOf('\n', mid - 1200), after = text.indexOf('\n', mid + 1200);
      const start = before >= mid - 2400 ? before + 1 : mid - 1200;
      const end = after >= 0 && after <= mid + 2400 ? after + 1 : mid + 1200;
      const halves = [text.slice(0, end), text.slice(start)].map(content => ({ label: segment.label, content }));
      const first = await collect(halves, 0, false);
      const second = await collect(halves, 1, false);
      split = true;
      response = { requirements: [...first.requirements, ...second.requirements] };
    }
    if (numbered && !split) {
      const rows = await repairCatalogRows({
        originals: response.requirements, rows: response.requirements.map(row => numbered.restore(row)),
        numbered, verifyTender, ask, onProgress, segment: index + 1, hints,
      });
      if (rows) response = { requirements: rows };
      else {
        onProgress(`清单引用诊断：第${index + 1}段行号无效，仅对此段改用原文摘录。`);
        response = await ask(buildRequirementCatalogPrompt(segments, index, mode, hints), '建立招标要求清单', { retryEmptyOutput: false });
      }
    }
    if (!Array.isArray(response?.requirements)) throw new Error('招标要求清单格式无效，请重新检查');
    if (technical && response.requirements.some(row => !row || !collections[row.kind])) {
      throw new Error('技术要求条目缺少有效类别，请重新检查');
    }
    // 仅本地解析器提供可信的原文偏移量。
    const payload = { requirements: response.requirements.map(row => row && {
      ...row, offset: undefined, requirement: str(row.requirement) || row.quote,
      scope: row.scope || (technical && ['mandatory', 'scoring'].includes(row.kind) ? 'technical' : undefined),
    }) };
    if (payload.requirements.every(row => row && ['format', 'qualification', 'mandatory', 'scoring', 'fact'].includes(row.kind) && str(row.requirement) && str(row.quote) && verifyTender(str(row.quote)))) cache?.set('catalog', key, payload);
    return payload;
  }
  let catalogDone = 0;
  const model = await mapLimited(tenderSegments, concurrency, async (_segment, index) => {
    onProgress(`建立招标要求清单：${index + 1}/${tenderSegments.length} 段。`);
    const payload = await collect(tenderSegments, index);
    catalogDone++;
    onProgress(`要求清单提取：已完成 ${catalogDone}/${tenderSegments.length} 段。`, { fraction: 0.15 * catalogDone / Math.max(1, tenderSegments.length) });
    return payload;
  });
  return local?.rows.length ? [...model, { requirements: local.rows }] : model;
}

// 不跨文件和标题合并。指纹包含两端的重叠原文，只有整组明确无线索才允许复用。
function segmentIdentities(parts, segments) {
  let scope = 0;
  return parts.map((part, index) => {
    if (/^[ \t]*(?:<!--\s*投标文件|#{1,6}\s|第.{1,12}[章节篇卷]|\d+(\.\d+)+[、.\s]|[一二三四五六七八九十]+、)/m.test(part)) {
      scope++;
      return 'boundary:' + index;
    }
    return scope + ':' + hash(segments[index]);
  });
}

async function reviewRequirements({ input, ask, onProgress, normalize, onCheckpoint, cache, concurrency = 3 }) {
  const startedAt = Date.now();
  const mode = input.mode || 'special';
  const customItems = String(input.customCheckItems || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const requirements = [];
  const result = { findings: [], complianceMatrix: [], qualificationChecks: [], scoringMatrix: [], factConsistencyChecks: [] };
  let processed = 0, reused = 0, relocated = 0;
  const standardHash = hash(JSON.stringify([reviewVersion(mode), input.tenderContent || '', input.invalidBidAndRejectionItems || '', input.customCheckItems || '']));
  let scope;
  const publish = () => onCheckpoint?.({ ...(scope ? {reviewScope:scope} : {}), ...Object.fromEntries(Object.entries(result).map(([key, rows]) => [key, [...rows]])), progressMessage: !requirements.length ? '已保存人工查验提示。'
    : processed ? `已保存 ${processed}/${requirements.length} 项招标要求的结论，含待核验项。`
    : `已建立 ${requirements.length} 项要求清单，准备定位应答。` });
  const missingBasis = [];
  const standard = String(input.tenderContent || '');
  const verifyTender = createQuoteVerifier(standard);
  const seen = new Set();
  const special = mode === 'special';
  if (special) onProgress('复用已解析废标项，在本地核对招标原文。');
  const signals = mode === 'full' ? tenderSignals(standard) : undefined;
  const catalog = special
    ? [{ requirements: specialRequirements(standard, String(input.invalidBidAndRejectionItems || ''), customItems) }]
    : await modelCatalog({ input, mode, signals, ask, cache, concurrency, verifyTender, onProgress, onReuse: () => reused++ });
  const stars = indexStars(standard, mode);
  const coveredStars = new Set();
  const newlines = [];
  for (let i = standard.indexOf('\n'); i >= 0; i = standard.indexOf('\n', i + 1)) newlines.push(i);
  function lineNumber(offset) {
    let lo = 0, hi = newlines.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (newlines[mid] < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  }
  function addVerified(row, verified) {
    const context = row.offset == null ? '' : `${row.source}\0`;
    const key = `${row.kind}\0${context}${verified.replace(/\s/g, '')}`;
    if (seen.has(key)) return;
    seen.add(key);
    const req = { ...row, commitment: prepareCommitment({ ...row, quote: verified }), requirement: verified, quote: verified,
      id: `requirement_${hash(key).slice(0, 32)}`, source: `招标原文第${lineNumber(row.offset ?? standard.indexOf(verified))}行 · ${str(row.source)}`,
      maxScore: row.maxScore == null ? undefined : row.maxScore };
    if (special && row.procedural) {
      result.complianceMatrix.push(pendingRequirement(req, '投标人或供应商数量须结合开标、评审记录核实，不能依据单份投标文件判断。'));
    } else requirements.push(req);
  }
  for (let index = 0; index < catalog.length; index++) {
    for (const row of catalog[index].requirements) {
      if (mode === 'technical' && row && (row.scope !== 'technical' || !['mandatory', 'scoring'].includes(row.kind))) continue;
      if (!row || !['format', 'qualification', 'mandatory', 'scoring', 'fact'].includes(row.kind) || !str(row.requirement)) throw new Error('招标要求条目不完整，请重新提取');
      // Only the actual tender can establish a binding requirement. Extracted text and
      // user concerns are search leads, never a substitute for tender evidence.
      const verified = str(row.quote) ? verifyTender(str(row.quote)) : null;
      if (!verified) {
        missingBasis.push(row);
        if (!special) onProgress(`招标依据校验：第${index + 1}段有一项要求未在招标原文定位，保留为人工查验。`);
        continue;
      }
      if (signals && isAbsentScope(verified)) continue;
      const matches = stars.size && stars.get(starKey(verified));
      const star = matches && (row.offset != null ? matches.find(s => s.offset === row.offset)
        : matches.find(s => s.source.endsWith(' · ' + str(row.source))) || matches[0]);
      if (star) {
        coveredStars.add(star.offset);
        // 本地技术表格解析器保留列名和对象。模型引用可能省略星号、编号及所属章节。
        if (row.offset == null) {
          addVerified({ ...row, offset:star.offset, source:star.source }, star.quote);
          continue;
        }
      }
      addVerified(row, verified);
    }
  }
  // 补回清单整行遗漏的星标；不根据星号直接判缺项，仍走原有证据核验。
  let added = 0;
  for (const rows of stars.values()) {
    for (const row of rows) {
      if (coveredStars.has(row.offset)) continue;
      addVerified(row, row.quote);
      added++;
    }
  }
  if (added) onProgress('星标核对：从招标原文补充 ' + added + ' 条清单遗漏的要求。');
  for (const req of missingBasis) {
    const key = `${req.kind}\0${str(req.requirement)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const collection = req.kind === 'scoring' ? 'scoringMatrix' : req.kind === 'qualification' ? 'qualificationChecks' : 'complianceMatrix';
    result[collection].push(missingBasisRow(req));
  }
  if (mode !== 'full' && !requirements.length && !missingBasis.length && !result.complianceMatrix.length) {
    result.complianceMatrix.push(missingBasisRow({ kind: 'mandatory', requirement: mode === 'special' ? '无效投标、废标及 ★ 条款' : '技术方案要求' }));
  }
  if (signals) {
    scope = reviewScope(signals,requirements,missingBasis);
    const labels = { active:'按原文核验', skipped:'未识别到要求，已跳过', review:'依据待核实' };
    onProgress('全面检查范围：资格' + labels[scope.qualification] + '，商务及履约' + labels[scope.business] + '。');
  }
  const requiredKinds = mode === 'full' ? [['format', '格式与框架要求'], ['mandatory', '实质性响应要求']] : [];
  if (scope?.qualification === 'review') requiredKinds.push(['qualification','资格审查要求']);
  for (const [kind, title] of requiredKinds) {
    const collection = kind === 'qualification' ? 'qualificationChecks' : 'complianceMatrix';
    if (!requirements.some((item) => item.kind === kind) && !result[collection].some((item) => kind === 'qualification' || item.kind === kind)) result[collection].push(missingBasisRow({ kind, requirement: title }));
  }
  // 单项复核仍用完整清单识别同名条款，避免误把另一条的响应表当作唯一命中。
  const allRequirements = [...requirements];
  if (input.recheckId) {
    const target = requirements.find(req=>req.id===input.recheckId && req.kind==='mandatory');
    if (!target) throw Error('原条款已变化或需要人工核验，请重新检查');
    requirements.splice(0,requirements.length,target);
    for (const rows of Object.values(result)) rows.length=0;
    onProgress('仅复核选定条款，保留同一份材料的其他结果。');
  }
  if (special) onProgress(`招标依据校验：本地确认 ${requirements.length} 项可检索投标应答，${result.complianceMatrix.length} 项待人工查验，未请求模型重新解析招标文件。`);
  publish();
  if (special && !requirements.length) return result;
  onProgress(`要求清单已建立：共 ${requirements.length} 项，正在定位投标响应。`);
  const catalogMs = Date.now() - startedAt;
  const bidParts = chunks(input.bidContent);

  const technical = mode === 'technical';
  const focused = focusedEvidence(allRequirements, standard, input.bidContent, input.recheckId, mode === 'full');
  const chapterCount = [...focused.values()].filter(item => item.chapter).length;
  if (chapterCount) onProgress('应答归属诊断：' + chapterCount + ' 项星标要求将逐条核对对应章正文，不以响应表复述判定满足。');
  const sectionGaps = [...focused.values()].filter(item => item.sectionGap);
  if (sectionGaps.length) onProgress('应答归属诊断：星标对应章节正文缺项 ' + sectionGaps.filter(item => item.decision.status === 'missing').length + ' 项，章节或附件待核验 ' + sectionGaps.filter(item => item.decision.status === 'unclear').length + ' 项。');
  const originalSegments = bidParts.map((part, index) =>
    (index ? bidParts[index - 1].slice(-1500) : '') + part + (bidParts[index + 1]?.slice(0, 1500) || ''));
  // 全面检查也可按原文编号批量检索。只有全部分段均能完整编号时才扩大批次。
  const large = bidParts.length >= 8;
  const unresolved = requirements.filter(req => !focused.has(req.id));
  const originalKeys = large && unresolved.length ? segmentIdentities(bidParts, originalSegments) : null;
  const sparse = (special || technical) && planSparseReview({
    input, remaining:unresolved, allRequirements, focused, segmentCount:originalKeys ? new Set(originalKeys).size : 0,
  });
  const packed = sparse?.packed;
  if (packed) {
    // 同批其余指标已有明确证据时只检索未定位项。
    for (const [id,item] of sparse.located) if (item.records.length) focused.set(id,item);
    onProgress('重复正文已按行无损合并，保留所有编号和原文顺序，正在一次核验全文。');
  } else if (sparse) {
    for (const [id,item] of sparse.located) focused.set(id, item);
    onProgress('已在本地逐行检索剩余指标和反例，证据不足的条款将保留为待核验。');
  }
  const bidSegments = packed ? [input.bidContent] : originalSegments;
  const localCount = [...focused.values()].filter(item => item.decision).length;
  if (focused.size) onProgress(`应答定位诊断：表格或正文定位 ${focused.size} 项，本地比对 ${localCount} 项，按对应正文复核 ${focused.size - localCount} 项，其余 ${requirements.length - focused.size} 项检索全文。`);
  const scopedCount = [...focused.values()].filter(v => ['different','unknown'].includes(v.binding)).length;
  const notedCount = [...focused.values()].filter(v => v.noteReview).length;
  const bodyCautions = [...focused.values()].filter(v => v.bodyCaution).length;
  if (bodyCautions) onProgress('应答归属诊断：相关正文含限制性表述 ' + bodyCautions + ' 项。');
  if (scopedCount || notedCount) onProgress('应答归属诊断：对象不一致或未明确 ' + scopedCount + ' 项，核对备注及偏离说明 ' + notedCount + ' 项。');
  const containsImages = /!\[[^\]]*\]\(|<img\b/i.test(input.bidContent);
  let indexedCalls = 0, retryCalls = 0;
  let evidenceDone = 0;
  const localRows = requirements.filter(req => focused.has(req.id));
  const remaining = requirements.filter(req => !focused.has(req.id));
  const bidHash = remaining.length ? hash(input.bidContent || '') : undefined;
  const identities = !packed && remaining.length ? originalKeys : null;
  // 合并后仍在真实原文中验证引文，不为整份大文件构造逐字符位置数组。
  const bidVerifiers = packed ? [quote => input.bidContent.includes(quote) ? quote : null]
    : remaining.length ? bidSegments.map(createQuoteVerifier) : [];
  // 少于四项直接取原文，不为不会使用的片段编号分配整份标书的副本。
  const indexes = remaining.length >= 4 ? bidSegments.map(text => indexEvidence(text, (technical || large) && bidSegments.length > 1)) : [];
  const batches = evidenceBatches(remaining, special, (technical || large) && indexes.every(Boolean));
  const evidenceTotal = batches.length * bidSegments.length;
  if (remaining.length) onProgress(`全文证据检索：${remaining.length} 项要求分成 ${batches.length} 组，并行核验全部 ${bidSegments.length} 段。`);
  if (localRows.length) batches.unshift({ offset: remaining.length, rows: localRows, targeted:true });
  const catalogWeight = special ? 0 : 0.15;
  const distinct = identities ? new Set(identities).size : bidSegments.length;
  const searchWork = { stage:'rejection-search', total:0, completed:0, concurrency };
  const verdictWork = { stage:'rejection-verdict', total:0, completed:0, concurrency };
  let duplicateHits = 0;
  const emitWork = () => onProgress(`核验进度：${evidenceTotal ? `全文证据 ${evidenceDone}/${evidenceTotal} 组` : '已定位实际响应'}，要求定稿 ${processed}/${requirements.length} 项，复用已完成步骤 ${reused} 项。`, {
    work: large ? [searchWork, verdictWork].filter(job => job.total > job.completed).map(job => ({ ...job })) : undefined,
    fraction: catalogWeight + (0.8 - catalogWeight) * (evidenceTotal ? evidenceDone / evidenceTotal : 1) + 0.2 * processed / Math.max(1, requirements.length) });
  const verdictMode = { singleOnly: false };
  const groups = batches.map(({ offset, rows: batch, targeted }) => {
    // 短编号仅用于本次请求。缓存键包含完整材料，持久化结果仍用原文指纹。
    const searchRows = batch.map((req, i) => ({ ...req, id: `R${offset + i + 1}` }));
    const useRefs = batch.length >= 4 && !batch.some(req => req.commitment?.required);
    const evidence = new Map(batch.map(row => [row.id, focused.get(row.id)?.records || []]));
    const unverified = new Set();
    async function retrieve(prompt, part, retry = false) {
      try {
        return await ask(prompt, retry ? '重取未匹配的投标证据' : '检索投标全文证据');
      } catch (error) {
        if (!isRecoverableResponseError(error)) throw error;
        onProgress(`引用校验诊断：投标第${part + 1}段证据响应不是有效JSON，${retry ? '将相关要求保留为待核验' : '准备重新提取一次'}。`);
        return { evidence: [], malformed: true };
      }
    }
    const compact = Boolean(technical || targeted || large);
    const canReuse = identities && !targeted && !batch.some(req => req.commitment?.required);
    const searches = new Map();
    if (!targeted) searchWork.total += canReuse ? distinct : bidSegments.length;
    // 取得证据后，用实际定稿组数替换预估，扣除本地判定和缓存命中。
    const predicted = Math.ceil(batch.filter(req => !focused.get(req.id)?.decision).length / (compact ? 10 : 4));
    verdictWork.total += predicted;
    async function search(part) {
      if (targeted) return;
      if (!canReuse) return searchOnce(part);
      const key = identities[part];
      if (!searches.has(key)) {
        const request = searchOnce(part);
        searches.set(key, request);
        return request;
      }
      if (await searches.get(key)) {
        duplicateHits++;
        reused++;
        evidenceDone++;
        emitWork();
        return;
      }
      // 有引用、漏项或发生过重取，仍独立核实当前段并记录实际位置。
      searchWork.total++;
      return searchOnce(part);
    }
    async function searchOnce(part) {
      onProgress(`全文证据核验：要求 ${offset + 1}—${offset + batch.length}/${requirements.length}，投标文件 ${part + 1}/${bidSegments.length} 段。`);
      const index = useRefs ? indexes[part] : null;
      const prompt = buildRequirementEvidencePrompt(searchRows, bidSegments, part, false, index, packed);
      const evidenceKey = hash(mode + prompt);
      const cachedEntries = !input.recheckId && cache?.get('evidence', evidenceKey);
      if (cachedEntries) reused++;
      if (index && !cachedEntries) indexedCalls++;
      const payload = cachedEntries ? { evidence: cachedEntries } : resolveEvidenceRefs(await retrieve(prompt, part), index);
      let entries = verifyEntries(payload, searchRows, bidSegments[part], true, bidVerifiers[part]);
      const retryBatch = searchRows.filter((_, i) => entries[i].invalid);
      if (retryBatch.length) {
        // 响应结构完整时，将漏项或错引合并重取，避免把同一段原文重复发送三次。
        // 遇到截断或结构错误仍拆小，给每条引用留足输出空间。
        const retrySize = payload?.malformed || !Array.isArray(payload?.evidence) ? 6 : retryBatch.length;
        onProgress(`引用校验诊断：投标第${part + 1}段、${retryBatch.length}项要求的证据响应不完整或引用未匹配，分${Math.ceil(retryBatch.length / retrySize)}组重新提取连续原文。`);
        const retryEntries = [];
        for (let i = 0; i < retryBatch.length; i += retrySize) {
          const subset = retryBatch.slice(i, i + retrySize);
          retryCalls++;
          const retried = await retrieve(buildRequirementEvidencePrompt(subset, bidSegments, part, true, null, packed), part, true);
          retryEntries.push(...verifyEntries(retried, subset, bidSegments[part], true, bidVerifiers[part]));
        }
        entries = entries.map((entry) => {
          const next = retryEntries.find((row) => row.id === entry.id);
          if (!next) return entry;
          // A failed quote cannot silently disappear on retry and become an absence verdict.
          return { ...next, invalid: next.invalid || !next.quotes.length, quotes: [...new Set([...entry.quotes, ...next.quotes])] };
        });
      }
      if (!cachedEntries && entries.every(row => !row.invalid)) cache?.set('evidence', evidenceKey, entries);
      // verifyEntries 按传入的要求顺序返回，模型响应的排列顺序不影响映射。
      for (const [index, row] of entries.entries()) {
        const id = batch[index].id;
        if (row.invalid) unverified.add(id);
        const hints = packed && sparse.located.get(id)?.records;
        if (hints?.length && !row.quotes.length) {
          // 模型报空但本地有线索，保留原文供核查，不生成确定缺项。
          unverified.add(id);
          evidence.get(id).push(...hints);
        }
        if (row.quotes.length) evidence.get(id).push({ part: part + 1, location: str(row.location), quotes: row.quotes, note: str(row.note), commitmentQuotes: row.commitmentQuotes || [] });
      }
      if (unverified.size) onProgress(`引用校验诊断：本组${unverified.size}项要求仍有无法核实的引用，将保留为待核验，继续检查其他要求。`);
      searchWork.completed++;
      evidenceDone++;
      emitWork();
      return !retryBatch.length && entries.every(row => !row.invalid && !row.quotes.length);
    }

    function verdicts() {
      const jobs = [];
      for (const [i, req] of batch.entries()) {
        const records = evidence.get(req.id).sort((a, b) => a.part - b.part);
        const key = collections[req.kind];
        // Oversized evidence remains unjudged rather than being silently truncated.
        // 局部核验每次重新扫描全文，证据、位置、冲突标志和招标依据相同才复用。
        const trace = focused.get(req.id);
        const local = trace?.decision;
        // 每次重建全文索引后，仅单行、无其他正文线索的实际响应可忽略绝对行号。
        // 保留文件、对象、所属章节、偏离说明和备注。结论回填时使用本次证据位置。
        const movable = !local && targeted && !trace.chapter && !trace.sparse && !trace.caution &&
          records.length === 1 && /^响应表第\d+行·实际响应/.test(records[0].location);
        const bid = movable ? { ...trace, records:records.map(r => ({ ...r,
          location:r.location.replace(/^响应表第\d+行/,'响应表') })) } : targeted ? trace : { bidHash, records };
        const verdictKey = local ? null : hash(JSON.stringify({ req, standard:standardHash, bid, unresolved:unverified.has(req.id) }));
        const stored = verdictKey && !input.recheckId && cache?.get('verdict', verdictKey);
        const restored = stored?.row;
        if (restored) {
          reused++;
          if (movable && stored.location !== records[0].location) relocated++;
        }
        // 引用重取后仍无法核实，结论只能待核验，省去会被覆盖的模型定稿。
        const pendingReason = unverified.has(req.id)
          ? '本项证据响应不完整或部分引用经重取仍无法核实，需人工核验，不能据此判断满足或缺失。'
          : JSON.stringify(records).length > 90000 ? '本项证据过长，未完成自动定稿，请依据完整材料手动查验。' : '';
        const job = { req, records, chapter:trace?.chapter, alternate:trace?.alternate, key, verdictKey, restored, pendingReason, movable, index: offset + i + 1, alias: searchRows[i].id };
        if (local) save(job, { id: req.id, ...local });
        else if (restored || pendingReason) save(job, restored || pendingRequirement(req, pendingReason));
        else if (key === 'complianceMatrix' && isStarRequirement(req) && !records.length &&
          bidSegments.length && !req.commitment?.required && !/仅当|如需|若有|如有|适用时/.test(req.quote) &&
          !containsImages) {
          // 仅在每段均明确返回无线索且引用校验通过后，直接登记未响应，省去一次模型定稿。
          save(job, { id: req.id, status: 'missing', response: '已检索全部投标正文，未找到本项响应。' });
        } else jobs.push(job);
      }
      const options = { ask, normalize, bidSegments, onProgress, total: requirements.length, technical: compact, targeted };
      const planned = verdictGroups(jobs, special && !targeted, compact);
      verdictWork.total += planned.length - predicted;
      if (large) emitWork();
      return planned.map(group => async () => {
        await adjudicateGroup(group, options, save, verdictMode);
        verdictWork.completed++;
        if (large) emitWork();
      });
    }

    function save({ req, records, key, verdictKey, restored, pendingReason, alias, movable, verifiedRef }, row) {
      const trace = focused.get(req.id);
      const verifiedUnclear = verifiedRef && !trace?.rejected && row.status === 'unclear';
      // 定向检索只接受有原文数值支持且与模型一致的判断，不能把节选当全文。
      // 同批已由本地独立核实的条款不属于压缩全文检索，不能用另一条的定稿条件覆盖。
      const check = packed && !targeted ? sparse.located.get(req.id) : undefined;
      const direct = trace?.sparse && !trace.decision;
      const cited = direct && records.some(record => record.part === trace.directPart &&
        (row.evidence === alias + '-P' + record.part || matchesEvidence(record, row.evidence, true)));
      if (!restored && !pendingReason && ((direct && (trace.expected !== row.status || !cited)) ||
          (check?.records.length && check.expected !== row.status))) {
        row.status = 'unclear';
        row.response = '定向核验未能同时确认应答原文和指标值，请对照原文或选择“仅复核此项”。';
        row.risk = '需要进一步核验';
      }
      row.requirementSource = req.source;
      if (key !== 'factConsistencyChecks' && !(trace?.chapter && restored)) {
        row.evidence = records.length
          ? records.map((record) => `${targeted || packed ? '' : `投标第${record.part}段 · `}${record.location}：${record.quotes.map((quote) => quote.length > 180 ? `${quote.slice(0, 180)}…` : quote).join('；')}`).join('\n')
          : trace?.sparse ? '本地已逐行检索，未找到足以判定的原文。'
          : `已检索投标全文${bidParts.length}段，未检索到可读的提交证据`;
      }
      if (key === 'complianceMatrix' || key === 'qualificationChecks') row.requirement = req.requirement;
      // 有引用时通常不能直接判缺项。仅复制了本项招标原文且定稿确认未响应的星标项除外。
      const copiedOnly = key === 'complianceMatrix' && isStarRequirement(req) && records.length > 0 &&
        records.every(record => record.quotes.every(text => text.replace(/\s/g, '') === req.quote.replace(/\s/g, '')));
      if (records.length && row.status === 'missing' && !trace?.chapter && !copiedOnly && trace?.decision?.status !== 'missing') row.status = key === 'qualificationChecks' ? 'manual' : 'unclear';
      if (key === 'complianceMatrix') {
        row.kind = req.kind;
        if (!pendingReason && req.kind === 'mandatory' && !trace?.chapter && !trace?.decision) guardEvidencePhase(row, req, standard, focused.get(req.id));
        const star = isStarRequirement(req);
        if (!pendingReason && (star || (req.kind === 'mandatory' && row.status === 'met'))) {
          const gap = !check?.records.length && !focused.has(req.id) && starLimitGap(req.quote, records, !star);
          if (gap) {
            row.response = gap;
            row.status = 'partial';
            row.risk = star ? '★ 条款响应不达标，存在废标风险。' : '实质性响应数值不符合要求，请复核原文。';
          }
        }
      }
      if (!trace?.chapter && !trace?.explicit && records.length && !pendingReason &&
          (req.kind === 'mandatory' || req.kind === 'scoring' || req.kind === 'qualification') &&
          ['met','covered'].includes(row.status) && records.every(r => r.quotes.length && r.quotes.every(blanketResponse))) {
        row.status = req.kind === 'qualification' ? 'manual' : 'unclear';
        row.response = '仅找到笼统的符合性声明，尚未定位到本项的具体应答。';
        row.risk = '请核对本项应答或证明材料。';
      }
      if (key === 'scoringMatrix') {
        row.scoringItem = str(req.title) || row.scoringItem;
        row.scoringRule = req.quote;
        row.maxScore = typeof req.maxScore === 'number' && req.maxScore >= 0 ? req.maxScore : undefined;
        if (row.estimatedScore !== undefined && (!records.length || row.status === 'unclear' || row.maxScore === undefined || row.estimatedScore > row.maxScore)) row.estimatedScore = undefined;
      }
      // No evidence is never a verified pass, even if the model says otherwise.
      if (!records.length && ['met', 'covered', 'consistent'].includes(row.status)) row.status = key === 'qualificationChecks' ? 'manual' : 'unclear';
      if (pendingReason && key !== 'factConsistencyChecks') {
        row.evidence = records.length ? [row.evidence, pendingReason].join('\n') : pendingReason;
      }
      checkCommitment({ req, row, records, bidContent: input.bidContent || '', unverified: unverified.has(req.id) });
      if (row.commitmentCheck) onProgress(`承诺逐字核验：${row.commitmentCheck.status === 'exact' ? '固定正文一致' : row.commitmentCheck.status === 'mismatch' ? '正文不一致或不完整' : row.commitmentCheck.status === 'missing' ? '缺少承诺正文' : '待人工核验'}。`);
      // 只复用已核对编号和引文的语义待核验项，失败、冲突降级和证据过长仍须重查。
      const stable = !['manual','unclear'].includes(row.status) || (verifiedUnclear && movable);
      const stalePosition = movable && /第\s*\d+\s*行|R\d+-P\d+/.test([row.response,row.risk].join(' '));
      if (verdictKey && !restored && !pendingReason && !stalePosition && !unverified.has(req.id) &&
          stable && row.commitmentCheck?.status !== 'unverifiable') {
        cache?.set('verdict', verdictKey, { row, location:movable ? records[0].location : undefined });
      }
      const finding = starFinding(row);
      if (finding) result.findings.push(finding);
      result[key].push(row);
      processed += 1;
      emitWork();
      publish();
    }
    return { search, verdicts };
  });
  if (large) emitWork();
  const { evidence: evidenceMs, verdict: verdictMs } = await runReviewPipeline(groups, remaining.length ? bidSegments.length : 1, concurrency);
  const order = new Map(requirements.map((req, index) => [req.id, index]));
  Object.values(result).forEach(rows => rows.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1)));
  publish();
  const seconds = ms => (ms / 1000).toFixed(1);
  if (relocated) onProgress('应答归属诊断：已更新 ' + relocated + ' 项应答的行号并复用已核实结论。');
  onProgress(`耗时诊断：清单 ${seconds(catalogMs)} 秒，全文检索 ${seconds(evidenceMs)} 秒，定稿 ${seconds(verdictMs)} 秒（检索与定稿可重叠，含排队与暂停），总计 ${seconds(Date.now() - startedAt)} 秒。共 ${requirements.length} 条要求、${bidParts.length} 段投标正文，${packed ? '重复行合并为 1 组，' : sparse ? '剩余指标定向检索，' : ''}表格或正文定位 ${focused.size} 项，本地比对 ${localCount} 项，编号检索 ${indexedCalls} 次，重取 ${retryCalls} 次，复用 ${reused} 个步骤（其中重复空段 ${duplicateHits} 组）。`);
  onProgress(`核验完成：格式/响应 ${result.complianceMatrix.length}项、资格 ${result.qualificationChecks.length}项、评分 ${result.scoringMatrix.length}项；正常项保留但默认隐藏。`);
  if (scope) result.reviewScope = scope;
  return result;
}
module.exports = { reviewRequirements, evidenceBatches };
