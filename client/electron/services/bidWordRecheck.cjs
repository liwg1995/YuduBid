const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const { normalizeBidExportTemplate } = require('./bidTemplateFormat.cjs');

const modes = new Set(['basic', 'word-optimization', 'custom-template', 'original-template']);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// 方案生成的原格式通道只向模板插入文本，不能用其检查结果证明新增图片、表格已写入。
function richOriginalContent(item) {
  return /!\[[^\]\n]*\]\(|<img\b|<table\b|^[ \t]*(?:```|~~~)mermaid\b|^[ \t]*\|?[ \t]*:?-+:?[ \t]*\|/im.test(item.content || '');
}

// 允许修正文、换图。换标段、换写作依据、调整目录或更换原格式底稿，需要重新选择排版。
function basis(state, mode) {
  const tree = nodes => (nodes || []).map(node => [
    node.id, node.chapterKey, node.title, node.section_purpose, node.book?.mode, tree(node.children),
  ]);
  let original;
  if (mode === 'original-template') {
    const file = state.originalPlanFile;
    if (file?.sourceExt !== '.docx' || !file.sourcePath) return;
    const stat = fs.statSync(file.sourcePath, { throwIfNoEntry: false });
    if (!stat?.isFile()) return;
    original = [file.contentHash, file.importedAt, stat.size, stat.mtimeMs];
  }
  return hash([
    state.workflowKind, state.tenderFile?.contentHash, state.selectedBidSectionId, state.tenderFile?.writing?.id,
    state.contentGenerationOptions?.bidGenerationScope || 'technical', state.outlineData?.project_name,
    tree(state.outlineData?.outline), original,
  ]);
}

function currentRecord(store, state = store.loadTechnicalPlan()) {
  const record = store.readWordRecheck?.();
  if (!record || record.version !== 1 || !modes.has(record.mode) || !state.outlineData?.outline?.length) return null;
  if (record.mode === 'custom-template' && !record.format) return null;
  return record.basis && record.basis === basis(state, record.mode) ? record : null;
}

function lastExport(store) {
  const record = currentRecord(store);
  if (!record) return null;
  const { id, mode, date, includeToc, figureIndex, format, audit } = record;
  return { id, mode, date, includeToc, figureIndex, audit, ...(format && {
    templateName: format.template_name, page: format.page, image: format.image,
  }) };
}

// 主进程只信任本项目已导出的有效排版。复验不依赖模板库此刻的内容，也不保存正文和文件路径。
function beginRecheck(store, state, payload) {
  const previous = store.readWordRecheck();
  const saved = payload.recheckId ? currentRecord(store, state) : null;
  if (payload.recheckId && saved?.id !== payload.recheckId) throw Error('上次排版或目录依据已变化，请重新选择排版。');
  const mode = saved?.mode || payload.exportMode;
  const roots = state.outlineData?.outline || [];
  if (!modes.has(mode) || payload.exportMode !== mode || !payload.preflightStamp
      || payload.documentScope !== 'bid' || payload.includeBusinessWord || payload.businessProjectKey
      || payload.scoringResponse || payload.preserveOriginalFormat || payload.documentProfile || payload.document_profile
      || !roots.length || roots.length !== payload.outline.length || roots.some((row, i) => row.id !== payload.outline[i]?.id)) {
    throw Error('复验仅适用于当前项目的完整目录，请重新检查后导出。');
  }
  const key = basis(state, mode);
  if (!key) throw Error('原方案文件无法读取，请重新选择排版。');
  const plainOnly = mode === 'original-template' && contentChapters(roots).some(richOriginalContent);
  if (saved && plainOnly) throw Error('原方案格式不能复验正文新增的图表，请选用基础格式、优化排版或自定义模板。');
  const check = current => {
    if (basis(current, mode) !== key || store.readWordRecheck()?.id !== previous?.id) {
      throw Error('排版配置、原稿或目录已变化，请重新导出。');
    }
  };
  function prepare(input) {
    const options = {
      ...input, outline: roots, originalTemplatePath: mode === 'original-template' ? state.originalPlanFile.sourcePath : undefined,
    };
    if (saved) {
      options.includeToc = saved.includeToc;
      options.figureIndex = saved.figureIndex;
      options.project_name = saved.projectName;
      options.exportFormat = saved.format;
    }
    return options;
  }
  async function finish(payload, result, progress) {
    if (!result.success || !result.filePath) return result;
    const next = {
      version: 1, id: randomUUID(), date: new Date().toISOString(), mode, basis: key,
      projectName: payload.project_name, includeToc: payload.includeToc === true, figureIndex: payload.figureIndex === true,
      ...(mode === 'custom-template' && { format: normalizeBidExportTemplate(payload.exportFormat) }),
    };
    const chapters = contentChapters(roots).map(({ id, title, chapterKey }) => ({ id, title, chapterKey }));
    const reply = { ...result, ...(saved && { previousAudit: saved.audit }) };
    try {
      progress?.({ phase: 'running', progress: 99, message: '已另存 Word，正在检查整本分页和结构…' });
      const audit = await require('./wordLayoutAudit.cjs').checkWordLayout(result.filePath, chapters);
      reply.layoutAudit = audit;
      next.audit = {
        renderer: audit.renderer, checkedPages: audit.checkedPages, pageCount: audit.pageCount,
        issueCount: audit.issueCount ?? audit.issues.length,
      };
      // 分页降级时仍显示结构提示，但不让降级结果替代上一次完整复验。
      if (saved && audit.renderer !== '内置分页预检' && saved.audit?.renderer === '内置分页预检') {
        reply.warnings = [...(result.warnings || []), '本次仅完成结构检查，已保留上次分页记录。'];
        return reply;
      }
    } catch (error) {
      reply.layoutError = error.message || '版式预检未完成';
      if (saved) return reply;
    }
    try {
      check(store.loadTechnicalPlan());
      store.saveWordRecheck(plainOnly ? null : next);
    } catch (error) {
      reply.warnings = [...(result.warnings || []), '未更新排版记录。' + error.message];
    }
    return reply;
  }
  return { replay: !!saved, prepare, check, finish };
}

// 复验必须另存。独占创建防止保存对话框确认后目标已被其他进程创建。
async function writeExport(file, buffer, replay) {
  if (!replay) return fs.promises.writeFile(file, buffer);
  let handle;
  try {
    handle = await fs.promises.open(file, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('复验不会覆盖已有文件，请换一个新文件名。');
    throw error;
  }
  try {
    await handle.writeFile(buffer);
  } catch (error) {
    await handle.close();
    await fs.promises.unlink(file).catch(() => {});
    throw error;
  }
  await handle.close();
}

module.exports = { beginRecheck, lastExport, writeExport, richOriginalContent };
