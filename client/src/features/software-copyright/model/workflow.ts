import type { SoftwareCopyrightCodeManifest, SoftwareCopyrightFields, SoftwareCopyrightState } from '../types';

export const stages = [
  { id: 'source', title: '项目源码' },
  { id: 'fields', title: '登记信息' },
  { id: 'drafts', title: '核对草稿' },
  { id: 'result', title: '复核导出' },
] as const;
export type Stage = typeof stages[number]['id'];
export type Tool = 'sourceFiles' | 'code' | 'assets' | 'check' | 'batches' | 'logs' | 'help' | 'export' | 'mapping' | 'manualReview' | 'precheck' | 'guide';
export type FieldKey = keyof SoftwareCopyrightFields;
export type FieldGroup = 'basic' | 'environment' | 'features';
export type DraftView = 'preview' | 'edit' | 'structure' | 'history';

export const fieldGroups = [
  { id: 'basic', label: '基本信息', keys: ['softwareName', 'version', 'copyrightOwner', 'developmentCompletedDate'] },
  { id: 'environment', label: '运行环境', keys: ['developmentHardware', 'developmentOs', 'developmentTools', 'runningHardware', 'runningPlatform', 'runtimeSupport'] },
  { id: 'features', label: '功能说明', keys: ['programmingLanguage', 'sourceLineCount', 'industry', 'developmentPurpose', 'mainFunctions', 'technicalFeatures', 'pageCount'] },
] as const;
export const extraKeys: FieldKey[] = ['shortName', 'category', 'developmentMode', 'softwareDescription', 'rightsScope', 'rightsAcquisition', 'publishStatus', 'firstPublishDate'];

export function fieldGroup(key: string): FieldGroup {
  return fieldGroups.find(group => group.keys.some(item => item === key))?.id || 'basic';
}

export function pendingFields(fields: SoftwareCopyrightFields, includeGenerated = false): FieldKey[] {
  const required: FieldKey[] = [
    ...fieldGroups[0].keys, ...fieldGroups[1].keys, ...fieldGroups[2].keys.slice(0, 4),
    'category', 'developmentMode', 'rightsScope', 'rightsAcquisition', 'publishStatus',
  ];
  if (fields.publishStatus === '已发表') required.push('firstPublishDate');
  if (includeGenerated) required.push('mainFunctions', 'technicalFeatures', 'pageCount');
  return required.filter(key => !fields[key]?.trim());
}

export function workflow(state: SoftwareCopyrightState) {
  const custom = state.options.sourceMode === 'code-generation';
  const hasSource = custom ? Boolean(state.codeGeneration?.available) : Boolean(state.project?.path);
  const hasDrafts = Object.keys(state.drafts).length > 0;
  const codeReviewed = Boolean(!state.codeMaterialOutdated && state.codeMaterialReview?.confirmedAt && state.codeMaterialReview.manifestHash);
  const mode = state.options.screenshotMode;
  const assetsReady = mode === 'skip' || Boolean(state.manualAssetReview?.confirmedAt && state.manualAssetReview.mode === mode
    && (mode === 'manual' ? state.manualScreenshots?.length : state.aiIllustrations?.length));
  const confirmed = Boolean(state.draftConfirmed && state.confirmedSnapshot?.id);
  const reviewed = Boolean(confirmed && state.manualReview?.confirmedAt && state.manualReview.snapshotId === state.confirmedSnapshot?.id);
  const running = state.task?.status === 'running';
  const resume: Stage = confirmed || state.step === 'exporting' ? 'result'
    : hasDrafts || state.step === 'generating' ? 'drafts' : hasSource ? 'fields' : 'source';
  return { custom, hasSource, hasDrafts, codeReviewed, assetsReady, confirmed, reviewed, running, resume };
}

export function softwareApi() {
  const api = window.yibiao?.softwareCopyright;
  if (!api) throw new Error('软著服务尚未就绪，请重新打开客户端');
  return api;
}

export function draftLabel(key: string, split = false) {
  if (key === 'code1') return split ? '代码前 30 页' : '代码材料';
  if (key === 'code2') return '代码后 30 页';
  const labels: Record<string, string> = {
    business: '业务理解', application: '申请表', manual: '操作手册',
    codeManifest: '代码提取清单', manualCheck: '手册自检记录',
  };
  return labels[key] || key;
}

export function getCodeMaterialRiskTips(manifest: SoftwareCopyrightCodeManifest | null, includedPaths: string[], excludedPaths: string[]) {
  if (!manifest) return [];
  const tips: string[] = [];
  const totalPages = Number(manifest.total_pages || 0);
  const fileCount = manifest.files?.length || 0;
  const categoryCount = Object.keys(manifest.category_summary || {}).length;
  const manifestIncluded = manifest.included_paths || [];
  const manifestExcluded = manifest.excluded_paths || [];
  const hasPendingInclude = includedPaths.some((filePath) => !manifestIncluded.includes(filePath));
  const hasPendingExclude = excludedPaths.some((filePath) => !manifestExcluded.includes(filePath));

  if (totalPages < 60) {
    tips.push('当前源码不足 60 页，将导出全部有效代码，请重点核对末页行数。');
  } else if (manifest.truncated) {
    tips.push('源码超过 3000 行，已截取前 1500 行和后 1500 行，请核对前后段是否覆盖核心功能。');
  }

  if (fileCount > 0 && fileCount < 5) {
    tips.push('当前源码文件数量较少，建议确认是否已经覆盖入口、页面、业务服务和数据处理等关键模块。');
  }
  if (categoryCount > 0 && categoryCount < 3) {
    tips.push('当前文件类别覆盖较窄，可考虑补充页面、服务、状态数据或通用能力文件。');
  }
  if (hasPendingInclude || hasPendingExclude) {
    tips.push('补充或排除列表已有变更，请点击“重新抽取”后再确认草稿。');
  }
  return tips;
}
