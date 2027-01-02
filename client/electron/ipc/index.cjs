const { createFactoryService } = require('../services/factoryService.cjs');
const { registerFactoryIpc } = require('./factoryIpc.cjs');
const { registerStorageIpc } = require('./storageIpc.cjs');
const { createStorageSpaceService } = require('../services/storageSpaceService.cjs');
const { createFullBlindCheckController } = require('../services/blind-check-upstream/controller.cjs');
const { registerFullBlindCheckIpc } = require('./fullBlindCheckIpc.cjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { shouldIncludePrerelease } = require('../services/releaseMetadataService.cjs');
const { fetchLatestReleaseInfo, fetchReleaseHistory } = require('../services/releaseCatalogService.cjs');
const { BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require('electron');
const { setWindowTheme } = require('../services/windowThemeService.cjs');
const { setAppIcon } = require('../services/appIconService.cjs');
const { registerAiIpc } = require('./aiIpc.cjs');
const { registerAgentIpc } = require('./agentIpc.cjs');
const { registerBidOpportunityIpc } = require('./bidOpportunityIpc.cjs');
const { registerCodeGenerationIpc } = require('./codeGenerationIpc.cjs');
const { registerCredentialLibraryIpc } = require('./credentialLibraryIpc.cjs');
const { registerConfigIpc } = require('./configIpc.cjs');
const { registerDuplicateCheckIpc } = require('./duplicateCheckIpc.cjs');
const { registerExportIpc } = require('./exportIpc.cjs');
const { registerFeasibilityReportIpc } = require('./feasibilityReportIpc.cjs');
const { registerFileIpc } = require('./fileIpc.cjs');
const { registerGrantApplicationIpc } = require('./grantApplicationIpc.cjs');
const { registerKnowledgeBaseIpc } = require('./knowledgeBaseIpc.cjs');
const { registerOfficialDocumentIpc } = require('./officialDocumentIpc.cjs');
const { registerPatentGenerationIpc } = require('./patentGenerationIpc.cjs');
const { registerPluginIpc } = require('./pluginIpc.cjs');
const { registerPresalesWorkbenchIpc } = require('./presalesWorkbenchIpc.cjs');
const { registerProjectManagementIpc } = require('./projectManagementIpc.cjs');
const { registerRejectionCheckIpc } = require('./rejectionCheckIpc.cjs');
const { registerSoftwareCopyrightIpc } = require('./softwareCopyrightIpc.cjs');
const { registerTaskIpc } = require('./taskIpc.cjs');
const { registerSystemFontIpc } = require('./systemFontIpc.cjs');
const { registerTemplateIpc } = require('./templateIpc.cjs');
const { registerTechnicalPlanIpc } = require('./technicalPlanIpc.cjs');
const { registerThesisTutorIpc } = require('./thesisTutorIpc.cjs');
const { createAiService } = require('../services/aiService.cjs');
const { createBidOpportunityService } = require('../services/bidOpportunityService.cjs');
const { createCodeGenerationService } = require('../services/codeGenerationService.cjs');
const { createCredentialLibraryService } = require('../services/credentialLibraryService.cjs');
const { createCheckResultExportService } = require('../services/checkResultExportService.cjs');
const { createConfigStore } = require('../services/configStore.cjs');
const { createDuplicateCheckService } = require('../services/duplicateCheckService.cjs');
const { createDuplicateCheckStore } = require('../services/duplicateCheckStore.cjs');
const { createExportService } = require('../services/exportService.cjs');
const { createFeasibilityReportStoreRouter } = require('../services/feasibilityReportStoreRouter.cjs');
const { createFeasibilityReportTaskService } = require('../services/feasibilityReportTaskService.cjs');
const { createFileService } = require('../services/fileService.cjs');
const { createGrantApplicationService } = require('../services/grantApplicationService.cjs');
const { createKnowledgeBaseService } = require('../services/knowledgeBaseService.cjs');
const { createKnowledgeBaseStore } = require('../services/knowledgeBaseStore.cjs');
const { createKnowledgeImageService } = require('../services/knowledgeImageService.cjs');
const { createLocalImageRenderService } = require('../services/localImageRenderService.cjs');
const { createOfficialDocumentService } = require('../services/officialDocumentService.cjs');
const { createPatentGenerationService } = require('../services/patentGenerationService.cjs');
const { createPluginManager } = require('../plugins/pluginManager.cjs');
const { registerBidReviewCapabilities } = require('../plugins/bidReviewCapabilities.cjs');
const { registerFeasibilityReportCapabilities } = require('../plugins/feasibilityReportCapabilities.cjs');
const { registerTechnicalPlanCapabilities } = require('../plugins/technicalPlanCapabilities.cjs');
const { registerKnowledgeBaseCapabilities } = require('../plugins/knowledgeBaseCapabilities.cjs');
const { registerBidOpportunityCapabilities } = require('../plugins/bidOpportunityCapabilities.cjs');
const { createPresalesWorkbenchService } = require('../services/presalesWorkbenchService.cjs');
const { createProjectManagementService } = require('../services/projectManagementService.cjs');
const { createRejectionCheckStore } = require('../services/rejectionCheckStore.cjs');
const { createSoftwareCopyrightService } = require('../services/softwareCopyrightService.cjs');
const { createSqliteDatabase } = require('../services/sqliteDatabase.cjs');
const { createTaskService } = require('../services/taskService.cjs');
const { createSystemFontService } = require('../services/systemFontService.cjs');
const { createTemplateStore } = require('../services/templateStore.cjs');
const { createTechnicalPlanStore } = require('../services/technicalPlanStore.cjs');
const { createTechnicalDiagramService } = require('../services/technicalDiagramService.cjs');
const { createThesisTutorService } = require('../services/thesisTutorService.cjs');
const { createUsageStatsStore } = require('../services/usageStatsStore.cjs');
const { createAgentHost } = require('../agents/agentHost.cjs');
const { registerUsageStatsIpc } = require('./usageStatsIpc.cjs');
const { createAppLogger } = require('../utils/appLogger.cjs');

function normalizeTechnicalPlanWorkflowKind(value) {
  return value === 'existing-plan-expansion' ? 'existing-plan-expansion' : 'technical-plan';
}

function pickTechnicalPlanWorkflowKind(value) {
  if (typeof value === 'string') {
    return normalizeTechnicalPlanWorkflowKind(value);
  }
  return normalizeTechnicalPlanWorkflowKind(value?.workflowKind || value?.workflow_kind);
}

function createScopedApp(app, scopeName) {
  return {
    getPath(name) {
      if (name === 'userData') {
        return path.join(app.getPath('userData'), scopeName);
      }
      return app.getPath(name);
    },
    once: (...args) => app.once(...args),
  };
}

function createTechnicalPlanStoreRouter({ app, aiService, fileService, technicalPlanStore, existingPlanExpansionStore, knowledgeBaseStore, templateStore, credentialLibraryService }) {
  const registryPath = path.join(app.getPath('userData'), 'workspace', 'technical-plan', 'projects.json');
  const storeCache = new Map();
  const legacyProjectNames = {
    'technical-plan': '历史技术方案项目',
    'existing-plan-expansion': '历史已有方案扩写项目',
  };
  const baseStores = {
    'technical-plan': technicalPlanStore,
    'existing-plan-expansion': existingPlanExpansionStore,
  };
  const normalizeProjectId = (value) => {
    const normalized = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return normalized || 'default';
  };
  const createProjectId = () => `tp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const now = () => new Date().toISOString();
  const stripFileExt = (value) => String(value || '').trim().replace(/\.[^.\\/]+$/, '');
  const hasTechnicalPlanData = (state = {}) => Boolean(
    state.tenderFile
    || state.originalPlanFile
    || state.outlineData
    || state.globalFacts?.length
    || Object.keys(state.bidAnalysisTasks || {}).length
    || Object.keys(state.contentGenerationSections || {}).length
    || state.bidAnalysisTask
    || state.outlineGenerationTask
    || state.globalFactsTask
    || state.contentGenerationTask
  );
  const getLegacyProjectName = (workflowKind) => {
    const state = baseStores[workflowKind]?.loadTechnicalPlan?.() || {};
    const outlineName = String(state.outlineData?.project_name || '').trim();
    const tenderName = stripFileExt(state.tenderFile?.fileName);
    const originalName = stripFileExt(state.originalPlanFile?.fileName);
    return outlineName || tenderName || originalName || legacyProjectNames[workflowKind];
  };
  const getLegacyProject = (workflowKind, timestamp = now()) => {
    const state = baseStores[workflowKind]?.loadTechnicalPlan?.() || {};
    if (!hasTechnicalPlanData(state)) return null;
    return {
      id: 'default',
      workflowKind,
      name: getLegacyProjectName(workflowKind),
      created_at: timestamp,
      updated_at: state.tenderFile?.updatedAt || state.originalPlanFile?.updatedAt || timestamp,
      isLegacy: true,
    };
  };
  const readRegistry = () => {
    const timestamp = now();
    const fallback = {
      activeProjectIds: {},
      projects: ['technical-plan', 'existing-plan-expansion'].map((workflowKind) => getLegacyProject(workflowKind, timestamp)).filter(Boolean),
    };
    if (!fs.existsSync(registryPath)) {
      return fallback;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
      return {
        activeProjectIds: {
          ...fallback.activeProjectIds,
          ...(parsed?.activeProjectIds || {}),
        },
        projects: Array.isArray(parsed?.projects) ? parsed.projects : fallback.projects,
      };
    } catch {
      return fallback;
    }
  };
  const writeRegistry = (registry) => {
    fs.mkdirSync(path.dirname(registryPath), { recursive: true });
    fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2), 'utf-8');
  };
  const ensureRegistry = () => {
    const registry = readRegistry();
    let changed = false;
    for (const workflowKind of ['technical-plan', 'existing-plan-expansion']) {
      const legacyProject = getLegacyProject(workflowKind);
      const legacyIndex = registry.projects.findIndex((project) => project.workflowKind === workflowKind && project.id === 'default');
      if (legacyProject && legacyIndex < 0) {
        registry.projects.unshift(legacyProject);
        changed = true;
      } else if (legacyProject && legacyIndex >= 0 && legacyProjectNames[workflowKind] !== registry.projects[legacyIndex].name && /^默认/.test(registry.projects[legacyIndex].name || '')) {
        registry.projects[legacyIndex] = { ...registry.projects[legacyIndex], name: legacyProject.name, isLegacy: true };
        changed = true;
      } else if (!legacyProject && legacyIndex >= 0 && /^默认/.test(registry.projects[legacyIndex].name || '')) {
        registry.projects.splice(legacyIndex, 1);
        changed = true;
      }
      if (!registry.activeProjectIds?.[workflowKind] && registry.projects.some((project) => project.workflowKind === workflowKind)) {
        registry.activeProjectIds = {
          ...(registry.activeProjectIds || {}),
          [workflowKind]: registry.projects.find((project) => project.workflowKind === workflowKind)?.id,
        };
        changed = true;
      }
    }
    if (changed || !fs.existsSync(registryPath)) {
      writeRegistry(registry);
    }
    return registry;
  };
  // 删除时不能将缺失或无效的目标回退到历史项目。
  const requireDeletionTarget = (payload) => {
    const workflowKind = payload.workflowKind || payload.workflow_kind;
    const projectId = payload.projectId || payload.project_id;
    if (workflowKind !== normalizeTechnicalPlanWorkflowKind(workflowKind) ||
        !projectId || projectId !== normalizeProjectId(projectId)) {
      throw new Error('请明确选择要操作的项目');
    }
    return { workflowKind, projectId };
  };
  const getProjectFromPayload = (value) => {
    const workflowKind = pickTechnicalPlanWorkflowKind(value);
    const registry = ensureRegistry();
    const requested = typeof value === 'object' && value ? value.projectId || value.project_id : undefined;
    const projectId = normalizeProjectId(requested || registry.activeProjectIds?.[workflowKind] || registry.projects.find((item) => item.workflowKind === workflowKind)?.id);
    if (requested && projectId !== 'default' && !registry.projects.some((item) => item.workflowKind === workflowKind && item.id === projectId)) throw new Error('项目不存在或已删除，请重新选择项目');
    const project = registry.projects.find((item) => item.workflowKind === workflowKind && item.id === projectId)
      || registry.projects.find((item) => item.workflowKind === workflowKind && item.id === 'default')
      || { id: 'default', workflowKind, name: legacyProjectNames[workflowKind] };
    return { workflowKind, projectId: project.id, project };
  };
  const createProjectStore = (workflowKind, projectId) => {
    if (projectId === 'default') {
      return { store: baseStores[workflowKind], database: null };
    }
    const scopeName = path.join('technical-plan-projects', workflowKind, normalizeProjectId(projectId));
    const scopedApp = createScopedApp(app, scopeName);
    const database = createSqliteDatabase(scopedApp, app);
    const store = createTechnicalPlanStore({ app: scopedApp, db: database.db, fileService, knowledgeBaseStore, credentialLibraryService });
    if (workflowKind === 'existing-plan-expansion') {
      store.switchWorkflowKind('existing-plan-expansion');
    }
    return { store, database };
  };
  const pickStore = (value) => {
    const { workflowKind, projectId } = getProjectFromPayload(value);
    const key = `${workflowKind}:${projectId}`;
    if (!storeCache.has(key)) {
      storeCache.set(key, createProjectStore(workflowKind, projectId));
    }
    return storeCache.get(key).store;
  };
  const withProjectMeta = (state, value) => {
    const { workflowKind, projectId, project } = getProjectFromPayload(value);
    return {
      ...state,
      workflowKind,
      projectId,
      projectName: project.name || legacyProjectNames[workflowKind],
      initialExportTemplateId: project.initialExportTemplateId,
    };
  };
  const withoutWorkflowKind = (payload = {}) => {
    const { workflowKind: _workflowKind, workflow_kind: _workflowKindSnake, projectId: _projectId, project_id: _projectIdSnake, ...rest } = payload || {};
    return rest;
  };
  const collectGeneratedContentMarkdown = (outlineItems, level = 1) => {
    const chunks = [];
    for (const item of Array.isArray(outlineItems) ? outlineItems : []) {
      const title = String(item?.title || '').trim();
      const content = String(item?.content || '').trim();
      const childMarkdown = collectGeneratedContentMarkdown(item?.children || [], Math.min(level + 1, 6));
      if (!title && !content && !childMarkdown) {
        continue;
      }
      if (title) {
        chunks.push(`${'#'.repeat(Math.max(1, Math.min(level, 6)))} ${title}`);
      }
      if (content) {
        chunks.push(content);
      }
      if (childMarkdown) {
        chunks.push(childMarkdown);
      }
    }
    return chunks.join('\n\n');
  };
  const countGeneratedContentNodes = (outlineItems) => {
    let count = 0;
    for (const item of Array.isArray(outlineItems) ? outlineItems : []) {
      if (String(item?.content || '').trim()) count += 1;
      count += countGeneratedContentNodes(item?.children || []);
    }
    return count;
  };

  return {
    listProjects(workflowKindValue) {
      const workflowKind = pickTechnicalPlanWorkflowKind(workflowKindValue);
      const registry = ensureRegistry();
      const activeProjectId = registry.activeProjectIds?.[workflowKind] || 'default';
      return {
        activeProjectId,
        projects: registry.projects
          .filter((project) => workflowKindValue === 'all' || project.workflowKind === workflowKind)
          .map((project) => ({ ...project, isActive: project.id === (registry.activeProjectIds?.[project.workflowKind] || 'default') }))
          .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || ''))),
      };
    },
    createProject(payload = {}) {
      const workflowKind = pickTechnicalPlanWorkflowKind(payload);
      const registry = ensureRegistry();
      const timestamp = now();
      const project = {
        id: createProjectId(),
        initialExportTemplateId: templateStore?.defaultId() || undefined,
        workflowKind,
        name: String(payload.projectName || payload.name || '').trim() || `技术方案项目 ${registry.projects.filter((item) => item.workflowKind === workflowKind).length + 1}`,
        created_at: timestamp,
        updated_at: timestamp,
      };
      writeRegistry({
        ...registry,
        activeProjectIds: { ...(registry.activeProjectIds || {}), [workflowKind]: project.id },
        projects: [project, ...registry.projects],
      });
      pickStore(project);
      return { project, projects: this.listProjects(workflowKind) };
    },
    renameProject(payload = {}) {
      const workflowKind = pickTechnicalPlanWorkflowKind(payload);
      const projectId = normalizeProjectId(payload.projectId || payload.project_id);
      const name = String(payload.name || payload.projectName || '').trim();
      if (!name) throw new Error('项目名称不能为空');
      const registry = ensureRegistry();
      const projects = registry.projects.map((project) => (
        project.workflowKind === workflowKind && project.id === projectId
          ? { ...project, name, updated_at: now() }
          : project
      ));
      writeRegistry({ ...registry, projects });
      return this.listProjects(workflowKind);
    },
    deleteProject(payload = {}) {
      const { workflowKind, projectId } = requireDeletionTarget(payload);
      const registry = ensureRegistry();
      if (!registry.projects.some(project => project.workflowKind === workflowKind && project.id === projectId)) throw new Error('项目不存在或已删除');
      const key = `${workflowKind}:${projectId}`;
      const next = require('../services/technicalProjectDeletion.cjs').deleteTechnicalProject({
        app, workflowKind, projectId, registry, store: pickStore({ workflowKind, projectId }),
        close: () => { storeCache.get(key)?.database?.close(); storeCache.delete(key); },
      });
      writeRegistry(next);
      return this.listProjects(workflowKind);
    },
    switchProject(payload = {}) {
      const workflowKind = pickTechnicalPlanWorkflowKind(payload);
      const projectId = normalizeProjectId(payload.projectId || payload.project_id);
      const registry = ensureRegistry();
      if (!registry.projects.some((project) => project.workflowKind === workflowKind && project.id === projectId)) {
        throw new Error('项目不存在或已删除');
      }
      writeRegistry({
        ...registry,
        activeProjectIds: { ...(registry.activeProjectIds || {}), [workflowKind]: projectId },
      });
      return withProjectMeta(pickStore({ workflowKind, projectId }).loadTechnicalPlan(), { workflowKind, projectId });
    },
    forWorkflow(workflowKind, projectId) {
      return pickStore({ workflowKind, projectId });
    },
    loadTechnicalPlan(payload) {
      return withProjectMeta(pickStore(payload).loadTechnicalPlan(), payload);
    },
    updateTechnicalPlan(partial = {}) {
      return withProjectMeta(pickStore(partial).updateTechnicalPlan(withoutWorkflowKind(partial)), partial);
    },
    clearTechnicalPlan(payload) {
      const result = pickStore(payload).clearTechnicalPlan();
      return { ...result, state: withProjectMeta(result.state, payload) };
    },
    getTenderParsedSource(payload) {
      const store = pickStore(payload);
      // 商务模板提取需要主文件原有表格和段落结构。
      return { markdown: store.readPrimaryTenderForSection(), name: store.loadTechnicalPlan().tenderFile?.fileName };
    },
    getScoringCoverage(payload) {
      const { getCurrentCoverageReport } = require('../services/scoringCoverage.cjs');
      return getCurrentCoverageReport(pickStore(payload).loadTechnicalPlan(), payload?.exportOutline, payload?.kind==='deviation'?'deviationReview':'scoringCoverage');
    },
    getTenderSource(payload) {
      return pickStore(payload).getTenderSource();
    },
    async reviewTenderRequirements(payload) {
      const result = await pickStore(payload).reviewTenderRequirements(payload);
      return result?.state ? { ...result, state:withProjectMeta(result.state,payload) } : result;
    },
    async manageTenderFiles(payload) {
      const result = await pickStore(payload).manageTenderFiles(payload, aiService);
      return result?.state ? { ...result, state:withProjectMeta(result.state,payload) } : result;
    },
    importTenderDocument(payload) {
      const result = pickStore(payload).importTenderDocument();
      return Promise.resolve(result).then((value) => ({ ...value, state: withProjectMeta(value.state, payload) }));
    },
    readPlanExpansionPreview(payload) {
      return pickStore(payload).readPlanExpansionPreview(payload);
    },
    readPlanExpansionRecoveryTask(payload) {
      return pickStore(payload).readPlanExpansionRecoveryTask();
    },
    managePlanExpansion(payload) {
      const result = pickStore(payload).managePlanExpansion(payload);
      return result && { ...result, state:withProjectMeta(result.state, payload) };
    },
    savePlanExpansionChapter(payload) {
      const result = pickStore(payload).savePlanExpansionChapter(payload);
      return { ...result, state: withProjectMeta(result.state, payload) };
    },
    preparePlanExpansion(payload) {
      return withProjectMeta(pickStore(payload).preparePlanExpansion(payload), payload);
    },
    importOriginalPlanDocument(payload) {
      const result = pickStore(payload).importOriginalPlanDocument();
      return Promise.resolve(result).then((value) => ({ ...value, state: withProjectMeta(value.state, payload) }));
    },
    removeOriginalPlan(payload) {
      return withProjectMeta(pickStore(payload).removeOriginalPlan(), payload);
    },
    importGeneratedOriginalPlan(payload = {}) {
      const { projectId } = getProjectFromPayload(payload);
      const sourcePayload = { workflowKind: 'technical-plan', projectId: payload.sourceProjectId || payload.source_project_id || projectId };
      const targetPayload = { workflowKind: 'existing-plan-expansion', projectId };
      const sourceStore = pickStore(sourcePayload);
      const targetStore = pickStore(targetPayload);
      const sourceState = sourceStore.loadTechnicalPlan();
      const tenderMarkdown = sourceStore.readTenderMarkdown();
      if (!sourceState?.tenderFile || !String(tenderMarkdown || '').trim()) {
        return {
          success: false,
          message: '技术方案模块尚未导入招标文件',
          state: withProjectMeta(targetStore.loadTechnicalPlan(), targetPayload),
          markdown: '',
          tenderMarkdown: '',
        };
      }

      const outlineData = sourceState?.outlineData;
      if (!outlineData?.outline?.length) {
        return {
          success: false,
          message: '技术方案模块尚未生成目录和正文',
          state: withProjectMeta(targetStore.loadTechnicalPlan(), targetPayload),
          markdown: '',
          tenderMarkdown: '',
        };
      }

      const markdown = collectGeneratedContentMarkdown(outlineData.outline);
      const contentNodeCount = countGeneratedContentNodes(outlineData.outline);
      if (!markdown.trim() || contentNodeCount === 0) {
        return {
          success: false,
          message: '技术方案模块尚未生成可导入的正文内容',
          state: withProjectMeta(targetStore.loadTechnicalPlan(), targetPayload),
          markdown: '',
          tenderMarkdown: '',
        };
      }

      targetStore.importTenderMarkdown({
        fileName: sourceState.tenderFile.fileName || '技术方案招标文件',
        markdown: tenderMarkdown,
        parserLabel: sourceState.tenderFile.parserLabel || '技术方案模块',
        sourcePath: sourceStore.getTenderSource(),
      });
      const result = targetStore.importOriginalPlanMarkdown({
        fileName: outlineData.project_name ? `${outlineData.project_name} - 技术方案生成内容` : '技术方案生成内容',
        markdown,
        parserLabel: '技术方案生成内容',
      });
      const finalState = targetStore.loadTechnicalPlan();
      const importedTenderMarkdown = targetStore.readTenderMarkdown();
      const importedOriginalMarkdown = targetStore.readOriginalPlanMarkdown();
      return {
        ...result,
        state: withProjectMeta(finalState, targetPayload),
        markdown: importedOriginalMarkdown || markdown,
        tenderMarkdown: importedTenderMarkdown || tenderMarkdown,
        message: `已导入技术方案模块的招标文件和生成内容，共 ${contentNodeCount} 个正文小节`,
      };
    },
    readTenderMarkdown(payload) {
      return pickStore(payload).readTenderMarkdown();
    },
    saveSelectedBidSection(payload = {}) {
      return withProjectMeta(pickStore(payload).saveSelectedBidSection(payload.sectionId), payload);
    },
    readOriginalPlanMarkdown(payload) {
      return pickStore(payload).readOriginalPlanMarkdown();
    },
    updateStep(payload) {
      const step = typeof payload === 'string' ? payload : payload?.step;
      const store = pickStore(payload);
      if (payload?.returnState === false) return store.updateStep(step, { returnState: false });
      return withProjectMeta(store.updateStep(step), payload);
    },
    switchWorkflowKind(workflowKind) {
      return withProjectMeta(pickStore(workflowKind).loadTechnicalPlan(), workflowKind);
    },
    saveOutlineConfig(payload = {}) {
      return withProjectMeta(pickStore(payload).saveOutlineConfig(withoutWorkflowKind(payload)), payload);
    },
    saveOutline(payload) {
      const store = pickStore(payload);
      const saved = payload?.undoDeletionToken
        ? store.undoOutlineDeletion(payload.undoDeletionToken)
        : store.saveOutline(payload?.outlineData || payload, payload?.removedKey);
      return withProjectMeta(saved, payload);
    },
    saveTechnicalVolume(payload = {}) {
      return withProjectMeta(pickStore(payload).saveTechnicalVolume(payload.technicalVolume || payload), payload);
    },
    saveGlobalFacts(payload) {
      const globalFacts = Array.isArray(payload) ? payload : payload?.globalFacts;
      return withProjectMeta(pickStore(payload).saveGlobalFacts(globalFacts || []), payload);
    },
    saveContentGenerationOptions(payload) {
      const contentGenerationOptions = payload?.contentGenerationOptions || payload?.options || payload;
      return withProjectMeta(pickStore(payload).saveContentGenerationOptions(contentGenerationOptions), payload);
    },
    saveBusinessDraft(payload = {}) {
      return pickStore(payload).saveBusinessDraft(withoutWorkflowKind(payload));
    },
    projectSnapshots(payload) {
      if (!payload?.projectId) throw new Error('请选择项目');
      if (payload.action === 'delete' || payload.action === 'clear') requireDeletionTarget(payload);
      return pickStore(payload).projectSnapshots(payload);
    },
    visioIcons(request) {
      return require('../services/visioIconLibrary.cjs').iconLibrary(app,dialog,request);
    },
    figureAction(payload) {
      return require('../services/bidFigure.cjs').figureAction({app,aiService,dialog,store:pickStore(payload)},payload);
    },
    saveChapterContent(payload = {}) {
      return withProjectMeta(pickStore(payload).saveChapterContent(withoutWorkflowKind(payload)), payload);
    },
  };
}

function normalizeExternalUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const candidate = /^www\./i.test(raw) ? `https://${raw}` : raw;

  try {
    const url = new URL(candidate);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function registerUnavailableTechnicalPlanIpc(error) {
  const message = `工作区数据库初始化失败：${error?.message || String(error)}`;
  const throwUnavailable = () => {
    throw new Error(message);
  };

  console.error('[ipc] 工作区数据库初始化失败', error);
  [
    'technical-plan:load-state',
    'technical-plan:list-projects',
    'technical-plan:create-project',
    'technical-plan:rename-project',
    'technical-plan:delete-project',
    'technical-plan:switch-project',
    'technical-plan:import-tender-document',
    'technical-plan:tender-files',
    'technical-plan:tender-requirements',
    'technical-plan:read-plan-expansion-preview',
    'technical-plan:prepare-plan-expansion',
    'technical-plan:import-original-plan-document',
    'technical-plan:import-generated-original-plan',
    'technical-plan:read-tender-markdown',
    'technical-plan:read-original-plan-markdown',
    'technical-plan:update-step',
    'technical-plan:switch-workflow-kind',
    'technical-plan:save-outline-config',
    'technical-plan:save-outline',
    'technical-plan:save-technical-volume',
    'technical-plan:save-global-facts',
    'technical-plan:save-content-generation-options',
    'technical-plan:save-chapter-content',
    'technical-plan:industry-schedules',
    'technical-plan:content-revision',
    'technical-plan:clear',
    'feasibility-report:list-projects',
    'feasibility-report:create-project',
    'feasibility-report:rename-project',
    'feasibility-report:delete-project',
    'feasibility-report:switch-project',
    'feasibility-report:load-state',
    'feasibility-report:update-step',
    'feasibility-report:save-project-info',
    'feasibility-report:import-sources',
    'feasibility-report:read-source-markdown',
    'feasibility-report:remove-source',
    'feasibility-report:save-analysis',
    'feasibility-report:save-outline-config',
    'feasibility-report:save-outline',
    'feasibility-report:save-key-parameters',
    'feasibility-report:figure-action',
    'feasibility-report:save-chapter-content',
    'feasibility-report:save-content-generation-options',
    'feasibility-report:start-analysis',
    'feasibility-report:start-outline',
    'feasibility-report:start-outline-adjustment',
    'feasibility-report:start-parameters',
    'feasibility-report:start-content',
    'feasibility-report:pause-content',
    'feasibility-report:start-human-writing',
    'feasibility-report:get-active-tasks',
    'feasibility-report:clear',
    'duplicate-check:load-state',
    'duplicate-check:save-files',
    'duplicate-check:save-ui-state',
    'duplicate-check:update-state',
    'duplicate-check:export-excel',
    'duplicate-check:clear',
    'rejection-check:load-state',
    'rejection-check:import-document',
    'rejection-check:import-tender-from-technical-plan',
    'rejection-check:remove-document',
    'rejection-check:save-ui-state',
    'rejection-check:update-state',
    'rejection-check:export-excel',
    'rejection-check:clear',
    'knowledge-base:get-migration-status',
    'knowledge-base:migrate-legacy',
    'knowledge-base:list',
    'knowledge-base:create-folder',
    'knowledge-base:rename-folder',
    'knowledge-base:delete-folder',
    'knowledge-base:delete-document',
    'knowledge-base:upload-documents',
    'knowledge-base:start-matching',
    'knowledge-base:read-markdown',
    'knowledge-base:read-items',
    'knowledge-base:read-analysis',
    'knowledge-image:list-folders',
    'knowledge-image:create-folder',
    'knowledge-image:rename-folder',
    'knowledge-image:delete-folder',
    'knowledge-image:list',
    'knowledge-image:upload',
    'knowledge-image:update',
    'knowledge-image:move',
    'knowledge-image:add-tags',
    'knowledge-image:find-references',
    'knowledge-image:remove',
    'knowledge-image:get-data-url',
    'knowledge-image:get-thumbnail-data-url',
    'tasks:start-bid-analysis',
    'tasks:start-outline-generation',
    'tasks:pause-outline-generation',
    'tasks:resume-outline-generation',
    'tasks:stop-outline-generation',
    'tasks:start-global-facts-generation',
    'tasks:preview-plan-expansion',
    'tasks:suggest-expansion-direction',
    'tasks:start-content-generation',
    'tasks:retry-content-generation',
    'tasks:pause-content-generation',
    'tasks:stop-content-generation',
    'tasks:start-rejection-items-extraction',
    'tasks:start-rejection-check',
    'tasks:control-rejection-check',
    'tasks:start-duplicate-analysis',
    'tasks:stop-duplicate-analysis',
    'tasks:get-active',
    'bid-templates:list',
    'bid-templates:set-default',
    'bid-templates:get',
    'bid-templates:create',
    'bid-templates:update',
    'bid-templates:delete',
    'bid-templates:import-word',
  ].forEach((channel) => ipcMain.handle(channel, throwUnavailable));
  ipcMain.on('tasks:subscribe', () => {});
}

function registerIpcHandlers({ app, mainWindow, appLogger = createAppLogger(app), downloadReleaseInstaller, cancelReleaseInstallerDownload, installDownloadedRelease, getDownloadedReleasePath }) {
  const configStore = createConfigStore(app);
  let agentEnabled = false;
  try {
    const startupConfig = configStore.load();
    agentEnabled = startupConfig.developer_mode === true && startupConfig.agent_settings?.enabled === true;
  } catch (error) {
    console.warn('[agents] Agent 启动配置读取失败，已保持关闭', error?.message || String(error));
  }
  let agentHost = createAgentHost({ app, enabled: false, experimentalWritesEnabled: false });
  let agentServices = null;
  const refreshAgentHost = (config) => {
    agentEnabled = config?.developer_mode === true && config?.agent_settings?.enabled === true;
    if (agentEnabled && !agentServices) return;
    agentHost = createAgentHost({
      app,
      enabled: agentEnabled,
      experimentalWritesEnabled: false,
      services: agentServices || {},
    });
  };
  const usageStatsStore = createUsageStatsStore(app);
  const aiService = createAiService({ app, configStore, usageStatsStore });
  const pluginManager = createPluginManager({ app, aiService });
  const fileService = createFileService({ app, configStore });
  let templateStore = null;
  const exportService = createExportService({ configStore, getTemplateStore: () => templateStore });
  const codeGenerationService = createCodeGenerationService({ app });
  const officialDocumentService = createOfficialDocumentService({ app, aiService, configStore });
  const grantApplicationService = createGrantApplicationService({ app, aiService, configStore });
  const patentGenerationService = createPatentGenerationService({ app, aiService });
  const presalesWorkbenchService = createPresalesWorkbenchService({ app, fileService, aiService });
  const projectManagementService = createProjectManagementService({ app, aiService, configStore });
  const thesisTutorService = createThesisTutorService({ app, aiService, configStore });
  const softwareCopyrightService = createSoftwareCopyrightService({ app, aiService, configStore, codeGenerationService });
  const systemFontService = createSystemFontService();

  registerConfigIpc({ configStore, aiService, onConfigSaved: refreshAgentHost });
  registerUsageStatsIpc({ usageStatsStore });
  registerAiIpc({ aiService });
  registerFileIpc({ fileService });
  let credentialLibraryService;
  registerExportIpc({ exportService, getResponseStore: projectId => agentServices.technicalPlanStore.forWorkflow('technical-plan', projectId), getCredentialLibraryService: () => credentialLibraryService, getTenderSource: (payload) => agentServices?.technicalPlanStore?.getTenderSource(payload), getTenderParsedSource: (payload) => agentServices?.technicalPlanStore?.getTenderParsedSource(payload), getScoringCoverage: (payload) => agentServices?.technicalPlanStore?.getScoringCoverage(payload) });
  registerFactoryIpc(createFactoryService({ app, aiService, fileService, exportService, dialog, shell }));
  registerCodeGenerationIpc({ codeGenerationService });
  registerOfficialDocumentIpc({ officialDocumentService });
  registerGrantApplicationIpc({ grantApplicationService });
  registerPresalesWorkbenchIpc({ presalesWorkbenchService });
  registerProjectManagementIpc({ projectManagementService });
  registerThesisTutorIpc({ thesisTutorService });
  registerSoftwareCopyrightIpc({ softwareCopyrightService });
  registerPatentGenerationIpc({ patentGenerationService });
  registerPluginIpc({ pluginManager });
  registerSystemFontIpc({ systemFontService });

  try {
    const sqliteDatabase = createSqliteDatabase(app);
    const existingPlanExpansionApp = createScopedApp(app, 'existing-plan-expansion');
    const existingPlanExpansionDatabase = createSqliteDatabase(existingPlanExpansionApp, app);
    const knowledgeBaseStore = createKnowledgeBaseStore({ app, db: sqliteDatabase.db });
    credentialLibraryService = createCredentialLibraryService({ app, db: sqliteDatabase.db });
    templateStore = createTemplateStore({ app, db: sqliteDatabase.db, configStore });
    const knowledgeBaseService = createKnowledgeBaseService({ app, aiService, configStore, knowledgeBaseStore });
    const knowledgeImageService = createKnowledgeImageService({ app, db: sqliteDatabase.db });
    registerKnowledgeBaseCapabilities(pluginManager.capabilityRegistry, knowledgeBaseService, {
      onWorkspaceChanged: (sectionId, plugin) => pluginManager.notifyWorkspaceChanged(sectionId, plugin),
    });
    const technicalPlanStore = createTechnicalPlanStore({ app, db: sqliteDatabase.db, fileService, knowledgeBaseStore, credentialLibraryService });
    const existingPlanExpansionStore = createTechnicalPlanStore({
      app: existingPlanExpansionApp,
      db: existingPlanExpansionDatabase.db,
      fileService,
    });
    existingPlanExpansionStore.switchWorkflowKind('existing-plan-expansion');
    const technicalPlanStoreRouter = createTechnicalPlanStoreRouter({
      app, aiService,
      fileService,
      technicalPlanStore,
      existingPlanExpansionStore,
      knowledgeBaseStore,
      templateStore,
      credentialLibraryService,
    });
    const feasibilityReportStoreRouter = createFeasibilityReportStoreRouter({ app, fileService, aiService, dialog });
    registerFeasibilityReportCapabilities(pluginManager.capabilityRegistry, feasibilityReportStoreRouter);
    const technicalDiagramService = createTechnicalDiagramService({ app });
    const feasibilityReportTaskService = createFeasibilityReportTaskService({ aiService, technicalDiagramService, knowledgeBaseService, feasibilityReportStore: feasibilityReportStoreRouter });
    const duplicateCheckStore = createDuplicateCheckStore({ app, db: sqliteDatabase.db });
    const rejectionCheckStore = createRejectionCheckStore({ app, db: sqliteDatabase.db, fileService, technicalPlanStore: technicalPlanStoreRouter });
    const checkResultExportService = createCheckResultExportService({ app, dialog, rejectionCheckStore, duplicateCheckStore });
    const bidOpportunityService = createBidOpportunityService({ app, db: sqliteDatabase.db, fileService, presalesWorkbenchService, aiService, technicalPlanStore: technicalPlanStoreRouter, rejectionCheckStore });
    registerBidOpportunityCapabilities(pluginManager.capabilityRegistry, bidOpportunityService, {
      onWorkspaceChanged: (sectionId, plugin) => pluginManager.notifyWorkspaceChanged(sectionId, plugin),
    });
    const duplicateCheckService = createDuplicateCheckService({ app, configStore, workspaceStore: duplicateCheckStore });
    const taskService = createTaskService({ app, aiService, exportService, technicalDiagramService, technicalPlanStore: technicalPlanStoreRouter, rejectionCheckStore, duplicateCheckStore, knowledgeBaseService, duplicateCheckService, configStore, templateStore, credentialLibraryService });
    agentServices = { technicalPlanStore: technicalPlanStoreRouter, taskService, knowledgeBaseService, presalesWorkbenchService, officialDocumentService, grantApplicationService, projectManagementService, thesisTutorService, softwareCopyrightService, patentGenerationService };
    refreshAgentHost(configStore.load());
    registerBidReviewCapabilities(pluginManager.capabilityRegistry, {
      duplicateCheckStore,
      rejectionCheckStore,
      fileService,
      taskService,
      onWorkspaceChanged: (sectionId, plugin) => pluginManager.notifyWorkspaceChanged(sectionId, plugin),
    });
    registerTechnicalPlanCapabilities(pluginManager.capabilityRegistry, technicalPlanStoreRouter, {
      taskService,
      knowledgeBaseService,
      onWorkspaceChanged: (sectionId, plugin) => pluginManager.notifyWorkspaceChanged(sectionId, plugin),
    });
    const fullBlindCheckController = createFullBlindCheckController({ app, db: sqliteDatabase.db, aiService, configStore, credentialLibraryService, technicalPlanStore: technicalPlanStoreRouter, dialog, shell, emit: event => { for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send('tasks:event', event); } });
    const getBaseActiveTasks = taskService.getActiveTasks.bind(taskService);
    taskService.getActiveTasks = () => [...getBaseActiveTasks(), ...fullBlindCheckController.getActiveTasks()];
    registerFullBlindCheckIpc({ controller: fullBlindCheckController, dialog });
    registerKnowledgeBaseIpc({ knowledgeBaseService, knowledgeImageService });
    registerCredentialLibraryIpc({ credentialLibraryService, configStore });
    registerTemplateIpc({ templateStore });
    registerBidOpportunityIpc({ bidOpportunityService });
    registerTechnicalPlanIpc({ technicalPlanStore: technicalPlanStoreRouter, taskService });
    registerFeasibilityReportIpc({ feasibilityReportStore: feasibilityReportStoreRouter, feasibilityReportTaskService });
    registerDuplicateCheckIpc({ duplicateCheckStore, checkResultExportService });
    registerRejectionCheckIpc({ rejectionCheckStore, checkResultExportService });
    registerTaskIpc({ taskService });
    registerStorageIpc({ storageSpaceService: createStorageSpaceService({ app, db: sqliteDatabase.db, taskService, shell, browserSession: require('electron').session.defaultSession }) });
  } catch (error) {
    registerUnavailableTechnicalPlanIpc(error);
  }
  registerAgentIpc({ getAgentHost: () => agentHost });

  void pluginManager.initialize().catch((error) => {
    console.warn('[plugins] 插件宿主初始化失败，现有业务功能不受影响', error);
  });

  const imageRenderer = createLocalImageRenderService();
  ipcMain.handle('app:preview-mermaid', (_event, code, dark) => imageRenderer.previewMermaid(code, dark));
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:set-icon', (event, name) => {
    if (event.senderFrame !== event.sender.mainFrame) return false;
    return setAppIcon(BrowserWindow.fromWebContents(event.sender), name);
  });
  ipcMain.handle('app:set-window-theme', (event, source) => {
    if (event.senderFrame !== event.sender.mainFrame || event.sender !== mainWindow.webContents) return false;
    return setWindowTheme(app, nativeTheme, source, appLogger);
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    const externalUrl = normalizeExternalUrl(url);
    if (!externalUrl) {
      return { success: false, message: '不支持的外部链接' };
    }
    try {
      await shell.openExternal(externalUrl);
      return { success: true };
    } catch (error) {
      const preview = externalUrl.length > 300 ? `${externalUrl.slice(0, 300)}...` : externalUrl;
      console.warn('[app] 打开外部链接失败', { url: preview, message: error.message || String(error) });
      return { success: false, message: '外部链接打开失败' };
    }
  });

  ipcMain.handle('app:get-latest-version', (_event, source) => fetchLatestReleaseInfo({
    currentVersion: app.getVersion(), includePrerelease: shouldIncludePrerelease(app), logger: appLogger, source,
  }));
  ipcMain.handle('app:get-release-history', (_event, source) => fetchReleaseHistory(source, shouldIncludePrerelease(app)));
  ipcMain.handle('app:open-log-directory', async () => {
    fs.mkdirSync(appLogger.directory, { recursive: true });
    const error = await shell.openPath(appLogger.directory);
    return error ? { success: false, message: error } : { success: true };
  });
  ipcMain.handle('app:download-release-installer', (event, source, expectedVersion) => downloadReleaseInstaller({
    app, mainWindow, source, expectedVersion, logger: appLogger,
    onProgress: (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('app:update-progress', progress);
    },
  }));
  ipcMain.handle('app:cancel-release-installer-download', () => cancelReleaseInstallerDownload({ mainWindow }));

  ipcMain.handle('app:install-downloaded-release', () => installDownloadedRelease({ app, mainWindow, logger: appLogger }));

  ipcMain.handle('app:show-downloaded-release', () => {
    const result = getDownloadedReleasePath();
    if (!result.success || !result.path) {
      return result;
    }
    try {
      shell.showItemInFolder(result.path);
      return { ...result, message: '已打开安装包所在文件夹' };
    } catch (error) {
      return { success: false, message: error?.message || '打开安装包所在文件夹失败' };
    }
  });
}

module.exports = {
  registerIpcHandlers,
};
