const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { copyWorkspaceFileSync } = require('../utils/workspaceCopy.cjs');

const categories = ['招标文件', '技术规范', '评分标准', '采购清单', '澄清答疑', '补遗文件', '其他附件'];
const digest = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const read = (file) => fs.readFileSync(file, 'utf8').trim();
function originalHash(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 256);
  const fd = fs.openSync(file, 'r');
  try {
    let size;
    while ((size = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function classify(name, primary) {
  if (/补遗|更正|变更通知/.test(name)) return '补遗文件';
  if (/澄清|答疑/.test(name)) return '澄清答疑';
  if (/评分|评审|评标/.test(name)) return '评分标准';
  if (/清单|报价/.test(name)) return '采购清单';
  if (/技术|规格|规范/.test(name)) return '技术规范';
  return primary || /招标|采购文件/.test(name) ? '招标文件' : '其他附件';
}

// 只有主文件投影到原有 tender.md 和 Word 原表接口。附件和清单跟随 tender-source 一起快照和回滚。
function originalName(row, primary) {
  if (primary && /\.docx$/i.test(row.fileName)) return row.contentHash + '.docx';
  return row.id + '.original';
}
function describe({ source, textPath, ...info }) {
  return info;
}
function documentRow({ fileName, source, textPath, markdown, parserLabel }, previous, primary = false) {
  const text = markdown ?? read(textPath);
  if (!text) throw Error('招标文件内容为空');
  return {
    id: previous?.id || randomUUID(),
    version: (previous?.version || 0) + 1,
    fileName,
    category: classify(fileName, primary),
    scope: previous?.scope || '',
    contentHash: digest(text),
    markdownChars: text.length,
    parserLabel,
    importedAt: new Date().toISOString(),
    sourceHash: source ? originalHash(source) : null,
    source,
    textPath,
  };
}
function sameFile(a, b) {
  return a && b && (a.sourceHash && b.sourceHash ? a.sourceHash === b.sourceHash : a.contentHash === b.contentHash);
}
function checkUnique(rows) {
  for (let i = 1; i < rows.length; i++) {
    if (rows.slice(0, i).some((other) => sameFile(other, rows[i])))
      throw Error(`「${rows[i].fileName}」与已有文件重复，请勿重复添加。`);
  }
}
function checkAttributes({ category, scope }) {
  if (!categories.includes(category) || typeof scope !== 'string' || scope.length > 100 || /[\r\n]/.test(scope))
    throw Error('请检查文件类型和适用标段。');
}

// 清单中从不保存外部路径。预览和提交仅接受本项目本次会话的文件 ID。
function createTenderCollection({
  fileService,
  tenderMarkdownPath,
  resolveMarkdownPath,
  ensureMetaRow,
  getTenderSource,
  commit,
  assertTenderEditable,
  tenderResetStamp,
  activeBasis,
  removalImpact,
}) {
  const dir = path.dirname(tenderMarkdownPath);
  const sources = path.join(dir, 'tender-source');
  const manifest = path.join(sources, 'files.json');
  let draft;
  function load() {
    if (!fs.existsSync(manifest)) return null;
    const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (data.schema !== 1 || !Array.isArray(data.files) || !data.files.length) throw Error('无效清单');
    return data;
  }
  function count() {
    try {
      return load()?.files.length || 1;
    } catch {
      return 0;
    } // 保留单文件预览和快照恢复入口，禁止用损坏清单覆盖原件。
  }
  function current() {
    const meta = ensureMetaRow();
    if (!meta.tender_markdown_path) return [];
    try {
      const saved = load();
      const primaryPath = resolveMarkdownPath(meta.tender_markdown_path);
      if (!saved) {
        if (fs.existsSync(sources) && fs.readdirSync(sources).some((name) => /\.(original|md)$/.test(name)))
          throw Error('附件清单缺失');
        const row = documentRow(
          {
            fileName: meta.tender_file_name,
            source: getTenderSource(),
            textPath: primaryPath,
            parserLabel: meta.tender_parser_label,
          },
          null,
          true,
        );
        row.id = digest('legacy:' + row.contentHash).slice(0, 32);
        row.importedAt = meta.tender_imported_at;
        return [row];
      }
      const seen = new Set();
      return saved.files.map((row, i) => {
        checkAttributes(row);
        if (
          !/^[a-f0-9-]{32,36}$/.test(row.id) ||
          seen.has(row.id) ||
          !/^[a-f0-9]{64}$/.test(row.contentHash) ||
          typeof row.fileName !== 'string' ||
          !Number.isSafeInteger(row.version) ||
          row.version < 1 ||
          (!i && (row.contentHash !== meta.tender_markdown_hash || row.fileName !== meta.tender_file_name))
        )
          throw Error('清单与项目版本不一致');
        seen.add(row.id);
        return {
          ...row,
          source: row.sourceHash ? path.join(sources, originalName(row, !i)) : null,
          textPath: i ? path.join(sources, row.id + '.md') : primaryPath,
        };
      });
    } catch {
      throw Error('招标文件清单或原文不可用，已保留现有项目，请从项目快照恢复。');
    }
  }
  function write(next, rows, retained) {
    fs.mkdirSync(next);
    for (const [i, row] of rows.entries()) {
      if (i) {
        const text = path.join(next, row.id + '.md');
        copyWorkspaceFileSync(row.textPath, text);
        if (digest(read(text)) !== row.contentHash) throw Error('附件解析内容发生变化，请重新导入。');
      }
      if (row.source) {
        const target = path.join(next, originalName(row, !i));
        copyWorkspaceFileSync(row.source, target);
        if (originalHash(target) !== row.sourceHash) throw Error('文件内容发生变化，请重新导入。');
      }
    }
    fs.writeFileSync(
      path.join(next, 'files.json'),
      JSON.stringify({
        schema: 1,
        revision: randomUUID(),
        retained,
        files: rows.map(describe),
      }),
      'utf8',
    );
  }
  // 原有单文件入口和外部模块只能更换主文件，不能顺带删除已保存的附件。
  function replacePrimary(input) {
    const [before, ...others] = current();
    const primary = documentRow(input, before, true);
    const rows = [primary, ...others];
    checkUnique(rows);
    return rows;
  }
  function stamp() {
    const meta = ensureMetaRow();
    // 防止另一个窗口打开的旧文件清单覆盖刚确认的标段结果。
    const review = fs.statSync(path.join(sources, 'requirements.json'), { throwIfNoEntry: false });
    return JSON.stringify([meta.updated_at, meta.tender_markdown_hash, meta.workflow_kind, load()?.revision, activeBasis()?.id,
      review && [review.ino, review.mtimeMs, review.size]]);
  }
  function cleanup(session) {
    if (!session.dir) return;
    try {
      fs.rmSync(session.dir, { recursive: true, force: true });
    } catch {
      console.warn('[tender-files] 暂存文件清理失败');
    }
  }
  function discard(session = draft) {
    if (!session || draft !== session) return;
    draft = undefined;
    clearTimeout(session.timer);
    session.controller.abort();
    process.off('exit', session.onExit);
    cleanup(session);
  }
  function touch(session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => discard(session), 60 * 60 * 1000);
    session.timer.unref();
  }
  function check(session) {
    if (session !== draft || session.stamp !== stamp())
      throw Error('项目或文件已变化，请关闭窗口后重新打开，已有成果未修改。');
  }
  function view(session, selectedId, message) {
    const { token, rows, original } = session;
    const primaryChanged = rows[0]?.id !== original[0]?.id || rows[0]?.version !== original[0]?.version;
    const removed = original.filter((row) => !rows.some((item) => item.id === row.id));
    return {
      token,
      files: rows.map(describe),
      selectedId,
      message,
      primaryChanged,
      hasReview: session.hasReview,
      usingBasis: !!session.basis,
      basisFileCount: session.basis?.count || 0,
      removed: removed.map((row) => row.fileName),
      categories,
      original: original.map(describe),
    };
  }
  // 仅在文件管理会话内保存已核验的引文。确认移除时重建修改，不重新请求模型。
  async function deepReview(session, files, impactToken, scope, aiService) {
    if (!impactToken || session.previewStamp !== impactToken) throw Error('请重新核对正文影响。');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, session.controller.signal]);
    const job = { controller, batch: 0 };
    session.reviewJob = job;
    try {
      const { preview, aiInput } = await removalImpact(files, undefined, { prepareAi: true });
      check(session);
      if (preview.stamp !== impactToken || !preview.aiPlan?.batches) {
        delete session.aiCheckpoint;
        throw Error('待复核内容已变化，请重新核对。');
      }
      signal.throwIfAborted();
      const { scopedInput, reviewRemoval } = require('./tenderRemovalReview.cjs');
      const input = scopedInput(preview.aiPlan, aiInput, scope);
      const checkpoint = session.aiCheckpoint ||= {};
      const review = await reviewRemoval(input, aiService, signal, batch => {
        check(session);
        touch(session);
        job.batch = batch;
      }, checkpoint);
      // 已收齐的结果仍需重新核验。若正文此时已变化，不保留这份失效的复核记录。
      delete session.aiCheckpoint;
      const aiReview = { ...review, base: impactToken, skipped: preview.aiPlan.skipped };
      const { preview: impact } = await removalImpact(files, undefined, { aiReview });
      signal.throwIfAborted();
      check(session);
      delete session.previewStamp;
      session.aiReview = aiReview;
      return { impact };
    } catch (error) {
      if (signal.aborted) return { cancelled: true };
      throw error;
    } finally {
      delete session.reviewJob;
      if (draft === session) touch(session);
    }
  }

  async function manage({ action, token, id, attributes, confirmPrimary, confirmReset, droppedPaths, impactToken, indices, confirmReview, scope }, aiService) {
    if (action === 'begin') {
      if (draft?.busy) throw Error('文件正在解析，请稍候。');
      discard();
      const original = current();
      const session = {
        token: randomUUID(),
        original,
        hasReview: fs.existsSync(path.join(sources, 'requirements.json')),
        basis: activeBasis()?.source,
        rows: [...original],
        stamp: stamp(),
        resetStamp: original.length ? tenderResetStamp() : undefined,
        controller: new AbortController(),
      };
      session.onExit = () => cleanup(session);
      process.once('exit', session.onExit);
      draft = session;
      touch(draft);
      return view(draft);
    }
    const session = draft;
    // 弹窗卸载的清理请求可能晚于重开或提交。只释放匹配的会话，重复释放也算成功。
    if (action === 'cancel') {
      if (session && session.token === token) discard(session);
      return;
    }
    if (!session || session.token !== token) throw Error('文件管理已关闭或过期，请重新打开。');
    if (action === 'removal-review-progress') {
      return { batch: session.reviewJob?.batch || 0, completed: session.aiCheckpoint?.done || 0 };
    }
    if (action === 'stop-removal-review') {
      session.reviewJob?.controller.abort();
      return;
    }
    if (session.busy) throw Error('文件正在解析，请稍候。');
    check(session);
    touch(session);
    const { rows, original } = session;
    const index = rows.findIndex((row) => row.id === id);
    if (['preview', 'remove', 'primary', 'replace'].includes(action) && index < 0)
      throw Error('请选择本项目中的文件。');
    if (action === 'preview') {
      const markdown = read(rows[index].textPath);
      if (digest(markdown) !== rows[index].contentHash) throw Error('解析内容已损坏，请从快照恢复。');
      return { markdown };
    }
    if (['add', 'replace', 'remove', 'primary'].includes(action)) {
      delete session.previewStamp;
      delete session.aiCheckpoint;
      delete session.aiReview;
    }
    if (action === 'primary') {
      rows.unshift(...rows.splice(index, 1));
      return view(session, id);
    }
    if (action === 'remove') {
      // 这里只改暂存清单。移除首项时下一份成为候选主文件，提交前仍可改选或取消。
      rows.splice(index, 1);
      return view(session, rows[Math.min(index, rows.length - 1)]?.id);
    }
    if (action === 'add' || action === 'replace') {
      const replace = action === 'replace';
      fs.mkdirSync(dir, { recursive: true });
      session.dir ||= fs.mkdtempSync(path.join(dir, '.tender-draft-'));
      const batch = fs.mkdtempSync(path.join(session.dir, 'batch-'));
      session.busy = true;
      try {
        const picked = await fileService.pickTenderFiles(batch, replace, session.controller.signal, droppedPaths);
        check(session);
        if (!picked.length) return view(session, id, '已取消选择');
        if (replace && picked.length !== 1) throw Error('替换时请选择一份文件。');
        const updated = [...rows];
        let selectedId;
        for (const file of picked) {
          const previous = replace ? rows[index] : null;
          const next = documentRow(file, previous, replace ? index === 0 : !updated.length);
          if (sameFile(previous, next)) return view(session, id, '文件内容未变化，已保留当前版本');
          const initial = original.find((row) => row.id === next.id);
          if (initial) next.version = initial.version + 1;
          if (replace) updated[index] = sameFile(initial, next) ? initial : next;
          else {
            // 同一次调整里先移除又选回原件，沿用原标识，避免误判成更换主文件。
            const restored = original.find(
              (row) => sameFile(row, next) && !updated.some((item) => item.id === row.id),
            );
            updated.push(restored || next);
          }
          selectedId ||= replace ? next.id : updated.at(-1).id;
        }
        checkUnique(updated);
        session.rows = updated;
        return view(session, selectedId);
      } finally {
        session.busy = false;
        if (draft !== session) cleanup(session);
        else if (!session.rows.some((row) => row.textPath?.startsWith(batch + path.sep))) cleanup({ dir: batch });
      }
    }
    const reviewAi = action === 'review-removal';
    const previewImpact = action === 'removal-impact' || reviewAi;
    if ((!previewImpact && action !== 'apply') || (!rows.length && !original.length) || !Array.isArray(attributes) || attributes.length !== rows.length)
      throw Error('请核对文件清单。');
    assertTenderEditable();
    const next = rows.map((row, i) => {
      const attr = attributes[i];
      if (attr?.id !== row.id || attr.version !== row.version) throw Error('清单已变化，请重新核对。');
      checkAttributes(attr);
      return { ...row, category: attr.category, scope: attr.scope.trim() };
    });
    const { primaryChanged, removed } = view(session);
    if (primaryChanged && original.length && confirmPrimary !== true) throw Error('请先确认移除或更换主文件的影响范围。');
    if (!previewImpact && removed.length && confirmReset !== true) throw Error('请先确认移除招标文件的影响范围。');
    // 只按已启用的文件核对版本、顺序和属性，清单末尾尚未启用的附件可以单独修正或撤回。
    const unchanged = (row, i) => !!next[i] && JSON.stringify(describe(row)) === JSON.stringify(describe(next[i]));
    if (original.length === next.length && original.every(unchanged))
      throw Error('文件清单没有变化，已保留原有核对结果。');
    const retained = session.basis && original.slice(0, session.basis.count).every(unchanged)
      ? session.basis : undefined;
    const replacing = original.some(row => !next.some(file => file.id === row.id && file.version === row.version));
    if (!previewImpact && !primaryChanged && (replacing || session.hasReview || (session.basis && !retained)) && confirmReset !== true)
      throw Error('请先确认本次文件调整的影响范围。');
    if (original.length && (primaryChanged || (session.basis && !retained)) && session.resetStamp !== tenderResetStamp())
      throw Error('项目草稿或生成进度已变化，请重新打开文件管理。已有成果未修改。');
    let updates;
    if (previewImpact || impactToken !== undefined || indices !== undefined) {
      const enabled = original.slice(1, session.basis?.count || 0);
      if (primaryChanged || !enabled.some(row => !next.some(file => file.id === row.id)))
        throw Error('只有移除已启用的附件且保留主文件时才能检查正文。');
      if (!previewImpact && (!impactToken || !Array.isArray(indices))) throw Error('请先检查正文影响。');
      session.busy = true;
      try {
        if (reviewAi) {
          if (confirmReview !== true || !aiService) throw Error('请先确认使用文本模型复核。');
          return await deepReview(session, next, impactToken, scope, aiService);
        }
        const result = await removalImpact(next, previewImpact ? undefined : { stamp: impactToken, indices },
          { aiReview: previewImpact ? undefined : session.aiReview });
        check(session);
        if (previewImpact) {
          session.previewStamp = result.preview.stamp;
          delete session.aiCheckpoint;
          delete session.aiReview;
          return { impact: result.preview };
        }
        updates = result;
      } finally {
        session.busy = false;
        if (draft !== session) cleanup(session);
      }
    }
    const content = next.length ? read(next[0].textPath) : '';
    if (next.length && digest(content) !== next[0].contentHash) throw Error('主文件已发生变化，请重新导入。');
    const result = commit(next, content, primaryChanged, undefined, retained, updates);
    discard(session);
    return result;
  }
  function reviewSources() {
    if (count() < 2) throw Error('请先保存至少两份招标文件。');
    const { revision, retained } = load();
    return { files: current(), revision, retained };
  }
  function protectedPaths() {
    if (!fs.existsSync(manifest)) return [getTenderSource(), tenderMarkdownPath];
    return current().flatMap(file => [file.source, file.textPath]);
  }
  return { count, manage, write, replacePrimary, discard, reviewSources, protectedPaths };
}
module.exports = { createTenderCollection };
