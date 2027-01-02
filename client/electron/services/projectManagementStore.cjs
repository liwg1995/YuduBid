const fs = require('node:fs');
const path = require('node:path');
const { getProjectManagementDir } = require('../utils/paths.cjs');
const {
  clone,
  initialState,
  normalizeProfile,
  normalizeState,
  normalizeString,
  now,
  recoverInterruptedTask,
} = require('./projectManagementState.cjs');

const defaultProjectTypes = [
  'IT服务项目',
  '小程序建设',
  '系统集成',
  'SaaS 实施',
  '数据看板',
  '企业微信集成',
  '支付/会员系统',
  '运维续约项目',
  '合规上线项目',
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(file, label) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // 无法读取的已有文件不能当作空项目写回。
  }
  throw new Error(`无法读取${label}，请检查文件是否完整、是否有读取权限。`);
}

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf-8');
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* 保留原始错误 */ }
    throw error;
  }
}

function createProjectManagementStore({ app, getActiveTask = () => null, onStateChange = () => {} }) {
  const dir = () => ensureDir(getProjectManagementDir(app));
  const legacyStatePath = () => path.join(dir(), 'state.json');
  const indexPath = () => path.join(dir(), 'index.json');
  const dictionariesPath = () => path.join(dir(), 'dictionaries.json');
  const projectsDir = () => ensureDir(path.join(dir(), 'projects'));
  const statePath = (projectId) => path.join(projectsDir(), `${normalizeProjectId(projectId)}.json`);

  function normalizeProjectId(value) {
    return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120) || `pm-${Date.now()}`;
  }

  function createProjectId() {
    return normalizeProjectId(`pm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  }

  function readIndexFile() {
    if (!fs.existsSync(indexPath())) return null;
    const index = readJson(indexPath(), '项目列表');
    if (!Array.isArray(index.projects) || index.projects.some(item => !item?.id)) throw new Error('项目列表不完整，请检查索引文件。');
    return index;
  }

  function writeIndexFile(index) {
    writeJson(indexPath(), index);
  }

  function normalizeDictionaryItems(items = []) {
    return Array.from(new Set((Array.isArray(items) ? items : [])
      .map((item) => normalizeString(item, 80))
      .filter(Boolean)));
  }

  function readDictionaries() {
    const stored = fs.existsSync(dictionariesPath())
      ? readJson(dictionariesPath(), '项目分类')
      : {};
    const dictionaries = {
      projectTypes: normalizeDictionaryItems([...normalizeDictionaryItems(stored.projectTypes), ...defaultProjectTypes]),
      projectGroups: normalizeDictionaryItems(stored.projectGroups || []),
    };
    return dictionaries;
  }

  function saveDictionary(kind, items = []) {
    const current = readDictionaries();
    const key = kind === 'projectGroups' ? 'projectGroups' : 'projectTypes';
    const next = {
      ...current,
      [key]: key === 'projectTypes'
        ? normalizeDictionaryItems([...defaultProjectTypes, ...items])
        : normalizeDictionaryItems(items),
    };
    writeJson(dictionariesPath(), next);
    return next;
  }

  function upsertDictionaryItem(kind, value) {
    const item = normalizeString(value, 80);
    if (!item) return readDictionaries();
    const current = readDictionaries();
    const key = kind === 'projectGroups' ? 'projectGroups' : 'projectTypes';
    if (current[key].includes(item)) return current;
    return saveDictionary(key, [...current[key], item]);
  }

  function createBlankState(projectId, profile = {}) {
    return normalizeState({
      ...clone(initialState),
      projectId,
      created_at: now(),
      updated_at: now(),
      profile: normalizeProfile(profile),
    });
  }

  const moduleIds = Object.keys(initialState).filter(key => key.endsWith('Result')).map(key => key.slice(0, -6));

  // 索引只保存列表需要的字段，不复制档案详情、正文、输入材料和提示词。
  function indexEntry(state) {
    const { projectId, created_at, updated_at, profile } = state;
    const completedModules = moduleIds.filter(id => state[`${id}Result`].trim());
    return {
      id: projectId, created_at, updated_at,
      summary: {
        name: profile.projectName || '未命名项目',
        clientName: profile.clientName,
        vendorName: profile.vendorName,
        projectType: profile.projectType,
        projectGroup: profile.projectGroup,
        currentStage: profile.currentStage,
        completedModules,
        hasContent: Boolean(completedModules.length || state.task || state.latestPrompt ||
          Object.keys(profile).some(key => profile[key] !== initialState.profile[key]) ||
          moduleIds.some(id => Object.values(state[`${id}Input`]).some(Boolean))),
      },
    };
  }

  function ensureProjectIndex() {
    projectsDir();
    let index = readIndexFile();
    const projects = Array.isArray(index?.projects) ? index.projects : [];

    if (!projects.length) {
      // 先找回现有项目，防止索引丢失时用早期的单项目文件覆盖已有正文。
      const existing = fs.readdirSync(projectsDir()).filter(name => /^[a-zA-Z0-9_-]{1,120}\.json$/.test(name));
      if (existing.length) {
        const recovered = existing.map(name => {
          const id = path.basename(name, '.json');
          const stamp = fs.statSync(statePath(id)).mtime.toISOString();
          return { id, created_at: stamp, updated_at: stamp };
        }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        const restored = { activeProjectId: recovered[0].id, projects: recovered };
        writeIndexFile(restored);
        return restored;
      }
      const legacyState = fs.existsSync(legacyStatePath())
        ? readJson(legacyStatePath(), '历史项目文件')
        : initialState;
      const projectId = normalizeProjectId(legacyState.projectId || 'default');
      const normalized = normalizeState({
        ...clone(initialState),
        ...legacyState,
        projectId,
        created_at: legacyState.created_at || legacyState.updated_at || now(),
        updated_at: legacyState.updated_at || now(),
      });
      writeJson(statePath(projectId), normalized);
      index = {
        activeProjectId: projectId,
        projects: [indexEntry(normalized)],
      };
      writeIndexFile(index);
      return index;
    }

    const seen = new Set();
    const normalizedProjects = [];
    let repaired = false;
    for (const project of projects) {
      const id = normalizeProjectId(project.id);
      if (seen.has(id)) { repaired = true; continue; }
      seen.add(id);
      const created_at = normalizeString(project.created_at, 80) || now();
      const updated_at = normalizeString(project.updated_at, 80) || now();
      repaired ||= id !== project.id || created_at !== project.created_at || updated_at !== project.updated_at;
      normalizedProjects.push({ id, created_at, updated_at, summary: project.summary });
    }
    const activeProjectId = seen.has(index.activeProjectId) ? index.activeProjectId : normalizedProjects[0].id;
    const nextIndex = { activeProjectId, projects: normalizedProjects };
    if (repaired || activeProjectId !== index.activeProjectId) writeIndexFile(nextIndex);
    return nextIndex;
  }

  function updateProjectIndexEntry(index, state) {
    const projects = [indexEntry(state), ...index.projects.filter(project => project.id !== state.projectId)];
    writeIndexFile({ ...index, activeProjectId: state.projectId, projects });
  }

  function loadState(projectId) {
    const index = ensureProjectIndex();
    if (projectId && !index.projects.some(item => item.id === projectId)) throw new Error('项目不存在，请刷新项目列表');
    return readProject(index, projectId || index.activeProjectId, Boolean(projectId));
  }

  function readProject(index, activeProjectId, readOnly = false) {
    const filePath = statePath(activeProjectId);
    const storedState = readJson(filePath, '项目文件');
    // 早期项目可能只保存了阶段材料，仍然要能打开并补全档案。
    if (!storedState.profile && !storedState.projectId && !moduleIds.some(id =>
      typeof storedState[id + 'Result'] === 'string' || (storedState[id + 'Input'] && typeof storedState[id + 'Input'] === 'object')
    )) throw new Error('项目文件不完整，无法打开。');
    const activeTask = getActiveTask();
    const stateWithRuntimeTask = {
      ...clone(initialState),
      ...storedState,
      projectId: activeProjectId,
      task: activeProjectId === index.activeProjectId ? activeTask || storedState.task : storedState.task,
    };
    const normalized = normalizeState(
      activeProjectId === index.activeProjectId && activeTask
        ? stateWithRuntimeTask
        : recoverInterruptedTask(stateWithRuntimeTask),
    );
    if (!readOnly && normalized.task?.status !== storedState.task?.status) {
      writeJson(filePath, normalized);
    }
    return normalized;
  }

  function saveState(partial = {}, expectedProjectId, origin) {
    const index = ensureProjectIndex();
    const projectId = index.activeProjectId;
    if (expectedProjectId && expectedProjectId !== projectId) throw new Error('当前项目已切换，请重新打开项目');
    const current = readProject(index, projectId);
    const nextState = normalizeState({ ...current, ...partial, projectId, created_at: current.created_at || now(), updated_at: now() });
    if (partial.profile) {
      // 只登记本次新增/变更的选项，旧档案中的分类可能已被用户移除或重命名。
      if (nextState.profile.projectType !== current.profile.projectType) upsertDictionaryItem('projectTypes', nextState.profile.projectType);
      if (nextState.profile.projectGroup !== current.profile.projectGroup) upsertDictionaryItem('projectGroups', nextState.profile.projectGroup);
    }
    writeJson(statePath(projectId), nextState);
    updateProjectIndexEntry(index, nextState);
    onStateChange(nextState, origin);
    return nextState;
  }

  function listProjects() {
    return projectList(ensureProjectIndex());
  }

  function needsSummary(entry) {
    return !Array.isArray(entry.summary?.completedModules) || typeof entry.summary.hasContent !== 'boolean';
  }

  function readSummary(index, id) {
    try {
      return indexEntry(readProject(index, id, true)).summary;
    } catch {
      // 一个文件暂不可读时，其他项目仍可使用。下次刷新再尝试补齐。
      return null;
    }
  }

  async function listProjectsForView() {
    const index = ensureProjectIndex();
    const missing = index.projects.filter(needsSummary);
    if (!missing.length) return projectList(index);

    // 旧索引补齐期间允许窗口继续响应。只读旧文件；切换、保存或删除过的条目以最新索引为准。
    const entries = new Map();
    let start = performance.now();
    for (const { id } of missing) {
      entries.set(id, readSummary(index, id));
      if (performance.now() - start >= 6) {
        await new Promise(resolve => setImmediate(resolve));
        start = performance.now();
      }
    }
    const latest = ensureProjectIndex();
    return projectList(latest, entries);
  }

  function projectList(index, entries = new Map()) {
    // 升级前的项目第一次列出时补齐摘要，沿用同一份索引，只回写一次。
    let upgraded = false;
    const projects = index.projects.map(entry => {
      if (needsSummary(entry)) {
        const summary = entries.has(entry.id) ? entries.get(entry.id) : readSummary(index, entry.id);
        if (summary) {
          entry.summary = summary;
          upgraded = true;
        } else {
          entry = { ...entry, summary: {
            name: `暂时无法读取的项目（${entry.id}）`, clientName: '', vendorName: '', projectType: '',
            projectGroup: '', currentStage: '', completedModules: [], hasContent: true,
          } };
        }
      }
      const { id, created_at, updated_at, summary } = entry;
      return { ...summary, id, created_at, updated_at, isActive: id === index.activeProjectId,
        completedCount: summary.completedModules.length };
    }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    if (upgraded) writeIndexFile(index);
    return { activeProjectId: index.activeProjectId, running: Boolean(getActiveTask()), projects };
  }

  function createProject(payload = {}) {
    const index = ensureProjectIndex();
    const projectId = createProjectId();
    const profile = normalizeProfile({
      ...(payload.profile || {}),
      projectName: payload.projectName || payload.profile?.projectName || '',
    });
    upsertDictionaryItem('projectTypes', profile.projectType);
    upsertDictionaryItem('projectGroups', profile.projectGroup);
    const nextState = createBlankState(projectId, profile);
    writeJson(statePath(projectId), nextState);
    const nextIndex = {
      activeProjectId: projectId,
      projects: [indexEntry(nextState), ...index.projects],
    };
    writeIndexFile(nextIndex);
    onStateChange(nextState);
    return { state: nextState, projects: projectList(nextIndex) };
  }

  function switchProject(projectId) {
    const targetProjectId = normalizeProjectId(projectId);
    const index = ensureProjectIndex();
    if (!index.projects.some((project) => project.id === targetProjectId)) throw new Error('未找到要进入的项目');
    const nextIndex = { ...index, activeProjectId: targetProjectId };
    const state = readProject(nextIndex, targetProjectId);
    if (index.activeProjectId !== targetProjectId) writeIndexFile(nextIndex);
    onStateChange(state);
    return state;
  }

  function deleteProject(projectId) {
    return deleteProjects([projectId], true);
  }

  function deleteProjects(projectIds = [], requireMatch = false) {
    const ids = new Set(Array.isArray(projectIds) ? projectIds.filter(id => typeof id === 'string' && id) : []);
    if (!ids.size) throw new Error('请选择要删除的项目');
    const index = ensureProjectIndex();
    const remaining = index.projects.filter(item => !ids.has(item.id));
    if (remaining.length === index.projects.length) {
      if (requireMatch) throw new Error('未找到要删除的项目');
      return { success: true, state: readProject(index, index.activeProjectId), projects: projectList(index) };
    }

    let state;
    if (!remaining.length) {
      state = createBlankState(createProjectId());
      writeJson(statePath(state.projectId), state);
      remaining.push(indexEntry(state));
    }
    const activeProjectId = ids.has(index.activeProjectId) ? remaining[0].id : index.activeProjectId;
    const nextIndex = { activeProjectId, projects: remaining };
    state ||= readProject(nextIndex, activeProjectId);
    // 先确保新索引可写，删除时仅处理已登记且明确选中的项目。
    writeIndexFile(nextIndex);
    const failed = new Set();
    for (const entry of index.projects) {
      if (!ids.has(entry.id)) continue;
      try { fs.rmSync(statePath(entry.id), { force: true }); }
      catch { failed.add(entry.id); }
    }
    if (failed.size) {
      const kept = index.projects.filter(entry => !ids.has(entry.id) || failed.has(entry.id));
      const active = kept.some(entry => entry.id === index.activeProjectId) ? index.activeProjectId : kept[0].id;
      writeIndexFile({ activeProjectId: active, projects: kept });
      if (!index.projects.some(entry => entry.id === state.projectId)) fs.rmSync(statePath(state.projectId), { force: true });
      throw new Error(`有 ${failed.size} 个项目未能删除，已保留在列表。请检查文件占用或写入权限后重试。`);
    }
    onStateChange(state);
    return { success: true, state, projects: projectList(nextIndex) };
  }

  function clear(expectedProjectId) {
    const index = ensureProjectIndex();
    if (expectedProjectId && expectedProjectId !== index.activeProjectId) throw new Error('当前项目已切换，请重新打开项目');
    const current = readProject(index, index.activeProjectId);
    const nextState = createBlankState(current.projectId);
    nextState.created_at = current.created_at;
    writeJson(statePath(current.projectId), nextState);
    updateProjectIndexEntry(index, nextState);
    onStateChange(nextState);
    return { success: true, state: nextState };
  }

  return {
    clear,
    createProject,
    deleteProject,
    deleteProjects,
    listProjects,
    listProjectsForView,
    loadState,
    readDictionaries,
    saveDictionary,
    saveState,
    switchProject,
    upsertDictionaryItem,
  };
}

module.exports = { createProjectManagementStore };
