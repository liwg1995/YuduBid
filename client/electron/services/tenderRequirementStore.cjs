const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');
const { hash, validateDecisions } = require('./tenderRequirements.cjs');
const { confirmedBasis, impactStamp } = require('./tenderWritingBasis.cjs');

function extract(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'tenderRequirementWorker.cjs'), { workerData: input });
    const timeout = setTimeout(() => {
      reject(Error('多文件核对超时，建议拆分大表后重试。'));
      void worker.terminate();
    }, 120000);
    worker.once('error', reject);
    worker.once('message', (message) => (message.error ? reject(Error(message.error)) : resolve(message)));
    worker.once('exit', () => {
      clearTimeout(timeout);
      reject(Error('多文件核对未完成，请重新打开。'));
    });
  });
}

function createRequirementStore({
  tenderMarkdownPath,
  sources,
  selection,
  snapshots,
  assertTenderEditable,
  loadPlan,
  tenderResetStamp,
  commitBasis,
  readTenderMarkdown,
  assertBasisEditable,
}) {
  const target = path.join(path.dirname(tenderMarkdownPath), 'tender-source', 'requirements.json');
  const writing = path.join(path.dirname(target), 'writing.json');
  let cache;
  function active() {
    const stat = fs.statSync(writing, { throwIfNoEntry: false });
    if (!stat) {
      cache = undefined;
      return;
    }
    const manifest = fs.statSync(path.join(path.dirname(target), 'files.json'), { throwIfNoEntry: false });
    const scope = selection();
    const fingerprint = hash([
      stat.ino,
      stat.mtimeMs,
      stat.ctimeMs,
      stat.size,
      manifest?.ino,
      manifest?.mtimeMs,
      manifest?.ctimeMs,
      manifest?.size,
      scope,
    ]);
    if (cache?.fingerprint !== fingerprint) {
      let value;
      try {
        value = JSON.parse(fs.readFileSync(writing, 'utf8'));
      } catch {
        throw Error('写作依据读取失败，请从项目快照恢复。');
      }
      if (!Array.isArray(value?.entries)) throw Error('写作依据缺失，请从项目快照恢复。');
      const { id, ...basis } = value;
      if (!id || id !== hash(basis)) throw Error('写作依据校验失败，请从项目快照恢复。');
      const { selected, version, retainedVersion, files, revision, retained } = inputs();
      // 移除最后一份待核对附件后，清单有新版本号，但写作仍对应原来的完整清单。
      const prior = value.version !== version && !!retainedVersion && value.version === retainedVersion;
      const source = prior ? retained : { count: files.length, revision };
      cache = {
        fingerprint,
        source,
        pending: source.count < files.length,
        value: value.selected === (selected || '') && (value.version === version || prior) ? value : undefined,
      };
    }
    return cache.value;
  }
  function inputs() {
    const { files, revision, retained } = sources();
    const { sections, selected } = selection();
    const manifest = files.map(({ source, textPath, ...info }) => info);
    // 原始前缀、标段和旧版本号均须一致。追加的附件不参与旧版本的校验和写作。
    const retainedVersion = Number.isInteger(retained?.count) && retained.count > 1 && retained.count <= files.length
      ? hash([1, retained.revision, manifest.slice(0, retained.count), sections]) : undefined;
    return { files, sections, selected, revision, retained, retainedVersion, version: hash([1, revision, manifest, sections]) };
  }
  function saved(version) {
    if (!fs.existsSync(target)) return [];
    let record;
    try {
      record = JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch {
      throw Error('核对记录读取失败，请从项目快照恢复。');
    }
    if (!Array.isArray(record?.reviews)) throw Error('核对记录不完整，请从项目快照恢复。');
    return record.version === version ? record.reviews : [];
  }
  // 多次打开同一项目时共用尚未完成的同一次读取。
  const running = new Map();
  const impactPlan = () => ({ ...loadPlan(), resetStamp: tenderResetStamp() });
  async function review({ action, lot, token, decisions, primaryOnly, impactToken, confirmReset, keepFacts = false, indices = [] }) {
    if (!['load', 'confirm', 'preview', 'apply'].includes(action)) throw Error('无效的核对操作。');
    const confirm = action === 'confirm';
    if (confirm && (!lot || !token)) throw Error('请选择核对标段。');
    if (confirm) assertTenderEditable();
    const data = inputs();
    // 新增文件可能首次引入标段，此时旧的“全部要求”仍可用于写作，但不再是有效的核对选项。
    const previousLot = active()?.lot;
    const requested = lot || (previousLot === 'all' ? undefined : previousLot);
    const comparePrimary = (action === 'preview' || action === 'apply') && (primaryOnly === true || !active());
    const includeTables = action === 'preview' || action === 'apply';
    const key = hash([data.version, requested, data.selected, comparePrimary, includeTables]);
    if (!running.has(key))
      running.set(
        key,
        extract({ ...data, lot: requested, comparePrimary, includeTables }).finally(() => running.delete(key)),
      );
    const { report, signature, primary } = await running.get(key);
    const latest = inputs();
    if (latest.version !== data.version || latest.selected !== data.selected)
      throw Error('文件或标段已变化，请重新核对。');
    const reviews = saved(data.version);
    let previous = reviews.find((item) => item.lot === report.lot && item.signature === signature);
    const current = active();
    const stamp = () => hash([data.version, signature, previous?.revision, current?.id, data.selected]);
    if (action === 'preview' || action === 'apply') {
      if (!lot || token !== stamp()) throw Error('要求或确认记录已变化，请重新核对。');
      assertBasisEditable();
      if (primaryOnly === true) {
        if (!current) throw Error('当前已经仅使用主文件。');
      } else {
        if (data.selected && report.selectedLot !== lot) throw Error('请先选择与本次投标范围一致的标段。');
        if (!previous) throw Error('请先确认当前标段要求。');
        validateDecisions(report, previous.decisions);
      }
      const next = primaryOnly === true ? null : confirmedBasis(report, previous, data.version, data.selected);
      if (current?.id === next?.id) throw Error('已在使用当前确认的要求。');
      const plan = impactPlan();
      const expected = impactStamp(plan, current, next);
      if (action === 'apply') {
        if (impactToken !== expected) throw Error('项目内容、草稿或写作依据已变化，请重新查看影响范围。');
        if (confirmReset !== true) throw Error('请先确认切换写作依据的影响范围。');
      }
      const result = await extract({
        operation: 'increment', plan, before: current, after: next, primary,
        sameScope: current && next ? current.lot === next.lot : !!data.selected || report.lots.length === 1,
        selection: action === 'apply' ? { stamp: impactToken, keepFacts, indices } : undefined,
      });
      // 工作线程运行期间可能发生手工编辑、重新核对或切换项目，写入前再校验一次。
      const live = inputs();
      const revision = saved(live.version).find(row => row.lot === report.lot)?.revision;
      assertBasisEditable();
      if (live.version !== data.version || live.selected !== data.selected || revision !== previous?.revision ||
          expected !== impactStamp(impactPlan(), active(), next))
        throw Error('招标要求、草稿或项目内容已变化，请重新查看影响范围。');
      if (action === 'preview') return { impact: result.preview };
      commitBasis(writing, next, undefined, '切换写作依据前', result);
      return { state: loadPlan(), markdown: readTenderMarkdown(), checks: result.checks };
    }
    if (confirm) {
      assertTenderEditable();
      if (stamp() !== token) throw Error('要求或确认记录已变化，请重新核对。');
      const choices = validateDecisions(report, decisions);
      const next = {
        lot: report.lot,
        signature,
        decisions: choices,
        revision: randomUUID(),
        confirmedAt: new Date().toISOString(),
      };
      const contents = JSON.stringify({
        version: data.version,
        reviews: [...reviews.filter((item) => item.lot !== report.lot), next],
      });
      const temp = path.join(path.dirname(tenderMarkdownPath), '.requirements-' + randomUUID());
      try {
        fs.writeFileSync(temp, contents, { encoding: 'utf8', flag: 'wx' });
        snapshots.automatic('确认多份招标要求前');
        fs.renameSync(temp, target);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      previous = next;
    }
    if (previous) validateDecisions(report, previous.decisions);
    return {
      ...report,
      token: stamp(),
      decisions: previous?.decisions || [],
      confirmedAt: previous?.confirmedAt,
      writing: current && {
        lot: current.lot,
        title: current.title,
        current: current.lot === report.lot && current.review === previous?.revision,
      },
    };
  }
  // 移除已启用附件会回到主文件。只读取保留的主文件，不能让其他附件或新加入的文件成为替换依据。
  async function removalImpact(files, edits, { prepareAi, aiReview } = {}) {
    assertBasisEditable();
    const current = active();
    if (!current) throw Error('写作依据已变化，请重新打开文件管理。');
    const plan = impactPlan();
    const expected = impactStamp(plan, current, null);
    const { selected, sections } = selection();
    const result = await extract({
      operation: 'removal', files: [files[0]], sections, selected, comparePrimary: true, prepareAi, aiReview,
      plan, before: current, selection: edits, manifest: files.map(({ id, version, category, scope, contentHash }) =>
        [id, version, category, scope, contentHash]),
    });
    assertBasisEditable();
    if (expected !== impactStamp(impactPlan(), active(), null))
      throw Error('项目正文、进度或要求已变化，请重新核对。');
    return result;
  }

  function changeScope(label, update) {
    // 标段切换使用现有清理逻辑，同时移除已启用版本，切回旧标段时不能悄悄重新启用。
    if (active()) return commitBasis(writing, null, update, label);
    snapshots.automatic(label);
    update();
  }
  function basisInfo() {
    const basis = active();
    if (basis) return { id: basis.id, source: cache.source };
  }
  function hasPendingFiles() {
    return !!active() && cache.pending;
  }
  function writingSources() {
    const data = sources();
    const source = basisInfo()?.source;
    return source ? { revision: source.revision, files: data.files.slice(0, source.count) } : data;
  }
  return { review, active, removalImpact, changeScope, basisInfo, hasPendingFiles, writingSources };
}
module.exports = { createRequirementStore };
