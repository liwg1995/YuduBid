const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf-8');
}

function caseName(state, fallback = '未命名软著项目') {
  return String(state?.fields?.softwareName || state?.project?.name || fallback).trim().slice(0, 80) || fallback;
}

function createSoftwareCopyrightCaseStore({ rootDir }) {
  const casesRoot = `${rootDir}-cases`;
  const indexPath = path.join(casesRoot, 'index.json');

  function assertSafePaths() {
    if (!path.basename(rootDir) || rootDir === path.parse(rootDir).root || casesRoot === rootDir) {
      throw new Error('软著项目工作区路径无效');
    }
  }

  function caseDir(id) {
    if (!/^[a-f0-9-]{20,80}$/i.test(String(id || ''))) throw new Error('软著项目标识无效');
    return path.join(casesRoot, id);
  }

  function readIndex() {
    return readJson(indexPath, { activeCaseId: '', cases: [] });
  }

  function saveIndex(index) {
    const temp = `${indexPath}.writing`;
    writeJson(temp, index);
    fs.renameSync(temp, indexPath);
    return index;
  }

  function createMetadata(state, overrides = {}) {
    const createdAt = new Date().toISOString();
    return {
      id: overrides.id || crypto.randomUUID(),
      name: overrides.name || caseName(state),
      softwareName: String(state?.fields?.softwareName || ''),
      version: String(state?.fields?.version || 'V1.0'),
      projectPath: String(state?.project?.path || ''),
      step: String(state?.step || 'setup'),
      draftConfirmed: Boolean(state?.draftConfirmed),
      archived: Boolean(overrides.archived),
      createdAt: overrides.createdAt || createdAt,
      updatedAt: overrides.updatedAt || createdAt,
    };
  }

  function ensureMigrated(state) {
    assertSafePaths();
    ensureDir(casesRoot);
    const current = readIndex();
    if (current.activeCaseId && current.cases?.length) return current;
    const metadata = createMetadata(state);
    return saveIndex({ activeCaseId: metadata.id, cases: [metadata] });
  }

  function touch(state) {
    const index = ensureMigrated(state);
    const updatedAt = new Date().toISOString();
    index.cases = index.cases.map((item) => item.id === index.activeCaseId ? {
      ...item,
      name: item.name === '未命名软著项目' ? caseName(state, item.name) : item.name,
      softwareName: String(state?.fields?.softwareName || ''),
      version: String(state?.fields?.version || 'V1.0'),
      projectPath: String(state?.project?.path || ''),
      step: String(state?.step || 'setup'),
      draftConfirmed: Boolean(state?.draftConfirmed),
      updatedAt,
    } : item);
    saveIndex(index);
    return index;
  }

  // A pending index still points at the original case. If the process exits
  // between the two renames, put that case back before reading state.json.
  function rollbackSwitch({ pendingSwitch, ...index }) {
    const incoming = `${caseDir(pendingSwitch)}.incoming`;
    const previous = caseDir(index.activeCaseId);
    if (!fs.existsSync(incoming)) fs.renameSync(rootDir, incoming);
    if (fs.existsSync(previous)) fs.renameSync(previous, rootDir);
    saveIndex(index);
    return incoming;
  }

  const interrupted = readIndex();
  if (interrupted.pendingSwitch) {
    assertSafePaths();
    const staging = rollbackSwitch(interrupted);
    fs.promises.rm(staging, { recursive: true, force: true }).catch(error => console.warn('软著临时目录清理失败', error.code));
  }

  // Prepare the incoming copy off the main thread. Keep the previous project
  // in place until copying succeeds, then exchange directories on one volume.
  let switching = false;
  async function activate(index, next, { blank, source, deleting = false }) {
    if (switching) throw new Error('正在切换软著项目，请稍后再试');
    const previous = caseDir(index.activeCaseId);
    const pending = { ...index, pendingSwitch: crypto.randomUUID() };
    const incoming = `${caseDir(pending.pendingSwitch)}.incoming`;
    const backup = `${previous}.previous-${pending.pendingSwitch}`;
    const revision = () => {
      const { mtimeNs, ino } = fs.statSync(indexPath, { bigint: true });
      return `${ino}:${mtimeNs}`;
    };
    const started = revision();
    switching = true;
    try {
      if (blank) {
        writeJson(path.join(incoming, 'state.json'), { ...blank, updated_at: new Date().toISOString() });
      } else {
        if (!source || !fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) throw new Error('软著项目档案不存在或已损坏');
        await fs.promises.cp(source, incoming, { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
      }
      if (started !== revision()) throw new Error('复制期间项目已更新，请重新操作');
      ensureDir(rootDir);
      // A former snapshot of the active project can be stale. Never remove
      // the live workspace to make room for a new one.
      const replace = fs.existsSync(previous);
      if (replace) fs.renameSync(previous, backup);
      saveIndex(pending);
      try {
        fs.renameSync(rootDir, previous);
        fs.renameSync(incoming, rootDir);
        saveIndex(next);
      } catch (error) {
        rollbackSwitch(pending);
        throw error;
      }
      if (replace) await fs.promises.rm(backup, { recursive: true, force: true, maxRetries: 3 })
        .catch(error => console.warn('软著旧快照清理失败', error.code));
      if (deleting) await fs.promises.rm(previous, { recursive: true, force: true, maxRetries: 3 });
    } finally {
      switching = false;
      if (fs.existsSync(incoming) && !readIndex().pendingSwitch) await fs.promises.rm(incoming, { recursive: true, force: true });
    }
  }

  // A new installation has an empty active slot for legacy single-project
  // callers. Reuse it only if neither the workspace nor source prep has data.
  function isFirstUse(index) {
    const item = index.cases[0];
    if (index.cases.length !== 1 || item.archived || item.name !== '未命名软著项目'
      || item.projectPath || item.softwareName || item.step !== 'setup' || fs.existsSync(caseDir(item.id))) return false;
    if (!fs.existsSync(rootDir)) return true;
    return fs.readdirSync(rootDir).every(name => name === 'code-generation'
      && fs.statSync(path.join(rootDir, name), { throwIfNoEntry: false })?.isDirectory()
      && fs.readdirSync(path.join(rootDir, name)).length === 0);
  }

  function list(state, includeArchived = true) {
    const index = ensureMigrated(state);
    return {
      activeCaseId: index.activeCaseId,
      firstUse: isFirstUse(index),
      cases: index.cases
        .filter((item) => includeArchived || !item.archived)
        .sort((a, b) => Number(a.archived) - Number(b.archived) || String(b.updatedAt).localeCompare(String(a.updatedAt))),
    };
  }

  async function create(state, blankState, name) {
    const index = ensureMigrated(state);
    const metadata = createMetadata(blankState, { name: String(name || '').trim().slice(0, 80) || '未命名软著项目' });
    if (isFirstUse(index) && blankState.fields.softwareName) {
      metadata.id = index.activeCaseId;
      writeJson(path.join(rootDir, 'state.json'), { ...blankState, updated_at: new Date().toISOString() });
      saveIndex({ activeCaseId: metadata.id, cases: [metadata] });
      return metadata;
    }
    await activate(index, { activeCaseId: metadata.id, cases: [...index.cases, metadata] }, { blank: blankState });
    return metadata;
  }

  async function switchTo(state, id) {
    const index = ensureMigrated(state);
    const target = index.cases.find((item) => item.id === id);
    if (!target || target.archived) throw new Error('目标软著项目不存在或已归档');
    if (id === index.activeCaseId) return target;
    await activate(index, { ...index, activeCaseId: id }, { source: caseDir(id) });
    return target;
  }

  async function duplicate(state, id, name) {
    const index = ensureMigrated(state);
    const sourceMeta = index.cases.find((item) => item.id === id);
    if (!sourceMeta) throw new Error('待复制的软著项目不存在');
    const source = id === index.activeCaseId ? rootDir : caseDir(id);
    const metadata = createMetadata(readJson(path.join(source, 'state.json'), {}), {
      name: String(name || '').trim().slice(0, 80) || `${sourceMeta.name} 副本`,
    });
    await activate(index, { activeCaseId: metadata.id, cases: [...index.cases, metadata] }, { source });
    return metadata;
  }

  async function remove(state, blankState, id) {
    if (switching) throw new Error('正在切换软著项目，请稍后再试');
    const index = ensureMigrated(state);
    const target = index.cases.find((item) => item.id === id);
    if (!target) throw new Error('待删除的软著项目不存在');

    const remainingCases = index.cases.filter((item) => item.id !== id);
    if (id !== index.activeCaseId) {
      const source = caseDir(id);
      saveIndex({ ...index, cases: remainingCases });
      await fs.promises.rm(source, { recursive: true, force: true });
      return target;
    }

    let nextCases = remainingCases;
    let nextActive = remainingCases
      .filter((item) => !item.archived)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    if (!nextActive && remainingCases.length) {
      nextActive = remainingCases.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
      nextCases = remainingCases.map((item) => item.id === nextActive.id ? { ...item, archived: false, updatedAt: new Date().toISOString() } : item);
      nextActive = nextCases.find((item) => item.id === nextActive.id);
    }

    if (!nextActive) {
      nextActive = createMetadata(blankState, { name: '未命名软著项目' });
      nextCases = [nextActive];
    }
    await activate(index, { activeCaseId: nextActive.id, cases: nextCases }, {
      deleting: true, ...(!remainingCases.length ? { blank: blankState } : { source: caseDir(nextActive.id) }),
    });
    return target;
  }

  function rename(state, id, name) {
    const index = ensureMigrated(state);
    const nextName = String(name || '').trim().slice(0, 80);
    if (!nextName) throw new Error('项目名称不能为空');
    if (!index.cases.some((item) => item.id === id)) throw new Error('软著项目不存在');
    index.cases = index.cases.map((item) => item.id === id ? { ...item, name: nextName, updatedAt: new Date().toISOString() } : item);
    saveIndex(index);
    return index.cases.find((item) => item.id === id);
  }

  function setArchived(state, id, archived) {
    const index = ensureMigrated(state);
    const target = index.cases.find((item) => item.id === id);
    if (!target) throw new Error('软著项目不存在');
    if (archived && id === index.activeCaseId) throw new Error('当前项目不能直接归档，请先切换到其他项目');
    index.cases = index.cases.map((item) => item.id === id ? { ...item, archived: Boolean(archived), updatedAt: new Date().toISOString() } : item);
    saveIndex(index);
    return index.cases.find((item) => item.id === id);
  }

  return { create, duplicate, ensureMigrated, list, remove, rename, setArchived, switchTo, touch };
}

module.exports = { createSoftwareCopyrightCaseStore };
