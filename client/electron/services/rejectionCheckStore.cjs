const { normalizeReviewOptions: normalizeCheckOptions, reviewVersion } = require('../../src/shared/utils/rejectionModes.mjs');
const { isLegacyExtractionNote } = require('../../src/shared/utils/rejectionRisk.mjs');
const { restoreTypoLocations } = require('../../src/shared/utils/typoGrouping.mjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { getRejectionCheckDir, getRejectionCheckDocumentMarkdownPath } = require('../utils/paths.cjs');
const { deleteImportedImageBatches } = require('../utils/importedImages.cjs');

const initialState = {
  tenderDocument: null,
  bidDocument: null,
  activeDocumentTab: 'tender',
  step: 'documents',
  activeResultTab: 'analysis',
  activeCheckResultTab: 'rejection',
  invalidBidAndRejectionItems: { status: 'idle', content: '' },
  customCheckItems: '',
  checkOptions: normalizeCheckOptions(),
  rejectionCheckResult: { status: 'idle', findings: [] },
  typoCheckResult: { status: 'idle', findings: [] },
  logicCheckResult: { status: 'idle', findings: [] },
  submissionChecklist: [],
  extractionTask: undefined,
  checkTask: undefined,
};

const taskFieldTypes = {
  extractionTask: 'rejection-items-extraction',
  checkTask: 'rejection-check-run',
};

const taskTypeFields = Object.fromEntries(Object.entries(taskFieldTypes).map(([field, type]) => [type, field]));

const resultFieldTypes = {
  rejectionCheckResult: 'rejection',
  typoCheckResult: 'typo',
  logicCheckResult: 'logic',
};

const resultTypeFields = Object.fromEntries(Object.entries(resultFieldTypes).map(([field, type]) => [type, field]));

const documentRelativePaths = {
  tender: 'rejection-check/tender.md',
  bid: 'rejection-check/bid.md',
};

function now() {
  return new Date().toISOString();
}

function hasOwn(value, field) {
  return Object.prototype.hasOwnProperty.call(value || {}, field);
}

function safeJsonParse(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function jsonOrNull(value) {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

function stableHash(content) {
  return crypto.createHash('sha256').update(String(content || ''), 'utf8').digest('hex');
}

function normalizeStatus(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function normalizeStep(value) {
  return value === 'items' || value === 'results' ? value : 'documents';
}

function normalizeDocumentRole(value) {
  return value === 'bid' ? 'bid' : 'tender';
}

function normalizeResultTab(value) {
  return value === 'custom' ? 'custom' : 'analysis';
}

function normalizeCheckResultTab(value) {
  return ['format', 'rejection', 'qualification', 'scoring', 'facts', 'typo', 'logic', 'completeness', 'submission'].includes(value) ? value : 'rejection';
}

function normalizeSubmissionChecklist(items) {
  if (!Array.isArray(items)) return [];
  const statuses = new Set(['pending', 'passed', 'risk', 'notApplicable']);
  return items.filter((item) => item && item.id && item.label).map((item) => ({
    id: String(item.id),
    category: String(item.category || '其他'),
    label: String(item.label),
    status: statuses.has(item.status) ? item.status : 'pending',
    note: String(item.note || ''),
    updatedAt: item.updatedAt ? String(item.updatedAt) : undefined,
  }));
}

function stripTripleQuoteWrapper(content) {
  const trimmed = String(content || '').trim();
  if (trimmed.startsWith("'''") && trimmed.endsWith("'''")) {
    return trimmed.slice(3, -3).trim();
  }
  return String(content || '');
}

function contentFingerprint(value) {
  let first = 2166136261;
  let second = 5381;
  for (let index = 0; index < value.length; index += 1) {
    first = Math.imul(first ^ value.charCodeAt(index), 16777619);
    second = Math.imul(second, 33) ^ value.charCodeAt(index);
  }
  return `${value.length}:${first >>> 0}:${second >>> 0}`;
}

function createDocumentSignature(document) {
  if (!document) return '';
  const content = String(document.content || '').trim();
  return [
    document.source,
    document.sourceWorkflowKind || '',
    document.sourceProjectId || '',
    document.fileName,
    contentFingerprint(content),
  ].join('\n---yibiao-rejection-signature---\n');
}

function createRejectionCheckInputSignature(bidDocument, invalidBidAndRejectionItems, customCheckItems, tenderContent = '', mode = 'special') {
  const bidSignature = createDocumentSignature(bidDocument);
  const analysis = String(invalidBidAndRejectionItems || '').trim();
  if (!bidSignature || !analysis) return '';
  const custom = String(customCheckItems || '').trim();
  return [
    bidSignature,
    reviewVersion(mode),
    contentFingerprint(analysis),
    contentFingerprint(custom),
    contentFingerprint(tenderContent.trim()),
  ].join('\n---yibiao-rejection-check-input---\n');
}

function getTechnicalPlanDiscardedBids(technicalPlan) {
  const task = technicalPlan?.bidAnalysisTasks?.discardedBids;
  return task?.status === 'success' && task.content?.trim() ? stripTripleQuoteWrapper(task.content) : '';
}

function collectGeneratedTechnicalPlanMarkdown(items, level = 1) {
  const chunks = [];
  for (const item of Array.isArray(items) ? items : []) {
    const title = String(item?.title || '').trim();
    const content = String(item?.content || '').trim();
    const children = collectGeneratedTechnicalPlanMarkdown(item?.children || [], Math.min(level + 1, 6));
    if (title) chunks.push(`${'#'.repeat(Math.max(1, Math.min(level, 6)))} ${title}`);
    if (content) chunks.push(content);
    if (children) chunks.push(children);
  }
  return chunks.join('\n\n');
}

function taskFromRow(row) {
  if (!row) return undefined;
  return {
    task_id: row.task_id,
    type: row.type,
    status: normalizeStatus(row.status, ['running', 'pausing', 'paused', 'stopping', 'stopped', 'success', 'error'], 'running'),
    progress: Number(row.progress || 0),
    logs: safeJsonParse(row.logs_json, []),
    started_at: row.started_at,
    updated_at: row.updated_at,
    error: row.error || undefined,
    stats: safeJsonParse(row.stats_json, undefined),
  };
}

function createRejectionCheckStore({ app, db, fileService, technicalPlanStore }) {
  const rejectionCheckDir = getRejectionCheckDir(app);
  const bidDocumentsPath = path.join(rejectionCheckDir, 'bid-documents.json');

  function ensureMetaRow() {
    const existing = db.prepare('SELECT * FROM rejection_check_meta WHERE id = 1').get();
    if (existing) return existing;
    const timestamp = now();
    db.prepare(`
      INSERT INTO rejection_check_meta (
        id, step, active_document_tab, active_result_tab, active_check_result_tab, custom_check_items, check_options_json, created_at, updated_at
      ) VALUES (
        1, 'documents', 'tender', 'analysis', 'rejection', '', @check_options_json, @timestamp, @timestamp
      )
    `).run({ check_options_json: JSON.stringify(initialState.checkOptions), timestamp });
    return db.prepare('SELECT * FROM rejection_check_meta WHERE id = 1').get();
  }

  function updateMeta(fields) {
    ensureMetaRow();
    const entries = Object.entries(fields || {}).filter(([, value]) => value !== undefined);
    if (!entries.length) return;
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    db.prepare(`UPDATE rejection_check_meta SET ${assignments}, updated_at = @updated_at WHERE id = 1`).run({
      ...Object.fromEntries(entries),
      updated_at: now(),
    });
  }

  function resolveMarkdownPath(relativeOrAbsolutePath, role) {
    const value = String(relativeOrAbsolutePath || '').trim();
    if (!value) return getRejectionCheckDocumentMarkdownPath(app, role);
    return path.isAbsolute(value) ? value : path.join(path.dirname(rejectionCheckDir), value);
  }

  function readDocumentMarkdown(role) {
    const documentRole = normalizeDocumentRole(role);
    const row = db.prepare('SELECT * FROM rejection_check_documents WHERE role = ?').get(documentRole);
    if (!row) return '';
    const filePath = resolveMarkdownPath(row.markdown_path, documentRole);
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf-8');
  }

  function writeDocumentMarkdown(role, markdown) {
    const documentRole = normalizeDocumentRole(role);
    const targetPath = getRejectionCheckDocumentMarkdownPath(app, documentRole);
    const tempPath = path.join(path.dirname(targetPath), `${documentRole}-${Date.now()}.tmp.md`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(tempPath, `${String(markdown || '').trim()}\n`, 'utf-8');
    fs.renameSync(tempPath, targetPath);
    return targetPath;
  }

  function saveDocument(document) {
    if (!document?.role) return;
    const role = normalizeDocumentRole(document.role);
    const markdown = String(document.content || '').trim();
    if (!markdown) return;
    writeDocumentMarkdown(role, markdown);
    const timestamp = now();
    db.prepare(`
      INSERT INTO rejection_check_documents (
        role, source, file_name, markdown_path, content_hash, content_chars, parser_label, source_project_id, source_project_name, source_workflow_kind, imported_at, updated_at
      ) VALUES (
        @role, @source, @file_name, @markdown_path, @content_hash, @content_chars, @parser_label, @source_project_id, @source_project_name, @source_workflow_kind, @imported_at, @updated_at
      ) ON CONFLICT(role) DO UPDATE SET
        source = excluded.source,
        file_name = excluded.file_name,
        markdown_path = excluded.markdown_path,
        content_hash = excluded.content_hash,
        content_chars = excluded.content_chars,
        parser_label = excluded.parser_label,
        source_project_id = excluded.source_project_id,
        source_project_name = excluded.source_project_name,
        source_workflow_kind = excluded.source_workflow_kind,
        imported_at = excluded.imported_at,
        updated_at = excluded.updated_at
    `).run({
      role,
      source: document.source === 'technical-plan' ? 'technical-plan' : 'upload',
      file_name: String(document.fileName || (role === 'bid' ? '投标文件' : '招标文件')),
      markdown_path: documentRelativePaths[role],
      content_hash: stableHash(markdown),
      content_chars: markdown.length,
      parser_label: document.parserLabel ? String(document.parserLabel) : null,
      source_project_id: document.sourceProjectId ? String(document.sourceProjectId) : null,
      source_project_name: document.sourceProjectName ? String(document.sourceProjectName) : null,
      source_workflow_kind: document.sourceWorkflowKind === 'existing-plan-expansion' ? 'existing-plan-expansion' : document.sourceWorkflowKind === 'technical-plan' ? 'technical-plan' : null,
      imported_at: document.importedAt || timestamp,
      updated_at: timestamp,
    });
  }

  function loadDocument(role) {
    const documentRole = normalizeDocumentRole(role);
    const row = db.prepare('SELECT * FROM rejection_check_documents WHERE role = ?').get(documentRole);
    if (!row) return null;
    return {
      role: documentRole,
      fileName: row.file_name,
      content: readDocumentMarkdown(documentRole),
      source: row.source === 'technical-plan' ? 'technical-plan' : 'upload',
      parserLabel: row.parser_label || undefined,
      sourceProjectId: row.source_project_id || undefined,
      sourceProjectName: row.source_project_name || undefined,
      sourceWorkflowKind: row.source_workflow_kind || undefined,
      importedAt: row.imported_at,
    };
  }

  function loadBidDocuments() {
    if (!fs.existsSync(bidDocumentsPath)) {
      const legacy = loadDocument('bid');
      return legacy ? [{ ...legacy, documentId: stableHash(`${legacy.fileName}\n${legacy.content}`).slice(0, 16) }] : [];
    }
    const parsed = safeJsonParse(fs.readFileSync(bidDocumentsPath, 'utf-8'), []);
    return Array.isArray(parsed) ? parsed.filter((item) => item?.documentId && item?.content).map((item) => ({
      role: 'bid',
      documentId: String(item.documentId),
      fileName: String(item.fileName || '投标文件'),
      content: String(item.content),
      source: item.source === 'technical-plan' ? 'technical-plan' : 'upload',
      parserLabel: item.parserLabel ? String(item.parserLabel) : undefined,
      importedAt: item.importedAt || now(),
    })) : [];
  }

  function saveBidDocuments(documents) {
    fs.mkdirSync(rejectionCheckDir, { recursive: true });
    const tempPath = `${bidDocumentsPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(documents || [], null, 2)}\n`, 'utf-8');
    fs.renameSync(tempPath, bidDocumentsPath);
  }

  function clearBidDocuments() {
    if (fs.existsSync(bidDocumentsPath)) fs.rmSync(bidDocumentsPath, { force: true });
  }

  function clearDocument(role) {
    const documentRole = normalizeDocumentRole(role);
    db.prepare('DELETE FROM rejection_check_documents WHERE role = ?').run(documentRole);
    const targetPath = getRejectionCheckDocumentMarkdownPath(app, documentRole);
    if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { force: true });
    deleteImportedImageBatches(app, `rejection-check-${documentRole}`);
    if (documentRole === 'tender') {
      clearExtractionAndCheckResults();
    } else {
      clearBidDocuments();
      clearCheckResults();
    }
  }

  function saveTask(type, task) {
    if (!task) {
      db.prepare('DELETE FROM rejection_check_tasks WHERE type = ?').run(type);
      return;
    }
    const timestamp = now();
    db.prepare(`
      INSERT INTO rejection_check_tasks (type, task_id, status, progress, logs_json, stats_json, error, started_at, updated_at)
      VALUES (@type, @task_id, @status, @progress, @logs_json, @stats_json, @error, @started_at, @updated_at)
      ON CONFLICT(type) DO UPDATE SET
        task_id = excluded.task_id,
        status = excluded.status,
        progress = excluded.progress,
        logs_json = excluded.logs_json,
        stats_json = excluded.stats_json,
        error = excluded.error,
        started_at = excluded.started_at,
        updated_at = excluded.updated_at
    `).run({
      type,
      task_id: String(task.task_id || ''),
      status: String(task.status || 'running'),
      progress: Math.max(0, Math.min(100, Math.round(Number(task.progress || 0)))),
      logs_json: JSON.stringify(Array.isArray(task.logs) ? task.logs : []),
      stats_json: jsonOrNull(task.stats),
      error: task.error ? String(task.error) : null,
      started_at: task.started_at || timestamp,
      updated_at: task.updated_at || timestamp,
    });
  }

  function loadTasks() {
    const tasks = {};
    for (const row of db.prepare('SELECT * FROM rejection_check_tasks').all()) {
      const field = taskTypeFields[row.type];
      if (field) tasks[field] = taskFromRow(row);
    }
    return tasks;
  }

  function saveExtraction(extraction) {
    if (!extraction) {
      db.prepare('DELETE FROM rejection_check_extraction WHERE id = 1').run();
      return;
    }
    db.prepare(`
      INSERT INTO rejection_check_extraction (id, status, content, source, tender_signature, error, updated_at)
      VALUES (1, @status, @content, @source, @tender_signature, @error, @updated_at)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        content = excluded.content,
        source = excluded.source,
        tender_signature = excluded.tender_signature,
        error = excluded.error,
        updated_at = excluded.updated_at
    `).run({
      status: normalizeStatus(extraction.status, ['idle', 'running', 'success', 'error'], 'idle'),
      content: stripTripleQuoteWrapper(extraction.content || ''),
      source: extraction.source ? String(extraction.source) : null,
      tender_signature: extraction.tenderSignature ? String(extraction.tenderSignature) : null,
      error: extraction.error ? String(extraction.error) : null,
      updated_at: extraction.updatedAt || now(),
    });
  }

  function loadExtraction() {
    const row = db.prepare('SELECT * FROM rejection_check_extraction WHERE id = 1').get();
    if (!row) return { status: 'idle', content: '' };
    return {
      status: normalizeStatus(row.status, ['idle', 'running', 'success', 'error'], 'idle'),
      content: stripTripleQuoteWrapper(row.content || ''),
      source: row.source || undefined,
      tenderSignature: row.tender_signature || undefined,
      error: row.error || undefined,
      updatedAt: row.updated_at || undefined,
    };
  }

  function saveResult(resultType, result) {
    clearFindingRows(resultType);
    if (!result) {
      db.prepare('DELETE FROM rejection_check_results WHERE result_type = ?').run(resultType);
      return;
    }
    db.prepare(`
      INSERT INTO rejection_check_results (result_type, status, input_signature, active_finding_id, progress_message, compliance_matrix_json, scoring_matrix_json, resolution_map_json, pricing_checks_json, review_scope_json, qualification_checks_json, fact_consistency_checks_json, error, updated_at)
      VALUES (@result_type, @status, @input_signature, @active_finding_id, @progress_message, @compliance_matrix_json, @scoring_matrix_json, @resolution_map_json, @pricing_checks_json, @review_scope_json, @qualification_checks_json, @fact_consistency_checks_json, @error, @updated_at)
      ON CONFLICT(result_type) DO UPDATE SET
        status = excluded.status,
        input_signature = excluded.input_signature,
        active_finding_id = excluded.active_finding_id,
        progress_message = excluded.progress_message,
        compliance_matrix_json = excluded.compliance_matrix_json,
        scoring_matrix_json = excluded.scoring_matrix_json,
        resolution_map_json = excluded.resolution_map_json,
        pricing_checks_json = excluded.pricing_checks_json,
        review_scope_json = excluded.review_scope_json,
        qualification_checks_json = excluded.qualification_checks_json,
        fact_consistency_checks_json = excluded.fact_consistency_checks_json,
        error = excluded.error,
        updated_at = excluded.updated_at
    `).run({
      result_type: resultType,
      status: normalizeStatus(result.status, ['idle', 'running', 'stopped', 'success', 'error'], 'idle'),
      input_signature: result.inputSignature ? String(result.inputSignature) : null,
      active_finding_id: result.activeFindingId ? String(result.activeFindingId) : null,
      progress_message: result.progressMessage ? String(result.progressMessage) : null,
      compliance_matrix_json: resultType === 'rejection' ? jsonOrNull(result.complianceMatrix || []) : null,
      scoring_matrix_json: resultType === 'rejection' ? jsonOrNull(result.scoringMatrix || []) : null,
      resolution_map_json: resultType === 'rejection' ? jsonOrNull(result.resolutions || {}) : null,
      pricing_checks_json: null,
      review_scope_json: resultType === 'rejection' && result.reviewScope ? jsonOrNull(result.reviewScope) : null,
      qualification_checks_json: resultType === 'rejection' ? jsonOrNull(result.qualificationChecks || []) : null,
      fact_consistency_checks_json: resultType === 'rejection' ? jsonOrNull(result.factConsistencyChecks || []) : null,
      error: result.error ? String(result.error) : null,
      updated_at: result.updatedAt || now(),
    });
    saveFindingRows(resultType, result.findings || []);
  }

  function clearFindingRows(resultType) {
    if (resultType === 'rejection') db.prepare('DELETE FROM rejection_check_risk_findings').run();
    if (resultType === 'typo') db.prepare('DELETE FROM rejection_check_typo_findings').run();
    if (resultType === 'logic') db.prepare('DELETE FROM rejection_check_logic_findings').run();
  }

  function saveFindingRows(resultType, findings) {
    const timestamp = now();
    if (resultType === 'rejection') {
      const insert = db.prepare(`
        INSERT INTO rejection_check_risk_findings (
          finding_id, type, severity, title, summary, requirement, bid_evidence, risk_reason, suggestion, sort_order, created_at, updated_at
        ) VALUES (
          @finding_id, @type, @severity, @title, @summary, @requirement, @bid_evidence, @risk_reason, @suggestion, @sort_order, @created_at, @updated_at
        )
      `);
      findings.forEach((item, index) => insert.run({
        finding_id: String(item.id || `rejection-finding-${index + 1}`),
        type: item.type === 'invalidBid' ? 'invalidBid' : 'rejectionItem',
        severity: ['high', 'medium', 'low'].includes(item.severity) ? item.severity : 'medium',
        title: String(item.title || ''),
        summary: String(item.summary || item.title || ''),
        requirement: String(item.requirement || ''),
        bid_evidence: String(item.bidEvidence || ''),
        risk_reason: String(item.riskReason || ''),
        suggestion: String(item.suggestion || ''),
        sort_order: index,
        created_at: timestamp,
        updated_at: timestamp,
      }));
    }
    if (resultType === 'typo') {
      const insert = db.prepare(`
        INSERT INTO rejection_check_typo_findings (
          finding_id, wrong_text, correct_text, original_excerpt, reason, location_hint, start_offset, source_file, sort_order, created_at, updated_at
        ) VALUES (
          @finding_id, @wrong_text, @correct_text, @original_excerpt, @reason, @location_hint, @start_offset, @source_file, @sort_order, @created_at, @updated_at
        )
      `);
      findings.forEach((item, index) => insert.run({
        finding_id: String(item.id || `typo-finding-${index + 1}`),
        wrong_text: String(item.wrongText || ''),
        correct_text: String(item.correctText || ''),
        original_excerpt: String(item.originalExcerpt || ''),
        reason: String(item.reason || ''),
        location_hint: item.locationHint ? String(item.locationHint) : null,
        start_offset: Number.isInteger(item.startOffset) && item.startOffset >= 0 ? item.startOffset : null,
        source_file: item.sourceFile ? String(item.sourceFile) : null,
        sort_order: index,
        created_at: timestamp,
        updated_at: timestamp,
      }));
    }
    if (resultType === 'logic') {
      const insert = db.prepare(`
        INSERT INTO rejection_check_logic_findings (
          finding_id, title, original_text, location_hint, fallacy_reason, suggestion, sort_order, created_at, updated_at
        ) VALUES (
          @finding_id, @title, @original_text, @location_hint, @fallacy_reason, @suggestion, @sort_order, @created_at, @updated_at
        )
      `);
      findings.forEach((item, index) => insert.run({
        finding_id: String(item.id || `logic-finding-${index + 1}`),
        title: String(item.title || ''),
        original_text: String(item.originalText || ''),
        location_hint: String(item.locationHint || ''),
        fallacy_reason: String(item.fallacyReason || ''),
        suggestion: String(item.suggestion || ''),
        sort_order: index,
        created_at: timestamp,
        updated_at: timestamp,
      }));
    }
  }

  function loadResult(resultType) {
    const row = db.prepare('SELECT * FROM rejection_check_results WHERE result_type = ?').get(resultType);
    const base = {
      status: 'idle',
      findings: [],
    };
    if (!row) return base;
    return {
      status: normalizeStatus(row.status, ['idle', 'running', 'stopped', 'success', 'error'], 'idle'),
      findings: loadFindingRows(resultType),
      inputSignature: row.input_signature || undefined,
      activeFindingId: row.active_finding_id || undefined,
      progressMessage: row.progress_message || undefined,
      complianceMatrix: resultType === 'rejection' ? safeJsonParse(row.compliance_matrix_json, []).filter(item => !isLegacyExtractionNote(item)) : undefined,
      scoringMatrix: resultType === 'rejection' ? safeJsonParse(row.scoring_matrix_json, []) : undefined,
      resolutions: resultType === 'rejection' ? safeJsonParse(row.resolution_map_json, {}) : undefined,
      reviewScope: resultType === 'rejection' && row.review_scope_json ? safeJsonParse(row.review_scope_json, undefined) : undefined,
      qualificationChecks: resultType === 'rejection' ? safeJsonParse(row.qualification_checks_json, []) : undefined,
      factConsistencyChecks: resultType === 'rejection' ? safeJsonParse(row.fact_consistency_checks_json, []) : undefined,
      error: row.error || undefined,
      updatedAt: row.updated_at || undefined,
    };
  }

  function loadFindingRows(resultType) {
    if (resultType === 'rejection') {
      return db.prepare('SELECT * FROM rejection_check_risk_findings ORDER BY sort_order ASC').all().map((item) => ({
        id: item.finding_id,
        type: item.type,
        severity: item.severity,
        title: item.title,
        summary: item.summary,
        requirement: item.requirement,
        bidEvidence: item.bid_evidence,
        riskReason: item.risk_reason,
        suggestion: item.suggestion,
      }));
    }
    if (resultType === 'typo') {
      return restoreTypoLocations(db.prepare('SELECT * FROM rejection_check_typo_findings ORDER BY sort_order ASC').all().map((item) => ({
        id: item.finding_id,
        startOffset: item.start_offset ?? undefined,
        sourceFile: item.source_file || undefined,
        wrongText: item.wrong_text,
        correctText: item.correct_text,
        originalExcerpt: item.original_excerpt,
        reason: item.reason,
        locationHint: item.location_hint || undefined,
      })), readDocumentMarkdown('bid'), loadDocument('bid')?.fileName);
    }
    return db.prepare('SELECT * FROM rejection_check_logic_findings ORDER BY sort_order ASC').all().map((item) => ({
      id: item.finding_id,
      title: item.title,
      originalText: item.original_text,
      locationHint: item.location_hint,
      fallacyReason: item.fallacy_reason,
      suggestion: item.suggestion,
    }));
  }

  function clearCheckResults() {
    db.prepare('DELETE FROM rejection_check_results').run();
    db.prepare('DELETE FROM rejection_check_risk_findings').run();
    db.prepare('DELETE FROM rejection_check_typo_findings').run();
    db.prepare('DELETE FROM rejection_check_logic_findings').run();
    db.prepare("DELETE FROM rejection_check_tasks WHERE type = 'rejection-check-run'").run();
  }

  function clearExtractionAndCheckResults() {
    db.prepare('DELETE FROM rejection_check_extraction').run();
    db.prepare("DELETE FROM rejection_check_tasks WHERE type = 'rejection-items-extraction'").run();
    clearCheckResults();
  }

  const updateRejectionCheckTransaction = db.transaction((partial) => {
    ensureMetaRow();
    const metaUpdates = {};
    if (hasOwn(partial, 'step')) metaUpdates.step = normalizeStep(partial.step);
    if (hasOwn(partial, 'activeDocumentTab')) metaUpdates.active_document_tab = normalizeDocumentRole(partial.activeDocumentTab);
    if (hasOwn(partial, 'activeResultTab')) metaUpdates.active_result_tab = normalizeResultTab(partial.activeResultTab);
    if (hasOwn(partial, 'activeCheckResultTab')) metaUpdates.active_check_result_tab = normalizeCheckResultTab(partial.activeCheckResultTab);
    if (hasOwn(partial, 'customCheckItems')) metaUpdates.custom_check_items = String(partial.customCheckItems || '');
    if (hasOwn(partial, 'checkOptions')) metaUpdates.check_options_json = JSON.stringify(normalizeCheckOptions(partial.checkOptions));
    if (hasOwn(partial, 'submissionChecklist')) metaUpdates.submission_checklist_json = JSON.stringify(normalizeSubmissionChecklist(partial.submissionChecklist));
    if (Object.keys(metaUpdates).length) updateMeta(metaUpdates);

    if (hasOwn(partial, 'tenderDocument')) {
      if (partial.tenderDocument) saveDocument(partial.tenderDocument);
      else clearDocument('tender');
    }
    if (hasOwn(partial, 'bidDocument')) {
      if (partial.bidDocument) saveDocument(partial.bidDocument);
      else clearDocument('bid');
    }
    if (hasOwn(partial, 'invalidBidAndRejectionItems')) saveExtraction(partial.invalidBidAndRejectionItems);
    for (const [field, type] of Object.entries(resultFieldTypes)) {
      if (hasOwn(partial, field)) saveResult(type, partial[field]);
    }
    for (const [field, type] of Object.entries(taskFieldTypes)) {
      if (hasOwn(partial, field)) saveTask(type, partial[field]);
    }
  });

  function loadRejectionCheck() {
    const meta = ensureMetaRow();
    const tasks = loadTasks();
    const storedOptions = safeJsonParse(meta.check_options_json, null);
    // 旧版没有范围字段，不能把原先默认开启的附加检查带进新的专项默认值。
    const checkOptions = normalizeCheckOptions(storedOptions?.mode ? storedOptions : undefined);
    return {
      ...initialState,
      tenderDocument: loadDocument('tender'),
      bidDocument: loadDocument('bid'),
      bidDocuments: loadBidDocuments(),
      activeDocumentTab: normalizeDocumentRole(meta.active_document_tab),
      step: normalizeStep(meta.step),
      activeResultTab: normalizeResultTab(meta.active_result_tab),
      activeCheckResultTab: normalizeCheckResultTab(meta.active_check_result_tab),
      invalidBidAndRejectionItems: loadExtraction(),
      customCheckItems: meta.custom_check_items || '',
      checkOptions,
      rejectionCheckResult: loadResult('rejection'),
      typoCheckResult: loadResult('typo'),
      logicCheckResult: loadResult('logic'),
      submissionChecklist: normalizeSubmissionChecklist(safeJsonParse(meta.submission_checklist_json, [])),
      ...tasks,
    };
  }

  function updateRejectionCheck(partial) {
    updateRejectionCheckTransaction(partial || {});
    return loadRejectionCheck();
  }

  function saveRejectionCheck(state) {
    return updateRejectionCheck(state || {});
  }

  function assertCheckInactive() {
    if (['running', 'pausing', 'paused', 'stopping'].includes(loadTasks().checkTask?.status)) {
      throw new Error('请先结束废标项检查，再调整文件。');
    }
  }

  async function importDocument(role) {
    assertCheckInactive();
    if (!fileService?.importRejectionCheckDocument) {
      throw new Error('文件导入服务尚未初始化');
    }
    const documentRole = normalizeDocumentRole(role);
    const result = await fileService.importRejectionCheckDocument(documentRole);
    if (!result?.success || !result.file_content) {
      return { success: false, message: result?.message || '未导入文件', state: loadRejectionCheck() };
    }
    const document = {
      role: documentRole,
      fileName: result.file_name || (documentRole === 'bid' ? '投标文件' : '招标文件'),
      content: result.file_content,
      source: 'upload',
      parserLabel: result.parser_label || undefined,
      importedAt: now(),
    };
    const transaction = db.transaction(() => {
      assertCheckInactive();
      if (documentRole === 'bid') clearBidDocuments();
      saveDocument(document);
      if (documentRole === 'tender') clearExtractionAndCheckResults();
      else clearCheckResults();
      updateMeta({ active_document_tab: documentRole });
    });
    transaction();
    return { success: true, message: result.message || '文件解析完成', state: loadRejectionCheck() };
  }

  function importTenderMarkdown({ fileName, markdown, parserLabel, sourceProjectId } = {}) {
    const content = String(markdown || '').trim();
    if (!content) throw new Error('可导入的招标文件内容为空');
    const document = { role: 'tender', fileName: String(fileName || '投标机会招标文件'), content, source: 'bid-opportunity', sourceProjectId: String(sourceProjectId || ''), parserLabel: String(parserLabel || '投标机会模块'), importedAt: now() };
    const transaction = db.transaction(() => {
      assertCheckInactive();
      saveDocument(document); clearExtractionAndCheckResults(); updateMeta({ active_document_tab: 'tender', step: 'documents' });
    });
    transaction();
    return { success: true, message: '招标文件已流转至废标项检查', state: loadRejectionCheck() };
  }

  async function importBidDocuments() {
    assertCheckInactive();
    if (!fileService?.importRejectionCheckDocuments) throw new Error('文件导入服务尚未初始化');
    const result = await fileService.importRejectionCheckDocuments();
    if (!result?.success || !Array.isArray(result.documents) || !result.documents.length) {
      return { success: false, message: result?.message || '未导入投标文件', state: loadRejectionCheck() };
    }
    const documents = result.documents.map((item) => ({
      role: 'bid',
      documentId: stableHash(`${item.file_name}\n${item.file_content}`).slice(0, 16),
      fileName: item.file_name,
      content: item.file_content,
      source: 'upload',
      parserLabel: item.parser_label,
      importedAt: now(),
    }));
    const aggregate = documents.map((item) => `\n\n<!-- 投标文件：${item.fileName} -->\n# 文件：${item.fileName}\n\n${item.content}`).join('\n');
    const primary = { role: 'bid', fileName: `${documents.length} 份投标文件`, content: aggregate, source: 'upload', parserLabel: '多文件解析', importedAt: now() };
    const transaction = db.transaction(() => {
      assertCheckInactive();
      saveDocument(primary);
      saveBidDocuments(documents);
      clearCheckResults();
      updateMeta({ active_document_tab: 'bid' });
    });
    transaction();
    return { success: true, message: result.message, state: loadRejectionCheck() };
  }

  async function importTenderFromTechnicalPlan(payload = {}) {
    if (!technicalPlanStore?.readTenderMarkdown || !technicalPlanStore?.loadTechnicalPlan) {
      throw new Error('技术方案缓存接口尚未初始化');
    }
    const sourceProjectId = String(payload?.projectId || payload?.project_id || '').trim();
    const workflowKind = payload?.workflowKind === 'existing-plan-expansion' ? 'existing-plan-expansion' : 'technical-plan';
    const projectPayload = { workflowKind, projectId: sourceProjectId };
    const markdown = technicalPlanStore.readTenderMarkdown(projectPayload);
    if (!markdown.trim()) {
      return { success: false, message: '技术方案中暂无可读取的招标文件正文', state: loadRejectionCheck() };
    }
    const technicalPlan = technicalPlanStore.loadTechnicalPlan(projectPayload);
    const document = {
      role: 'tender',
      fileName: technicalPlan?.tenderFile?.fileName || '技术方案招标文件',
      content: markdown,
      source: 'technical-plan',
      sourceProjectId,
      sourceProjectName: technicalPlan?.projectName || String(payload?.projectName || ''),
      sourceWorkflowKind: workflowKind,
      importedAt: now(),
    };
    const discardedBids = getTechnicalPlanDiscardedBids(technicalPlan);
    const tenderSignature = createDocumentSignature(document);
    const transaction = db.transaction(() => {
      assertCheckInactive();
      saveDocument(document);
      clearExtractionAndCheckResults();
      if (discardedBids) {
        saveExtraction({
          status: 'success',
          content: discardedBids,
          source: 'technical-plan',
          tenderSignature,
          updatedAt: now(),
        });
      }
      updateMeta({ active_document_tab: 'tender' });
    });
    transaction();
    return { success: true, message: `已从${workflowKind === 'existing-plan-expansion' ? '已有方案扩写' : '技术方案'}项目读取招标文件`, state: loadRejectionCheck() };
  }

  async function importBidFromTechnicalPlan() {
    if (!technicalPlanStore?.loadTechnicalPlan) {
      throw new Error('技术方案缓存接口尚未初始化');
    }
    const tenderDocument = loadDocument('tender');
    const sourceProjectId = String(tenderDocument?.sourceProjectId || '').trim();
    if (!sourceProjectId) {
      return { success: false, message: '当前招标文件未关联技术方案项目，请先从技术方案读取招标文件', state: loadRejectionCheck() };
    }
    const workflowKind = tenderDocument?.sourceWorkflowKind === 'existing-plan-expansion' ? 'existing-plan-expansion' : 'technical-plan';
    const projectPayload = { workflowKind, projectId: sourceProjectId };
    const technicalPlan = technicalPlanStore.loadTechnicalPlan(projectPayload);
    const markdown = collectGeneratedTechnicalPlanMarkdown(technicalPlan?.outlineData?.outline);
    if (!markdown.trim()) {
      return { success: false, message: '该技术方案项目尚未生成可读取的正文内容', state: loadRejectionCheck() };
    }
    const document = {
      role: 'bid',
      fileName: `${technicalPlan?.projectName || technicalPlan?.tenderFile?.fileName || '技术方案'} - 生成正文.md`,
      content: markdown,
      source: 'technical-plan',
      sourceProjectId,
      sourceProjectName: technicalPlan?.projectName || tenderDocument?.sourceProjectName,
      sourceWorkflowKind: workflowKind,
      parserLabel: '技术方案生成正文',
      importedAt: now(),
    };
    const transaction = db.transaction(() => {
      assertCheckInactive();
      saveDocument(document);
      clearCheckResults();
      updateMeta({ active_document_tab: 'bid' });
    });
    transaction();
    return { success: true, message: '已从技术方案读取生成正文', state: loadRejectionCheck() };
  }

  function removeDocument(role) {
    assertCheckInactive();
    const transaction = db.transaction(() => {
      clearDocument(role);
      updateMeta({ active_document_tab: normalizeDocumentRole(role) });
    });
    transaction();
    return loadRejectionCheck();
  }

  function saveUiState(partial = {}) {
    const uiState = {};
    for (const field of ['step', 'activeDocumentTab', 'activeResultTab', 'activeCheckResultTab', 'customCheckItems', 'checkOptions', 'submissionChecklist']) {
      if (hasOwn(partial, field)) {
        uiState[field] = partial[field];
      }
    }
    return updateRejectionCheck(uiState);
  }

  function clearRejectionCheck() {
    assertCheckInactive();
    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM rejection_check_tasks').run();
      db.prepare('DELETE FROM rejection_check_extraction').run();
      db.prepare('DELETE FROM rejection_check_results').run();
      db.prepare('DELETE FROM rejection_check_risk_findings').run();
      db.prepare('DELETE FROM rejection_check_typo_findings').run();
      db.prepare('DELETE FROM rejection_check_logic_findings').run();
      db.prepare('DELETE FROM rejection_check_documents').run();
      db.prepare('DELETE FROM rejection_check_meta').run();
      ensureMetaRow();
    });
    transaction();
    if (fs.existsSync(rejectionCheckDir)) {
      fs.rmSync(rejectionCheckDir, { recursive: true, force: true });
    }
    deleteImportedImageBatches(app, 'rejection-check');
    return { success: true, message: '废标项检查缓存已清空', state: loadRejectionCheck() };
  }

  fs.mkdirSync(rejectionCheckDir, { recursive: true });

  return {
    // 检查期间不重读投标文件、附件及招标正文。最终结果仍返回完整工作区。
    saveReviewProgress: partial => updateRejectionCheckTransaction(partial),
    createReviewCache: profileKey => require('./rejectionReviewPerformance.cjs').createReviewCache(path.join(rejectionCheckDir, 'review-cache'), profileKey),
    loadRejectionCheck,
    saveRejectionCheck,
    updateRejectionCheck,
    clearRejectionCheck,
    importDocument,
    importTenderMarkdown,
    importBidDocuments,
    importTenderFromTechnicalPlan,
    importBidFromTechnicalPlan,
    removeDocument,
    readDocumentMarkdown,
    createDocumentSignature,
    createRejectionCheckInputSignature,
    saveUiState,
  };
}

module.exports = {
  createRejectionCheckStore,
  createDocumentSignature,
  createRejectionCheckInputSignature,
};
