const { contentChapters, isOverviewTitle } = require('../../src/shared/utils/planChapters.mjs');
const { MARKER, prepareExpansion, inspectOriginalDocx, isNewExpansionChapter, saveExpansionChapter } = require('./planExpansion.cjs');
const { bidScope, normalizeSectionPurpose } = require('./bidScopeWorkflow.cjs');
const { assertOutlineEditable } = require('./outlineEditPolicy.cjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { copyWorkspaceFileSync } = require('../utils/workspaceCopy.cjs');
const path = require('node:path');
const { getBidAnalysisTasks } = require('./bidAnalysisTask.cjs');
const { detectBidSections, normalizeBidSections, selectBidSectionMarkdown } = require('./bidSectionSelection.cjs');
const { getPreparedBusinessWordPath, getTechnicalPlanOriginalPlanMarkdownPath, getTechnicalPlanOriginalPlanSourceDir, getTechnicalPlanTenderMarkdownPath } = require('../utils/paths.cjs');
const { deleteImportedImageBatches } = require('../utils/importedImages.cjs');
const { safeRemoveSync } = require('../utils/safeRemove.cjs');

const tenderMarkdownRelativePath = path.join('technical-plan', 'tender.md').replace(/\\/g, '/');
const originalPlanMarkdownRelativePath = path.join('technical-plan', 'original-plan.md').replace(/\\/g, '/');
const originalPlanSourceRelativeDir = path.join('technical-plan', 'original-source').replace(/\\/g, '/');

const initialState = {
  workflowKind: 'technical-plan',
  step: 'document-analysis',
  tenderFile: null,
  originalPlanFile: null,
  bidSectionSource: 'heading',
  projectOverview: '',
  techRequirements: '',
  responseFileRequirements: '',
  bidAnalysisMode: 'key',
  bidAnalysisTasks: {},
  bidAnalysisProgress: 0,
  outlineMode: 'aligned',
  referenceKnowledgeDocumentIds: [],
  bidAnalysisTask: undefined,
  bidSectionExtractionTask: undefined,
  outlineGenerationTask: undefined,
  globalFactsTask: undefined,
  globalFacts: [],
  contentGenerationTask: undefined,
  consistencyTask: undefined,
  revisionTask: undefined,
  scheduleTask: undefined,
  contentGenerationOptions: undefined,
  contentGenerationSections: {},
  contentGenerationPlans: {},
  contentGenerationRuntime: undefined,
  technicalVolume: undefined,
  outlineData: null,
};

const taskFieldTypes = {
  bidSectionExtractionTask: 'bid-section-extraction',
  bidAnalysisTask: 'bid-analysis',
  outlineGenerationTask: 'outline-generation',
  globalFactsTask: 'global-facts-generation',
  contentGenerationTask: 'content-generation',
  consistencyTask: 'consistency-review',
  revisionTask: 'content-revision',
  scheduleTask: 'industry-schedule',
};

const taskTypeFields = Object.fromEntries(Object.entries(taskFieldTypes).map(([field, type]) => [type, field]));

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

function toDbBool(value) {
  return value ? 1 : 0;
}

function fromDbBool(value) {
  return Number(value) === 1;
}

function normalizeStatus(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function isValidStep(value) {
  return ['document-analysis', 'generation-settings', 'bid-analysis', 'outline-generation', 'global-facts', 'content-edit', 'expand'].includes(value);
}

function normalizeWorkflowKind(value) {
  return value === 'existing-plan-expansion' ? 'existing-plan-expansion' : 'technical-plan';
}

function normalizeGlobalFactId(value, index) {
  const id = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return id || `fact_${String(index + 1).padStart(3, '0')}`;
}

function isValidBidMode(value) {
  return value === 'key' || value === 'full';
}

function isValidOutlineMode(value) {
  return value === 'free' || value === 'aligned' || value === 'response-file';
}

function flattenOutlineItems(items, parentNodeId = null, level = 1, rows = []) {
  (items || []).forEach((item, index) => {
    const nodeId = String(item?.id || '').trim();
    if (!nodeId) return;
    rows.push({
      node_id: nodeId,
      chapter_key: item.chapterKey || null,
      parent_node_id: parentNodeId,
      sort_order: index,
      level: isNewExpansionChapter(item) ? item.expansionLevel : level,
      title: String(item?.title || '未命名章节').trim() || '未命名章节',
      description: String(item?.description || '').trim(),
      book_json: jsonOrNull(item.book),
      section_purpose: normalizeSectionPurpose(item?.section_purpose) || null,
      source_requirement_id: item?.source_requirement_id ? String(item.source_requirement_id) : null,
      source_requirement_title: item?.source_requirement_title ? String(item.source_requirement_title) : null,
      knowledge_item_ids_json: Array.isArray(item?.knowledge_item_ids) && item.knowledge_item_ids.length ? JSON.stringify(item.knowledge_item_ids) : null,
      content: String(item?.content || ''),
    });
    if (item?.children?.length) {
      flattenOutlineItems(item.children, nodeId, level + 1, rows);
    }
  });
  return rows;
}

function clearOutlineItemContent(items) {
  return (items || []).map((item) => ({
    ...item,
    content: '',
    children: item?.children?.length ? clearOutlineItemContent(item.children) : item.children,
  }));
}

function clearOutlineDataContent(outlineData) {
  if (!outlineData?.outline?.length) return outlineData;
  return { ...outlineData, outline: clearOutlineItemContent(outlineData.outline) };
}

function createTechnicalPlanStore({ app, db, fileService, knowledgeBaseStore, credentialLibraryService }) {
  const snapshots = require('./bidSnapshots.cjs').createBidSnapshots(app, db);
  const tenderMarkdownPath = getTechnicalPlanTenderMarkdownPath(app);
  const tenderFiles = require('./tenderCollection.cjs').createTenderCollection({
    fileService, tenderMarkdownPath, resolveMarkdownPath, ensureMetaRow, getTenderSource, commit: commitTenderFiles,
    assertTenderEditable, tenderResetStamp, activeBasis: () => requirements.basisInfo(),
    removalImpact: (...args) => requirements.removalImpact(...args),
  });
  const requirements = require('./tenderRequirementStore.cjs').createRequirementStore({
    loadPlan: loadTechnicalPlan, tenderResetStamp, commitBasis, readTenderMarkdown, assertBasisEditable,
    tenderMarkdownPath, sources: tenderFiles.reviewSources, snapshots, assertTenderEditable,
    selection: () => {
      const meta = ensureMetaRow();
      return { selected: meta.selected_bid_section_id, sections: safeJsonParse(meta.bid_sections_json, []) };
    },
  });
  const originalPlanMarkdownPath = getTechnicalPlanOriginalPlanMarkdownPath(app);
  const originalPlanSourceDir = getTechnicalPlanOriginalPlanSourceDir(app);

  function ensureMetaRow() {
    const existing = db.prepare('SELECT * FROM technical_plan_meta WHERE id = 1').get();
    if (existing) return existing;
    const timestamp = now();
    db.prepare(`
      INSERT INTO technical_plan_meta (id, workflow_kind, step, bid_analysis_mode, outline_mode, created_at, updated_at)
      VALUES (1, 'technical-plan', 'document-analysis', 'key', 'aligned', @timestamp, @timestamp)
    `).run({ timestamp });
    return db.prepare('SELECT * FROM technical_plan_meta WHERE id = 1').get();
  }

  function updateMeta(fields) {
    ensureMetaRow();
    const entries = Object.entries(fields || {}).filter(([, value]) => value !== undefined);
    if (!entries.length) return;
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    db.prepare(`UPDATE technical_plan_meta SET ${assignments}, updated_at = @updated_at WHERE id = 1`).run({
      ...Object.fromEntries(entries),
      updated_at: now(),
    });
  }

  function resolveMarkdownPath(relativeOrAbsolutePath) {
    const value = String(relativeOrAbsolutePath || '').trim();
    if (!value) return tenderMarkdownPath;
    return path.isAbsolute(value) ? value : path.join(path.dirname(path.dirname(tenderMarkdownPath)), value);
  }

  function resolveWorkspacePath(relativeOrAbsolutePath) {
    const value = String(relativeOrAbsolutePath || '').trim();
    if (!value) return '';
    return path.isAbsolute(value) ? value : path.join(path.dirname(path.dirname(tenderMarkdownPath)), value);
  }

  function readTenderMarkdown() {
    const meta = ensureMetaRow();
    const filePath = resolveMarkdownPath(meta.tender_markdown_path || tenderMarkdownRelativePath);
    if (!meta.tender_markdown_path || !fs.existsSync(filePath)) {
      return '';
    }
    return fs.readFileSync(filePath, 'utf-8');
  }

  function readTenderMarkdownForGeneration({keepLineNumbers} = {}) {
    const basis = requirements.active();
    return basis ? require('./tenderWritingBasis.cjs').writingMarkdown(basis) : readPrimaryTenderForSection(keepLineNumbers);
  }

  function readPrimaryTenderForSection(keepLineNumbers = false) {
    const markdown = readTenderMarkdown();
    const meta = ensureMetaRow();
    return selectBidSectionMarkdown(markdown, meta.selected_bid_section_id, safeJsonParse(meta.bid_sections_json, []), keepLineNumbers);
  }

  function saveSelectedBidSection(sectionId) {
    const nextId = String(sectionId || '').trim();
    const markdown = readTenderMarkdown();
    const sections = normalizeBidSections(safeJsonParse(ensureMetaRow().bid_sections_json, []), markdown);
    const availableSections = sections.length ? sections : detectBidSections(markdown);
    if (nextId && !availableSections.some((section) => section.id === nextId)) throw new Error('当前招标文件中未找到所选标段');
    const meta = ensureMetaRow();
    if ((meta.selected_bid_section_id || '') === nextId) return loadTechnicalPlan();
    const activeTask = db.prepare("SELECT type FROM technical_plan_tasks WHERE status IN ('running', 'pausing', 'stopping') LIMIT 1").get();
    if (activeTask) throw new Error('后台任务运行中，请先等待任务完成或暂停后再切换标段');
    requirements.changeScope('切换标段前', db.transaction(() => {
      clearDownstreamFromTender({ preserveBidSections: true });
      updateMeta({ selected_bid_section_id: nextId || null });
    }));
    return loadTechnicalPlan();
  }

  function saveDetectedBidSections(sections, sourceMarkdown) {
    const markdown = readTenderMarkdown();
    if (sourceMarkdown !== undefined && stableHash(markdown) !== stableHash(sourceMarkdown)) {
      throw new Error('招标文件在标段识别期间已变化，请重新识别');
    }
    const normalized = normalizeBidSections(sections, markdown);
    if (normalized.length < 2) throw new Error('未识别到至少两个有原文范围的标段');
    requirements.changeScope('重新识别标段前', db.transaction(() => {
      clearDownstreamFromTender();
      updateMeta({ bid_sections_json: JSON.stringify(normalized) });
    }));
    return loadTechnicalPlan();
  }

  function readOriginalPlanMarkdown() {
    const meta = ensureMetaRow();
    const filePath = resolveMarkdownPath(meta.original_plan_markdown_path || originalPlanMarkdownRelativePath);
    if (!meta.original_plan_markdown_path || !fs.existsSync(filePath)) {
      return '';
    }
    return fs.readFileSync(filePath, 'utf-8');
  }

  function loadReferenceDocumentIds() {
    return db.prepare('SELECT document_id FROM technical_plan_reference_docs ORDER BY sort_order ASC').all()
      .map((row) => row.document_id);
  }

  function loadReferenceNames() {
    return Object.fromEntries(db.prepare('SELECT document_id,file_name FROM technical_plan_reference_docs WHERE file_name IS NOT NULL')
      .all().map(row => [row.document_id, row.file_name]));
  }

  function replaceReferenceDocumentIds(documentIds) {
    const previousNames = loadReferenceNames();
    db.prepare('DELETE FROM technical_plan_reference_docs').run();
    const insert = db.prepare('INSERT INTO technical_plan_reference_docs (document_id, sort_order, file_name) VALUES (?, ?, ?)');
    [...new Set((Array.isArray(documentIds) ? documentIds : []).map((id) => String(id || '').trim()).filter(Boolean))]
      .forEach((documentId, index) => {
        let name = previousNames[documentId];
        try { name = knowledgeBaseStore?.getDocument(documentId)?.file_name || name; }
        catch { /* 文档被移除后仍显示选择时的文件名。 */ }
        insert.run(documentId, index, name || null);
      });
  }

  function taskFromRow(row) {
    if (!row) return undefined;
    return {
      task_id: row.task_id,
      type: row.type,
      status: normalizeStatus(row.status, ['running', 'pausing', 'stopping', 'stopped', 'paused', 'success', 'error'], 'running'),
      progress: Number(row.progress || 0),
      logs: safeJsonParse(row.logs_json, []),
      started_at: row.started_at,
      updated_at: row.updated_at,
      error: row.error || undefined,
      stats: safeJsonParse(row.stats_json, undefined),
      pause_requested: fromDbBool(row.pause_requested),
    };
  }

  function saveTask(type, task) {
    if (!task) {
      db.prepare('DELETE FROM technical_plan_tasks WHERE type = ?').run(type);
      return;
    }
    const timestamp = now();
    db.prepare(`
      INSERT INTO technical_plan_tasks (type, task_id, status, progress, logs_json, stats_json, error, pause_requested, started_at, updated_at)
      VALUES (@type, @task_id, @status, @progress, @logs_json, @stats_json, @error, @pause_requested, @started_at, @updated_at)
      ON CONFLICT(type) DO UPDATE SET
        task_id = excluded.task_id,
        status = excluded.status,
        progress = excluded.progress,
        logs_json = excluded.logs_json,
        stats_json = excluded.stats_json,
        error = excluded.error,
        pause_requested = excluded.pause_requested,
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
      pause_requested: toDbBool(task.pause_requested),
      started_at: task.started_at || timestamp,
      updated_at: task.updated_at || timestamp,
    });
  }

  function loadTasks() {
    const rows = db.prepare('SELECT * FROM technical_plan_tasks').all();
    const tasks = {};
    for (const row of rows) {
      const field = taskTypeFields[row.type];
      if (field) tasks[field] = taskFromRow(row);
    }
    return tasks;
  }

  function loadBidItems() {
    const rows = db.prepare('SELECT * FROM technical_plan_bid_items ORDER BY sort_order ASC, item_id ASC').all();
    return rows.reduce((acc, row) => {
      acc[row.item_id] = {
        id: row.item_id,
        label: row.label,
        status: normalizeStatus(row.status, ['idle', 'running', 'success', 'error'], 'idle'),
        content: row.content || '',
        error: row.error || undefined,
      };
      return acc;
    }, {});
  }

  // 仅保存统一显示顺序。关键项与完成进度按每次读取时的成册范围计算。
  const bidItemDefinitions = new Map(getBidAnalysisTasks('full').map(({id, label}, order) => [id, {label, order}]));

  function saveBidItems(tasks) {
    const entries = Object.entries(tasks || {});
    if (!entries.length) {
      db.prepare('DELETE FROM technical_plan_bid_items').run();
      return;
    }

    const upsert = db.prepare(`
      INSERT INTO technical_plan_bid_items (item_id, label, status, content, error, sort_order, updated_at)
      VALUES (@item_id, @label, @status, @content, @error, @sort_order, @updated_at)
      ON CONFLICT(item_id) DO UPDATE SET
        label = excluded.label,
        status = excluded.status,
        content = excluded.content,
        error = excluded.error,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at
    `);
    const timestamp = now();
    for (const [itemId, task] of entries) {
      upsert.run({
        item_id: itemId,
        label: task?.label || bidItemDefinitions.get(itemId)?.label || itemId,
        status: normalizeStatus(task?.status, ['idle', 'running', 'success', 'error'], 'idle'),
        content: String(task?.content || ''),
        error: task?.error ? String(task.error) : null,
        sort_order: bidItemDefinitions.get(itemId)?.order ?? 9999,
        updated_at: task?.updated_at || timestamp,
      });
    }
  }

  function upsertDerivedBidItem(itemId, content) {
    const label = bidItemDefinitions.get(itemId)?.label || itemId;
    const value = String(content || '');
    db.prepare(`
      INSERT INTO technical_plan_bid_items (item_id, label, status, content, error, sort_order, updated_at)
      VALUES (@item_id, @label, @status, @content, NULL, @sort_order, @updated_at)
      ON CONFLICT(item_id) DO UPDATE SET
        label = excluded.label,
        status = excluded.status,
        content = excluded.content,
        error = NULL,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at
    `).run({
      item_id: itemId,
      label,
      status: value.trim() ? 'success' : 'idle',
      content: value,
      sort_order: bidItemDefinitions.get(itemId)?.order ?? 9999,
      updated_at: now(),
    });
  }

  function calculateBidProgress(mode, bidTasks, scope) {
    const selectedTasks = getBidAnalysisTasks(mode, scope);
    if (!selectedTasks.length) return 0;
    const done = selectedTasks.filter((task) => ['success', 'error'].includes(bidTasks[task.id]?.status)).length;
    return Math.round((done / selectedTasks.length) * 100);
  }

  function loadOutlineData(meta) {
    const rows = db.prepare('SELECT * FROM technical_plan_outline_nodes ORDER BY parent_node_id ASC, sort_order ASC').all();
    if (!rows.length) return null;

    const map = new Map();
    for (const row of rows) {
      map.set(row.node_id, {
        id: row.node_id,
        ...(meta.workflow_kind === 'technical-plan' && { chapterKey: row.chapter_key }),
        title: row.title,
        description: row.description || '',
        ...(isNewExpansionChapter({ id: row.node_id }) ? { expansionLevel: row.level } : {}),
        ...(row.book_json && {book:safeJsonParse(row.book_json, undefined)}),
        section_purpose: normalizeSectionPurpose(row.section_purpose),
        source_requirement_id: row.source_requirement_id || undefined,
        source_requirement_title: row.source_requirement_title || undefined,
        knowledge_item_ids: safeJsonParse(row.knowledge_item_ids_json, undefined),
        content: row.content || '',
        children: [],
      });
    }

    const roots = [];
    for (const row of rows) {
      const item = map.get(row.node_id);
      if (!item) continue;
      if (row.parent_node_id && map.has(row.parent_node_id)) {
        map.get(row.parent_node_id).children.push(item);
      } else {
        roots.push(item);
      }
    }

    function cleanup(item) {
      if (!item.children.length) {
        delete item.children;
      } else {
        item.children.forEach(cleanup);
      }
      if (!item.knowledge_item_ids?.length) delete item.knowledge_item_ids;
      if (!item.content) delete item.content;
      return item;
    }

    return {
      outline: roots.map(cleanup),
      project_name: meta.outline_project_name || undefined,
      project_overview: meta.outline_project_overview || undefined,
    };
  }

  // 章节号只是展示顺序。结构变化时先按原标识保存历史，再一次性重建编号和外键。
  function replaceOutline(outlineData, manual = false) {
    saveTask('consistency-review', null);
    const old = db.prepare('SELECT node_id,chapter_key,book_json,section_purpose FROM technical_plan_outline_nodes').all();
    const oldKeys = new Map(old.map(row => [row.node_id, row.chapter_key]));
    const valid = new Map(old.map(row=>[row.chapter_key,row]));
    const scoped = manual && old.some(row=>row.book_json);
    const mapped = new Map();
    const roots = new Set();
    const visit = (items, root) => (items || []).map(({ chapterKey, ...item }) => {
      const keep = manual && chapterKey && valid.has(chapterKey);
      if (keep) {
        if (mapped.has(chapterKey)) throw Error('目录中存在重复章节，请刷新后重试。');
        mapped.set(chapterKey, item.id);
        if (root) roots.add(item.id);
      }
      if (manual) {
        // 按稳定章节标识恢复来源，标题编辑、换序及旧客户端都不能解除表单保护。
        const previous = valid.get(chapterKey);
        item.book = safeJsonParse(previous?.book_json, undefined);
        if (item.book) {
          item.section_purpose = previous.section_purpose;
          delete item.book.formSelection;
        } else if (scoped) {
          item.book = {mode:'manual',basis:'手动新增',originalTitle:item.title};
          item.section_purpose = 'general';
        }
      }
      return { ...item, chapterKey: keep ? chapterKey : undefined, children: visit(item.children, false) };
    });
    const outline = visit(outlineData?.outline, true);
    if (scoped && outline[0]?.book) {
      // 目录换序或删除原首章时，继续保留用户在整册确认时排除的表单。
      for (const row of old) {
        const selection = safeJsonParse(row.book_json, undefined)?.formSelection;
        if (!selection) continue;
        outline[0].book.formSelection = selection;
        break;
      }
    }
    const volume = safeJsonParse(ensureMetaRow().technical_volume_json, null);
    if (Array.isArray(volume?.nodeIds)) {
      const nodeIds = volume.nodeIds.map(id => mapped.get(oldKeys.get(id))).filter(id => roots.has(id));
      const review = volume.needsReview || nodeIds.length !== volume.nodeIds.length;
      updateMeta({ technical_volume_json: JSON.stringify({ ...volume, nodeIds, needsReview: review }) });
    }
    // 清空时触发最近五版归档。整份重新生成的目录没有旧章归属，仅通过项目快照恢复。
    if (manual) clearGlobalFactsAndContentState();
    const versions = manual ? db.prepare('SELECT * FROM technical_plan_chapter_versions').all() : [];
    db.prepare('DELETE FROM technical_plan_outline_nodes').run();
    saveOutlineData({ ...outlineData, outline });
    const insert = db.prepare('INSERT INTO technical_plan_chapter_versions(version_id,node_id,content,saved_at) VALUES (?,?,?,?)');
    for (const row of versions) {
      const id = mapped.get(oldKeys.get(row.node_id));
      if (id) insert.run(row.version_id, id, row.content, row.saved_at);
    }
  }

  function saveOutlineData(outlineData) {
    if (!outlineData?.outline?.length) {
      db.prepare('DELETE FROM technical_plan_outline_nodes').run();
      updateMeta({ outline_project_name: null, outline_project_overview: null });
      return;
    }

    const rows = flattenOutlineItems(outlineData.outline);
    const nextIds = new Set(rows.map((row) => row.node_id));
    const upsert = db.prepare(`
      INSERT INTO technical_plan_outline_nodes (
        node_id, chapter_key, parent_node_id, sort_order, level, title, description, section_purpose, book_json, source_requirement_id,
        source_requirement_title, knowledge_item_ids_json, content, created_at, updated_at
      ) VALUES (
        @node_id, @chapter_key, @parent_node_id, @sort_order, @level, @title, @description, @section_purpose, @book_json, @source_requirement_id,
        @source_requirement_title, @knowledge_item_ids_json, @content, @created_at, @updated_at
      ) ON CONFLICT(node_id) DO UPDATE SET
        parent_node_id = excluded.parent_node_id,
        sort_order = excluded.sort_order,
        level = excluded.level,
        title = excluded.title,
        description = excluded.description,
        section_purpose = excluded.section_purpose,
        book_json = excluded.book_json,
        source_requirement_id = excluded.source_requirement_id,
        source_requirement_title = excluded.source_requirement_title,
        knowledge_item_ids_json = excluded.knowledge_item_ids_json,
        content = excluded.content,
        updated_at = excluded.updated_at
    `);
    const timestamp = now();
    for (const row of rows) {
      upsert.run({ ...row, created_at: timestamp, updated_at: timestamp });
    }

    const existingIds = db.prepare('SELECT node_id FROM technical_plan_outline_nodes').all().map((row) => row.node_id);
    const deleteNode = db.prepare('DELETE FROM technical_plan_outline_nodes WHERE node_id = ?');
    for (const nodeId of existingIds) {
      if (!nextIds.has(nodeId)) deleteNode.run(nodeId);
    }

    updateMeta({
      outline_project_name: outlineData.project_name || null,
      outline_project_overview: outlineData.project_overview || null,
    });
  }

  function loadContentSections(outlineData) {
    const rows = db.prepare(`
      SELECT s.node_id, s.status, s.error, s.updated_at, s.knowledge_refs_json, n.title, n.content
      FROM technical_plan_content_sections s
      JOIN technical_plan_outline_nodes n ON n.node_id = s.node_id
    `).all();
    const sections = rows.reduce((acc, row) => {
      acc[row.node_id] = {
        id: row.node_id,
        title: row.title || '未命名章节',
        status: normalizeStatus(row.status, ['idle', 'running', 'success', 'error'], 'idle'),
        content: row.content || '',
        ...(row.knowledge_refs_json && { knowledgeRefs: safeJsonParse(row.knowledge_refs_json, []) }),
        error: row.error || undefined,
        updated_at: row.updated_at || undefined,
      };
      return acc;
    }, {});

    for (const item of contentChapters(outlineData?.outline || [])) {
      if (!sections[item.id] && item.content?.trim()) {
        sections[item.id] = {
          id: item.id,
          title: item.title || '未命名章节',
          status: 'success',
          content: item.content,
        };
      }
    }

    return sections;
  }

  function saveContentSections(sections) {
    const entries = Object.entries(sections || {});
    if (!entries.length) {
      db.prepare('DELETE FROM technical_plan_content_sections').run();
      return;
    }

    const nextIds = new Set(entries.map(([nodeId]) => nodeId));
    const upsert = db.prepare(`
      INSERT INTO technical_plan_content_sections (node_id, status, error, updated_at, knowledge_refs_json)
      VALUES (@node_id, @status, @error, @updated_at, @knowledge_refs_json)
      ON CONFLICT(node_id) DO UPDATE SET
        knowledge_refs_json = excluded.knowledge_refs_json,
        status = excluded.status,
        error = excluded.error,
        updated_at = excluded.updated_at
    `);
    const updateContent = db.prepare('UPDATE technical_plan_outline_nodes SET content = @content, updated_at = @updated_at WHERE node_id = @node_id');
    const timestamp = now();
    for (const [nodeId, section] of entries) {
      upsert.run({
        node_id: nodeId,
        status: normalizeStatus(section?.status, ['idle', 'running', 'success', 'error'], 'idle'),
        knowledge_refs_json: jsonOrNull(section?.knowledgeRefs),
        error: section?.error ? String(section.error) : null,
        updated_at: section?.updated_at || timestamp,
      });
      if (hasOwn(section, 'content')) {
        updateContent.run({ node_id: nodeId, content: String(section.content || ''), updated_at: timestamp });
      }
    }

    const deleteSection = db.prepare('DELETE FROM technical_plan_content_sections WHERE node_id = ?');
    for (const row of db.prepare('SELECT node_id FROM technical_plan_content_sections').all()) {
      if (!nextIds.has(row.node_id)) deleteSection.run(row.node_id);
    }
  }

  function loadContentPlans() {
    return db.prepare('SELECT * FROM technical_plan_content_plans').all().reduce((acc, row) => {
      const plan = safeJsonParse(row.plan_json, null);
      if (plan) {
        acc[row.node_id] = {
          plan,
          illustration_type: row.illustration_type || 'none',
          updated_at: row.updated_at || undefined,
        };
      }
      return acc;
    }, {});
  }

  function normalizeGlobalFactGroups(groups) {
    const seen = new Set();
    return (Array.isArray(groups) ? groups : []).map((group, index) => {
      const title = String(group?.title || '').trim();
      const content = String(group?.content || '').trim();
      if (!title || !content) return null;
      let id = normalizeGlobalFactId(group?.id || group?.group_id || title, index);
      let suffix = 2;
      while (seen.has(id)) {
        id = `${id}_${suffix}`;
        suffix += 1;
      }
      seen.add(id);
      return {
        id,
        title,
        content,
        updated_at: group?.updated_at || group?.updatedAt || now(),
      };
    }).filter(Boolean);
  }

  function loadGlobalFacts() {
    return db.prepare('SELECT * FROM technical_plan_global_fact_groups ORDER BY sort_order ASC, group_id ASC').all().map((row) => ({
      id: row.group_id,
      title: row.title,
      content: row.content || '',
      updated_at: row.updated_at || undefined,
    }));
  }

  function replaceGlobalFacts(groups) {
    const normalized = normalizeGlobalFactGroups(groups);
    db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
    if (!normalized.length) return;

    const insert = db.prepare(`
      INSERT INTO technical_plan_global_fact_groups (group_id, title, content, sort_order, created_at, updated_at)
      VALUES (@group_id, @title, @content, @sort_order, @created_at, @updated_at)
    `);
    const timestamp = now();
    normalized.forEach((group, index) => insert.run({
      group_id: group.id,
      title: group.title,
      content: group.content,
      sort_order: index,
      created_at: timestamp,
      updated_at: group.updated_at || timestamp,
    }));
  }

  function saveContentPlans(plans) {
    const entries = Object.entries(plans || {});
    if (!entries.length) {
      db.prepare('DELETE FROM technical_plan_content_plans').run();
      return;
    }

    const nextIds = new Set(entries.map(([nodeId]) => nodeId));
    const upsert = db.prepare(`
      INSERT INTO technical_plan_content_plans (node_id, plan_json, illustration_type, updated_at)
      VALUES (@node_id, @plan_json, @illustration_type, @updated_at)
      ON CONFLICT(node_id) DO UPDATE SET
        plan_json = excluded.plan_json,
        illustration_type = excluded.illustration_type,
        updated_at = excluded.updated_at
    `);
    const timestamp = now();
    for (const [nodeId, value] of entries) {
      if (!value?.plan) continue;
      upsert.run({
        node_id: nodeId,
        plan_json: JSON.stringify(value.plan),
        illustration_type: value.illustration_type || 'none',
        updated_at: value.updated_at || timestamp,
      });
    }

    const deletePlan = db.prepare('DELETE FROM technical_plan_content_plans WHERE node_id = ?');
    for (const row of db.prepare('SELECT node_id FROM technical_plan_content_plans').all()) {
      if (!nextIds.has(row.node_id)) deletePlan.run(row.node_id);
    }
  }

  function clearDownstreamFromTender({ preserveBidSections = false } = {}) {
    clearRevisions();
    db.prepare('DELETE FROM technical_plan_schedules').run();
    if (ensureMetaRow().workflow_kind === 'existing-plan-expansion') {
      db.prepare("DELETE FROM technical_plan_tasks WHERE type IN ('bid-analysis', 'global-facts-generation')").run();
      db.prepare('DELETE FROM technical_plan_bid_items').run();
      db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
      updateMeta({
        step: 'document-analysis', bid_analysis_mode: 'key', selected_bid_section_id: null,
        bid_sections_json: preserveBidSections ? undefined : null,
      });
      return;
    }
    safeRemoveSync(path.join(path.dirname(getPreparedBusinessWordPath(app)), 'business-session.zip'), { message: '无法清理商务工作草稿，请重试' });
    safeRemoveSync(getPreparedBusinessWordPath(app), { message: '无法清理旧商务部分，请关闭相关文档后重试' });
    db.prepare('DELETE FROM technical_plan_tasks').run();
    db.prepare('DELETE FROM technical_plan_bid_items').run();
    db.prepare('DELETE FROM technical_plan_reference_docs').run();
    db.prepare('DELETE FROM technical_plan_outline_nodes').run();
    db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
    db.prepare('DELETE FROM technical_plan_content_sections').run();
    db.prepare('DELETE FROM technical_plan_content_plans').run();
    updateMeta({
      step: 'document-analysis',
      bid_analysis_mode: 'key',
      outline_mode: 'aligned',
      outline_project_name: null,
      outline_project_overview: null,
      content_generation_options_json: null,
      generation_settings_snapshot_json: null,
      content_generation_runtime_json: null,
      technical_volume_json: null,
      selected_bid_section_id: null,
      bid_sections_json: preserveBidSections ? undefined : null,
      response_draft_json: null,
      blind_policy_json: null,
      word_recheck_json: null,
    });
  }

  function clearRevisions() {
    assertRevisionIdle();
    db.prepare('DELETE FROM technical_plan_revisions').run();
    saveTask('content-revision', null);
  }

  function assertRevisionIdle() {
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE type='industry-schedule' AND status IN ('running','pausing','stopping')").get()) {
      throw Error('请先结束专项附表生成，再更换资料或重置正文。');
    }
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE type='consistency-review' AND status IN ('running','stopping')").get()) {
      throw Error('请先结束一致性复核，再更换资料或重置正文。');
    }
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE type='content-revision' AND status IN ('running','pausing','stopping')").get()) {
      throw Error('请先结束全文调整任务，再更换资料或重置正文。');
    }
  }

  function clearWorkflowSpecificState(workflowKind) {
    clearRevisions();
    db.prepare('DELETE FROM technical_plan_schedules').run();
    saveTask('industry-schedule', null);
    db.prepare("DELETE FROM technical_plan_tasks WHERE type IN ('outline-generation', 'global-facts-generation', 'content-generation', 'consistency-review')").run();
    db.prepare('DELETE FROM technical_plan_reference_docs').run();
    db.prepare('DELETE FROM technical_plan_outline_nodes').run();
    db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
    db.prepare('DELETE FROM technical_plan_content_sections').run();
    db.prepare('DELETE FROM technical_plan_content_plans').run();
    updateMeta({
      workflow_kind: normalizeWorkflowKind(workflowKind),
      word_recheck_json: null,
      step: 'document-analysis',
      outline_mode: 'aligned',
      outline_project_name: null,
      outline_project_overview: null,
      content_generation_options_json: null,
      generation_settings_snapshot_json: null,
      content_generation_runtime_json: null,
    });
  }

  function clearContentGenerationState(keepText = false) {
    clearRevisions();
    if (!keepText) saveTask('consistency-review', null);
    if (!keepText) db.prepare("UPDATE technical_plan_outline_nodes SET content = '', updated_at = ?").run(now());
    db.prepare('DELETE FROM technical_plan_content_sections').run();
    db.prepare('DELETE FROM technical_plan_content_plans').run();
    db.prepare("DELETE FROM technical_plan_tasks WHERE type = 'content-generation'").run();
    updateMeta({ content_generation_runtime_json: null });
  }

  function clearGlobalFactsAndContentState() {
    db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
    db.prepare("DELETE FROM technical_plan_tasks WHERE type = 'global-facts-generation'").run();
    clearContentGenerationState();
  }

  function applyPartial(partial) {
    const meta = ensureMetaRow();
    const metaUpdates = {};

    if (hasOwn(partial, 'workflowKind')) metaUpdates.workflow_kind = normalizeWorkflowKind(partial.workflowKind);
    if (hasOwn(partial, 'step') && isValidStep(partial.step)) metaUpdates.step = partial.step;
    if (hasOwn(partial, 'bidAnalysisMode') && isValidBidMode(partial.bidAnalysisMode)) metaUpdates.bid_analysis_mode = partial.bidAnalysisMode;
    if (hasOwn(partial, 'outlineMode') && isValidOutlineMode(partial.outlineMode)) metaUpdates.outline_mode = partial.outlineMode;
    if (hasOwn(partial, 'contentGenerationOptions')) metaUpdates.content_generation_options_json = jsonOrNull(partial.contentGenerationOptions);
    if (hasOwn(partial, 'bidSections')) metaUpdates.bid_sections_json = jsonOrNull(normalizeBidSections(partial.bidSections, readTenderMarkdown()));
    if (hasOwn(partial, 'generationSettingsSnapshot')) metaUpdates.generation_settings_snapshot_json = jsonOrNull(partial.generationSettingsSnapshot);
    if (hasOwn(partial, 'contentGenerationRuntime')) metaUpdates.content_generation_runtime_json = jsonOrNull(partial.contentGenerationRuntime);
    if (hasOwn(partial, 'technicalVolume')) metaUpdates.technical_volume_json = jsonOrNull(partial.technicalVolume);

    if (Object.keys(metaUpdates).length) updateMeta(metaUpdates);

    if (hasOwn(partial, 'referenceKnowledgeDocumentIds')) replaceReferenceDocumentIds(partial.referenceKnowledgeDocumentIds);
    if (hasOwn(partial, 'bidAnalysisTasks')) saveBidItems(partial.bidAnalysisTasks);
    if (hasOwn(partial, 'projectOverview')) upsertDerivedBidItem('projectOverview', partial.projectOverview);
    if (hasOwn(partial, 'techRequirements')) upsertDerivedBidItem('techRequirements', partial.techRequirements);
    if (hasOwn(partial, 'globalFacts')) {
      replaceGlobalFacts(partial.globalFacts);
      if (meta.workflow_kind !== 'existing-plan-expansion') clearContentGenerationState(
        !!requirements.active() || !!safeJsonParse(meta.generation_settings_snapshot_json, {})?.preserveReviewedText);
    }

    for (const [field, type] of Object.entries(taskFieldTypes)) {
      if (hasOwn(partial, field)) saveTask(type, partial[field]);
    }

    if (hasOwn(partial, 'outlineData')) {
      if (partial.outlineData === null) {
        saveTask('consistency-review', null);
        saveOutlineData(null);
        updateMeta({ technical_volume_json: null });
      } else if (meta.workflow_kind === 'technical-plan' && hasOwn(partial, 'globalFacts')) {
        replaceOutline(partial.outlineData);
      } else {
        saveOutlineData(partial.outlineData);
      }
    }

    if (hasOwn(partial, 'contentGenerationSections')) saveContentSections(partial.contentGenerationSections);
    if (hasOwn(partial, 'contentGenerationPlans')) saveContentPlans(partial.contentGenerationPlans);
  }

  function loadTechnicalPlan() {
    const meta = ensureMetaRow();
    const bidAnalysisMode = isValidBidMode(meta.bid_analysis_mode) ? meta.bid_analysis_mode : 'key';
    const bidAnalysisTasks = loadBidItems();
    const outlineData = loadOutlineData(meta);
    const contentGenerationRuntime = safeJsonParse(meta.content_generation_runtime_json, undefined);
    const records = contentGenerationRuntime?.review?.records;
    if (records) for (const item of outlineData?.outline || []) {
      if (item.content && records[item.id]?.summarySourceWords) item.summarySourceWords = records[item.id].summarySourceWords;
      if (item.content && records[item.id]?.summaryOnly) item.summaryOnly = true;
      if (item.content && records[item.id]?.sourceReplaced) item.sourceReplaced = true;
    }
    const tasks = loadTasks();
    const basis = meta.tender_markdown_path && requirements.active();
    const tenderFile = meta.tender_markdown_path ? {
      ...(basis && { writing: { id: basis.id, title: basis.title, lot: basis.lot, count: basis.entries.length, pending: requirements.hasPendingFiles() } }),
      fileCount: tenderFiles.count(),
      fileName: meta.tender_file_name || '技术方案招标文件',
      markdownPath: meta.tender_markdown_path,
      markdownChars: Number(meta.tender_markdown_chars || 0),
      contentHash: meta.tender_markdown_hash || '',
      parserLabel: meta.tender_parser_label || undefined,
      importedAt: meta.tender_imported_at || undefined,
      updatedAt: meta.updated_at,
    } : null;
    const originalPlanFile = meta.original_plan_markdown_path ? {
      fileName: meta.original_plan_file_name || '原方案',
      markdownPath: meta.original_plan_markdown_path,
      markdownChars: Number(meta.original_plan_markdown_chars || 0),
      contentHash: meta.original_plan_markdown_hash || '',
      sourcePath: meta.original_plan_source_path ? resolveWorkspacePath(meta.original_plan_source_path) : undefined,
      sourceExt: meta.original_plan_source_ext || undefined,
      parserLabel: meta.original_plan_parser_label || undefined,
      importedAt: meta.original_plan_imported_at || undefined,
      updatedAt: meta.updated_at,
    } : null;

    const contentGenerationOptions = safeJsonParse(meta.content_generation_options_json, undefined);
    const configuredVolume = safeJsonParse(meta.technical_volume_json, null);
    const availableRootIds = (outlineData?.outline || []).map((item) => item.id);
    const configuredIds = Array.isArray(configuredVolume?.nodeIds) ? configuredVolume.nodeIds : availableRootIds;
    const technicalVolume = {
      nodeIds: [...new Set(configuredIds.map(String))].filter((id) => availableRootIds.includes(id)),
      updatedAt: configuredVolume?.updatedAt,
      ...(configuredVolume?.needsReview && { needsReview: true }),
    };

    return {
      ...initialState,
      workflowKind: normalizeWorkflowKind(meta.workflow_kind),
      step: isValidStep(meta.step) ? meta.step : 'document-analysis',
      tenderFile,
      bidSections: tenderFile ? (() => {
        const markdown = readTenderMarkdown();
        const saved = normalizeBidSections(safeJsonParse(meta.bid_sections_json, []), markdown);
        return saved.length ? saved : detectBidSections(markdown);
      })() : [],
      bidSectionSource: meta.bid_sections_json ? 'evidence' : 'heading',
      selectedBidSectionId: meta.selected_bid_section_id || '',
      originalPlanFile,
      projectOverview: bidAnalysisTasks.projectOverview?.status === 'success' ? bidAnalysisTasks.projectOverview.content : '',
      techRequirements: bidAnalysisTasks.techRequirements?.status === 'success' ? bidAnalysisTasks.techRequirements.content : '',
      responseFileRequirements: bidAnalysisTasks.responseFileRequirements?.status === 'success' ? bidAnalysisTasks.responseFileRequirements.content : '',
      bidAnalysisMode,
      bidAnalysisTasks,
      bidAnalysisProgress: calculateBidProgress(bidAnalysisMode, bidAnalysisTasks,
        meta.workflow_kind === 'existing-plan-expansion' ? 'technical' : bidScope(contentGenerationOptions)),
      outlineMode: isValidOutlineMode(meta.outline_mode) ? meta.outline_mode : 'aligned',
      referenceKnowledgeDocumentIds: loadReferenceDocumentIds(),
      referenceKnowledgeNames: loadReferenceNames(),
      ...tasks,
      globalFacts: loadGlobalFacts(),
      contentGenerationOptions,
      generationSettingsSnapshot: safeJsonParse(meta.generation_settings_snapshot_json, undefined),
      contentGenerationRuntime,
      contentGenerationSections: loadContentSections(outlineData),
      contentGenerationPlans: loadContentPlans(),
      outlineData,
      technicalVolume,
    };
  }

  const updateTechnicalPlanTransaction = db.transaction((partial) => {
    applyPartial(partial || {});
  });

  function updateTechnicalPlan(partial) {
    updateTechnicalPlanTransaction(partial || {});
    return loadTechnicalPlan();
  }

  function updateStep(step, { returnState = true } = {}) {
    updateTechnicalPlanTransaction({ step });
    return returnState ? loadTechnicalPlan() : undefined;
  }

  function readPlanExpansionRecoveryTask() {
    const meta = ensureMetaRow();
    if (!meta.outline_project_overview?.startsWith(MARKER)) return undefined;
    const row = db.prepare("SELECT * FROM technical_plan_tasks WHERE type = 'content-generation' AND status IN ('running', 'pausing', 'stopping')").get();
    return row ? taskFromRow(row) : undefined;
  }

  function readPlanExpansionPreview(options) {
    const started = performance.now();
    const meta = ensureMetaRow();
    const result = require('./planExpansionPreview.cjs').readPlanExpansionPreview({
      originalPlanFile: { sourcePath: meta.original_plan_source_path ? resolveWorkspacePath(meta.original_plan_source_path) : undefined },
      outlineData: { project_overview: meta.outline_project_overview },
    }, options?.sectionId);
    if (process.env.YIBIAO_PROFILE_EXPANSION === '1') {
      console.debug('[方案扩写] %s：%d 章，%d ms', options?.sectionId ? '章节预览' : '读取目录', result.sections.length, Math.round(performance.now() - started));
    }
    return result;
  }

  function switchWorkflowKind(workflowKind) {
    const nextWorkflowKind = normalizeWorkflowKind(workflowKind);
    const meta = ensureMetaRow();
    if (normalizeWorkflowKind(meta.workflow_kind) === nextWorkflowKind) {
      return loadTechnicalPlan();
    }

    const originalPlanFilePath = meta.original_plan_markdown_path
      ? resolveMarkdownPath(meta.original_plan_markdown_path)
      : originalPlanMarkdownPath;
    const transaction = db.transaction(() => {
      clearWorkflowSpecificState(nextWorkflowKind);
      if (nextWorkflowKind === 'technical-plan') {
        updateMeta({
          original_plan_file_name: null,
          original_plan_markdown_path: null,
          original_plan_markdown_hash: null,
          original_plan_markdown_chars: 0,
          original_plan_source_path: null,
          original_plan_source_ext: null,
          original_plan_parser_label: null,
          original_plan_imported_at: null,
        });
      }
    });
    transaction();
    if (nextWorkflowKind === 'technical-plan') {
      if (fs.existsSync(originalPlanFilePath)) {
        fs.rmSync(originalPlanFilePath, { force: true });
      }
      if (fs.existsSync(originalPlanSourceDir)) {
        fs.rmSync(originalPlanSourceDir, { recursive: true, force: true });
      }
    }
    return loadTechnicalPlan();
  }

  function saveOutlineConfig({ outlineMode, referenceKnowledgeDocumentIds } = {}) {
    const current = loadTechnicalPlan();
    assertOutlineEditable(current);
    const nextIds = Array.isArray(referenceKnowledgeDocumentIds) ? [...referenceKnowledgeDocumentIds].sort() : [];
    const currentIds = Array.isArray(current.referenceKnowledgeDocumentIds) ? [...current.referenceKnowledgeDocumentIds].sort() : [];
    const changed = outlineMode !== current.outlineMode || JSON.stringify(nextIds) !== JSON.stringify(currentIds);
    if (changed && current.outlineData && current.workflowKind !== 'existing-plan-expansion') snapshots.automatic('调整目录配置前');
    const transaction = db.transaction(() => {
      applyPartial({ outlineMode, referenceKnowledgeDocumentIds });
      // 旧版已完成任务可能带有整份知识库条目。重新保存参考资料时清掉旧缓存，保留草稿和历史。
      const runtime = current.contentGenerationRuntime;
      if (current.workflowKind === 'existing-plan-expansion' && runtime?.context &&
          ['success','stopped'].includes(current.contentGenerationTask?.status)) {
        applyPartial({ contentGenerationRuntime: { ...runtime, context: undefined } });
      }
      if (changed && current.outlineData && current.workflowKind !== 'existing-plan-expansion') {
        db.prepare('DELETE FROM technical_plan_outline_nodes').run();
        db.prepare("DELETE FROM technical_plan_tasks WHERE type = 'outline-generation'").run();
        updateMeta({ outline_project_name: null, outline_project_overview: null, technical_volume_json: null });
        clearGlobalFactsAndContentState();
      }
    });
    transaction();
    return loadTechnicalPlan();
  }

  // 每个项目只保留最近一次成功删除的凭据。磁盘快照仍由项目快照功能统一管理。
  let outlineUndo = null;
  function undoOutlineDeletion(token) {
    db.transaction(() => {
      assertOutlineEditable(loadTechnicalPlan());
      if (!token || token !== outlineUndo?.token) throw Error('本次撤销已失效，请在项目快照中核对。');
      snapshots.undoOutline(outlineUndo.snapshotId, outlineUndo.version);
    })();
    outlineUndo = null;
    return loadTechnicalPlan();
  }

  function saveOutline(outlineData, removedKey) {
    let undo = null;
    const transaction = db.transaction(() => {
      const current = loadTechnicalPlan();
      assertOutlineEditable(current);
      if (removedKey) {
        const previous = contentChapters(current.outlineData?.outline);
        const deleted = previous.find(item => item.chapterKey === removedKey);
        const remaining = contentChapters(outlineData?.outline);
        const removed = new Set(contentChapters(deleted ? [deleted] : []));
        const expected = previous.filter(item => !removed.has(item));
        if (!deleted || remaining.length !== expected.length || remaining.some((item, i) => item.chapterKey !== expected[i].chapterKey)) {
          throw Error('目录已变化，请重新打开目录后再删除。');
        }
      }
      const snapshotId = current.outlineData && snapshots.automatic(removedKey ? '删除目录前' : '修改目录前');
      const options = current.contentGenerationOptions || {};
      replaceOutline(clearOutlineDataContent(outlineData), true);
      updateMeta({ generation_settings_snapshot_json: JSON.stringify({
        bidGenerationScope: options.bidGenerationScope || 'technical',
        minimumWords: Math.max(0, Math.round(Number(options.minimumWords) || 0)),
        maximumWords: Math.max(0, Math.round(Number(options.maximumWords) || 0)),
        sectionWords: Math.max(0, Math.round(Number(options.sectionWords) || 0)),
      }) });
      if (removedKey && snapshotId) undo = { snapshotId, token: crypto.randomUUID(), version: snapshots.outlineVersion() };
    });
    transaction();
    outlineUndo = undo;
    const saved = loadTechnicalPlan();
    return undo ? { ...saved, undoDeletionToken: undo.token } : saved;
  }

  function saveTechnicalVolume(value = {}) {
    const current = loadTechnicalPlan();
    const availableIds = new Set((current.outlineData?.outline || []).map((item) => item.id));
    const nodeIds = [...new Set((Array.isArray(value.nodeIds) ? value.nodeIds : []).map(String))].filter((id) => availableIds.has(id));
    return updateTechnicalPlan({ technicalVolume: { nodeIds, updatedAt: now() } });
  }

  function saveGlobalFacts(globalFacts) {
    const current = loadTechnicalPlan();
    const contentStatus = current.contentGenerationTask?.status;
    if (['running', 'pausing', 'stopping'].includes(contentStatus)) {
      throw new Error('正文正在生成，请先暂停任务，再修改全局事实。修改后需重新编排并生成正文。');
    }
    assertRevisionIdle();
    if (current.workflowKind !== 'existing-plan-expansion' && current.outlineData) snapshots.automatic('修改全局事实前');
    const transaction = db.transaction(() => {
      replaceGlobalFacts(globalFacts);
      if (current.workflowKind !== 'existing-plan-expansion') clearContentGenerationState(
        !!current.tenderFile?.writing || !!current.generationSettingsSnapshot?.preserveReviewedText);
      const timestamp = now();
      saveTask('global-facts-generation', {
        task_id: `manual-global-facts-${Date.now()}`,
        type: 'global-facts-generation',
        status: 'success',
        progress: 100,
        logs: ['全局事实已保存。'],
        started_at: timestamp,
        updated_at: timestamp,
      });
    });
    transaction();
    return loadTechnicalPlan();
  }

  function saveContentGenerationOptions(contentGenerationOptions) {
    const minimumWords = Math.max(0, Math.round(Number(contentGenerationOptions?.minimumWords) || 0));
    const maximumWords = Math.max(0, Math.round(Number(contentGenerationOptions?.maximumWords) || 0));
    const sectionWords = Math.max(0, Math.round(Number(contentGenerationOptions?.sectionWords) || 0));
    if (maximumWords > 0 && minimumWords > maximumWords) {
      throw new Error('全文参考上限不能低于最低字数');
    }
    const current = loadTechnicalPlan();
    contentGenerationOptions = require('./bidScopeWorkflow.cjs').snapshotBidderMaterials(
      contentGenerationOptions, current.contentGenerationOptions, credentialLibraryService,
    );
    if (contentGenerationOptions?.chapterModelIds !== undefined) {
      contentGenerationOptions = { ...contentGenerationOptions };
      delete contentGenerationOptions.chapterModelIds;
    }
    const contentSettings = (options) => {
      // 执行并发、字数和配图偏好只影响后续任务，绝不能抹掉已审核的正文。
      return { scope: options?.bidGenerationScope || 'technical', bidder:options?.bidderCompanyId || '', policy:options?.missingFactPolicy || 'infer' };
    };
    const contentSettingsChanged = Boolean(current.contentGenerationOptions)
      && JSON.stringify(contentSettings(current.contentGenerationOptions)) !== JSON.stringify(contentSettings(contentGenerationOptions));
    const scopeChanged = (current.contentGenerationOptions?.bidGenerationScope || 'technical') !== (contentGenerationOptions?.bidGenerationScope || 'technical');
    if (scopeChanged && Object.values(loadTasks()).some((task) => ['running', 'pausing', 'paused', 'stopping'].includes(task?.status))) throw new Error('请先结束当前后台任务，再切换生成范围');
    const bidderChanged = (current.contentGenerationOptions?.bidderCompanyId || '') !== (contentGenerationOptions?.bidderCompanyId || '')
      || JSON.stringify(current.contentGenerationOptions?.bidderMaterials || []) !== JSON.stringify(contentGenerationOptions?.bidderMaterials || []);
    if (bidderChanged && Object.values(loadTasks()).some((task) => ['running', 'pausing', 'paused', 'stopping'].includes(task?.status))) {
      throw new Error('请先结束当前后台任务，再更换投标企业或资信资料');
    }
    const policyChanged = (current.contentGenerationOptions?.missingFactPolicy || 'infer') !== (contentGenerationOptions?.missingFactPolicy || 'infer');
    const factsPolicyStale = Boolean(current.globalFactsTask?.stats?.globalFactsPolicy
      && current.globalFactsTask.stats.globalFactsPolicy !== (contentGenerationOptions?.missingFactPolicy || 'infer'));
    if (contentSettingsChanged && ['running', 'pausing', 'stopping'].includes(current.contentGenerationTask?.status)) {
      throw new Error('正文正在生成，请先暂停任务，再修改生成设置。修改后需重新编排并生成正文。');
    }
    const transaction = db.transaction(() => {
      if (scopeChanged || bidderChanged || policyChanged) snapshots.automatic('更改生成依据前');
      if (contentSettingsChanged || policyChanged || (factsPolicyStale && current.contentGenerationTask?.status === 'paused')) clearContentGenerationState();
      if (bidderChanged && !scopeChanged) clearGlobalFactsAndContentState();
      if (scopeChanged) {
        saveOutlineData(null); clearGlobalFactsAndContentState();
        db.prepare("DELETE FROM technical_plan_bid_items WHERE item_id = 'responseFileRequirements'").run();
        db.prepare("DELETE FROM technical_plan_tasks WHERE type = 'outline-generation'").run();
        updateMeta({ generation_settings_snapshot_json: null, technical_volume_json: null, blind_policy_json:null, word_recheck_json:null });
      }
      applyPartial({
        contentGenerationOptions,
        ...(!scopeChanged && current.outlineData?.outline?.length ? { generationSettingsSnapshot: {
          minimumWords, maximumWords, sectionWords, bidGenerationScope: contentGenerationOptions?.bidGenerationScope || 'technical',
          ...(current.generationSettingsSnapshot?.originalMaterials && { originalMaterials: current.generationSettingsSnapshot.originalMaterials }),
          ...(current.generationSettingsSnapshot?.preserveReviewedText && { preserveReviewedText:true }),
        } } : {}),
      });
    });
    transaction();
    return loadTechnicalPlan();
  }

  function invalidatePreparedBusiness() {
    safeRemoveSync(getPreparedBusinessWordPath(app), { message: '无法更新商务部分，请关闭相关文档后重试' });
  }

  function saveBusinessDraft({ content, expectedContent }) {
    if (typeof content !== 'string' || !content.trim() || content.length > 300000 || typeof expectedContent !== 'string') {
      throw new Error('商务卷草稿为空或过长');
    }
    return db.transaction(() => {
    const result = db.prepare(`
      UPDATE technical_plan_bid_items SET content = ?, status = 'success', error = NULL, updated_at = ?
      WHERE item_id = 'businessVolumeDraft' AND status IN ('success', 'error') AND content = ?
    `).run(content, now(), expectedContent);
    if (!result.changes) throw new Error('商务卷草稿已变化，请重新打开生成设置后复核');
    invalidatePreparedBusiness();
    return loadBidItems().businessVolumeDraft;
    })();
  }

  function saveChapterContent({ nodeId, content, fillEmptyChapters, expectedContent, expectedChapterKey, discardFigureFailure, leaveOverviewBlank }) {
    const transaction = db.transaction(() => {
      const timestamp = now();
      const batch = fillEmptyChapters !== undefined;
      if (batch && (!Array.isArray(fillEmptyChapters) || !fillEmptyChapters.length)) {
        throw new Error('请选择需要回填的小节');
      }
      const readNode = db.prepare(`SELECT n.title,n.content,n.chapter_key,n.book_json,s.error FROM technical_plan_outline_nodes n
        LEFT JOIN technical_plan_content_sections s ON s.node_id=n.node_id WHERE n.node_id = ?`);
      const hasChildren = db.prepare('SELECT 1 FROM technical_plan_outline_nodes WHERE parent_node_id = ? LIMIT 1');
      const settings = safeJsonParse(ensureMetaRow().content_generation_options_json, {}) || {};
      const updates = batch ? fillEmptyChapters : [{ nodeId, content }];
      for (const { nodeId, content } of updates) {
        const node = readNode.get(nodeId);
        if (!node) throw new Error('当前目录中未找到该章节');
        if (!batch && expectedChapterKey && node.chapter_key !== expectedChapterKey) throw Error('章节已变更，请刷新后重试。');
        if (!batch && expectedContent !== undefined && (node.content || '') !== expectedContent) throw new Error('正文已变化，请重新打开后操作。');
        const key = node.chapter_key || nodeId;
        const rule = settings.overviewOverrides?.[key];
        const nextContent = String(content || '');
        if (batch && (node.content?.trim() || (node.book_json && safeJsonParse(node.book_json)?.mode !== 'write') || hasChildren.get(nodeId) || !nextContent.trim()
            || (rule?.skip && isOverviewTitle(node.title)))) {
          throw new Error('目录或正文已变化，请重新预览批量回填');
        }
        if (leaveOverviewBlank) {
          if (batch || content !== '' || expectedContent === undefined || (!hasChildren.get(nodeId) && !isOverviewTitle(node.title))) {
            throw Error('仅概述与上级目录可设为空，请刷新目录后重试。');
          }
          // 设置、正文与旧编排在同一事务中更新，版本冲突或写入失败时全部回滚。
          settings.overviewOverrides = { ...settings.overviewOverrides, [key]:{ ...rule, skip:true } };
          delete settings.chapterModelIds;
          updateMeta({ content_generation_options_json:jsonOrNull(settings) });
          db.prepare('DELETE FROM technical_plan_content_plans WHERE node_id = ?').run(nodeId);
        } else if (!batch && rule?.skip && nextContent.trim()) {
          // 手动补入正文或恢复历史版本后，保留本节的字数与图表偏好。
          delete rule.skip;
          if (!Object.keys(rule).length) delete settings.overviewOverrides[key];
          updateMeta({ content_generation_options_json:jsonOrNull(settings) });
        }
        db.prepare('UPDATE technical_plan_outline_nodes SET content = ?, updated_at = ? WHERE node_id = ?').run(nextContent, timestamp, nodeId);
        const images = value => (value || '').match(/!\[[^\]]*\]\([^)]+\)|<img\b[^>]*>|`{3}\s*mermaid/g)?.join('\n') || '';
        const keepFailure = !discardFigureFailure && nextContent.trim() && /^(AI 配图|Mermaid 配图|技术图谱|SVG 配图|Visio 配图|HTML 配图|配图校验)失败|^图片无法导出/.test(node.error)
          && images(nextContent) === images(node.content);
        db.prepare(`
          INSERT INTO technical_plan_content_sections (node_id, status, error, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(node_id) DO UPDATE SET status = excluded.status, error = excluded.error, updated_at = excluded.updated_at,
            knowledge_refs_json = CASE WHEN excluded.status = 'idle' THEN NULL ELSE knowledge_refs_json END
        `).run(nodeId, keepFailure ? 'error' : nextContent.trim() ? 'success' : 'idle', keepFailure ? node.error : null, timestamp);
      }
    });
    transaction();
    return loadTechnicalPlan();
  }

  function readRevision() {
    const row = db.prepare('SELECT draft, undo FROM technical_plan_revisions WHERE id = 1').get();
    return { draft: safeJsonParse(row?.draft, null), undo: safeJsonParse(row?.undo, null) };
  }

  function saveRevisionDraft(draft) {
    db.prepare('INSERT INTO technical_plan_revisions (id, draft) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET draft = excluded.draft')
      .run(jsonOrNull(draft));
  }

  function commitRevision({ id, source, rows, reverting, fingerprint }) {
    db.transaction(() => {
      const { draft, undo } = readRevision();
      if ((reverting ? undo : draft)?.id !== id || !rows.length || fingerprint(loadTechnicalPlan()) !== source) {
        throw Error('预览已过期，请重新打开全文调整。');
      }
      if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE status IN ('running','pausing','stopping') OR (type='content-generation' AND status='paused')").get()) {
        throw Error('请先结束正在进行的方案任务。');
      }
      snapshots.automatic(reverting ? '撤销全文调整前' : '全文调整应用前');
      const read = db.prepare('SELECT content FROM technical_plan_outline_nodes WHERE node_id=? AND chapter_key=?');
      const write = db.prepare('UPDATE technical_plan_outline_nodes SET content=?, updated_at=? WHERE node_id=? AND chapter_key=?');
      const previous = [];
      const timestamp = now();
      for (const { id: nodeId, content, chapterKey } of rows) {
        const node = read.get(nodeId, chapterKey);
        if (!node || !content?.trim()) throw Error('章节已变化，请重新预览。');
        previous.push({ id: nodeId, chapterKey, content: node.content });
        // 原位更新触发版本记录，保留生成进度、失败提示、参考资料和配图。
        write.run(content, timestamp, nodeId, chapterKey);
      }
      const next = reverting ? null : { id: crypto.randomUUID(), source: fingerprint(loadTechnicalPlan()), rows: previous };
      db.prepare('UPDATE technical_plan_revisions SET draft=NULL, undo=? WHERE id=1').run(jsonOrNull(next));
      saveTask('content-revision', null);
      updateMeta({ step: 'content-edit' });
    }).immediate();
  }

  function getTenderSource() {
    const meta = ensureMetaRow();
    const hash = meta.tender_markdown_hash;
    if (path.extname(meta.tender_file_name || '').toLowerCase() !== '.docx') return null;
    if (!/^[a-f0-9]+$/i.test(hash || '')) return null;
    const source = path.join(path.dirname(tenderMarkdownPath), 'tender-source', `${hash}.docx`);
    return fs.existsSync(source) ? source : null;
  }

  function assertTenderEditable() {
    assertRevisionIdle();
    if (ensureMetaRow().workflow_kind === 'existing-plan-expansion') assertOriginalPlanEditable();
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE status IN ('running','pausing','stopping') LIMIT 1").get()) {
      throw new Error('项目任务尚未结束，请先结束任务再更换招标文件。');
    }
  }

  async function importTenderDocument() {
    assertTenderEditable();
    if (!fileService?.importDocument) throw new Error('文件导入服务尚未初始化');
    const before = ensureMetaRow();
    const result = await fileService.importDocument();
    if (!result?.success || !String(result.file_content || '').trim()) {
      return {
        success: false,
        message: result?.success ? '文件内容为空，已保留原有资料' : result?.message || '未导入文件',
        state: loadTechnicalPlan(),
        markdown: '',
      };
    }
    if (ensureMetaRow().updated_at !== before.updated_at) {
      throw new Error('文件解析期间项目已发生变化，已取消替换，请重新选择。');
    }
    return importTenderMarkdown({
      fileName: result.file_name || '未命名文件', markdown: result.file_content,
      parserLabel: result.parser_label || null, sourcePath: result.file_path, message: result.message,
    });
  }

  function importTenderMarkdown({ fileName, markdown, parserLabel = '技术方案模块', sourcePath, message } = {}) {
    const content = String(markdown || '').trim();
    if (!content) throw new Error('可导入的招标文件内容为空');
    assertTenderEditable();
    const meta = ensureMetaRow();
    const name = String(fileName || '').trim() || '技术方案招标文件';
    const hash = stableHash(content);
    const docx = sourcePath && path.extname(sourcePath).toLowerCase() === '.docx';
    // 即使解析文字一致，Word 原表和样式也可能已变更。
    if (meta.tender_markdown_hash === hash && meta.tender_file_name === name && readTenderMarkdown().trim() === content) {
      const original = getTenderSource();
      if ((!docx && !original) || (docx && original && fs.readFileSync(sourcePath).equals(fs.readFileSync(original)))) {
        return { success: true, message: '文件内容未变化，已保留现有结果', state: loadTechnicalPlan(), markdown: content };
      }
    }

    const rows = tenderFiles.replacePrimary({fileName:name, markdown:content, source:sourcePath, parserLabel});
    return commitTenderFiles(rows, content, true, message);
  }

  // 这些草稿和断点可以独立保存，项目更新时间不一定变化。只在打开和提交变更时核对，原始草稿不传给界面。
  function tenderResetStamp() {
    const businessFiles = [getPreparedBusinessWordPath(app), path.join(path.dirname(tenderMarkdownPath), 'business-session.zip')];
    return stableHash(JSON.stringify([
      ensureMetaRow().response_draft_json,
      db.prepare('SELECT draft, undo FROM technical_plan_revisions WHERE id = 1').get(),
      db.prepare('SELECT form_id, data FROM technical_plan_schedules ORDER BY form_id').all(),
      db.prepare('SELECT * FROM technical_plan_content_plans ORDER BY node_id').all(),
      db.prepare('SELECT * FROM technical_plan_content_sections ORDER BY node_id').all(),
      businessFiles.map(file => {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        return stat && [stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size];
      }),
    ]));
  }

  function assertBasisEditable() {
    assertTenderEditable();
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE status='paused' LIMIT 1").get())
      throw Error('请先完成或停止暂停中的任务，再切换写作依据。');
  }

  // 保留目录、章节内容、独立扩写的原稿替换标志和人工编辑。旧任务与解析不能用于新版本。
  function resetBasisInputs({ keepFacts = false, rows = [] } = {}) {
    const meta = ensureMetaRow();
    const runtime = safeJsonParse(meta.content_generation_runtime_json, {});
    const history = meta.workflow_kind === 'existing-plan-expansion'
      ? { draft: runtime?.draft, review: runtime?.review } : null;
    clearRevisions();
    for (const table of ['technical_plan_bid_items','technical_plan_content_plans',
      'technical_plan_content_sections','technical_plan_schedules']) db.prepare('DELETE FROM ' + table).run();
    if (!keepFacts) db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
    db.prepare("DELETE FROM technical_plan_tasks WHERE type <> 'bid-section-extraction' AND (? = 0 OR type <> 'global-facts-generation')").run(keepFacts ? 1 : 0);
    const fact = db.prepare('UPDATE technical_plan_global_fact_groups SET content = ?, updated_at = ? WHERE group_id = ?');
    const chapter = db.prepare('UPDATE technical_plan_outline_nodes SET content = ?, updated_at = ? WHERE node_id = ?');
    for (const row of rows) {
      const statement = row.kind === 'fact' ? fact : chapter;
      if (statement.run(row.content, now(), row.id).changes !== 1) throw Error('修改位置已变化，请重新核对。');
    }
    updateMeta({ content_generation_runtime_json: jsonOrNull(history), response_draft_json: null });
    if (meta.workflow_kind === 'technical-plan' && db.prepare("SELECT 1 FROM technical_plan_outline_nodes WHERE content <> '' LIMIT 1").get()) {
      const options = safeJsonParse(meta.content_generation_options_json, {});
      updateMeta({ generation_settings_snapshot_json: JSON.stringify({
        minimumWords: options?.minimumWords || 0, maximumWords: options?.maximumWords || 0, sectionWords: options?.sectionWords || 0,
        ...safeJsonParse(meta.generation_settings_snapshot_json, {}), preserveReviewedText: true,
      }) });
    }
  }

  function commitBasis(target, basis, changeScope, label = '切换写作依据前', updates) {
    if (!changeScope) assertBasisEditable();
    const staging = fs.mkdtempSync(path.join(path.dirname(tenderMarkdownPath), '.basis-'));
    const fresh = path.join(staging, 'fresh.json');
    const moved = [];
    let retain = false;
    try {
      if (basis) fs.writeFileSync(fresh, JSON.stringify(basis), 'utf8');
      snapshots.automatic(label);
      db.transaction(() => {
        for (const file of [target, getPreparedBusinessWordPath(app), path.join(path.dirname(tenderMarkdownPath),'business-session.zip')]) {
          if (!fs.existsSync(file)) continue;
          const copy = path.join(staging, path.basename(file));
          fs.renameSync(file, copy);
          moved.push([file,copy]);
        }
        if (basis) {
          fs.renameSync(fresh, target);
          moved.push([fresh,target]);
        }
        if (changeScope) changeScope();
        else resetBasisInputs(updates);
      }).immediate();
    } catch(error) {
      for (const [file,copy] of moved.reverse()) {
        try { fs.renameSync(copy,file); } catch { retain = true; }
      }
      if (retain) throw Error('写作依据回滚未完成，已保留备份，请从项目快照恢复。');
      throw error;
    } finally {
      if (!retain) fs.rmSync(staging, {recursive:true,force:true});
    }
  }

  function commitTenderFiles(rows, content, primaryChanged, message, retained, updates) {
    const replacingBasis = !retained && !!requirements.active();
    if (replacingBasis) assertBasisEditable();
    const meta = ensureMetaRow();
    if (primaryChanged && db.prepare("SELECT 1 FROM technical_plan_tasks WHERE status='paused' LIMIT 1").get())
      throw Error('有暂停中的任务，请先完成或停止任务，再更换主文件。');
    const primary = rows[0];
    const dir = path.dirname(tenderMarkdownPath);
    fs.mkdirSync(dir, { recursive: true });
    const staging = fs.mkdtempSync(path.join(dir, '.tender-import-'));
    const sourceDir = path.join(dir, 'tender-source');
    const moves = [];
    let keepBackup = false;
    function move(from, to) {
      fs.renameSync(from, to);
      moves.push({ from, to });
    }
    try {
      const next = path.join(staging, 'next.md');
      const nextSource = path.join(staging, 'next-source');
      // 清空时仅移走旧缓存，不创建空清单。快照和失败回滚与更换主文件共用同一事务流程。
      if (primary) {
        if (primaryChanged) fs.writeFileSync(next, content + '\n', 'utf8');
        tenderFiles.write(nextSource, rows, retained);
        if (retained) fs.copyFileSync(path.join(sourceDir, 'writing.json'), path.join(nextSource, 'writing.json'));
      }
      snapshots.automatic(!primary ? '移除全部招标文件前' : primaryChanged ? '更换招标文件前' : '调整招标附件前');
      // 把受影响的托管文件移至同盘暂存目录，SQLite 回滚时逆序还原。
      const originals = primaryChanged ? [tenderMarkdownPath, sourceDir] : [sourceDir];
      if ((primaryChanged || replacingBasis) && meta.workflow_kind !== 'existing-plan-expansion') {
        originals.push(getPreparedBusinessWordPath(app), path.join(dir, 'business-session.zip'));
      }
      db.transaction(() => {
        for (const file of originals) {
          if (fs.existsSync(file)) move(file, path.join(staging, path.basename(file)));
        }
        if (primary) move(nextSource, sourceDir);
        // 扩写保留目录正文和原稿编辑记录，但不能沿用旧要求的任务、应答和生成断点。
        if (replacingBasis || (primaryChanged && meta.tender_markdown_path && meta.workflow_kind === 'existing-plan-expansion')) {
          // 所选正文与文件清单一同提交。任何章节保存失败都回滚到同一份快照前的状态。
          resetBasisInputs(updates);
        }
        if (!primaryChanged) return;
        if (primary) move(next, tenderMarkdownPath);
        clearDownstreamFromTender();
        saveTask('bid-section-extraction', null);
        updateMeta({
          tender_file_name: primary?.fileName ?? null,
          tender_markdown_path: primary ? tenderMarkdownRelativePath : null,
          tender_markdown_hash: primary?.contentHash ?? null,
          tender_markdown_chars: content.length,
          tender_parser_label: primary?.parserLabel || null,
          tender_imported_at: primary ? now() : null,
        });
      }).immediate();
    } catch (error) {
      for (const { from, to } of moves.reverse()) {
        try { fs.renameSync(to, from); } catch { keepBackup = true; }
      }
      if (keepBackup) throw new Error('导入失败，部分文件被占用。已保留备份，请关闭 Word 或 WPS 后从项目快照恢复。', { cause: error });
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
        throw new Error('文件被占用或没有写入权限，已取消导入。请关闭 Word 或 WPS 后重试。', { cause: error });
      }
      throw error;
    } finally {
      if (!keepBackup) {
        try { fs.rmSync(staging, { recursive: true, force: true }); }
        catch { console.warn('[technical-plan] 暂存目录清理失败'); }
      }
    }
    const savedMessage = !primary ? '已移除全部招标文件。可从项目快照恢复。'
      : primaryChanged ? '招标文件已导入'
      : retained ? (rows.length > retained.count
        ? '附件已更新，仍使用原写作依据。请核对新要求后再切换。'
        : '已移除待核对附件，原写作依据和现有成果已保留。')
        : replacingBasis ? '已改用主文件，原解析和事实已清空。目录和正文已保留，请重新解析。'
          : '文件清单已保存，仍使用主文件，现有成果已保留。';
    return { success: true, message: message || savedMessage, state: loadTechnicalPlan(), markdown: content,
      ...(updates && { checks: updates.checks }) };
  }

  function assertOriginalPlanEditable(state = loadTechnicalPlan()) {
    const tasks = [state.bidAnalysisTask, state.outlineGenerationTask, state.globalFactsTask, state.contentGenerationTask, state.revisionTask, state.consistencyTask, state.scheduleTask];
    if (tasks.some((task) => ['running', 'pausing', 'paused', 'stopping'].includes(task?.status))) {
      throw new Error('请先结束当前项目任务，再修改原方案');
    }
  }

  function savePlanExpansionChapter(options) {
    const state = loadTechnicalPlan();
    assertOriginalPlanEditable(state);
    const { id, outlineData } = saveExpansionChapter(state, options);
    const runtime = state.contentGenerationRuntime;
    if (options.id && runtime?.review?.owners) delete runtime.review.owners[id];
    return { id, state: updateTechnicalPlan({ outlineData, contentGenerationRuntime:runtime }) };
  }

  function invalidateOriginalPlanResults() {
    saveOutlineData(null);
    clearGlobalFactsAndContentState();
    db.prepare("DELETE FROM technical_plan_tasks WHERE type = 'outline-generation'").run();
    db.prepare("DELETE FROM technical_plan_bid_items WHERE item_id IN ('originalPlanMapping', 'scoringCoverage', 'deviationReview')").run();
    updateMeta({ generation_settings_snapshot_json: null, technical_volume_json: null, blind_policy_json:null, word_recheck_json:null });
  }

  function removeOriginalPlan() {
    assertOriginalPlanEditable();
    if (!ensureMetaRow().original_plan_markdown_path) return loadTechnicalPlan();
    snapshots.automatic('移除原方案前');
    db.transaction(() => {
      invalidateOriginalPlanResults();
      updateMeta({
        original_plan_file_name: null, original_plan_markdown_path: null, original_plan_markdown_hash: null,
        original_plan_markdown_chars: 0, original_plan_source_path: null, original_plan_source_ext: null,
        original_plan_parser_label: null, original_plan_imported_at: null,
      });
    })();
    for (const file of [originalPlanMarkdownPath, originalPlanSourceDir]) {
      try {
        fs.rmSync(file, { recursive: true, force: true });
      } catch (error) {
        console.warn('[technical-plan] 清理原方案文件失败', error);
      }
    }
    return loadTechnicalPlan();
  }

  async function importOriginalPlanDocument() {
    assertOriginalPlanEditable();
    if (!fileService?.importDocument) {
      throw new Error('文件导入服务尚未初始化');
    }

    const result = await fileService.importDocument({ title: '选择已有技术方案', filterName: ensureMetaRow().workflow_kind === 'existing-plan-expansion' ? 'DOCX 原方案' : '已有技术方案', ...(ensureMetaRow().workflow_kind === 'existing-plan-expansion' ? { allowedExtensions: ['.docx'] } : {}) });
    if (!result?.success || !result.file_content) {
      return {
        success: false,
        message: result?.message || '未导入文件',
        state: loadTechnicalPlan(),
        markdown: '',
      };
    }

    assertOriginalPlanEditable();
    const markdown = String(result.file_content || '').trim();
    if (!markdown) throw new Error('原方案正文为空');
    const sourceExt = String(result.file_ext || path.extname(result.file_path || result.file_name || '') || '').toLowerCase();
    if (ensureMetaRow().workflow_kind === 'existing-plan-expansion') inspectOriginalDocx(result.file_path);
    snapshots.automatic('更换原方案前');
    const targetDir = path.dirname(originalPlanMarkdownPath);
    const tempPath = path.join(targetDir, `original-plan-${Date.now()}.tmp.md`);
    const sourceRelativePath = sourceExt
      ? path.join(originalPlanSourceRelativeDir, `original-plan${sourceExt}`).replace(/\\/g, '/')
      : null;
    const sourceTargetPath = sourceRelativePath ? resolveWorkspacePath(sourceRelativePath) : null;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(tempPath, `${markdown}\n`, 'utf-8');
    try {
      if (sourceTargetPath && result.file_path && fs.existsSync(result.file_path)) {
        fs.mkdirSync(path.dirname(sourceTargetPath), { recursive: true });
        copyWorkspaceFileSync(result.file_path, sourceTargetPath);
      }
      fs.renameSync(tempPath, originalPlanMarkdownPath);
      const timestamp = now();
      const transaction = db.transaction(() => {
        invalidateOriginalPlanResults();
        updateMeta({
          original_plan_file_name: result.file_name || '未命名文件',
          original_plan_markdown_path: originalPlanMarkdownRelativePath,
          original_plan_markdown_hash: stableHash(markdown),
          original_plan_markdown_chars: markdown.length,
          original_plan_source_path: sourceTargetPath ? sourceRelativePath : null,
          original_plan_source_ext: sourceTargetPath ? sourceExt : null,
          original_plan_parser_label: result.parser_label || null,
          original_plan_imported_at: timestamp,
        });
      });
      transaction();
      return {
        success: true,
        message: result.message || '原方案已导入',
        state: loadTechnicalPlan(),
        markdown,
      };
    } catch (error) {
      if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
      throw error;
    }
  }

  function importOriginalPlanMarkdown({ fileName, markdown, parserLabel } = {}) {
    const content = String(markdown || '').trim();
    if (!content) {
      throw new Error('可导入的原方案正文为空');
    }

    snapshots.automatic('更换原方案前');
    const targetDir = path.dirname(originalPlanMarkdownPath);
    const tempPath = path.join(targetDir, `original-plan-${Date.now()}.tmp.md`);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(tempPath, `${content}\n`, 'utf-8');

    try {
      fs.renameSync(tempPath, originalPlanMarkdownPath);
      if (fs.existsSync(originalPlanSourceDir)) {
        fs.rmSync(originalPlanSourceDir, { recursive: true, force: true });
      }
      const timestamp = now();
      const transaction = db.transaction(() => {
        clearGlobalFactsAndContentState();
        updateMeta({
          workflow_kind: 'existing-plan-expansion',
          original_plan_file_name: String(fileName || '技术方案生成内容').trim() || '技术方案生成内容',
          original_plan_markdown_path: originalPlanMarkdownRelativePath,
          original_plan_markdown_hash: stableHash(content),
          original_plan_markdown_chars: content.length,
          original_plan_source_path: null,
          original_plan_source_ext: null,
          original_plan_parser_label: parserLabel ? String(parserLabel) : '技术方案生成内容',
          original_plan_imported_at: timestamp,
          step: 'document-analysis',
        });
      });
      transaction();
      return {
        success: true,
        message: '已从技术方案生成内容导入原方案',
        state: loadTechnicalPlan(),
        markdown: content,
      };
    } catch (error) {
      if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
      throw error;
    }
  }

  function clearTechnicalPlan({ deleting = false } = {}) {
    tenderFiles.discard();
    if (!deleting) snapshots.automatic('重置项目前');
    fs.rmSync(path.join(path.dirname(tenderMarkdownPath), 'tender-source'), { recursive: true, force: true });
    safeRemoveSync(path.join(path.dirname(getPreparedBusinessWordPath(app)), 'business-session.zip'), { message: '无法清理商务工作草稿，请重试' });
    safeRemoveSync(getPreparedBusinessWordPath(app), { message: '无法清理旧商务部分，请关闭相关文档后重试' });
    const workflowKind = normalizeWorkflowKind(ensureMetaRow().workflow_kind);
    safeRemoveSync(tenderMarkdownPath, { message: '招标文件缓存正在被占用，请关闭 Word/WPS 后重试' });
    safeRemoveSync(originalPlanMarkdownPath, { message: '原方案缓存正在被占用，请关闭 Word/WPS 后重试' });
    safeRemoveSync(originalPlanSourceDir, { recursive: true, message: '原方案文件正在被占用，请关闭 Word/WPS 后重试' });
    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM technical_plan_tasks').run();
      db.prepare('DELETE FROM technical_plan_bid_items').run();
      db.prepare('DELETE FROM technical_plan_reference_docs').run();
      db.prepare('DELETE FROM technical_plan_outline_nodes').run();
      db.prepare('DELETE FROM technical_plan_global_fact_groups').run();
      db.prepare('DELETE FROM technical_plan_schedules').run();
      db.prepare('DELETE FROM technical_plan_meta').run();
      ensureMetaRow();
      updateMeta({ workflow_kind: workflowKind });
    });
    transaction();
    deleteImportedImageBatches(app, 'technical-plan');
    return { success: true, message: '技术方案缓存已清空', state: loadTechnicalPlan() };
  }

  return {
    projectSnapshots: (payload) => { ensureMetaRow(); return snapshots.manage(payload); },
    autoSnapshot: snapshots.automatic,
    deleteSnapshots: snapshots.clear,
    loadTechnicalPlan,
    updateTechnicalPlan,
    clearTechnicalPlan,
    invalidatePreparedBusiness,
    getTenderSource,
    manageTenderFiles: tenderFiles.manage,
    reviewTenderRequirements: requirements.review,
    readWritingBasis: requirements.active,
    readBlindPolicy: ()=>safeJsonParse(ensureMetaRow().blind_policy_json,null),
    // 只保存小型排版快照，不改变正文或项目的最近编辑时间。
    readWordRecheck: () => safeJsonParse(db.prepare('SELECT word_recheck_json FROM technical_plan_meta WHERE id=1').get()?.word_recheck_json, null),
    saveWordRecheck: value => db.prepare('UPDATE technical_plan_meta SET word_recheck_json=? WHERE id=1').run(jsonOrNull(value)),
    saveBlindPolicy: value=>updateMeta({blind_policy_json:JSON.stringify(value)}),
    // 仅供 Main 本地核对项目勾选的原文，不能用 AI 提炼条目替代资料原文。
    async readQualityDocument(id) {
      if (!knowledgeBaseStore || !loadReferenceDocumentIds().includes(id)) return;
      const doc = knowledgeBaseStore.getDocument(id);
      if (doc?.status !== 'success') return;
      const text = await fs.promises.readFile(knowledgeBaseStore.resolvePath(doc.markdown_path), 'utf8');
      return { name: doc.file_name, text };
    },
    businessReviewFiles() {
      const prepared = getPreparedBusinessWordPath(app);
      return { prepared, metadata:prepared+'.source.json', session:path.join(path.dirname(prepared), 'business-session.zip') };
    },
    qualityDocumentPaths() {
      if (!knowledgeBaseStore) return [];
      return loadReferenceDocumentIds().flatMap(id => {
        let doc;
        try { doc = knowledgeBaseStore.getDocument(id); } catch { return []; }
        return [doc.source_path, doc.markdown_path].filter(Boolean).map(knowledgeBaseStore.resolvePath);
      });
    },
    readWritingSources: requirements.writingSources,
    protectedTenderPaths: tenderFiles.protectedPaths,
    importTenderDocument,
    importTenderMarkdown,
    readPlanExpansionPreview,
    savePlanExpansionChapter,
    managePlanExpansion(input) {
      const state = loadTechnicalPlan();
      if (state.workflowKind !== 'existing-plan-expansion' || !state.outlineData || input.marker !== state.outlineData.project_overview) throw new Error('原稿已变更，请重新打开项目。');
      if (input.action === 'draft') {
        if (['running','pausing','stopping'].includes(state.contentGenerationTask?.status)) return;
        updateTechnicalPlanTransaction({ contentGenerationRuntime:{ ...state.contentGenerationRuntime, draft:input.draft } });
        return;
      }
      assertOriginalPlanEditable(state);
      const { activeId, patch } = require('./planExpansionReview.cjs').manageExpansion(state,input);
      return { id:activeId, state:updateTechnicalPlan(patch) };
    },
    readPlanExpansionRecoveryTask,
    preparePlanExpansion: (options) => prepareExpansion({ loadTechnicalPlan, updateTechnicalPlan }, options),
    importOriginalPlanDocument,
    removeOriginalPlan,
    importOriginalPlanMarkdown,
    readTenderMarkdown,
    readTenderMarkdownForGeneration,
    readPrimaryTenderForSection,
    readSchedules: () => new Map(db.prepare('SELECT form_id, data FROM technical_plan_schedules').all()
      .map(row => [row.form_id, JSON.parse(row.data)])),
    saveSchedule: (id, data) => db.prepare('INSERT OR REPLACE INTO technical_plan_schedules(form_id,data) VALUES (?,?)')
      .run(id, JSON.stringify(data)),
    readRevision,
    saveRevisionDraft,
    commitRevision,
    readResponseDraft: () => safeJsonParse(ensureMetaRow().response_draft_json, null),
    saveResponseDraft: draft => updateMeta({ response_draft_json: JSON.stringify(draft) }),
    saveSelectedBidSection,
    saveDetectedBidSections,
    readOriginalPlanMarkdown,
    updateStep,
    switchWorkflowKind,
    saveOutlineConfig,
    saveOutline,
    undoOutlineDeletion,
    saveTechnicalVolume,
    saveGlobalFacts,
    saveContentGenerationOptions,
    saveBusinessDraft,
    chapterVersions: nodeId => db.prepare('SELECT version_id,content,saved_at FROM technical_plan_chapter_versions WHERE node_id=? ORDER BY version_id DESC LIMIT 5').all(nodeId),
    saveChapterContent,
  };
}

module.exports = {
  createTechnicalPlanStore,
};
