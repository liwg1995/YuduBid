const fs = require('node:fs');
const path = require('node:path');
const { dialog } = require('electron');
const { getCodeGenerationDir, getSoftwareCopyrightDir } = require('../utils/paths.cjs');
const { analyzeProject, scanProject } = require('./softwareCopyrightSource.cjs');
const { detectProjectTechnologies } = require('./softwareProjectTechnologyDetector.cjs');
const TARGET_LINES = 60 * 50;

const initialState = {
  project: null,
  analysis: null,
  selectedPaths: [],
  sortMode: 'smart',
  scannedAt: '',
  confirmed: false,
  confirmedAt: '',
  updated_at: '',
};

function now() {
  return new Date().toISOString();
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function createDefaultSelectedPaths(analysis) {
  const selected = [];
  let lines = 0;
  for (const item of analysis.candidates || []) {
    if (item.category === '样式' && lines < TARGET_LINES) continue;
    selected.push(item.path);
    lines += item.line_count + 2;
    if (lines >= TARGET_LINES) break;
  }
  return selected.length ? selected : (analysis.candidates || []).slice(0, 20).map((item) => item.path);
}

function normalizeSelectedPaths(analysis, selectedPaths) {
  const available = new Set((analysis?.candidates || []).map((item) => item.path));
  return Array.from(new Set((Array.isArray(selectedPaths) ? selectedPaths : [])
    .map((item) => String(item || '').trim())
    .filter((item) => available.has(item))));
}

function orderSelectedPaths(analysis, selectedPaths, sortMode = 'smart') {
  const normalized = normalizeSelectedPaths(analysis, selectedPaths);
  if (sortMode === 'manual') return normalized;
  const selected = new Set(normalized);
  const candidates = (analysis?.candidates || []).filter((item) => selected.has(item.path));
  if (sortMode === 'path') {
    candidates.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
  }
  return candidates.map((item) => item.path);
}

function selectionSummary(analysis, selectedPaths) {
  const byPath = new Map((analysis?.candidates || []).map((item) => [item.path, item]));
  const selectedFiles = (selectedPaths || []).map((filePath) => byPath.get(filePath)).filter(Boolean);
  // 与文件树一致，统计清洗前真实行数，不计入旧版文件分隔行。
  const selectedLineCount = selectedFiles.reduce((sum, item) => sum + item.line_count, 0);
  return {
    selectedCount: selectedFiles.length,
    selectedLineCount,
    estimatedPages: Math.ceil(selectedLineCount / 50),
    selectedFiles,
  };
}

function createCodeGenerationService({ app }) {
  const legacyRootDir = getCodeGenerationDir(app);
  const rootDir = path.join(getSoftwareCopyrightDir(app), 'code-generation');
  const statePath = path.join(rootDir, 'state.json');
  const legacyStatePath = path.join(legacyRootDir, 'state.json');
  const migrationMarkerPath = path.join(legacyRootDir, '.migrated-to-software-project');

  function migrateLegacyState() {
    if (fs.existsSync(statePath) || !fs.existsSync(legacyStatePath) || fs.existsSync(migrationMarkerPath)) return;
    ensureDir(rootDir);
    fs.copyFileSync(legacyStatePath, statePath);
    writeJson(migrationMarkerPath, { migratedAt: now(), target: statePath });
  }

  function loadState() {
    ensureDir(rootDir);
    migrateLegacyState();
    const saved = readJson(statePath, null);
    let next = { ...initialState, ...(saved || {}) };
    const projectDir = next.project?.path || next.analysis?.projectRoot;
    if (projectDir && fs.existsSync(projectDir) && next.analysis && !next.analysis.technologiesScanned && !next.analysis.frameworks?.length) {
      const technology = detectProjectTechnologies(projectDir, next.analysis.candidates || []);
      if (technology.frameworks.length) {
        next = {
          ...next,
          analysis: {
            ...next.analysis,
            frameworks: technology.frameworks,
            packageName: next.analysis.packageName || technology.packageJson?.name || '',
            packageVersion: next.analysis.packageVersion || technology.packageJson?.version || '',
          },
          updated_at: now(),
        };
        writeJson(statePath, next);
      }
    }
    return {
      ...next,
      summary: selectionSummary(next.analysis, next.selectedPaths),
    };
  }

  function saveState(partial) {
    const previous = loadState();
    const next = {
      ...previous,
      ...partial,
      updated_at: now(),
    };
    delete next.summary;
    writeJson(statePath, next);
    return loadState();
  }

  function workspaceRevision() {
    const index = readJson(`${getSoftwareCopyrightDir(app)}-cases/index.json`, {});
    return [index.activeCaseId, fs.existsSync(statePath) && fs.statSync(statePath).mtimeMs].join(':');
  }

  async function scan(projectDir, revision) {
    const analysis = await scanProject(projectDir);
    if (workspaceRevision() !== revision) throw new Error('项目已变更，请重新扫描');
    return analysis;
  }

  return {
    loadState,
    // Reuse the current project's analysis instead of opening the picker and
    // scanning again when the user chooses individual files in the workbench.
    confirmProjectSelection(project, analysis, selection) {
      const sortMode = ['smart', 'path', 'manual'].includes(selection.sortMode) ? selection.sortMode : 'smart';
      const selectedPaths = orderSelectedPaths(analysis, selection.selectedPaths, sortMode);
      if (!selectedPaths.length) throw new Error('请至少选择一个源码文件');
      return saveState({ project, analysis, selectedPaths, sortMode, scannedAt: now(), confirmed: true, confirmedAt: now() });
    },
    async selectProject() {
      const revision = workspaceRevision();
      const result = await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择需要整理软著代码素材的项目目录' });
      if (result.canceled || !result.filePaths?.[0]) {
        return { success: false, message: '已取消选择', state: loadState() };
      }
      const projectDir = result.filePaths[0];
      const analysis = await scan(projectDir, revision);
      const selectedPaths = createDefaultSelectedPaths(analysis);
      const state = saveState({
        project: { path: projectDir, name: path.basename(projectDir) },
        analysis,
        selectedPaths,
        sortMode: 'smart',
        scannedAt: now(),
        confirmed: false,
        confirmedAt: '',
      });
      return { success: true, state };
    },
    updateSelection(payload = {}) {
      const current = loadState();
      const sortMode = ['smart', 'path', 'manual'].includes(payload.sortMode) ? payload.sortMode : current.sortMode;
      const requestedPaths = Array.isArray(payload.selectedPaths) ? payload.selectedPaths : current.selectedPaths;
      const selectedPaths = orderSelectedPaths(current.analysis, requestedPaths, sortMode);
      return saveState({ selectedPaths, sortMode, confirmed: false, confirmedAt: '' });
    },
    async rescan() {
      const current = loadState();
      const projectDir = current.project?.path;
      if (!projectDir || !fs.existsSync(projectDir)) {
        throw new Error('当前项目目录不可用，请重新选择项目');
      }
      const analysis = await scan(projectDir, workspaceRevision());
      const preserved = normalizeSelectedPaths(analysis, current.selectedPaths);
      const selectedPaths = orderSelectedPaths(
        analysis,
        preserved.length ? preserved : createDefaultSelectedPaths(analysis),
        current.sortMode,
      );
      return saveState({
        analysis,
        selectedPaths,
        scannedAt: now(),
        confirmed: false,
        confirmedAt: '',
      });
    },
    confirmSelection() {
      const current = loadState();
      if (!current.project || !current.analysis) {
        throw new Error('请先选择项目并扫描源码');
      }
      if (!current.selectedPaths?.length) {
        throw new Error('请至少选择一个源码文件');
      }
      return saveState({ confirmed: true, confirmedAt: now() });
    },
    clear() {
      const next = { ...initialState, updated_at: now() };
      writeJson(statePath, next);
      return { success: true, state: loadState() };
    },
    getConfirmedMaterials() {
      const state = loadState();
      if (!state.confirmed || !state.project || !state.analysis || !state.selectedPaths?.length) {
        return null;
      }
      return {
        project: state.project,
        analysis: state.analysis,
        selectedFiles: state.summary.selectedFiles,
        confirmedAt: state.confirmedAt,
        summary: state.summary,
      };
    },
  };
}

module.exports = {
  analyzeProject,
  createDefaultSelectedPaths,
  createCodeGenerationService,
  normalizeSelectedPaths,
  orderSelectedPaths,
  selectionSummary,
};
