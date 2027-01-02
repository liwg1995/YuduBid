import { bidDocumentComponents } from '../../../shared/ui/bidDocumentComponents';
import { BidEmptyArt, BidFileTarget, BidMark } from '../../../shared/ui/BidVisuals';
import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { normalizeReviewOptions as normalizeCheckOptions, reviewVersion, reviewModes, resultMode, reviewScopeSummary } from '../../../shared/utils/rejectionModes.mjs';
import { reviewMismatch } from '../../../shared/utils/rejectionRelevance.mjs';
import { isLegacyExtractionNote, requirementRisk, separateFindings } from '../../../shared/utils/rejectionRisk.mjs';
import { planCompleteness } from '../../../shared/utils/planCompleteness.mjs';
import PlanCompleteness from '../components/PlanCompleteness';
import ResponseLookupDialog from '../components/ResponseLookupDialog';
import CheckResolutionDialog from '../components/CheckResolutionDialog';
import TypoFindingGroup from '../components/TypoFindingGroup';
import { groupTypoFindings, restoreTypoLocations } from '../../../shared/utils/typoGrouping.mjs';
import CheckRunningCard from '../components/CheckRunningCard';
import CheckTiming, { CheckTokens } from '../components/CheckTiming';
import CheckStatusBadge, { type CheckStatus } from '../components/CheckStatusBadge';
import RequirementIssues from '../components/RequirementIssues';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import '../rejectionCheck.css';
import './modernRejectionCheck.css';
import './rejectionDesign.css';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { handleTabListKeyDown } from '../../../shared/utils/keyboardTabs';
import { FloatingToolbar, isLibreOfficeRequiredMessage, MarkdownEditor, MarkdownPreview, MarkdownRenderer, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, useAppDialog, useDocumentParseNotice, useToast } from '../../../shared/ui';
import type { FloatingToolbarGroup } from '../../../shared/ui';
import type {
  LogicCheckFinding,
  RejectionBidDocument,
  LogicCheckResultState,
  RejectionBackgroundTaskState,
  RejectionCheckFinding,
  RejectionComplianceItem,
  RejectionComplianceStatus,
  RejectionScoringMatrixItem,
  RejectionQualificationCheckItem,
  RejectionFactConsistencyItem,
  RejectionResolutionState,
  RejectionResolutionStatus,
  RejectionCheckStep,
  RejectionCheckOptions,
  RejectionReviewMode,
  RejectionCheckResultState,
  RejectionCheckResultTab,
  RejectionCheckRunStatus,
  RejectionCheckWorkspaceState,
  RejectionDocumentContent,
  RejectionDocumentRole,
  RejectionDocumentSource,
  RejectionExtractionState,
  RejectionResultTab,
  RejectionSubmissionCheckItem,
  RejectionSubmissionCheckStatus,
  TypoCheckFinding,
  TypoCheckResultState,
} from '../types';

interface TechnicalPlanProjectOption {
  id: string;
  name: string;
  workflowKind: 'technical-plan' | 'existing-plan-expansion';
  updated_at?: string;
  isActive?: boolean;
}

const steps: RejectionCheckStep[] = ['documents', 'items', 'results'];

const stepLabels: Record<RejectionCheckStep, string> = {
  documents: '选择标书',
  items: '无效与废标项',
  results: '检查结果',
};

const documentTabs: RejectionDocumentRole[] = ['tender', 'bid'];
const scoringColumns = ['类别 / 评分项', '分值', '评分规则', '投标响应与证据', '响应状态', '补强与处理'];

const resultTabs: Array<{ id: RejectionResultTab; label: string }> = [
  { id: 'analysis', label: '解析结果' },
  { id: 'custom', label: '自定义检查项' },
];

const allCheckResultTabs: Array<{ id: RejectionCheckResultTab; label: string; description: string }> = [
  { id: 'format', label: '格式与框架符合性', description: '检查必备章节、表格字段、固定承诺和须保留备注' },
  { id: 'rejection', label: '资格与实质性响应', description: '只列资格、缺项和强制响应异常，待核验项单独展开' },
  { id: 'scoring', label: '评分检查与补强', description: '对照招标评分规则检查投标响应和潜在失分点' },
  { id: 'facts', label: '关键事实', description: '核对项目、金额、期限、人员和设备参数的一致性' },
  { id: 'typo', label: '错别字检查', description: '检查投标文件中的错别字和明显文字错误' },
  { id: 'logic', label: '逻辑谬误检查', description: '检查前后矛盾、逻辑不一致和表达漏洞' },
  { id: 'completeness', label: '方案完整性', description: '本地核对方案章节和实施细节' },
  { id: 'submission', label: '提交前自查', description: '人工确认签章、保证金、CA 和最终递交事项' },
];

const submissionChecklistTemplate: Array<Pick<RejectionSubmissionCheckItem, 'id' | 'category' | 'label'>> = [
  { id: 'qualification-validity', category: '资格材料', label: '所有资质证书有效期覆盖投标截止日' },
  { id: 'qualification-scan', category: '资格材料', label: '证书扫描件清晰、完整且名称与招标要求一致' },
  { id: 'performance-proof', category: '资格材料', label: '业绩合同、验收证明等佐证材料已完整装入' },
  { id: 'deposit-amount', category: '投标保证金', label: '保证金金额、缴纳形式和收款账户符合要求' },
  { id: 'deposit-arrival', category: '投标保证金', label: '保证金已在截止时间前到账，凭证已留存' },
  { id: 'guarantee-validity', category: '投标保证金', label: '保函有效期覆盖招标文件要求的期限' },
  { id: 'signature-pages', category: '签字盖章', label: '要求签字或盖章的页面均已完成签章' },
  { id: 'seal-consistency', category: '签字盖章', label: '签章主体、法定代表人或授权代表信息一致' },
  { id: 'copy-count', category: '文件完整性', label: '正本、副本和电子文件份数符合要求' },
  { id: 'attachments', category: '文件完整性', label: '目录、附件和技术商务响应表齐全' },
  { id: 'validity-final', category: '关键期限', label: '工期、服务期、质保期和投标有效期最终复核一致' },
  { id: 'ca-validity', category: '电子投标', label: 'CA 证书有效，签章和加密环境已测试' },
  { id: 'platform-upload', category: '电子投标', label: '最终文件已上传并完成平台回执或解密测试' },
  { id: 'deadline', category: '电子投标', label: '投标截止时间和开标时间已设置内部提醒' },
  { id: 'packaging', category: '线下递交', label: '密封、封套标识、骑缝章和递交地点已人工复核' },
];

function createSubmissionChecklist(items?: RejectionSubmissionCheckItem[]): RejectionSubmissionCheckItem[] {
  const saved = new Map((items || []).map((item) => [item.id, item]));
  return submissionChecklistTemplate.map((template) => ({
    ...template,
    status: saved.get(template.id)?.status || 'pending',
    note: saved.get(template.id)?.note || '',
    updatedAt: saved.get(template.id)?.updatedAt,
  }));
}

const defaultCheckOptions = normalizeCheckOptions();
const modeIds = Object.keys(reviewModes) as RejectionReviewMode[];

const documentLabels: Record<RejectionDocumentRole, string> = {
  tender: '招标文件',
  bid: '投标文件',
};

const sourceLabels: Record<RejectionDocumentSource, string> = {
  upload: '上传解析',
  'technical-plan': '技术方案',
};

const extractionStatusLabels: Record<RejectionExtractionState['status'], string> = {
  idle: '待解析',
  running: '解析中',
  success: '已完成',
  error: '解析失败',
};

const checkRunStatusLabels: Record<RejectionCheckRunStatus, string> = {
  idle: '待检查',
  running: '检查中',
  success: '已完成',
  error: '检查失败',
  stopped: '已停止',
};



const findingTypeLabels: Record<RejectionCheckFinding['type'], string> = {
  invalidBid: '无效标',
  rejectionItem: '废标项',
};

const findingSeverityLabels: Record<RejectionCheckFinding['severity'], string> = {
  high: '高风险',
  medium: '中风险',
  low: '低风险',
};

function createEmptyExtractionState(): RejectionExtractionState {
  return { status: 'idle', content: '' };
}

function createEmptyRejectionCheckResultState(): RejectionCheckResultState {
  return { status: 'idle', findings: [] };
}

function createEmptyTypoCheckResultState(): TypoCheckResultState {
  return { status: 'idle', findings: [] };
}

function createEmptyLogicCheckResultState(): LogicCheckResultState {
  return { status: 'idle', findings: [] };
}

function isCheckActive(task?: RejectionBackgroundTaskState) {
  return !!task && ['running', 'pausing', 'paused', 'stopping'].includes(task.status);
}

function normalizeBackgroundTaskState(state?: Partial<RejectionBackgroundTaskState> | null): RejectionBackgroundTaskState | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const type = state.type === 'rejection-items-extraction' || state.type === 'rejection-check-run' ? state.type : undefined;
  const status = state.status && ['running', 'pausing', 'paused', 'stopping', 'stopped', 'success', 'error'].includes(state.status) ? state.status : undefined;
  if (!type || !status || typeof state.task_id !== 'string') return undefined;

  return {
    task_id: state.task_id,
    type,
    status,
    progress: Number.isFinite(Number(state.progress)) ? Number(state.progress) : 0,
    logs: Array.isArray(state.logs) ? state.logs.map((item) => String(item)) : [],
    stats: state.stats,
    started_at: typeof state.started_at === 'string' ? state.started_at : new Date().toISOString(),
    updated_at: typeof state.updated_at === 'string' ? state.updated_at : new Date().toISOString(),
    error: typeof state.error === 'string' ? state.error : undefined,
  };
}

function modeIncludesTab(id: RejectionCheckResultTab, mode: RejectionReviewMode) {
  if (id === 'facts' || id === 'format' || id === 'qualification') return mode === 'full';
  if (id === 'scoring') return mode !== 'special';
  return true;
}

function isCheckResultTabEnabled(tabId: RejectionCheckResultTab, options: RejectionCheckOptions) {
  if (!modeIncludesTab(tabId, options.mode)) return false;
  if (tabId === 'completeness') return !!options.completenessCheck;
  if (tabId === 'submission') return true;
  if (tabId === 'format' || tabId === 'rejection' || tabId === 'qualification' || tabId === 'scoring' || tabId === 'facts') return options.rejectionCheck;
  if (tabId === 'typo') return options.typoCheck;
  return options.logicCheck;
}

function getRejectionCheckRound(progressMessage?: string) {
  if (progressMessage?.includes('缺项复核') || progressMessage?.includes('核验完成') || progressMessage?.includes('第三轮')) return 3;
  if (progressMessage?.includes('全文证据') || progressMessage?.includes('引用校验') || progressMessage?.includes('第二轮')) return 2;
  return 1;
}

function normalizeExtractionState(state?: Partial<RejectionExtractionState> | null): RejectionExtractionState {
  if (!state) {
    return createEmptyExtractionState();
  }

  const content = typeof state.content === 'string' ? stripTripleQuoteWrapper(state.content) : '';
  const status = ['idle', 'running', 'success', 'error'].includes(state.status || '') ? state.status : 'idle';
  return {
    ...state,
    status: status as RejectionExtractionState['status'],
    content,
    error: state.error,
  };
}

function normalizeFindingState(item: Partial<RejectionCheckFinding> | null | undefined, index: number): RejectionCheckFinding | null {
  if (!item) return null;
  const type = item.type === 'invalidBid' || item.type === 'rejectionItem' ? item.type : 'rejectionItem';
  const severity = item.severity === 'high' || item.severity === 'medium' || item.severity === 'low' ? item.severity : 'medium';
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const bidEvidence = typeof item.bidEvidence === 'string' ? item.bidEvidence.trim() : '';
  const riskReason = typeof item.riskReason === 'string' ? item.riskReason.trim() : '';
  if (!title || !bidEvidence || !riskReason) return null;

  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `rejection-finding-${index + 1}`,
    type,
    severity,
    title,
    summary: typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim() : title,
    requirement: typeof item.requirement === 'string' && item.requirement.trim() ? item.requirement.trim() : '未明确引用具体检查依据，请人工复核。',
    bidEvidence,
    riskReason,
    suggestion: typeof item.suggestion === 'string' && item.suggestion.trim() ? item.suggestion.trim() : '请结合招标文件要求和投标文件原文人工复核后处理。',
  };
}

function normalizeRejectionCheckResultState(state?: Partial<RejectionCheckResultState> | null): RejectionCheckResultState {
  if (!state) {
    return createEmptyRejectionCheckResultState();
  }

  const findings = Array.isArray(state.findings)
    ? state.findings.map((item, index) => normalizeFindingState(item, index)).filter((item): item is RejectionCheckFinding => Boolean(item))
    : [];
  const status = ['idle', 'running', 'stopped', 'success', 'error'].includes(state.status || '') ? state.status : 'idle';
  const activeFindingId = findings.some((item) => item.id === state.activeFindingId) ? state.activeFindingId : undefined;
  const complianceMatrix = Array.isArray(state.complianceMatrix) ? state.complianceMatrix.map((item, index) => {
    const status: RejectionComplianceStatus = item.status === 'met' || item.status === 'partial' || item.status === 'missing' ? item.status : 'unclear';
    const row: RejectionComplianceItem = {
      commitmentCheck: item.commitmentCheck,
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `compliance-${index + 1}`,
      kind: item.kind === 'format' ? 'format' : 'mandatory',
      requirementSource: String(item.requirementSource || '').trim(),
      requirement: String(item.requirement || '').trim(),
      response: String(item.response || '').trim(),
      evidence: String(item.evidence || '').trim(),
      status,
      risk: String(item.risk || '').trim() || undefined,
      sourceFile: String(item.sourceFile || '').trim() || undefined,
    };
    return row;
  }).filter((item) => item.requirement && item.evidence) : [];
  const scoringMatrix: RejectionScoringMatrixItem[] = Array.isArray(state.scoringMatrix) ? state.scoringMatrix.map((item, index) => ({
    commitmentCheck: item.commitmentCheck,
    id: typeof item.id === 'string' && item.id.trim() ? item.id : `scoring-${index + 1}`,
    category: String(item.category || '其他').trim(),
    scoringItem: String(item.scoringItem || '').trim(),
    requirementSource: String(item.requirementSource || '').trim(),
    scoreBasis: String(item.scoreBasis || '').trim(),
    maxScore: item.maxScore != null && Number.isFinite(Number(item.maxScore)) ? Number(item.maxScore) : undefined,
    scoringRule: String(item.scoringRule || '').trim(),
    response: String(item.response || '').trim(),
    evidence: String(item.evidence || '').trim(),
    status: (item.status === 'covered' || item.status === 'partial' || item.status === 'missing' ? item.status : 'unclear') as RejectionScoringMatrixItem['status'],
    estimatedScore: item.estimatedScore != null && Number.isFinite(Number(item.estimatedScore)) ? Number(item.estimatedScore) : undefined,
    gap: String(item.gap || '').trim(),
    suggestion: String(item.suggestion || '').trim(),
  })).filter((item) => item.scoringItem && item.scoringRule) : [];
  const qualificationChecks: RejectionQualificationCheckItem[] = Array.isArray(state.qualificationChecks) ? state.qualificationChecks.map((item, index) => ({
    commitmentCheck: item.commitmentCheck,
    id: typeof item.id === 'string' && item.id.trim() ? item.id : `qualification-${index + 1}`,
    requirementSource: String(item.requirementSource || '').trim(),
    category: String(item.category || '其他').trim(), requirement: String(item.requirement || '').trim(),
    status: (item.status === 'met' || item.status === 'partial' || item.status === 'missing' ? item.status : 'manual') as RejectionQualificationCheckItem['status'],
    subject: String(item.subject || '').trim(), certificate: String(item.certificate || '').trim(), validity: String(item.validity || '').trim(),
    evidence: String(item.evidence || '').trim(), risk: String(item.risk || '').trim(), suggestion: String(item.suggestion || '').trim(),
  })).filter((item) => item.requirement && item.evidence) : [];
  const factConsistencyChecks: RejectionFactConsistencyItem[] = Array.isArray(state.factConsistencyChecks) ? state.factConsistencyChecks.map((item, index) => ({
    id: typeof item.id === 'string' && item.id.trim() ? item.id : `fact-${index + 1}`,
    category: String(item.category || '其他').trim(), label: String(item.label || '').trim(),
    status: (item.status === 'consistent' || item.status === 'conflict' ? item.status : 'unclear') as RejectionFactConsistencyItem['status'],
    canonicalValue: String(item.canonicalValue || '').trim(),
    occurrences: Array.isArray(item.occurrences) ? item.occurrences.map((entry) => ({ value: String(entry.value || '').trim(), location: String(entry.location || '').trim(), sourceFile: String(entry.sourceFile || '').trim() || undefined })).filter((entry) => entry.value && entry.location) : [],
    risk: String(item.risk || '').trim(), suggestion: String(item.suggestion || '').trim(),
  })).filter((item) => item.label && (item.status === 'unclear' || item.occurrences.length)) : [];
  const resolutions = Object.fromEntries(Object.entries(state.resolutions || {}).map(([id, value]) => {
    const status: RejectionResolutionStatus = value?.status === 'processing' || value?.status === 'resolved' || value?.status === 'accepted' ? value.status : 'pending';
    return [id, { status, note: String(value?.note || ''), updatedAt: value?.updatedAt }];
  }));

  return {
    ...state,
    status: status as RejectionCheckRunStatus,
    findings,
    complianceMatrix,
    scoringMatrix,
    qualificationChecks,
    factConsistencyChecks,
    resolutions,
    activeFindingId,
  };
}

function normalizeTypoFindingState(item: Partial<TypoCheckFinding> | null | undefined, index: number): TypoCheckFinding | null {
  if (!item) return null;
  const wrongText = typeof item.wrongText === 'string' ? item.wrongText.trim() : '';
  const correctText = typeof item.correctText === 'string' ? item.correctText.trim() : '';
  const originalExcerpt = typeof item.originalExcerpt === 'string' ? item.originalExcerpt.trim() : '';
  if (!wrongText || !correctText || !originalExcerpt || wrongText === correctText) return null;

  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `typo-finding-${index + 1}`,
    startOffset: typeof item.startOffset === 'number' && Number.isInteger(item.startOffset) && item.startOffset >= 0 ? item.startOffset : undefined,
    sourceFile: item.sourceFile || undefined,
    wrongText,
    correctText,
    originalExcerpt,
    reason: typeof item.reason === 'string' && item.reason.trim() ? item.reason.trim() : '疑似错别字，请结合原文复核。',
    locationHint: typeof item.locationHint === 'string' && item.locationHint.trim() ? item.locationHint.trim() : undefined,
  };
}

function normalizeTypoCheckResultState(state?: Partial<TypoCheckResultState> | null): TypoCheckResultState {
  if (!state) {
    return createEmptyTypoCheckResultState();
  }

  const findings = Array.isArray(state.findings)
    ? state.findings.map((item, index) => normalizeTypoFindingState(item, index)).filter((item): item is TypoCheckFinding => Boolean(item))
    : [];
  const status = ['idle', 'running', 'stopped', 'success', 'error'].includes(state.status || '') ? state.status : 'idle';
  const activeFindingId = findings.some((item) => item.id === state.activeFindingId) ? state.activeFindingId : undefined;

  return {
    ...state,
    status: status as RejectionCheckRunStatus,
    findings,
    activeFindingId,
  };
}

function normalizeLogicFindingState(item: Partial<LogicCheckFinding> | null | undefined, index: number): LogicCheckFinding | null {
  if (!item) return null;
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const fallacyReason = typeof item.fallacyReason === 'string' ? item.fallacyReason.trim() : '';
  if (!title || !fallacyReason) return null;

  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `logic-finding-${index + 1}`,
    title,
    originalText: typeof item.originalText === 'string' && item.originalText.trim() ? item.originalText.trim() : '未提供明确原文摘录，请结合位置线索复核。',
    locationHint: typeof item.locationHint === 'string' && item.locationHint.trim() ? item.locationHint.trim() : '未明确具体位置，请结合原文摘录复核。',
    fallacyReason,
    suggestion: typeof item.suggestion === 'string' && item.suggestion.trim() ? item.suggestion.trim() : '请结合投标文件上下文人工复核后修改。',
  };
}

function normalizeLogicCheckResultState(state?: Partial<LogicCheckResultState> | null): LogicCheckResultState {
  if (!state) {
    return createEmptyLogicCheckResultState();
  }

  const findings = Array.isArray(state.findings)
    ? state.findings.map((item, index) => normalizeLogicFindingState(item, index)).filter((item): item is LogicCheckFinding => Boolean(item))
    : [];
  const status = ['idle', 'running', 'stopped', 'success', 'error'].includes(state.status || '') ? state.status : 'idle';
  const activeFindingId = findings.some((item) => item.id === state.activeFindingId) ? state.activeFindingId : undefined;

  return {
    ...state,
    status: status as RejectionCheckRunStatus,
    findings,
    activeFindingId,
  };
}


function formatCharacterCount(length: number) {
  if (length >= 10000) return `${(length / 10000).toFixed(1)} 万字`;
  return `${length} 字`;
}

function formatContentLength(content: string) {
  return formatCharacterCount(content.trim().length);
}

function formatImportedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('zh-CN', { hour12: false });
}

function getFileBadge(document: RejectionDocumentContent) {
  if (document.source === 'technical-plan') return '方案';
  const extension = document.fileName.split('.').pop()?.trim();
  return extension ? extension.slice(0, 4).toUpperCase() : 'DOC';
}

function contentFingerprint(value: string) {
  let first = 2166136261;
  let second = 5381;
  for (let index = 0; index < value.length; index += 1) {
    first = Math.imul(first ^ value.charCodeAt(index), 16777619);
    second = Math.imul(second, 33) ^ value.charCodeAt(index);
  }
  return `${value.length}:${first >>> 0}:${second >>> 0}`;
}

function createDocumentSignature(document: RejectionDocumentContent | null) {
  if (!document) {
    return '';
  }

  const content = document.content.trim();
  return [
    document.source,
    document.sourceWorkflowKind || '',
    document.sourceProjectId || '',
    document.fileName,
    contentFingerprint(content),
  ].join('\n---yibiao-rejection-signature---\n');
}

function createRejectionCheckInputSignature(
  bidDocument: RejectionDocumentContent | null,
  invalidBidAndRejectionItems: string,
  customCheckItems: string,
  tenderContent: string,
  mode: RejectionReviewMode,
) {
  const bidSignature = createDocumentSignature(bidDocument);
  const analysis = invalidBidAndRejectionItems.trim();
  if (!bidSignature || !analysis) {
    return '';
  }

  const custom = customCheckItems.trim();
  return [
    bidSignature,
    reviewVersion(mode),
    contentFingerprint(analysis),
    contentFingerprint(custom),
    contentFingerprint(tenderContent.trim()),
  ].join('\n---yibiao-rejection-check-input---\n');
}

function stripTripleQuoteWrapper(content: string) {
  const trimmed = content.trim();
  if (trimmed.startsWith("'''") && trimmed.endsWith("'''")) {
    return trimmed.slice(3, -3).trim();
  }
  return content;
}

function DocumentFilePill({ document, onRemove, disabled = false }: { document: RejectionDocumentContent; onRemove: () => void; disabled?: boolean }) {
  const workflowLabel = document.sourceWorkflowKind === 'existing-plan-expansion' ? '已有方案扩写' : '技术方案';
  const sourceDetail = document.source === 'technical-plan' && document.sourceProjectName
    ? `${workflowLabel} · ${document.sourceProjectName}`
    : sourceLabels[document.source];
  return (
    <article className="rejection-file-pill">
      <div className="rejection-file-icon">{getFileBadge(document)}</div>
      <div className="rejection-file-info">
        <strong title={document.fileName}>{document.fileName}</strong>
        <span>{sourceDetail} · {formatContentLength(document.content)} · {formatImportedAt(document.importedAt)}</span>
      </div>
      <button type="button" onClick={onRemove} disabled={disabled} aria-label={`移除${documentLabels[document.role]}`}>
        移除
      </button>
    </article>
  );
}

function ModernDocumentRow({ document, onRemove, disabled = false }: { document: RejectionDocumentContent; onRemove: () => void; disabled?: boolean }) {
  const source = document.source === 'technical-plan' && document.sourceProjectName
    ? `${document.sourceWorkflowKind === 'existing-plan-expansion' ? '已有方案扩写' : '技术方案'} · ${document.sourceProjectName}`
    : sourceLabels[document.source];
  return <div className="modern-rejection-document-row"><span>{getFileBadge(document)}</span><div><strong title={document.fileName}>{document.fileName}</strong><small>{source} · {formatContentLength(document.content)} · {formatImportedAt(document.importedAt)}</small></div><button type="button" disabled={disabled} aria-label={`移除${documentLabels[document.role]}`} onClick={onRemove}>移除</button></div>;
}

function FindingDetailBlock({ label, content }: { label: string; content: string }) {
  return (
    <div className="rejection-finding-detail-block">
      <strong>{label}</strong>
      <div className="markdown-viewer rejection-finding-markdown">
        <MarkdownPreview>
          {content || '未提供'}
        </MarkdownPreview>
      </div>
    </div>
  );
}

function escapeInlineHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlightMarkdownText(content: string, target: string) {
  if (!target) {
    return escapeInlineHtml(content);
  }

  const parts = content.split(target);
  if (parts.length <= 1) {
    return escapeInlineHtml(content);
  }

  return parts.map((part, index) => index < parts.length - 1
    ? `${escapeInlineHtml(part)}<mark>${escapeInlineHtml(target)}</mark>`
    : escapeInlineHtml(part)).join('');
}

function TypoOriginalBlock({ excerpt, wrongText }: { excerpt: string; wrongText: string }) {
  const highlightedContent = highlightMarkdownText(excerpt || '未提供', wrongText);

  return (
    <div className="rejection-finding-detail-block">
      <strong>原文内容</strong>
      <div className="markdown-viewer rejection-finding-markdown typo-original-excerpt">
        <MarkdownRenderer allowRawHtml>
          {highlightedContent}
        </MarkdownRenderer>
      </div>
    </div>
  );
}

function RejectionFindingItem({ finding, expanded, resolution, onResolutionChange, onToggle, onDelete }: { finding: RejectionCheckFinding; expanded: boolean; resolution: NonNullable<RejectionCheckResultState['resolutions']>[string]; onResolutionChange: (patch: Partial<NonNullable<RejectionCheckResultState['resolutions']>[string]>) => void; onToggle: () => void; onDelete: () => void }) {
  const detailId = useId();
  return (
    <article className={`rejection-finding-item is-${finding.type} is-${finding.severity}${expanded ? ' is-expanded' : ''}`}>
      <div className="rejection-finding-row">
        <button
          type="button"
          className="rejection-finding-toggle"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
        >
          <span className="rejection-finding-chevron" aria-hidden="true">{expanded ? '-' : '+'}</span>
          <span className="rejection-finding-title-wrap">
            <span>
              <strong>{finding.title}</strong>
              <em className={`rejection-finding-tag is-${finding.type}`}>{findingTypeLabels[finding.type]}</em>
              <em className={`rejection-finding-severity is-${finding.severity}`}>{findingSeverityLabels[finding.severity]}</em>
            </span>
            <small>{finding.summary}</small>
          </span>
        </button>
        <button type="button" className="rejection-finding-delete" onClick={onDelete} aria-label={`删除${finding.title}`}>
          删除
        </button>
        <select className={`rejection-resolution-select is-${resolution.status}`} value={resolution.status} onChange={(event) => onResolutionChange({ status: event.target.value as RejectionResolutionStatus })} aria-label={`${finding.title}处理状态`}>
          <option value="pending">待处理</option><option value="processing">处理中</option><option value="resolved">已解决</option><option value="accepted">接受风险</option>
        </select>
      </div>

      {expanded && (
        <div id={detailId} className="rejection-finding-detail">
          <FindingDetailBlock label="检查依据" content={finding.requirement} />
          <FindingDetailBlock label="投标文件证据" content={finding.bidEvidence} />
          <FindingDetailBlock label="风险原因" content={finding.riskReason} />
          <FindingDetailBlock label="处理建议" content={finding.suggestion} />
          <CheckResolutionDialog title={finding.title} fields={[{ label: '检查依据', text: finding.requirement }, { label: '投标证据', text: finding.bidEvidence }, { label: '建议', text: finding.suggestion }]} value={resolution} onChange={onResolutionChange} />
        </div>
      )}
    </article>
  );
}

function LogicFindingItem({ finding, expanded, onToggle, onDelete }: { finding: LogicCheckFinding; expanded: boolean; onToggle: () => void; onDelete: () => void }) {
  const detailId = useId();
  return (
    <article className={`rejection-finding-item is-logic${expanded ? ' is-expanded' : ''}`}>
      <div className="rejection-finding-row">
        <button
          type="button"
          className="rejection-finding-toggle"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
        >
          <span className="rejection-finding-chevron" aria-hidden="true">{expanded ? '-' : '+'}</span>
          <span className="rejection-finding-title-wrap">
            <span>
              <strong>{finding.title}</strong>
              <em className="rejection-finding-tag is-logic">逻辑谬误</em>
            </span>
            <small>{finding.locationHint}</small>
          </span>
        </button>
        <button type="button" className="rejection-finding-delete" onClick={onDelete} aria-label={`删除${finding.title}`}>
          删除
        </button>
      </div>

      {expanded && (
        <div id={detailId} className="rejection-finding-detail">
          <FindingDetailBlock label="原文与位置" content={`${finding.locationHint}\n\n${finding.originalText}`} />
          <FindingDetailBlock label="谬误原因" content={finding.fallacyReason} />
          <FindingDetailBlock label="修改建议" content={finding.suggestion} />
        </div>
      )}
    </article>
  );
}

function RejectionCheckPage() {
  const [step, setStep] = useState<RejectionCheckStep>('documents');
  const [tenderDocument, setTenderDocument] = useState<RejectionDocumentContent | null>(null);
  const [bidDocument, setBidDocument] = useState<RejectionDocumentContent | null>(null);
  const [bidDocuments, setBidDocuments] = useState<RejectionBidDocument[]>([]);
  const [activeDocumentTab, setActiveDocumentTab] = useState<RejectionDocumentRole>('tender');
  const [activeResultTab, setActiveResultTab] = useState<RejectionResultTab>('analysis');
  const [activeCheckResultTab, setActiveCheckResultTab] = useState<RejectionCheckResultTab>('rejection');
  const [invalidBidAndRejectionItems, setInvalidBidAndRejectionItems] = useState<RejectionExtractionState>(() => createEmptyExtractionState());
  const [rejectionCheckResult, setRejectionCheckResult] = useState<RejectionCheckResultState>(() => createEmptyRejectionCheckResultState());
  const [typoCheckResult, setTypoCheckResult] = useState<TypoCheckResultState>(() => createEmptyTypoCheckResultState());
  const [logicCheckResult, setLogicCheckResult] = useState<LogicCheckResultState>(() => createEmptyLogicCheckResultState());
  const [submissionChecklist, setSubmissionChecklist] = useState<RejectionSubmissionCheckItem[]>(() => createSubmissionChecklist());
  const [extractionTask, setExtractionTask] = useState<RejectionBackgroundTaskState | undefined>();
  const [controlling, setControlling] = useState(false);
  const [checkTask, setCheckTask] = useState<RejectionBackgroundTaskState | undefined>();
  const [customCheckItems, setCustomCheckItems] = useState('');
  const [checkOptions, setCheckOptions] = useState<RejectionCheckOptions>(defaultCheckOptions);
  const [draftCheckOptions, setDraftCheckOptions] = useState<RejectionCheckOptions>(defaultCheckOptions);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [checkConfigDialogOpen, setCheckConfigDialogOpen] = useState(false);
  const [busy, setBusy] = useState<'technical-plan' | 'tender-upload' | 'bid-upload' | 'bid-multi-upload' | 'remove' | 'reset' | 'export' | 'settings' | null>(null);
  const [technicalPlanDialogOpen, setTechnicalPlanDialogOpen] = useState(false);
  const [technicalPlanImportTarget, setTechnicalPlanImportTarget] = useState<RejectionDocumentRole>('tender');
  const [technicalPlanProjects, setTechnicalPlanProjects] = useState<TechnicalPlanProjectOption[]>([]);
  const [selectedTechnicalPlanProjectId, setSelectedTechnicalPlanProjectId] = useState('');
  const [technicalPlanProjectsLoading, setTechnicalPlanProjectsLoading] = useState(false);
  const hydratedRef = useRef(false);
  const autoStartedSignatureRef = useRef('');
  const activeTaskTypesRef = useRef<Set<string> | null>(null);
  const { showToast, dismissToast } = useToast();
  const savedOptionsToast = useRef<number | undefined>(undefined);
  const clearOptionsToast = useCallback(() => {
    if (savedOptionsToast.current !== undefined) dismissToast(savedOptionsToast.current);
    savedOptionsToast.current = undefined;
  }, [dismissToast]);
  useEffect(() => clearOptionsToast, [clearOptionsToast]);
  const { confirm } = useAppDialog();
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [actionError, setActionError] = useState('');
  const [projectLoadError, setProjectLoadError] = useState('');
  const operationRef = useRef(false);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const reportError = useCallback((error: unknown, fallback: string) => {
    const message = error instanceof Error ? error.message : fallback;
    setActionError(message); showToast(message, 'error');
  }, [showToast]);
  const { showDocumentParseNotice } = useDocumentParseNotice();

  const activeDocument = activeDocumentTab === 'tender' ? tenderDocument : bidDocument;
  const tenderSignature = useMemo(() => createDocumentSignature(tenderDocument), [tenderDocument]);
  const bidSignature = useMemo(() => createDocumentSignature(bidDocument), [bidDocument]);
  const planTopics = useMemo(() => checkOptions.completenessCheck
    ? planCompleteness(tenderDocument?.content, bidDocument?.content) : [],
  [checkOptions.completenessCheck, tenderDocument?.content, bidDocument?.content]);
  const hasAnyDocument = Boolean(tenderDocument || bidDocument);
  const checkOptionsChanged = checkOptions.mode !== defaultCheckOptions.mode || checkOptions.typoCheck !== defaultCheckOptions.typoCheck
    || checkOptions.logicCheck !== defaultCheckOptions.logicCheck || !!checkOptions.completenessCheck;
  const hasAnyWorkspaceData = Boolean(
    hasAnyDocument
    || invalidBidAndRejectionItems.content.trim()
    || rejectionCheckResult.status !== 'idle'
    || rejectionCheckResult.findings.length
    || typoCheckResult.status !== 'idle'
    || typoCheckResult.findings.length
    || logicCheckResult.status !== 'idle'
    || logicCheckResult.findings.length
    || submissionChecklist.some((item) => item.status !== 'pending' || item.note.trim())
    || extractionTask
    || checkTask
    || customCheckItems.trim()
    || checkOptionsChanged,
  );
  const canGoNext = Boolean(tenderDocument && bidDocument);
  const activeIndex = steps.indexOf(step);
  const extractionRunning = invalidBidAndRejectionItems.status === 'running' || extractionTask?.status === 'running';
  const extractionMatchesTender = Boolean(tenderSignature && invalidBidAndRejectionItems.tenderSignature === tenderSignature);
  const visibleExtractionStatus = extractionMatchesTender ? invalidBidAndRejectionItems.status : 'idle';
  const visibleExtractionContent = extractionMatchesTender ? invalidBidAndRejectionItems.content : '';
  const hasCurrentExtraction = Boolean(
    visibleExtractionContent.trim(),
  );
  const resultSourceLabel = !extractionMatchesTender
    ? '等待解析'
    : invalidBidAndRejectionItems.source === 'technical-plan'
      ? '来自技术方案解析结果'
      : invalidBidAndRejectionItems.source === 'ai'
        ? '由废标项检查解析生成'
        : '等待解析';
  const selectedMode = reviewModes[checkOptions.mode];
  const isFull = checkOptions.mode === 'full';
  const currentRejectionCheckInputSignature = useMemo(
    () => createRejectionCheckInputSignature(bidDocument, visibleExtractionContent, customCheckItems, tenderDocument?.content || '', checkOptions.mode),
    [bidDocument, customCheckItems, visibleExtractionContent, tenderDocument, checkOptions.mode],
  );
  const rejectionCheckMatchesInput = Boolean(
    currentRejectionCheckInputSignature
    && rejectionCheckResult.inputSignature === currentRejectionCheckInputSignature,
  );
  const reviewScope = isFull && rejectionCheckMatchesInput ? rejectionCheckResult.reviewScope : undefined;
  const skipQualification = reviewScope?.qualification === 'skipped';
  const responseLabel = skipQualification ? '实质性响应' : selectedMode.response;
  const scopeSummary = reviewScopeSummary(reviewScope);
  const checkResultTabs = allCheckResultTabs.filter(tab => modeIncludesTab(tab.id, checkOptions.mode) && (tab.id !== 'completeness' || checkOptions.completenessCheck)).map(tab =>
    tab.id === 'rejection' ? { ...tab, label: responseLabel } :
    tab.id === 'scoring' && !isFull ? { ...tab, label: '技术评分' } : tab);
  const activeCheckResult = checkResultTabs.find((tab) => tab.id === activeCheckResultTab) || checkResultTabs[0];
  const typoCheckMatchesInput = Boolean(
    bidSignature
    && typoCheckResult.inputSignature === bidSignature,
  );
  const logicCheckMatchesInput = Boolean(
    bidSignature
    && logicCheckResult.inputSignature === bidSignature,
  );
  const visibleRejectionCheckStatus: RejectionCheckRunStatus = rejectionCheckMatchesInput ? rejectionCheckResult.status : 'idle';
  const { stars: starFindings, standalone: visibleRejectionFindings } = useMemo(
    () => separateFindings(rejectionCheckMatchesInput ? rejectionCheckResult : {}),
    [rejectionCheckMatchesInput, rejectionCheckResult],
  );
  const visibleComplianceMatrix = rejectionCheckMatchesInput ? (rejectionCheckResult.complianceMatrix || []).filter(item => !isLegacyExtractionNote(item)) : [];
  const visibleScoringMatrix = rejectionCheckMatchesInput ? (rejectionCheckResult.scoringMatrix || []) : [];
  const visibleQualificationChecks = rejectionCheckMatchesInput ? (rejectionCheckResult.qualificationChecks || []) : [];
  const visibleFactConsistencyChecks = rejectionCheckMatchesInput ? (rejectionCheckResult.factConsistencyChecks || []) : [];
  const visibleResolutions = rejectionCheckMatchesInput ? (rejectionCheckResult.resolutions || {}) : {};
  const resolutionFilter: string = 'all';
  const filteredRejectionFindings = visibleRejectionFindings;
  const filteredScoringMatrix = visibleScoringMatrix;
  const filteredFactConsistencyChecks = visibleFactConsistencyChecks.filter((item) => item.status !== 'consistent');
  const visibleTypoCheckStatus: RejectionCheckRunStatus = checkOptions.typoCheck && typoCheckMatchesInput ? typoCheckResult.status : 'idle';
  const visibleTypoFindings = typoCheckMatchesInput ? typoCheckResult.findings : [];
  const typoStats = useMemo(() => groupTypoFindings(restoreTypoLocations(visibleTypoFindings, bidDocument?.content || '', bidDocument?.fileName)), [visibleTypoFindings, bidDocument?.content, bidDocument?.fileName]);
  const typoCountText = `${typoStats.groupCount} 类疑似问题，${typoStats.locatedCount} 处已定位${typoStats.unlocatedCount ? `，${typoStats.unlocatedCount} 条待确认定位` : ''}${typoStats.conflictCount ? `（${typoStats.conflictCount} 处存在不同修改建议）` : ''}`;
  const visibleLogicCheckStatus: RejectionCheckRunStatus = checkOptions.logicCheck && logicCheckMatchesInput ? logicCheckResult.status : 'idle';
  const visibleLogicFindings = logicCheckMatchesInput ? logicCheckResult.findings : [];
  const resultPageOptions = { resetKey: currentRejectionCheckInputSignature, scrollListIntoView: true };
  const risks = useCollectionPage(filteredRejectionFindings, { ...resultPageOptions, label: '废标风险' });
  const scores = useCollectionPage(filteredScoringMatrix, { ...resultPageOptions, label: '评分响应' });
  const facts = useCollectionPage(filteredFactConsistencyChecks, { ...resultPageOptions, label: '关键事实' });
  const typos = useCollectionPage(typoStats.groups, { label: '错别字', resetKey: bidSignature, scrollListIntoView: true });
  const logic = useCollectionPage(visibleLogicFindings, { label: '逻辑问题', resetKey: bidSignature, scrollListIntoView: true });
  const rejectionCheckRunning = rejectionCheckResult.status === 'running';
  const typoCheckRunning = typoCheckResult.status === 'running';
  const logicCheckRunning = logicCheckResult.status === 'running';
  const backgroundCheckRunning = isCheckActive(checkTask);
  const paused = checkTask?.status === 'paused';
  const pausing = checkTask?.status === 'pausing';
  const stopping = checkTask?.status === 'stopping';
  const phaseText = paused ? '检查已暂停' : pausing ? '正在暂停' : stopping ? '正在停止' : '检查进行中';
  const checkRunning = rejectionCheckRunning || typoCheckRunning || logicCheckRunning || backgroundCheckRunning;
  const mutationDisabled = busy !== null || extractionRunning || checkRunning;
  const submissionPassed = submissionChecklist.filter((item) => item.status === 'passed').length;
  const submissionRisks = submissionChecklist.filter((item) => item.status === 'risk').length;
  const submissionPending = submissionChecklist.filter((item) => item.status === 'pending').length;
  const highRiskCount = visibleComplianceMatrix.filter((item) => item.kind === 'format' && ['partial', 'missing'].includes(item.status)).length;
  const mediumRiskCount = visibleRejectionFindings.length + visibleComplianceMatrix.filter((item) => item.kind !== 'format' && ['partial', 'missing'].includes(item.status)).length + visibleQualificationChecks.filter((item) => ['partial', 'missing'].includes(item.status)).length;
  const unresolvedHighRisks = visibleRejectionFindings.filter((item) => item.severity === 'high' && !['resolved', 'accepted'].includes(visibleResolutions[item.id]?.status || 'pending'));
  const unresolvedScoringGaps = visibleScoringMatrix.filter((item) => (item.status === 'missing' || item.status === 'partial') && !['resolved', 'accepted'].includes(visibleResolutions[item.id]?.status || 'pending'));
  const unresolvedQualificationRisks = visibleQualificationChecks.filter((item) => (item.status === 'missing' || item.status === 'partial') && !['resolved', 'accepted'].includes(visibleResolutions[item.id]?.status || 'pending'));
  const unresolvedFactConflicts = visibleFactConsistencyChecks.filter((item) => item.status === 'conflict' && !['resolved', 'accepted'].includes(visibleResolutions[item.id]?.status || 'pending'));
  const automatedChecksComplete = [visibleRejectionCheckStatus, ...(checkOptions.typoCheck ? [visibleTypoCheckStatus] : []), ...(checkOptions.logicCheck ? [visibleLogicCheckStatus] : [])]
    .every((status) => status === 'success');
  const gateBlockers = [
    ...(!automatedChecksComplete ? ['自动检查尚未全部完成或结果已失效'] : []),
    ...(unresolvedHighRisks.length ? [`${unresolvedHighRisks.length} 个高风险废标项未处理`] : []),
    ...(unresolvedScoringGaps.length ? [`${unresolvedScoringGaps.length} 个评分项缺口未处理`] : []),
    ...(unresolvedQualificationRisks.length ? [`${unresolvedQualificationRisks.length} 个资格条件风险未处理`] : []),
    ...(unresolvedFactConflicts.length ? [`${unresolvedFactConflicts.length} 个关键事实冲突未处理`] : []),
    ...(submissionRisks ? [`${submissionRisks} 项人工自查存在风险`] : []),
    ...(submissionPending ? [`${submissionPending} 项人工自查尚未确认`] : []),
  ];
  const complianceIssues = visibleComplianceMatrix.filter((item) => item.status === 'partial' || item.status === 'missing' || (item.status === 'unclear' && visibleResolutions[item.id]?.status !== 'accepted'));
  const manualQualifications = visibleQualificationChecks.filter((item) => item.status === 'manual' && visibleResolutions[item.id]?.status !== 'accepted');
  if (complianceIssues.length) gateBlockers.push(`${complianceIssues.length} 项格式/强制响应异常或待核验`);
  if (manualQualifications.length) gateBlockers.push(`${manualQualifications.length} 项资格材料待核验`);
  const canSubmit = isFull && gateBlockers.length === 0;
  const scopeComplete = !isFull && automatedChecksComplete;
  const formatCount = !isFull ? '未检查' : visibleRejectionCheckStatus === 'success' || highRiskCount > 0 ? highRiskCount : '待确认';
  const hasCheckAttempt = [visibleRejectionCheckStatus, visibleTypoCheckStatus, visibleLogicCheckStatus].some((status) => status !== 'idle');
  const readinessLabel = checkRunning ? phaseText : checkTask?.status === 'stopped' && hasCheckAttempt ? '检查已停止' : !hasCheckAttempt ? '尚未检查' : !automatedChecksComplete ? '检查未完成' : scopeComplete ? '本范围已检查' : canSubmit ? '检查已完成' : '存在待处理事项';
  const primaryBlockerTab: RejectionCheckResultTab = complianceIssues.some((item) => item.kind === 'format') ? 'format' : complianceIssues.length || manualQualifications.length ? 'rejection' : unresolvedHighRisks.length ? 'rejection' : unresolvedQualificationRisks.length ? 'rejection' : unresolvedFactConflicts.length ? 'facts' : unresolvedScoringGaps.length ? 'scoring' : 'submission';
  const customCheckItemsDisabled = extractionRunning || checkRunning;
  const lastMode = resultMode(rejectionCheckResult.inputSignature);
  const hasStaleRejectionCheckResult = Boolean(
    currentRejectionCheckInputSignature
    && rejectionCheckResult.inputSignature
    && rejectionCheckResult.inputSignature !== currentRejectionCheckInputSignature
    && (rejectionCheckResult.findings.length || rejectionCheckResult.status !== 'idle'),
  );
  const hasStaleTypoCheckResult = Boolean(
    bidSignature
    && typoCheckResult.inputSignature
    && typoCheckResult.inputSignature !== bidSignature
    && (typoCheckResult.findings.length || typoCheckResult.status !== 'idle'),
  );
  const hasStaleLogicCheckResult = Boolean(
    bidSignature
    && logicCheckResult.inputSignature
    && logicCheckResult.inputSignature !== bidSignature
    && (logicCheckResult.findings.length || logicCheckResult.status !== 'idle'),
  );

  function applyWorkspaceState(state: RejectionCheckWorkspaceState, options: { syncViewState?: boolean } = {}) {
    const syncViewState = options.syncViewState !== false;
    setTenderDocument(state.tenderDocument || null);
    setBidDocument(state.bidDocument || null);
    setBidDocuments(Array.isArray(state.bidDocuments) ? state.bidDocuments : state.bidDocument ? [{ ...state.bidDocument, documentId: `${state.bidDocument.fileName}-${state.bidDocument.importedAt}` }] : []);
    const nextOptions = normalizeCheckOptions(state.checkOptions);
    if (isCheckActive(state.checkTask)) setStep('results');
    if (syncViewState) {
      setActiveDocumentTab(state.activeDocumentTab === 'bid' ? 'bid' : 'tender');
      if (!isCheckActive(state.checkTask)) setStep(state.step === 'items' || state.step === 'results' ? state.step : 'documents');
      setActiveResultTab(state.activeResultTab === 'custom' ? 'custom' : 'analysis');
      setActiveCheckResultTab(allCheckResultTabs.some((tab) => tab.id === state.activeCheckResultTab && modeIncludesTab(tab.id, nextOptions.mode) && (tab.id !== 'completeness' || nextOptions.completenessCheck)) ? state.activeCheckResultTab as RejectionCheckResultTab : 'rejection');
    }
    setInvalidBidAndRejectionItems(normalizeExtractionState({
      ...(state.invalidBidAndRejectionItems || {}),
      content: stripTripleQuoteWrapper(state.invalidBidAndRejectionItems?.content || ''),
    }));
    setRejectionCheckResult(normalizeRejectionCheckResultState(state.rejectionCheckResult));
    setTypoCheckResult(normalizeTypoCheckResultState(state.typoCheckResult));
    setLogicCheckResult(normalizeLogicCheckResultState(state.logicCheckResult));
    setSubmissionChecklist(createSubmissionChecklist(state.submissionChecklist));
    setExtractionTask(normalizeBackgroundTaskState(state.extractionTask));
    setCheckTask(normalizeBackgroundTaskState(state.checkTask));
    setCustomCheckItems(typeof state.customCheckItems === 'string' ? state.customCheckItems : '');
    setCheckOptions(nextOptions);
    setDraftCheckOptions(nextOptions);
  }

  function persistRejectionState(partial: Partial<RejectionCheckWorkspaceState>, fallbackMessage: string) {
    void window.yibiao?.rejectionCheck.updateState(partial)
      .catch((error) => {
        reportError(error, fallbackMessage);
      });
  }

  useEffect(() => {
    let canceled = false;
    setLoaded(false); setLoadError(''); hydratedRef.current = false;

    void window.yibiao?.rejectionCheck.loadState()
      .then((state) => {
        if (canceled || !state) return;
        applyWorkspaceState(state); hydratedRef.current = true;
      })
      .catch((error) => {
        if (canceled) return;
        const message = error instanceof Error ? error.message : '读取废标项检查缓存失败';
        setLoadError(message); showToast(message, 'error');
      })
      .finally(() => {
        if (!canceled) {
          setLoaded(true);
          if (hydratedRef.current && activeTaskTypesRef.current) {
            markStaleTasksWithoutActive(activeTaskTypesRef.current);
          }
        }
      });

    return () => {
      canceled = true;
    };
  }, [showToast, loadRevision]);

  useEffect(() => {
    if (!hydratedRef.current) return;

    void window.yibiao?.rejectionCheck.saveUiState({
      activeDocumentTab,
      step,
      activeResultTab,
      activeCheckResultTab,
      customCheckItems,
      checkOptions,
      submissionChecklist,
    })
      .catch((error) => {
        reportError(error, '保存废标项检查页面状态失败');
      });
  }, [activeCheckResultTab, activeDocumentTab, activeResultTab, checkOptions, customCheckItems, reportError, step, submissionChecklist]);

  useEffect(() => {
    if (!window.yibiao?.tasks) {
      return;
    }

    const unsubscribe = window.yibiao.tasks.onTaskEvent<unknown, RejectionCheckWorkspaceState>((event) => {
      const patch = event.rejectionCheckPatch;
      if (patch) {
        if (patch.checkTask) setCheckTask(normalizeBackgroundTaskState(patch.checkTask));
        if (patch.rejectionCheckResult) setRejectionCheckResult(normalizeRejectionCheckResultState(patch.rejectionCheckResult));
        if (patch.typoCheckResult) setTypoCheckResult(normalizeTypoCheckResultState(patch.typoCheckResult));
        if (patch.logicCheckResult) setLogicCheckResult(normalizeLogicCheckResultState(patch.logicCheckResult));
      } else if (event.rejectionCheck) {
        applyWorkspaceState(event.rejectionCheck, { syncViewState: false });
      }
    });

    void window.yibiao.tasks.getActiveTasks()
      .then((tasks) => {
        const activeTypes = new Set((Array.isArray(tasks) ? tasks : [])
          .map((task) => {
            const type = task && typeof task === 'object' ? (task as { type?: string }).type : '';
            return typeof type === 'string' ? type : '';
          }));
        activeTaskTypesRef.current = activeTypes;
        if (hydratedRef.current) {
          markStaleTasksWithoutActive(activeTypes);
        }
      })
      .catch((error) => {
        console.warn('获取废标项检查后台任务状态失败', error);
      });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!loaded || loadError || !hydratedRef.current || visibleExtractionStatus === 'error' || step !== 'items' || !tenderDocument || !tenderSignature) {
      return;
    }

    if (extractionRunning) {
      return;
    }

    void prepareInvalidBidAndRejectionItems(false);
  }, [loaded, loadError, visibleExtractionStatus, extractionRunning, invalidBidAndRejectionItems.content, invalidBidAndRejectionItems.source, invalidBidAndRejectionItems.tenderSignature, step, tenderDocument, tenderSignature]);

  async function importParsedDocument(role: RejectionDocumentRole) {
    if (operationRef.current || mutationDisabled) return;
    setActionError('');
    const documentLabel = documentLabels[role];
    try {
      const importer = window.yibiao?.rejectionCheck.importDocument;
      if (typeof importer !== 'function') {
        throw new Error('文件解析接口尚未加载，请重启应用后重试');
      }

      operationRef.current = true; setBusy(role === 'tender' ? 'tender-upload' : 'bid-upload');
      const result = await importer(role);

      if (!result?.success) {
        const message = result?.message || `未选择${documentLabel}`;
        if (isLibreOfficeRequiredMessage(message)) {
          showDocumentParseNotice(message);
          return;
        }
        if (message !== '已取消选择') setActionError(message);
        showToast(message, message === '已取消选择' ? 'info' : 'error');
        return;
      }

      applyWorkspaceState(result.state);
      showToast(result.message || `${documentLabel}已解析`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : `${documentLabel}解析失败`;
      if (isLibreOfficeRequiredMessage(message)) {
        showDocumentParseNotice(message);
        return;
      }
      setActionError(message); showToast(message, 'error');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  }

  async function importMultipleBidDocuments() {
    if (operationRef.current || mutationDisabled) return;
    setActionError('');
    try {
      operationRef.current = true; setBusy('bid-multi-upload');
      const result = await window.yibiao?.rejectionCheck.importBidDocuments();
      if (!result?.success) {
        if (result?.message !== '已取消选择') setActionError(result?.message || '未导入投标文件');
        showToast(result?.message || '未导入投标文件', result?.message === '已取消选择' ? 'info' : 'error');
        return;
      }
      applyWorkspaceState(result.state);
      showToast(result.message || '投标文件解析完成', 'success');
    } catch (error) {
      reportError(error, '多文件投标文件解析失败');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  }

  async function openTechnicalPlanImportDialog(target: RejectionDocumentRole) {
    if (!technicalPlanDialogOpen) dialogTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!window.yibiao?.technicalPlan?.listProjects) {
      showToast('技术方案项目接口尚未加载，请重启应用后重试', 'error');
      return;
    }

    try {
      setProjectLoadError(''); setActionError('');
      setTechnicalPlanImportTarget(target);
      setTechnicalPlanProjects([]);
      setSelectedTechnicalPlanProjectId('');
      setTechnicalPlanDialogOpen(true);
      setTechnicalPlanProjectsLoading(true);
      const [technicalResult, expansionResult] = await Promise.all([
        window.yibiao.technicalPlan.listProjects('technical-plan'),
        window.yibiao.technicalPlan.listProjects('existing-plan-expansion'),
      ]);
      const projects: TechnicalPlanProjectOption[] = [
        ...(technicalResult?.projects || []).map((project) => ({ ...project, workflowKind: 'technical-plan' as const })),
        ...(expansionResult?.projects || []).map((project) => ({ ...project, workflowKind: 'existing-plan-expansion' as const })),
      ];
      setTechnicalPlanProjects(projects);
      const selected = projects.find((project) => project.isActive) || projects[0];
      setSelectedTechnicalPlanProjectId(selected ? `${selected.workflowKind}:${selected.id}` : '');
    } catch (error) {
      console.error('读取技术方案项目失败', error);
      setProjectLoadError(error instanceof Error ? error.message : '读取技术方案项目失败');
      reportError(error, '读取技术方案项目失败');
    } finally {
      setTechnicalPlanProjectsLoading(false);
    }
  }

  async function importFromSelectedTechnicalPlan() {
    if (operationRef.current || mutationDisabled) return;
    setActionError('');
    if (!selectedTechnicalPlanProjectId) {
      showToast('请先选择技术方案项目', 'info');
      return;
    }
    if (!window.yibiao?.rejectionCheck) {
      showToast('废标项检查缓存接口尚未加载，请重启应用后重试', 'error');
      return;
    }

    try {
      operationRef.current = true; setBusy('technical-plan');
      const selectedProject = technicalPlanProjects.find((project) => `${project.workflowKind}:${project.id}` === selectedTechnicalPlanProjectId);
      if (!selectedProject) throw new Error('选择的来源项目不存在，请重新选择');
      const result = await window.yibiao.rejectionCheck.importTenderFromTechnicalPlan({
        projectId: selectedProject.id,
        projectName: selectedProject.name,
        workflowKind: selectedProject.workflowKind,
      });
      if (!result?.success) {
        showToast(result?.message || '技术方案中暂无可读取内容', 'info');
        return;
      }

      applyWorkspaceState(result.state);
      setTechnicalPlanDialogOpen(false);
      showToast(result.message || '已从技术方案读取内容', 'success');
    } catch (error) {
      reportError(error, '读取技术方案招标文件失败');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  }

  async function importGeneratedPlanForCurrentTender() {
    if (operationRef.current || mutationDisabled) return;
    setActionError('');
    if (!window.yibiao?.rejectionCheck?.importBidFromTechnicalPlan) {
      showToast('废标项检查缓存接口尚未加载，请重启应用后重试', 'error');
      return;
    }
    try {
      operationRef.current = true; setBusy('technical-plan');
      const result = await window.yibiao.rejectionCheck.importBidFromTechnicalPlan();
      if (!result?.success) {
        showToast(result?.message || '暂无匹配的技术方案', 'info');
        return;
      }
      applyWorkspaceState(result.state);
      showToast(result.message || '已读取对应技术方案生成正文', 'success');
    } catch (error) {
      reportError(error, '读取对应技术方案失败');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  }

  async function removeDocument(role: RejectionDocumentRole) {
    if (operationRef.current || mutationDisabled) return;
    operationRef.current = true; setBusy('remove'); setActionError('');
    try {
      const state = await window.yibiao!.rejectionCheck.removeDocument(role);
      applyWorkspaceState({ ...state, step: role === 'tender' && step === 'items' ? 'documents' : state.step });
    } catch (error) { reportError(error, `移除${documentLabels[role]}失败`); }
    finally { operationRef.current = false; setBusy(null); }
  }

  async function confirmDocumentPair(action: 'extract' | 'check') {
    const reason = reviewMismatch(tenderDocument?.content || '', bidDocument?.content || '');
    if (!reason) return undefined;
    clearOptionsToast();
    operationRef.current = true;
    try {
      const accepted = await confirm({
        title: '两份文件可能不属于同一项目',
        description: `${reason}\n\n本地预检未消耗 Token。${action === 'extract' ? '如果只需提取招标条款，可继续解析招标文件。' : '若确认是同一项目的分包或节选，可继续检查。'}继续将调用模型并消耗 Token。`,
        cancelLabel: '返回选择标书',
        confirmLabel: action === 'extract' ? '仅解析招标文件' : '仍然检查',
        cardClassName: 'rejection-pair-confirm',
      });
      if (!accepted) {
        setStep('documents');
        return false;
      }
      return { tender: tenderSignature, bid: bidSignature };
    } finally {
      operationRef.current = false;
    }
  }

  async function prepareInvalidBidAndRejectionItems(force: boolean) {
    if (mutationDisabled || operationRef.current) return;
    setActionError('');
    if (!tenderDocument || !tenderSignature) {
      showToast('请先准备招标文件', 'info');
      return;
    }

    if (!force) {
      if (hasCurrentExtraction) {
        return;
      }

      if (autoStartedSignatureRef.current === tenderSignature) {
        return;
      }

    }

    const confirmedPair = await confirmDocumentPair('extract');
    if (confirmedPair === false) return;
    void startInvalidBidAndRejectionItemsExtraction(tenderSignature, confirmedPair);
  }

  async function startInvalidBidAndRejectionItemsExtraction(signature: string, confirmedPair?: { tender: string; bid: string }) {
    if (!tenderDocument) {
      showToast('请先准备招标文件', 'info');
      return;
    }

    autoStartedSignatureRef.current = signature;
    const startedAt = new Date().toISOString();
    const nextExtractionState: RejectionExtractionState = {
      status: 'running',
      content: '',
      source: 'ai',
      tenderSignature: signature,
      updatedAt: startedAt,
    };
    const nextExtractionTask: RejectionBackgroundTaskState = {
      task_id: `local-${Date.now()}`,
      type: 'rejection-items-extraction',
      status: 'running',
      progress: 5,
      logs: ['正在启动无效与废标项解析任务。'],
      started_at: startedAt,
      updated_at: startedAt,
    };
    const emptyRejectionCheckResult = createEmptyRejectionCheckResultState();

    setInvalidBidAndRejectionItems(nextExtractionState);
    setRejectionCheckResult(emptyRejectionCheckResult);
    setExtractionTask(nextExtractionTask);
    setCheckTask(undefined);

    try {
      const starter = window.yibiao?.tasks.startRejectionItemsExtraction;
      if (typeof starter !== 'function') {
        throw new Error('后台任务接口尚未加载，请重启应用后重试');
      }

      await starter({ tenderSignature: signature, confirmedPair });
      showToast('无效与废标项解析任务已在后台启动', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '启动无效与废标项解析失败';
      setInvalidBidAndRejectionItems({
        status: 'error',
        content: '',
        error: message,
        source: 'ai',
        tenderSignature: signature,
        updatedAt: new Date().toISOString(),
      });
      setExtractionTask((prev) => prev ? { ...prev, status: 'error', progress: 100, error: message, logs: [message], updated_at: new Date().toISOString() } : prev);
      setActionError(message); showToast(message, 'error');
    }
  }

  async function resetWorkspace() {
    if (operationRef.current || mutationDisabled) return;
    operationRef.current = true;
    try {
      if (!await confirm({ title: '重置废标项检查？', description: '将清空当前工作区的文件选择和检查结果，原始文件不受影响。', confirmLabel: '重置工作区' })) return;
      setBusy('reset'); setActionError('');
      const result = await window.yibiao!.rejectionCheck.clear();
      if (!result?.state) throw new Error('重置未返回工作区状态，请重试');
      applyWorkspaceState(result.state); autoStartedSignatureRef.current = '';
      setCheckConfigDialogOpen(false);
      showToast('已重置废标项检查工作区', 'success');
    } catch (error) { reportError(error, '重置废标项检查失败'); }
    finally { operationRef.current = false; setBusy(null); }
  }

  function openCheckConfigDialog() {
    dialogTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActionError('');
    clearOptionsToast();
    setDraftCheckOptions(checkOptions);
    setCheckConfigDialogOpen(true);
  }

  function applyCheckOptions(options: RejectionCheckOptions) {
    setCheckOptions(options);
    if (!isCheckResultTabEnabled(activeCheckResultTab, options)) {
      setActiveCheckResultTab('rejection');
    }
  }

  async function saveCheckOptions() {
    if (operationRef.current || mutationDisabled) return;
    operationRef.current = true; setBusy('settings'); setActionError('');
    const nextOptions = normalizeCheckOptions(draftCheckOptions);
    try {
      await window.yibiao!.rejectionCheck.saveUiState({ checkOptions: nextOptions });
      applyCheckOptions(nextOptions); setCheckConfigDialogOpen(false);
      clearOptionsToast();
      savedOptionsToast.current = showToast('检查配置已保存', 'success', { duration: 2400 });
    } catch (error) { reportError(error, '保存检查配置失败'); }
    finally { operationRef.current = false; setBusy(null); }
  }

  async function startChecks(options: RejectionCheckOptions = checkOptions, runOptions: RejectionCheckOptions = options, recheckId?:string) {
    if (mutationDisabled || operationRef.current) return;
    setActionError('');
    const nextInputSignature = createRejectionCheckInputSignature(bidDocument, visibleExtractionContent, customCheckItems, tenderDocument?.content || '', options.mode);

    if (!bidDocument || !bidSignature) {
      showToast('请先准备投标文件', 'info');
      return;
    }

    if (runOptions.rejectionCheck && (visibleExtractionStatus !== 'success' || !visibleExtractionContent.trim())) {
      showToast('请先完成无效与废标项解析', 'info');
      setStep('items');
      return;
    }

    if (runOptions.rejectionCheck && !nextInputSignature) {
      showToast('检查输入不完整，请确认投标文件和检查项', 'info');
      return;
    }

    if (!runOptions.rejectionCheck && !runOptions.typoCheck && !runOptions.logicCheck) {
      showToast('请至少启用一种检查', 'info');
      return;
    }

    const confirmedPair = runOptions.rejectionCheck ? await confirmDocumentPair('check') : undefined;
    if (confirmedPair === false) return;
    applyCheckOptions(options);
    const nextActiveCheckResultTab: RejectionCheckResultTab = runOptions.rejectionCheck ? 'rejection' : runOptions.typoCheck ? 'typo' : 'logic';
    setActiveCheckResultTab(nextActiveCheckResultTab);
    const startedAt = new Date().toISOString();
    const nextRejectionCheckResult: RejectionCheckResultState = runOptions.rejectionCheck
      ? {
          status: 'running',
          findings: [],
          inputSignature: nextInputSignature,
          progressMessage: '第一轮：正在分析检查范围。',
          updatedAt: startedAt,
        }
      : rejectionCheckResult;
    const nextTypoCheckResult: TypoCheckResultState = runOptions.typoCheck
      ? {
          status: 'running',
          findings: [],
          inputSignature: bidSignature,
          progressMessage: '正在识别错别字候选。',
          updatedAt: startedAt,
        }
      : typoCheckResult;
    const nextLogicCheckResult: LogicCheckResultState = runOptions.logicCheck
      ? {
          status: 'running',
          findings: [],
          inputSignature: bidSignature,
          progressMessage: '正在检查逻辑谬误。',
          updatedAt: startedAt,
        }
      : logicCheckResult;
    const nextCheckTask: RejectionBackgroundTaskState = {
      task_id: `local-${Date.now()}`,
      type: 'rejection-check-run',
      status: 'running',
      progress: 5,
      logs: ['正在启动检查任务。'],
      started_at: startedAt,
      updated_at: startedAt,
    };

    if (runOptions.rejectionCheck) {
      setRejectionCheckResult(nextRejectionCheckResult);
    }

    if (runOptions.typoCheck) {
      setTypoCheckResult(nextTypoCheckResult);
    }

    if (runOptions.logicCheck) {
      setLogicCheckResult(nextLogicCheckResult);
    }

    setCheckTask(nextCheckTask);

    try {
      const starter = window.yibiao?.tasks.startRejectionCheck;
      if (typeof starter !== 'function') {
        throw new Error('后台任务接口尚未加载，请重启应用后重试');
      }

      await window.yibiao?.rejectionCheck.saveUiState({
        activeCheckResultTab: nextActiveCheckResultTab,
        customCheckItems,
        checkOptions: options,
      });

      await starter({
        confirmedPair,
        recheckId,
        checkOptions: options,
        runOptions,
        customCheckItems,
      });
      showToast('检查任务已在后台启动', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '启动检查任务失败';
      if (runOptions.rejectionCheck) {
        setRejectionCheckResult((prev) => prev.inputSignature === nextInputSignature
          ? { ...prev, status: 'error', error: message, progressMessage: message, updatedAt: new Date().toISOString() }
          : prev);
      }
      if (runOptions.typoCheck) {
        setTypoCheckResult((prev) => prev.inputSignature === bidSignature
          ? { ...prev, status: 'error', error: message, progressMessage: message, updatedAt: new Date().toISOString() }
          : prev);
      }
      if (runOptions.logicCheck) {
        setLogicCheckResult((prev) => prev.inputSignature === bidSignature
          ? { ...prev, status: 'error', error: message, progressMessage: message, updatedAt: new Date().toISOString() }
          : prev);
      }
      setCheckTask((prev) => prev ? { ...prev, status: 'error', error: message, progress: 100, updated_at: new Date().toISOString() } : prev);
      setActionError(message); showToast(message, 'error');
    }
  }

  function startCheckWithOptions() {
    const nextOptions = normalizeCheckOptions(draftCheckOptions);
    setCheckConfigDialogOpen(false);
    void startChecks(nextOptions);
  }

  function retrySingleCheck(tabId: RejectionCheckResultTab) {
    void startChecks(checkOptions, {
      mode: checkOptions.mode,
      rejectionCheck: tabId === 'rejection',
      typoCheck: tabId === 'typo',
      logicCheck: tabId === 'logic',
    });
  }

  function toggleFinding(findingId: string) {
    const next = {
      ...rejectionCheckResult,
      activeFindingId: rejectionCheckResult.activeFindingId === findingId ? undefined : findingId,
      updatedAt: new Date().toISOString(),
    };
    setRejectionCheckResult(next);
    persistRejectionState({ rejectionCheckResult: next }, '保存废标项结果状态失败');
  }

  function updateResolution(itemId: string, patch: Partial<RejectionResolutionState>) {
    const resolution: RejectionResolutionState = {
      status: 'pending',
      ...(rejectionCheckResult.resolutions?.[itemId] || {}),
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const next = {
      ...rejectionCheckResult,
      resolutions: {
        ...(rejectionCheckResult.resolutions || {}),
        [itemId]: resolution,
      },
      updatedAt: new Date().toISOString(),
    };
    setRejectionCheckResult(next);
    persistRejectionState({ rejectionCheckResult: next }, '保存问题处理状态失败');
  }

  function deleteFinding(findingId: string) {
    const findings = rejectionCheckResult.findings.filter((item) => item.id !== findingId);
    const next = {
      ...rejectionCheckResult,
      findings,
      activeFindingId: rejectionCheckResult.activeFindingId === findingId ? undefined : rejectionCheckResult.activeFindingId,
      progressMessage: findings.length ? `保留 ${findings.length} 个需复核风险项` : '所有风险项已处理',
      updatedAt: new Date().toISOString(),
    };
    setRejectionCheckResult(next);
    persistRejectionState({ rejectionCheckResult: next }, '保存废标项结果状态失败');
  }

  function removeTypoRecords(ids: string[]) {
    const removed = new Set(ids);
    const next = { ...typoCheckResult, findings: typoCheckResult.findings.filter((item) => !removed.has(item.id)), activeFindingId: undefined, updatedAt: new Date().toISOString() };
    setTypoCheckResult(next);
    persistRejectionState({ typoCheckResult: next }, '保存错别字结果失败');
  }
  async function ignoreTypoGroup(ids: string[]) {
    if (await confirm({ title: '忽略整组疑似问题？', description: `将从本次检查结果和 Excel 导出中移除本组 ${ids.length} 条报告，原文件不变。`, confirmLabel: '忽略本组' })) removeTypoRecords(ids);
  }

  async function copyTypoOriginal(finding: TypoCheckFinding) {
    try {
      await navigator.clipboard.writeText(finding.originalExcerpt);
      showToast('已复制原文', 'success');
    } catch {
      showToast('复制原文失败', 'error');
    }
  }

  async function copyTypoWrong(finding: TypoCheckFinding) {
    try {
      await navigator.clipboard.writeText(finding.wrongText);
      showToast('已复制错字', 'success');
    } catch {
      showToast('复制错字失败', 'error');
    }
  }

  function toggleLogicFinding(findingId: string) {
    const next = {
      ...logicCheckResult,
      activeFindingId: logicCheckResult.activeFindingId === findingId ? undefined : findingId,
      updatedAt: new Date().toISOString(),
    };
    setLogicCheckResult(next);
    persistRejectionState({ logicCheckResult: next }, '保存逻辑谬误结果状态失败');
  }

  function deleteLogicFinding(findingId: string) {
    const findings = logicCheckResult.findings.filter((item) => item.id !== findingId);
    const next = {
      ...logicCheckResult,
      findings,
      activeFindingId: logicCheckResult.activeFindingId === findingId ? undefined : logicCheckResult.activeFindingId,
      progressMessage: findings.length ? `保留 ${findings.length} 个逻辑问题` : '所有逻辑问题已处理',
      updatedAt: new Date().toISOString(),
    };
    setLogicCheckResult(next);
    persistRejectionState({ logicCheckResult: next }, '保存逻辑谬误结果状态失败');
  }

  function markStaleTasksWithoutActive(activeTypes: Set<string>) {
    if (!activeTypes.has('rejection-items-extraction')) {
      markStaleExtractionTask();
    }
    if (!activeTypes.has('rejection-check-run')) {
      markStaleCheckTask();
    }
  }

  function markStaleExtractionTask() {
    setInvalidBidAndRejectionItems((prev) => prev.status === 'running'
      ? {
          ...prev,
          status: 'error',
          error: '上次解析未完成，请重新解析',
          updatedAt: new Date().toISOString(),
        }
      : prev);
    setExtractionTask((prev) => prev?.status === 'running'
      ? {
          ...prev,
          status: 'error',
          progress: 100,
          error: '上次解析未完成，请重新解析',
          logs: ['上次解析未完成，请重新解析。'],
          updated_at: new Date().toISOString(),
        }
      : prev);
  }

  function markStaleCheckTask() {
    const staleMessage = '上次检查未完成，请重新检查';
    const markResult = <T extends RejectionCheckResultState | TypoCheckResultState | LogicCheckResultState>(prev: T): T => (prev.status === 'running'
      ? {
          ...prev,
          status: 'error',
          error: staleMessage,
          progressMessage: staleMessage,
          updatedAt: new Date().toISOString(),
        }
      : prev);
    setRejectionCheckResult(markResult);
    setTypoCheckResult(markResult);
    setLogicCheckResult(markResult);
    setCheckTask((prev) => prev && isCheckActive(prev)
      ? {
          ...prev,
          status: 'error',
          progress: 100,
          error: staleMessage,
          logs: [staleMessage],
          updated_at: new Date().toISOString(),
        }
      : prev);
  }

  async function controlCheck(action: 'pause' | 'resume' | 'stop') {
    if (controlling || !checkTask || !window.yibiao) return;
    setControlling(true);
    try {
      if (action === 'stop' && !await confirm({
        title: '停止本次检查？',
        description: '将取消未完成的请求，保留已完成的结果。本次检查不能继续，重新检查时会复用可用缓存。',
        confirmLabel: '停止检查', danger: true,
      })) return;
      setActionError('');
      await window.yibiao.tasks.controlRejectionCheck(checkTask.task_id, action);
    } catch (error) {
      reportError(error, '检查控制操作失败');
    } finally {
      setControlling(false);
    }
  }

  function switchStep(nextStep: RejectionCheckStep) {
    if (mutationDisabled) return;
    if (nextStep === 'items' && !canGoNext) {
      showToast('请先准备招标文件和投标文件', 'info');
      return;
    }
    setStep(nextStep);
  }

  function goToOffset(offset: number) {
    const nextStep = steps[activeIndex + offset];
    if (nextStep) {
      switchStep(nextStep);
    }
  }

  const hasVisibleCheckResult = [visibleRejectionCheckStatus, visibleTypoCheckStatus, visibleLogicCheckStatus].includes('stopped')
    || visibleRejectionCheckStatus === 'success'
    || visibleRejectionCheckStatus === 'error'
    || visibleTypoCheckStatus === 'success'
    || visibleTypoCheckStatus === 'error'
    || visibleLogicCheckStatus === 'success'
    || visibleLogicCheckStatus === 'error';
  const hasExportableCheckResult = planTopics.length > 0 || (visibleRejectionCheckStatus === 'stopped' && !!(visibleComplianceMatrix.length || visibleQualificationChecks.length || visibleScoringMatrix.length || visibleFactConsistencyChecks.length))
    || (visibleTypoCheckStatus === 'stopped' && visibleTypoFindings.length > 0)
    || (visibleLogicCheckStatus === 'stopped' && visibleLogicFindings.length > 0)
    || visibleRejectionCheckStatus === 'success'
    || visibleTypoCheckStatus === 'success'
    || visibleLogicCheckStatus === 'success';
  const checkActionLabel = hasVisibleCheckResult
      ? '重新检查'
      : '开始检查';
  const rejectionCheckSummaryText = visibleRejectionCheckStatus === 'running'
    ? rejectionCheckResult.progressMessage || 'AI 正在检查投标文件。'
    : visibleRejectionCheckStatus === 'stopped' ? '检查已停止，已完成部分仅供复核。'
    : visibleRejectionCheckStatus === 'error'
      ? rejectionCheckResult.error || '废标项检查失败，请重新检查。'
      : visibleRejectionCheckStatus === 'success'
        ? visibleRejectionFindings.length
          ? `发现 ${visibleRejectionFindings.length} 个需要复核的风险项。`
          : '暂未发现符合条件的废标项风险。'
          : hasStaleRejectionCheckResult
            ? lastMode && lastMode !== checkOptions.mode ? `上次为${reviewModes[lastMode].label}，请按当前模式重新检查。` : '检查输入已变化，请重新检查以刷新结果。'
            : '点击开始检查后展示废标项检查结果。';
  const typoCheckSummaryText = visibleTypoCheckStatus === 'running'
    ? typoCheckResult.progressMessage || 'AI 正在识别并校验错别字。'
    : visibleTypoCheckStatus === 'stopped' ? '检查已停止，已完成部分仅供复核。'
    : visibleTypoCheckStatus === 'error'
      ? typoCheckResult.error || '错别字检查失败，请重新检查。'
      : visibleTypoCheckStatus === 'success'
        ? visibleTypoFindings.length
          ? typoCountText + '。'
          : '暂未发现明确错别字。'
        : hasStaleTypoCheckResult
          ? '投标文件已变化，请重新检查以刷新结果。'
          : '点击开始检查后展示错别字检查结果。';
  const logicCheckSummaryText = visibleLogicCheckStatus === 'running'
    ? logicCheckResult.progressMessage || 'AI 正在检查逻辑谬误。'
    : visibleLogicCheckStatus === 'stopped' ? '检查已停止，已完成部分仅供复核。'
    : visibleLogicCheckStatus === 'error'
      ? logicCheckResult.error || '逻辑谬误检查失败，请重新检查。'
      : visibleLogicCheckStatus === 'success'
        ? visibleLogicFindings.length
          ? `发现 ${visibleLogicFindings.length} 个逻辑问题。`
          : '暂未发现明确逻辑谬误。'
        : hasStaleLogicCheckResult
          ? '投标文件已变化，请重新检查以刷新结果。'
          : '点击开始检查后展示逻辑谬误检查结果。';

  function renderDisabledCheckContent(label: string) {
    return (
      <div className="markdown-empty-state rejection-finding-empty">
        <strong>{label}已关闭</strong>
        <p>可在右上角检查配置中重新启用。</p>
      </div>
    );
  }

  function renderTypoCheckContent() {
    if (!checkOptions.typoCheck) {
      return renderDisabledCheckContent('错别字检查');
    }

    return (
      <>
        <div className="rejection-finding-summary">
          <div>
            <span className="section-kicker">错别字检查</span>
            <h3>{visibleTypoCheckStatus === 'running' ? '正在检查错别字' : '错别字检查结果'}</h3>
            <p>{typoCheckSummaryText}</p>
          </div>
          <CheckStatusBadge status={paused && visibleTypoCheckStatus === 'running' ? 'paused' : visibleTypoCheckStatus} />
        </div>

        {visibleTypoCheckStatus === 'running' ? (
          <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="错别字检查进行中" message={typoCheckResult.progressMessage || '正在识别候选并校验原文位置。'} description="检查结束后将在这里显示定位结果。" />
        ) : visibleTypoCheckStatus === 'error' ? (
          <div className="markdown-empty-state rejection-finding-empty is-error">
            <strong>{typoCheckResult.error || '错别字检查失败'}</strong>
            <p>请确认模型配置可用，或重新检查当前投标文件。</p>
            <button type="button" className="secondary-action" onClick={() => retrySingleCheck('typo')} disabled={mutationDisabled || !bidDocument}>
              重新检查错别字
            </button>
          </div>
        ) : visibleTypoFindings.length ? (
          <><div className="rejection-finding-list">
            {typos.items.map((group) => <TypoFindingGroup key={group.id} group={group} onIgnore={(ids) => void ignoreTypoGroup(ids)} onCopyWrong={() => void copyTypoWrong({ ...group.occurrences[0], wrongText: group.wrongText })} renderOccurrence={(finding, index) => (
              <section className="typo-occurrence" key={finding.id}>
                <header><div><strong>{finding.verified ? `位置 ${index + 1}` : `待确认定位 ${index + 1}`}</strong><small>{[finding.sourceFile, finding.locationHint].filter(Boolean).join(' · ')}</small></div>
                <div className="rejection-finding-actions"><button type="button" className="rejection-finding-copy" onClick={() => void copyTypoOriginal(finding)}>复制本处原文</button><button type="button" className="rejection-finding-delete" onClick={() => removeTypoRecords(finding.ids)}>忽略此处</button></div></header>
                <p className="typo-occurrence-suggestion">本处建议：{finding.wrongText} → {finding.correctText}</p>
                <div className="rejection-finding-detail typo-finding-detail"><TypoOriginalBlock excerpt={finding.originalExcerpt} wrongText={finding.wrongText} /><FindingDetailBlock label="判断原因" content={finding.reason} /></div>
              </section>
            )} />)}
          </div>
          {typos.pagination}</>
        ) : (
          <div className="markdown-empty-state rejection-finding-empty">
            <strong>{visibleTypoCheckStatus === 'stopped' ? '检查未完成' : visibleTypoCheckStatus === 'success' ? '暂未发现错别字' : hasStaleTypoCheckResult ? '投标文件已变化' : '等待错别字检查'}</strong>
            <p>{typoCheckSummaryText}</p>
          </div>
        )}
      </>
    );
  }

  function renderLogicCheckContent() {
    if (!checkOptions.logicCheck) {
      return renderDisabledCheckContent('逻辑谬误检查');
    }

    return (
      <>
        <div className="rejection-finding-summary">
          <div>
            <span className="section-kicker">逻辑谬误检查</span>
            <h3>{visibleLogicCheckStatus === 'running' ? '正在检查逻辑谬误' : '逻辑谬误检查结果'}</h3>
            <p>{logicCheckSummaryText}</p>
          </div>
          <CheckStatusBadge status={paused && visibleLogicCheckStatus === 'running' ? 'paused' : visibleLogicCheckStatus} />
        </div>

        {visibleLogicCheckStatus === 'running' ? (
          <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="逻辑谬误检查进行中" message={logicCheckResult.progressMessage || '正在检查句子逻辑漏洞和全文前后不一致。'} description="检查结束后将在这里显示定位结果。" />
        ) : visibleLogicCheckStatus === 'error' ? (
          <div className="markdown-empty-state rejection-finding-empty is-error">
            <strong>{logicCheckResult.error || '逻辑谬误检查失败'}</strong>
            <p>请确认模型配置可用，或重新检查当前投标文件。</p>
            <button type="button" className="secondary-action" onClick={() => retrySingleCheck('logic')} disabled={mutationDisabled || !bidDocument}>
              重新检查逻辑谬误
            </button>
          </div>
        ) : visibleLogicFindings.length ? (
          <><div className="rejection-finding-list">
            {logic.items.map((finding) => (
              <LogicFindingItem
                key={finding.id}
                finding={finding}
                expanded={logicCheckResult.activeFindingId === finding.id}
                onToggle={() => toggleLogicFinding(finding.id)}
                onDelete={() => deleteLogicFinding(finding.id)}
              />
            ))}
          </div>
          {logic.pagination}</>
        ) : (
          <div className="markdown-empty-state rejection-finding-empty">
            <strong>{visibleLogicCheckStatus === 'stopped' ? '检查未完成' : visibleLogicCheckStatus === 'success' ? '暂未发现逻辑谬误' : hasStaleLogicCheckResult ? '投标文件已变化' : '等待逻辑谬误检查'}</strong>
            <p>{logicCheckSummaryText}</p>
          </div>
        )}
      </>
    );
  }

  function updateSubmissionItem(itemId: string, patch: Partial<Pick<RejectionSubmissionCheckItem, 'status' | 'note'>>) {
    setSubmissionChecklist((current) => current.map((item) => item.id === itemId ? {
      ...item,
      ...patch,
      updatedAt: new Date().toISOString(),
    } : item));
  }

  function renderSubmissionChecklist() {
    const grouped = submissionChecklist.reduce<Record<string, RejectionSubmissionCheckItem[]>>((result, item) => {
      (result[item.category] ||= []).push(item);
      return result;
    }, {});
    const statusOptions: Array<{ value: RejectionSubmissionCheckStatus; label: string }> = [
      { value: 'pending', label: '待确认' },
      { value: 'passed', label: '已通过' },
      { value: 'risk', label: '有风险' },
      { value: 'notApplicable', label: '不适用' },
    ];
    return (
      <>
        <div className="rejection-finding-summary">
          <div>
            <span className="section-kicker">提交前人工确认</span>
            <h3>提交前自查</h3>
            <p>已通过 {submissionPassed} 项 · 待确认 {submissionPending} 项 · 有风险 {submissionRisks} 项 · 不适用 {submissionChecklist.filter((item) => item.status === 'notApplicable').length} 项。</p>
            <p>请根据原件、投标平台和现场要求逐项确认。</p>
          </div>
          <CheckStatusBadge status={submissionRisks ? 'warning' : submissionPending ? 'review' : 'success'} label={submissionRisks ? '有风险' : submissionPending ? '待确认' : '已自查'} />
        </div>
        <div className="rejection-submission-groups">
          {Object.entries(grouped).map(([category, items]) => (
            <section className="rejection-submission-group" key={category}>
              <h4>{category}</h4>
              {items.map((item) => (
                <div className={`rejection-submission-item is-${item.status}`} key={item.id}>
                  <div className="rejection-submission-copy">
                    <strong>{item.label}</strong>
                    <input
                      type="text"
                      value={item.note}
                      onChange={(event) => updateSubmissionItem(item.id, { note: event.target.value })}
                      placeholder="补充凭证、处理人或复核说明（可选）"
                      aria-label={`${item.label}备注`}
                    />
                  </div>
                  <div className="rejection-submission-statuses" role="group" aria-label={`${item.label}状态`}>
                    {statusOptions.map((option) => (
                      <button type="button" className={item.status === option.value ? 'is-active' : ''} key={option.value} onClick={() => updateSubmissionItem(item.id, { status: option.value })}>
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      </>
    );
  }

  const exportExcel = async () => {
    if (operationRef.current || mutationDisabled || !hasExportableCheckResult) return;
    operationRef.current = true; setBusy('export'); setActionError('');
    try {
      const result = await window.yibiao?.rejectionCheck.exportExcel();
      if (!result || result.canceled) return;
      if (!result.success) setActionError(result.message || '导出失败');
      showToast(result.message || (result.success ? 'Excel 已导出' : '导出失败'), result.success ? 'success' : 'error');
    } catch (error) { reportError(error, '导出废标检查结果失败'); }
    finally { operationRef.current = false; setBusy(null); }
  };

  const lookupDialog = lookupOpen && tenderDocument && bidDocument && (
    <ResponseLookupDialog tender={tenderDocument.content} bid={bidDocument.content} custom={customCheckItems}
      onClose={() => setLookupOpen(false)} />
  );
  const lookupTitle = '本地对照应答栏，无需等待 AI 解析或检查';
  const toolbarGroups: FloatingToolbarGroup[] = [
    {
      id: 'rejection-check-export',
      actions: [{
        id: 'response-lookup',
        label: '应答速查',
        variant: canGoNext ? 'primary' : 'secondary',
        disabled: !canGoNext,
        tooltip: canGoNext ? lookupTitle : '请先准备招标文件和投标文件',
        onClick: () => setLookupOpen(true),
      }, {
        id: 'export-excel',
        label: busy === 'export' ? '导出中…' : '导出 Excel',
        variant: hasExportableCheckResult ? 'primary' : 'secondary',
        disabled: !hasExportableCheckResult || mutationDisabled,
        tooltip: hasExportableCheckResult ? '导出当前废标检查结果（含待人工确认项）' : '检查完成后可导出 Excel',
        onClick: exportExcel,
      }],
    },
    {
      id: 'rejection-check-reset',
      actions: [
        {
          id: 'reset',
          label: '重置',
          variant: 'danger',
          disabled: (!hasAnyWorkspaceData && step === 'documents') || mutationDisabled,
          tooltip: '清空当前废标项检查文件',
          onClick: resetWorkspace,
        },
        {
          id: 'home',
          label: '首页',
          disabled: mutationDisabled,
          variant: step === 'documents' ? 'primary' : 'secondary',
          tooltip: '回到选择标书',
          onClick: () => switchStep('documents'),
        },
      ],
    },
    {
      id: 'rejection-check-navigation',
      actions: [
        {
          id: 'previous-step',
          label: '上一步',
          icon: <ToolbarArrowLeftIcon />,
          disabled: activeIndex <= 0 || mutationDisabled,
          tooltip: activeIndex <= 0 ? '当前已经是第一步' : `返回${stepLabels[steps[activeIndex - 1]]}`,
          onClick: () => goToOffset(-1),
        },
        {
          id: 'next-step',
          label: '下一步',
          icon: <ToolbarArrowRightIcon />,
          variant: 'primary',
          disabled: activeIndex >= steps.length - 1 || (step === 'documents' && !canGoNext) || mutationDisabled,
          tooltip: activeIndex >= steps.length - 1
            ? '当前已经是最后一步'
            : step === 'documents' && !canGoNext
              ? '请先准备招标文件和投标文件'
              : `进入${stepLabels[steps[activeIndex + 1]]}`,
          onClick: () => goToOffset(1),
        },
      ],
    },
  ];

  function resultTabStatus(id: RejectionCheckResultTab): CheckStatus {
    if (!isCheckResultTabEnabled(id, checkOptions)) return 'disabled';
    if (id === 'completeness') return !planTopics.length || planTopics.some(row => row.status !== 'located') ? 'review' : 'success';
    if (id === 'submission') return !automatedChecksComplete ? 'idle' : submissionRisks ? 'warning' : submissionPending ? 'review' : 'success';
    const status = id === 'typo' ? visibleTypoCheckStatus : id === 'logic' ? visibleLogicCheckStatus : visibleRejectionCheckStatus;
    if (status === 'running' && paused) return 'paused';
    if (status !== 'success') return status;
    if (id === 'format' || id === 'rejection') {
      const rows = visibleComplianceMatrix.filter((item) => id === 'format' ? item.kind === 'format' : item.kind !== 'format');
      const qualifications = id === 'rejection' ? visibleQualificationChecks : [];
      if (!isFull && !rows.length && !qualifications.length) return 'review';
      if (rows.some((item) => ['partial', 'missing'].includes(item.status)) || qualifications.some((item) => ['partial', 'missing'].includes(item.status)) || (id === 'rejection' && visibleRejectionFindings.length)) return 'warning';
      if (rows.some((item) => item.status === 'unclear') || qualifications.some((item) => item.status === 'manual')) return 'review';
    }
    if (id === 'scoring' && !visibleScoringMatrix.length) return 'review';
    if (id === 'scoring' && visibleScoringMatrix.some((item) => ['partial', 'missing'].includes(item.status))) return 'warning';
    if (id === 'scoring' && visibleScoringMatrix.some((item) => item.status === 'unclear')) return 'review';
    if (id === 'facts' && visibleFactConsistencyChecks.some((item) => item.status === 'conflict')) return 'warning';
    if (id === 'facts' && visibleFactConsistencyChecks.some((item) => item.status === 'unclear')) return 'review';
    if ((id === 'typo' && visibleTypoFindings.length) || (id === 'logic' && visibleLogicFindings.length)) return 'warning';
    return 'success';
  }

  const coreInterrupted = visibleRejectionCheckStatus === 'error' || visibleRejectionCheckStatus === 'stopped';
  const hasPartialCoreResults = coreInterrupted && Boolean(visibleComplianceMatrix.length || visibleQualificationChecks.length || visibleScoringMatrix.length || visibleFactConsistencyChecks.length);
  function renderCoreCheckError(title: string) {
    return <div className="rejection-action-error" role="alert"><strong>{title}</strong><span>{rejectionCheckResult.error || rejectionCheckResult.progressMessage || '检查任务中断，请重新检查。'}</span>{hasPartialCoreResults && <small>已保存结果如下，检查范围尚未全部完成，请勿视为整体通过。</small>}<button type="button" className="secondary-action" disabled={mutationDisabled} onClick={() => retrySingleCheck('rejection')}>重新检查</button></div>;
  }

  const checkResultContent = (
    <>
              {activeCheckResult.id === 'completeness' ? (
                <PlanCompleteness rows={planTopics} />
              ) : activeCheckResult.id === 'facts' ? (
                <>
                  <div className="rejection-finding-summary"><div><span className="section-kicker">全文一致性</span><h3>关键事实检查</h3><p>{visibleRejectionCheckStatus === 'success' ? `${visibleFactConsistencyChecks.filter((item) => item.status === 'conflict').length} 个事实冲突 · ${visibleFactConsistencyChecks.filter((item) => item.status === 'unclear').length} 项待核验。` : '核对同一事实的取值和出现位置。'}</p></div><CheckStatusBadge status={paused && visibleRejectionCheckStatus === 'running' ? 'paused' : visibleRejectionCheckStatus} /></div>
                  {visibleRejectionCheckStatus === 'running' ? <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="关键事实检查进行中" message={rejectionCheckResult.progressMessage || '正在比对项目、金额、日期、人员和设备参数。'} description="检查将建立要求清单、检索全文证据，再逐项复核。" stages={['建立要求清单', '检索全文证据', '缺项复核与定稿']} activeStage={getRejectionCheckRound(rejectionCheckResult.progressMessage)} /> : filteredFactConsistencyChecks.length ? <><div className="rejection-fact-list">{facts.items.map((item) => <article className={`rejection-fact-item is-${item.status}`} key={item.id}>
                    <header><div><span>{item.category}</span><strong>{item.label}</strong></div><em>{item.status === 'conflict' ? '存在冲突' : '待复核'}</em></header>
                    {item.canonicalValue && <p className="rejection-fact-canonical"><span>建议统一值</span><strong>{item.canonicalValue}</strong></p>}
                    {item.risk && <p className="rejection-fact-advice">{item.risk}</p>}
                    <footer className="rejection-fact-actions"><span>{({ pending: '待处理', processing: '处理中', resolved: '已修改，需复查', accepted: '接受风险' } as const)[visibleResolutions[item.id]?.status || 'pending']}{item.occurrences.length ? ` · ${item.occurrences.length} 处证据` : ''}</span><CheckResolutionDialog title={item.label} fields={[{ label: '建议统一值', text: item.canonicalValue }, ...item.occurrences.map((entry, index) => ({ label: `证据 ${index + 1}`, text: `${entry.value}\n${entry.sourceFile ? `${entry.sourceFile} · ` : ''}${entry.location}` })), { label: '风险', text: item.risk }, { label: '建议', text: item.suggestion }]} value={visibleResolutions[item.id] || { status: 'pending' }} onChange={patch => updateResolution(item.id, patch)} label="详情 / 处理" /></footer>
                  </article>)}</div>{facts.pagination}</> : <div className="markdown-empty-state rejection-finding-empty"><strong>{visibleRejectionCheckStatus === 'success' && resolutionFilter === 'all' ? '未识别到可比较的关键事实' : resolutionFilter !== 'all' ? '当前筛选条件下没有任务' : coreInterrupted ? '本次检查未完成' : '等待关键事实检查'}</strong><p>运行废标项检查后，将同步生成全文事实一致性结果。</p></div>}
                </>
              ) : activeCheckResult.id === 'format' ? (
                <>
                  <div className="rejection-finding-summary"><div><h3>格式与框架符合性</h3><p>核对章节、表格字段、固定承诺和须保留备注。当前为解析文本检查，字体、页边距及扫描件内容需人工核验。</p></div><CheckStatusBadge status={paused && visibleRejectionCheckStatus === 'running' ? 'paused' : visibleRejectionCheckStatus} /></div>
                  {visibleRejectionCheckStatus === 'running' ? <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="格式符合性检查中" message={rejectionCheckResult.progressMessage || '正在建立招标要求清单'} description="汇总全文证据后逐项判断" stages={['建立要求清单', '检索全文证据', '缺项复核与定稿']} activeStage={getRejectionCheckRound(rejectionCheckResult.progressMessage)} /> : coreInterrupted ? <>{renderCoreCheckError('格式核验未完成')}{visibleComplianceMatrix.some((item) => item.kind === 'format') && <RequirementIssues mode={checkOptions.mode} compliance={visibleComplianceMatrix.filter((item) => item.kind === 'format')} complete={false} partial resolutions={visibleResolutions} onResolutionChange={updateResolution} />}</> : <RequirementIssues mode={checkOptions.mode} compliance={visibleComplianceMatrix.filter((item) => item.kind === 'format')} complete={visibleRejectionCheckStatus === 'success'} resolutions={visibleResolutions} onResolutionChange={updateResolution} />}
                </>
              ) : activeCheckResult.id === 'scoring' ? (
                <>
                  <div className="rejection-finding-summary">
                    <div>
                      <span className="section-kicker">评分矩阵</span>
                      <h3>{isFull ? '评分检查与补强' : '技术评分'}</h3>
                      {visibleRejectionCheckStatus === 'success' && visibleScoringMatrix.length > 0 && (<p>已识别 {visibleScoringMatrix.length} 项，可核算 {visibleScoringMatrix.filter((item) => item.estimatedScore !== undefined).reduce((sum, item) => sum + (item.estimatedScore || 0), 0)} 分（仅含 {visibleScoringMatrix.filter((item) => item.estimatedScore !== undefined).length} 项），另有 {visibleScoringMatrix.filter((item) => item.estimatedScore === undefined).length} 项待核算或评审。</p>)} <p>可核算分仅含证据充分的客观项，其余待评审，不代表实际评标得分。</p>
                    </div>
                    <CheckStatusBadge status={paused && visibleRejectionCheckStatus === 'running' ? 'paused' : visibleRejectionCheckStatus} />
                  </div>
                  {visibleRejectionCheckStatus === 'running' ? (
                    <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="评分覆盖检查进行中" message={rejectionCheckResult.progressMessage || '正在对照招标评分规则和投标响应。'} description="检查将建立要求清单、检索全文证据，再逐项复核。" stages={['建立要求清单', '检索全文证据', '缺项复核与定稿']} activeStage={getRejectionCheckRound(rejectionCheckResult.progressMessage)} />
                  ) : filteredScoringMatrix.length ? (
                    <><div className="rejection-scoring-table-wrap">
                      <table className="rejection-scoring-table"><colgroup><col style={{ width: '17%' }} /><col style={{ width: '14%' }} /><col style={{ width: '18%' }} /><col style={{ width: '21%' }} /><col style={{ width: '14%' }} /><col style={{ width: '16%' }} /></colgroup>
                        <thead><tr>{scoringColumns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
                        <tbody>{scores.items.map((item) => (
                          <tr key={item.id}>
                            <td>{requirementRisk({ ...item, kind: "format", requirement: `${item.scoringItem}\n${item.scoringRule}` }).rejectionRisk && <span className="rejection-star-risk is-risk">{requirementRisk({ ...item, kind: "format", requirement: `${item.scoringItem}\n${item.scoringRule}` }).label}</span>}<small>{item.category}</small><strong>{item.scoringItem}</strong></td>
                            <td>{item.estimatedScore !== undefined ? `可核算 ${item.estimatedScore}` : '待核算 / 评审'}<small>最高分：{item.maxScore ?? '待确认'}</small>{item.scoreBasis && <small className="rejection-cell-text">{item.scoreBasis}</small>}</td>
                            <td data-label={scoringColumns[2]}><div className="rejection-cell-text">{item.scoringRule}</div></td>
                            <td data-label={scoringColumns[3]}><div className="rejection-cell-text">{item.response === item.scoringRule ? '待确认招标依据后核验' : item.response || '未识别到明确响应'}</div>{item.evidence && item.evidence !== item.response && item.evidence !== item.scoringRule && <small className="rejection-cell-text">{item.evidence}</small>}</td>
                            <td><span className={`rejection-scoring-status is-${item.status}`}>{({ covered: '材料已响应', partial: '部分覆盖', missing: '未覆盖', unclear: '待复核' } as const)[item.status]}</span></td>
                            <td><div className="rejection-score-actions"><span>{({ pending: '待处理', processing: '处理中', resolved: '已修改，需复查', accepted: '接受风险' } as const)[visibleResolutions[item.id]?.status || 'pending']}</span><CheckResolutionDialog title={item.scoringItem} fields={[{ label: '承诺逐字核验', text: item.commitmentCheck?.message }, { label: '招标承诺正文', text: item.commitmentCheck?.expected.join('\n\n') }, { label: '投标承诺正文', text: item.commitmentCheck?.actual.join('\n\n') }, { label: '风险提示', text: requirementRisk({ ...item, kind: 'format', requirement: `${item.scoringItem}\n${item.scoringRule}` }).label }, { label: '评分规则', text: item.scoringRule }, { label: '投标响应', text: item.response }, { label: '证据位置', text: item.evidence }, { label: '缺口', text: item.gap }, { label: '建议', text: item.suggestion }]} value={visibleResolutions[item.id] || { status: 'pending' }} onChange={patch => updateResolution(item.id, patch)} label="补强 / 处理" /></div></td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                    {scores.pagination}</>
                  ) : (
                    <div className="markdown-empty-state rejection-finding-empty"><strong>{visibleRejectionCheckStatus === 'success' && resolutionFilter === 'all' ? '招标文件未找到相关内容，请手动查验' : resolutionFilter !== 'all' ? '当前筛选条件下没有任务' : coreInterrupted ? '本次检查未完成' : '等待评分项覆盖检查'}</strong><p>运行废标项检查后，将同步生成评分矩阵。</p></div>
                  )}
                </>
              ) : (activeCheckResult.id === 'rejection' || activeCheckResult.id === 'qualification') ? (
                <>
                  <div className="rejection-finding-summary">
                    <div>
                      <span className="section-kicker">{selectedMode.label}</span>
                      <h3>{visibleRejectionCheckStatus === 'running' ? '正在检查投标文件' : responseLabel + '核验结果'}</h3>
                      {starFindings.length > 0 && <strong className="rejection-star-risk is-risk">★ 高风险废标项 {starFindings.length} 项</strong>}
                      <p>{visibleRejectionCheckStatus === 'success' ? scopeSummary || '默认展示异常和待核验项。筛选星标可查看全部 ★ 条款及应答。' : rejectionCheckSummaryText}</p>
                    </div>
                    <CheckStatusBadge status={paused && visibleRejectionCheckStatus === 'running' ? 'paused' : visibleRejectionCheckStatus} />
                  </div>

                  {visibleRejectionCheckStatus === 'running' ? (
                    <CheckRunningCard taskStatus={checkTask?.status} fileName={bidDocument?.fileName} updates={checkTask?.logs} title="投标文件检查进行中" message={rejectionCheckResult.progressMessage || '正在分析检查范围。'}
                      description={checkOptions.mode === 'special' ? '直接使用上一步解析结果，在本地核对招标原文，再从投标文件中查找应答。无法定位依据的条款留待人工核验。' : checkOptions.mode === 'technical' ? '本地读取技术指标表，模型补充其余技术要求和评分规则，再分组核验投标全文。' : scopeSummary || '按招标原文核对投标全文，证据不足的条款将标为待核验。'}
                      stages={[checkOptions.mode === 'special' ? '复用已解析条款' : '建立要求清单', '检索全文证据', '缺项复核与定稿']} activeStage={getRejectionCheckRound(rejectionCheckResult.progressMessage)} />
                  ) : coreInterrupted ? (
                    <>{renderCoreCheckError(responseLabel + '核验未完成')}{(visibleComplianceMatrix.some((item) => item.kind !== 'format') || visibleQualificationChecks.length > 0) && <RequirementIssues mode={checkOptions.mode} compliance={visibleComplianceMatrix.filter((item) => item.kind !== 'format')} qualification={visibleQualificationChecks} complete={false} partial resolutions={visibleResolutions} onResolutionChange={updateResolution} />}</>
                  ) : visibleRejectionFindings.length || visibleComplianceMatrix.length || visibleQualificationChecks.length ? (
                    <>
                      <RequirementIssues bid={bidDocument?.content} tender={tenderDocument?.content} logs={checkTask?.logs}
                        onRecheck={mutationDisabled ? undefined : async id=>{
                          if (await confirm({title:'只复核当前条款？',description:'仅重新检查本条，其他结果保留。无法直接核实时，将逐段检索投标全文。大标书可能消耗较多 Token。',confirmLabel:'复核此项'}))
                            await startChecks(checkOptions,{...checkOptions,rejectionCheck:true,typoCheck:false,logicCheck:false},id);
                        }} mode={checkOptions.mode} compliance={visibleComplianceMatrix.filter((item) => item.kind !== 'format')} qualification={visibleQualificationChecks} complete={visibleRejectionCheckStatus === 'success'} resolutions={visibleResolutions} onResolutionChange={updateResolution} />
                      {filteredRejectionFindings.length > 0 && <div className="rejection-finding-list">
                        {risks.items.map((finding) => (
                          <RejectionFindingItem
                            key={finding.id}
                            finding={finding}
                            expanded={rejectionCheckResult.activeFindingId === finding.id}
                            resolution={visibleResolutions[finding.id] || { status: 'pending' }}
                            onResolutionChange={(patch) => updateResolution(finding.id, patch)}
                            onToggle={() => toggleFinding(finding.id)}
                            onDelete={() => deleteFinding(finding.id)}
                          />
                        ))}
                      </div>}
                      {risks.pagination}
                      {visibleRejectionFindings.length > 0 && filteredRejectionFindings.length === 0 && resolutionFilter !== 'all' && <div className="markdown-empty-state rejection-finding-empty"><strong>当前筛选条件下没有任务</strong><p>可切换为“全部”或“仅看未处理”查看其他整改项。</p></div>}
                    </>
                  ) : (
                    <div className="markdown-empty-state rejection-finding-empty">
                      <strong>{visibleRejectionCheckStatus === 'success' ? '未识别到可核验的响应条款，请核对原文' : hasStaleRejectionCheckResult ? '检查范围或输入已变化' : `等待${selectedMode.label}`}</strong>
                      <p>{visibleRejectionCheckStatus === 'success' ? '仅显示异常；扫描件或适用条款不明确时单独待核验。' : rejectionCheckSummaryText}</p>
                    </div>
                  )}
                </>
              ) : activeCheckResult.id === 'typo' ? renderTypoCheckContent() : activeCheckResult.id === 'logic' ? renderLogicCheckContent() : renderSubmissionChecklist()}
    </>
  );

  const checkConfigDialog = checkConfigDialogOpen && (
    <>
          <Dialog.Root open={checkConfigDialogOpen} onOpenChange={(open) => { if (busy !== 'settings') setCheckConfigDialogOpen(open); }}>
            <Dialog.Portal>
              <Dialog.Overlay className="content-regenerate-modal" />
              <Dialog.Content className="content-generation-config-card rejection-check-config-card"
            onCloseAutoFocus={(event) => { if (dialogTriggerRef.current?.isConnected) { event.preventDefault(); dialogTriggerRef.current.focus(); } }}
            onEscapeKeyDown={(event) => { if (busy === 'settings' || busy === 'technical-plan') event.preventDefault(); }}
            onPointerDownOutside={(event) => { if (busy === 'settings' || busy === 'technical-plan') event.preventDefault(); }}>
            {actionError && <div className="rejection-action-error" role="alert">{actionError}</div>}
                <div className="content-regenerate-card-head">
                  <span className="section-kicker">检查配置</span>
                  <Dialog.Title>AI 检查配置</Dialog.Title>
                </div>

                <button type="button" className="secondary-action" disabled={!canGoNext || busy === 'settings'}
                  onClick={() => { setCheckConfigDialogOpen(false); setLookupOpen(true); }}>
                  应答速查 · 只看条款有没有应答，不消耗 Token
                </button>
                <fieldset className="rejection-config-fields" disabled={busy === 'settings'}>
                <div className="rejection-check-presets" role="group" aria-label="检查模式">
                  {modeIds.map(mode => (
                    <button type="button" key={mode} data-mode={mode} aria-pressed={draftCheckOptions.mode === mode}
                      className={draftCheckOptions.mode === mode ? 'is-active' : ''}
                      onClick={() => setDraftCheckOptions(prev => prev.mode === mode ? prev : normalizeCheckOptions({ mode, completenessCheck: prev.completenessCheck }))}>
                      <strong>{reviewModes[mode].label}</strong>
                      <small>{reviewModes[mode].description}</small>
                    </button>
                  ))}
                </div>
                <div className="content-generation-config-list">
                  <label className="content-generation-config-row">
                    <span>
                      <strong>错别字检查</strong>
                      <small>检查投标文件中的错别字、明显别字和文字疏漏。</small>
                    </span>
                    <Switch.Root
                      className="content-generation-switch"
                      checked={draftCheckOptions.typoCheck}
                      onCheckedChange={(checked) => setDraftCheckOptions((prev) => ({ ...prev, typoCheck: checked }))}
                      aria-label="错别字检查"
                    >
                      <Switch.Thumb className="content-generation-switch-thumb" />
                    </Switch.Root>
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>逻辑谬误检查</strong>
                      <small>检查前后矛盾、逻辑不一致和表述漏洞。</small>
                    </span>
                    <Switch.Root
                      className="content-generation-switch"
                      checked={draftCheckOptions.logicCheck}
                      onCheckedChange={(checked) => setDraftCheckOptions((prev) => ({ ...prev, logicCheck: checked }))}
                      aria-label="逻辑谬误检查"
                    >
                      <Switch.Thumb className="content-generation-switch-thumb" />
                    </Switch.Root>
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>方案完整性检查</strong>
                      <small>本地查找缺失章节和实施细节。保存后即可查看，不消耗 Token，不计入废标风险。</small>
                    </span>
                    <Switch.Root
                      className="content-generation-switch"
                      checked={!!draftCheckOptions.completenessCheck}
                      onCheckedChange={(checked) => setDraftCheckOptions((prev) => ({ ...prev, completenessCheck: checked }))}
                      aria-label="方案完整性检查"
                    >
                      <Switch.Thumb className="content-generation-switch-thumb" />
                    </Switch.Root>
                  </label>
                </div>

                </fieldset>
                <div className="content-regenerate-actions">
                  <Dialog.Close className="secondary-action" type="button" disabled={busy === 'settings' || busy === 'technical-plan'}>取消</Dialog.Close>
                  <button type="button" className="secondary-action" onClick={() => void saveCheckOptions()} disabled={mutationDisabled}>
                    {busy === 'settings' ? '保存中…' : '保存配置'}
                  </button>
                  <button type="button" className="primary-action" onClick={startCheckWithOptions} disabled={mutationDisabled || !bidDocument || (draftCheckOptions.rejectionCheck && (visibleExtractionStatus !== 'success' || !currentRejectionCheckInputSignature))}>
                    {checkActionLabel}
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
    </>
  );

  const technicalPlanDialog = (
    <>
      <Dialog.Root open={technicalPlanDialogOpen} onOpenChange={(open) => { if (busy !== 'technical-plan') setTechnicalPlanDialogOpen(open); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-generation-config-card rejection-check-config-card"
            onCloseAutoFocus={(event) => { if (dialogTriggerRef.current?.isConnected) { event.preventDefault(); dialogTriggerRef.current.focus(); } }}
            onEscapeKeyDown={(event) => { if (busy === 'settings' || busy === 'technical-plan') event.preventDefault(); }}
            onPointerDownOutside={(event) => { if (busy === 'settings' || busy === 'technical-plan') event.preventDefault(); }}>
            {actionError && !projectLoadError && <div className="rejection-action-error" role="alert">{actionError}</div>}
            <div className="content-regenerate-card-head">
              <span className="section-kicker">招投标项目来源</span>
              <Dialog.Title>选择读取来源</Dialog.Title>
              <Dialog.Description>
                先选择具体项目，再读取招标文件中的技术要求或该项目生成的技术方案正文。
              </Dialog.Description>
            </div>
            <div className="content-generation-config-list">
              {projectLoadError && <div className="rejection-action-error" role="alert"><span>{projectLoadError}</span><button type="button" className="secondary-action" onClick={() => void openTechnicalPlanImportDialog(technicalPlanImportTarget)}>重新读取项目</button></div>}
              {technicalPlanProjectsLoading ? <p>正在读取技术方案和已有方案扩写项目...</p> : null}
              {!technicalPlanProjectsLoading && !projectLoadError && technicalPlanProjects.length === 0 ? <p>暂无可读取的招投标项目。</p> : null}
              {technicalPlanProjects.map((project) => (
                <label className="content-generation-config-row" key={`${project.workflowKind}:${project.id}`}>
                  <span>
                    <strong>{project.name || '未命名项目'}</strong>
                    <small>{project.workflowKind === 'existing-plan-expansion' ? '已有方案扩写' : '技术方案'}{project.isActive ? ' · 当前活动项目' : ''}</small>
                  </span>
                  <input
                    type="radio"
                    name="technical-plan-project"
                    checked={selectedTechnicalPlanProjectId === `${project.workflowKind}:${project.id}`}
                    onChange={() => setSelectedTechnicalPlanProjectId(`${project.workflowKind}:${project.id}`)}
                  />
                </label>
              ))}
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button" disabled={busy === 'settings' || busy === 'technical-plan'}>取消</Dialog.Close>
              <button type="button" className="primary-action" onClick={() => void importFromSelectedTechnicalPlan()} disabled={technicalPlanProjectsLoading || !selectedTechnicalPlanProjectId || busy !== null}>
                {busy === 'technical-plan' ? '读取中...' : technicalPlanImportTarget === 'tender' ? '读取技术要求' : '读取生成方案'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );

  if (!loaded || loadError) return <div className="rejection-load-state" role={loadError ? 'alert' : 'status'}><strong>{loadError ? '废标检查工作区读取失败' : '正在读取废标检查工作区…'}</strong>{loadError && <><p>{loadError}</p><button type="button" className="secondary-action" onClick={() => setLoadRevision(value => value + 1)}>重新读取</button></>}</div>;
  const actionNotice = actionError ? <div className="rejection-action-error" role="alert"><strong>操作未完成</strong><span>{actionError}</span></div> : null;
  const operationNotice = busy === 'remove' || busy === 'reset' ? <div className="rejection-operation-status" role="status">{busy === 'remove' ? '正在更新文件选择…' : '正在重置工作区…'}</div> : null;
  const activeTask = step === 'items' ? extractionTask : step === 'results' ? checkTask : undefined;
  const showProgress = activeTask && isCheckActive(activeTask) && !activeTask.task_id.startsWith('local-');
  const taskProgress = showProgress ? <>
    <TaskProgressSummary
      label={step === 'items' ? '条款解析' : activeTask.status === 'running' ? '投标检查' : phaseText}
      detail={step === 'results' ? <CheckTokens task={activeTask} /> : undefined}
      percent={activeTask.progress} status={activeTask.status === 'running' ? 'active' : 'normal'} />
    {step === 'results' && <CheckTiming key={activeTask.task_id} task={activeTask} />}
  </> : null;
  const lastTiming = !checkRunning && hasCheckAttempt && checkTask?.stats?.meter
    ? <div className="rejection-check-last-usage">
        <CheckTokens task={checkTask} />
        <CheckTiming task={checkTask} />
      </div> : null;
  const checkControls = <>
    <button type="button" className="secondary-action" data-check-control={paused ? 'resume' : 'pause'}
      disabled={!showProgress || controlling || pausing || stopping}
      title={paused ? '接着本次检查继续' : '暂停发送新请求，等当前请求完成后保留进度'}
      onClick={() => void controlCheck(paused ? 'resume' : 'pause')}>
      {paused ? '继续检查' : pausing ? '正在暂停…' : '暂停检查'}
    </button>
    <button type="button" className="secondary-action" data-check-control="stop"
      disabled={!showProgress || controlling || stopping} onClick={() => void controlCheck('stop')}>
      {stopping ? '正在停止…' : '停止检查'}
    </button>
  </>;
  const extraFailure = ['scoring', 'facts'].includes(activeCheckResultTab) && coreInterrupted
    ? renderCoreCheckError(`${activeCheckResult.label}未完成`) : null;

  if (getStoredUiAppearance() === 'modern') {
    return <div className="modern-rejection-page">
      {operationNotice}{actionNotice}
      <nav className="modern-rejection-steps" aria-label="废标项检查步骤">{steps.map((item, index) => <button type="button" key={item} className={step === item ? 'is-active' : ''} aria-current={step === item ? 'step' : undefined} disabled={(item !== 'documents' && !canGoNext) || mutationDisabled} onClick={() => switchStep(item)}><span>{String(index + 1).padStart(2, '0')}</span>{stepLabels[item]}</button>)}<strong role="status">{extractionRunning ? '条款解析中' : checkRunning ? phaseText : '本地项目检查'}</strong></nav>
      <div className="modern-rejection-body">
        {step === 'documents' && <div className="modern-rejection-documents">
          <header className="modern-rejection-page-head"><div><h2><BidMark kind="rejection" />选择标书</h2><p>准备招标文件与投标文件，检查所需资料会保存在当前工作区。</p></div><div><strong>{Number(Boolean(tenderDocument)) + Number(Boolean(bidDocument))}/2</strong><small>已准备文件</small></div></header>
          <div className="modern-rejection-documents-grid">
            <section className="modern-rejection-sources">
              <article><header><div><h3>招标文件</h3><p>识别无效投标条款、响应格式与强制性要求。</p></div></header>{tenderDocument ? <ModernDocumentRow disabled={mutationDisabled} document={tenderDocument} onRemove={() => removeDocument('tender')} /> : <BidFileTarget label="选择招标文件" onSelect={() => void importParsedDocument('tender')} disabled={mutationDisabled} />}<div className="modern-rejection-source-actions"><button type="button" onClick={() => void openTechnicalPlanImportDialog('tender')} disabled={mutationDisabled}>从技术方案读取</button><button type="button" className="is-primary" onClick={() => void importParsedDocument('tender')} disabled={mutationDisabled}>{busy === 'tender-upload' ? '解析中…' : tenderDocument ? '替换文件' : '上传文件'}</button></div></article>
              <article><header><div><h3>投标文件</h3><p>可读取已生成方案，也可上传一份或合并多份文件。</p></div></header>{bidDocument ? <><ModernDocumentRow disabled={mutationDisabled} document={bidDocument} onRemove={() => removeDocument('bid')} />{bidDocuments.length > 1 && <small className="modern-rejection-combined">已合并 {bidDocuments.length} 份文件，结果会保留证据来源。</small>}</> : <BidFileTarget label="选择投标文件" onSelect={() => void importParsedDocument('bid')} disabled={mutationDisabled} />}<div className="modern-rejection-source-actions"><button type="button" onClick={() => void importGeneratedPlanForCurrentTender()} disabled={mutationDisabled}>{busy === 'technical-plan' ? '读取中…' : '读取生成方案'}</button><button type="button" className="is-primary" onClick={() => void importParsedDocument('bid')} disabled={mutationDisabled}>{busy === 'bid-upload' ? '解析中…' : bidDocument ? '替换文件' : '上传文件'}</button><button type="button" onClick={() => void importMultipleBidDocuments()} disabled={mutationDisabled}>{busy === 'bid-multi-upload' ? '解析中…' : '多文件导入'}</button></div></article>
            </section>
            <section className="modern-rejection-reader"><div className="modern-rejection-reader-head"><div><h3>{documentLabels[activeDocumentTab]}正文</h3><small>{activeDocument ? `${activeDocument.fileName} · ${sourceLabels[activeDocument.source]}` : '等待导入'}</small></div><div role="tablist" aria-label="文档预览" onKeyDown={handleTabListKeyDown}>{documentTabs.map((tab) => <button type="button" role="tab" key={tab} id={`modern-rejection-document-tab-${tab}`} aria-controls="modern-rejection-document-panel" aria-selected={activeDocumentTab === tab} tabIndex={activeDocumentTab === tab ? 0 : -1} className={activeDocumentTab === tab ? 'is-active' : ''} onClick={() => setActiveDocumentTab(tab)}>{documentLabels[tab]}</button>)}</div></div><div className="modern-rejection-reader-content" id="modern-rejection-document-panel" role="tabpanel" aria-labelledby={`modern-rejection-document-tab-${activeDocumentTab}`}>{activeDocument ? <div className="markdown-viewer"><MarkdownPreview components={bidDocumentComponents}>{activeDocument.content}</MarkdownPreview></div> : <div className="modern-rejection-empty"><BidEmptyArt kind="plan" /><strong>等待{documentLabels[activeDocumentTab]}</strong><p>文件准备完成后可在这里阅读解析后的正文。</p></div>}</div></section>
          </div>
        </div>}
        {step === 'items' && <div className="modern-rejection-items">
          <header className="modern-rejection-page-head modern-rejection-results-head"><div><h2><BidMark kind="rejection" />无效与废标项</h2><p>从招标文件提取检查依据，并补充项目自己的检查口径。</p></div><div className="modern-rejection-result-tools">{extractionTask?.status === 'running' && <div className="modern-rejection-inline-progress"><TaskProgressSummary label="条款解析" percent={extractionTask.progress} status="active" /></div>}<button type="button" className="modern-rejection-head-action" onClick={() => void prepareInvalidBidAndRejectionItems(Boolean(visibleExtractionContent.trim()) || visibleExtractionStatus === 'error')} disabled={!tenderDocument || mutationDisabled}>{extractionRunning ? '解析中…' : visibleExtractionContent.trim() || visibleExtractionStatus === 'error' ? '重新解析' : '开始解析'}</button></div></header>
          <div className="modern-rejection-items-workspace"><aside className="modern-rejection-items-context"><span>提取状态</span><strong className={`is-${visibleExtractionStatus}`}>{extractionStatusLabels[visibleExtractionStatus]}</strong><p>{resultSourceLabel}</p><div><span>检查依据</span><strong>{tenderDocument?.fileName || '尚未选择招标文件'}</strong></div><div><span>补充内容</span><strong>{customCheckItems.trim() ? '已填写自定义检查项' : '可选'}</strong></div></aside><main className="modern-rejection-items-main"><div className="modern-rejection-items-tabs" role="tablist" aria-label="条款内容" onKeyDown={handleTabListKeyDown}>{resultTabs.map((tab) => <button type="button" role="tab" key={tab.id} id={`modern-rejection-items-tab-${tab.id}`} aria-controls="modern-rejection-items-panel" aria-selected={activeResultTab === tab.id} tabIndex={activeResultTab === tab.id ? 0 : -1} className={activeResultTab === tab.id ? 'is-active' : ''} onClick={() => setActiveResultTab(tab.id)}>{tab.label}</button>)}</div><div className="modern-rejection-items-content" id="modern-rejection-items-panel" role="tabpanel" aria-labelledby={`modern-rejection-items-tab-${activeResultTab}`}>{activeResultTab === 'analysis' ? extractionRunning || visibleExtractionStatus === 'running' ? <CheckRunningCard fileName={tenderDocument?.fileName} updates={extractionTask?.logs} title="条款解析进行中" message="正在提取无效投标、废标项和潜在风险。" description="解析完成后将在这里显示检查依据。" /> : visibleExtractionContent.trim() ? <div className="markdown-viewer"><MarkdownPreview>{visibleExtractionContent}</MarkdownPreview></div> : <div className="modern-rejection-empty"><strong>{visibleExtractionStatus === 'error' ? invalidBidAndRejectionItems.error || '解析失败' : '等待条款解析'}</strong><p>点击“开始解析”后可在这里查看结果。</p></div> : <MarkdownEditor className="rejection-custom-editor" value={customCheckItems} onChange={setCustomCheckItems} disabled={customCheckItemsDisabled} placeholder="输入自定义检查项，例如：\n- 关注资格证明材料有效期\n- 关注技术偏离表的关键参数响应" />}</div></main></div>
        </div>}
        {step === 'results' && <div className="modern-rejection-results">
          <header className="modern-rejection-page-head modern-rejection-results-head"><div><h2><BidMark kind="rejection" />检查结果</h2><p title={`${bidDocument?.fileName || '尚未选择投标文件'} · ${tenderDocument?.fileName || '缺少招标文件'}`}>{bidDocument?.sourceProjectName || bidDocument?.fileName || '尚未选择投标文件'} · {tenderDocument?.fileName || '缺少招标文件'}</p></div><div className="modern-rejection-result-tools">
            {taskProgress ? <div className="modern-rejection-inline-progress">{taskProgress}</div> : lastTiming}
            <div className="modern-rejection-result-actions">{checkRunning ? checkControls : <>
              <button type="button" onClick={() => switchStep('documents')} disabled={mutationDisabled}>更换文件</button>
              <button type="button" onClick={openCheckConfigDialog}>检查配置</button>
              <button type="button" className="is-primary" onClick={openCheckConfigDialog} disabled={mutationDisabled}>{checkActionLabel}</button>
            </>}</div></div></header>
          <div className="modern-rejection-riskbar"><div><span>{selectedMode.label}</span><strong className={checkRunning ? 'is-checking' : !automatedChecksComplete || scopeComplete ? 'is-pending' : canSubmit ? 'is-ready' : 'is-blocked'}>{readinessLabel}</strong></div><div><span>格式异常</span><strong>{formatCount}</strong></div><div><span>{isFull && !skipQualification ? '资格/响应异常' : '响应异常'}</span><strong>{visibleRejectionCheckStatus === 'success' || mediumRiskCount > 0 ? mediumRiskCount : '待确认'}</strong></div><div><span>人工风险</span><strong>{automatedChecksComplete ? submissionRisks : '—'}</strong></div><div><span>人工待确认</span><strong>{automatedChecksComplete ? submissionPending : '检查后确认'}</strong></div><button type="button" onClick={() => setActiveCheckResultTab(automatedChecksComplete ? primaryBlockerTab : 'submission')}>{!automatedChecksComplete || (scopeComplete && !gateBlockers.length) ? '提交前自查' : canSubmit ? '查看提交自查' : '查看待处理'} →</button></div>
          {automatedChecksComplete && gateBlockers.length > 0 && <details className="modern-rejection-blockers"><summary>待处理事项 · {gateBlockers.length} 项</summary><ul>{gateBlockers.map(item => <li key={item}>{item}</li>)}</ul></details>}
          <div className="modern-rejection-results-workspace"><nav className="modern-rejection-result-nav" role="tablist" aria-label="检查结果分类" onKeyDown={handleTabListKeyDown}>{checkResultTabs.map((tab) => { const status = resultTabStatus(tab.id); return <button type="button" role="tab" key={tab.id} id={`modern-rejection-result-tab-${tab.id}`} aria-controls="modern-rejection-result-panel" aria-selected={activeCheckResultTab === tab.id} tabIndex={activeCheckResultTab === tab.id ? 0 : -1} className={`is-${status}${activeCheckResultTab === tab.id ? ' is-active' : ''}`} onClick={() => setActiveCheckResultTab(tab.id)}><strong>{tab.label}</strong><CheckStatusBadge status={status} /></button>; })}</nav><section className="modern-rejection-result-detail" id="modern-rejection-result-panel" role="tabpanel" aria-labelledby={`modern-rejection-result-tab-${activeCheckResultTab}`}><div className="modern-rejection-result-content">{extraFailure}{checkResultContent}</div></section></div>
          {checkConfigDialog}
        </div>}
      </div>
      <footer className="modern-rejection-footer"><div><button type="button" className="is-danger" onClick={resetWorkspace} disabled={(!hasAnyWorkspaceData && step === 'documents') || mutationDisabled}>重置</button><button type="button" onClick={() => switchStep('documents')} disabled={mutationDisabled}>选择标书</button><button type="button" className="is-primary" title={lookupTitle} disabled={!canGoNext} onClick={() => setLookupOpen(true)}>应答速查</button><button type="button" onClick={() => void exportExcel()} disabled={mutationDisabled || !hasExportableCheckResult}>{busy === 'export' ? '导出中…' : '导出 Excel'}</button></div><div><button type="button" onClick={() => goToOffset(-1)} disabled={activeIndex <= 0 || mutationDisabled}>← 上一步</button><button type="button" className="is-primary" onClick={() => goToOffset(1)} disabled={activeIndex >= steps.length - 1 || (step === 'documents' && !canGoNext) || mutationDisabled}>下一步 →</button></div></footer>
      {lookupDialog}
      {technicalPlanDialog}
    </div>;
  }

  return (
    <div className={`rejection-check-page is-${step}`}>
      {operationNotice}{actionNotice}
      <div className="rejection-classic-body">{step === 'documents' ? (
        <>
          <section className="rejection-upload-board">
            <div className="rejection-page-title">
              <div>
                <span className="section-kicker">STEP 01</span>
                <h2>选择标书</h2>
              </div>
            </div>

            <div className="rejection-upload-stack">
              <article className="rejection-upload-row">
                <div className="rejection-upload-label">
                  <span>01</span>
                  <strong>招标文件</strong>
                </div>
                <div className="rejection-upload-content">
                  {tenderDocument ? (
                    <DocumentFilePill disabled={mutationDisabled} document={tenderDocument} onRemove={() => removeDocument('tender')} />
                  ) : (
                    <div className="rejection-empty-upload">
                      <strong>等待招标文件</strong>
                      <span>用于识别废标条款、响应格式和强制性要求。</span>
                    </div>
                  )}
                </div>
                <div className="rejection-upload-actions">
                  <button type="button" className="secondary-action" onClick={() => void openTechnicalPlanImportDialog('tender')} disabled={mutationDisabled}>
                    从技术方案读取
                  </button>
                  <button type="button" className="primary-action" onClick={() => void importParsedDocument('tender')} disabled={mutationDisabled}>
                    {busy === 'tender-upload' ? '解析中...' : tenderDocument ? '替换' : '上传'}
                  </button>
                </div>
              </article>

              <article className="rejection-upload-row bid-row">
                <div className="rejection-upload-label">
                  <span>02</span>
                  <strong>投标文件</strong>
                </div>
                <div className="rejection-upload-content">
                  {bidDocument ? (
                    <div className="rejection-multi-document-list">
                      <DocumentFilePill disabled={mutationDisabled} document={bidDocument} onRemove={() => removeDocument('bid')} />
                      {bidDocuments.length > 1 && <small>已合并 {bidDocuments.length} 份文件，检查结果会保留文件名作为证据来源。</small>}
                    </div>
                  ) : (
                    <div className="rejection-empty-upload">
                      <strong>等待投标文件</strong>
                      <span>重新上传会直接替换当前投标文件。</span>
                    </div>
                  )}
                </div>
                <div className="rejection-upload-actions single-action">
                  <button type="button" className="secondary-action" onClick={() => void importGeneratedPlanForCurrentTender()} disabled={mutationDisabled}>
                    {busy === 'technical-plan' ? '读取中...' : '从技术方案读取生成方案'}
                  </button>
                  <button type="button" className="primary-action" onClick={() => void importParsedDocument('bid')} disabled={mutationDisabled}>
                    {busy === 'bid-upload' ? '解析中...' : bidDocument ? '替换' : '上传'}
                  </button>
                  <button type="button" className="secondary-action" onClick={() => void importMultipleBidDocuments()} disabled={mutationDisabled}>
                    {busy === 'bid-multi-upload' ? '多文件解析中...' : '多文件导入'}
                  </button>
                </div>
              </article>
            </div>
          </section>

          <div className="rejection-document-tabs" role="tablist" aria-label="废标项检查正文切换">
            {documentTabs.map((tab) => {
              const isActive = tab === activeDocumentTab;
              return (
                <button
                  type="button"
                  className={`rejection-document-tab${isActive ? ' is-active' : ''}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`rejection-document-panel-${tab}`}
                  id={`rejection-document-tab-${tab}`}
                  key={tab}
                  onClick={() => setActiveDocumentTab(tab)}
                >
                  <strong>{documentLabels[tab]}</strong>
                </button>
              );
            })}
          </div>

          <section
            className="rejection-reader-card analysis-markdown-card"
            role="tabpanel"
            id={`rejection-document-panel-${activeDocumentTab}`}
            aria-labelledby={`rejection-document-tab-${activeDocumentTab}`}
          >
            <div className="analysis-result-head rejection-reader-head">
              <strong>{documentLabels[activeDocumentTab]}正文</strong>
              <span>{activeDocument ? `${activeDocument.fileName} · ${sourceLabels[activeDocument.source]}` : '等待上传'}</span>
            </div>

            {activeDocument ? (
              <div className="markdown-viewer rejection-markdown-viewer">
                <MarkdownPreview>
                  {activeDocument.content}
                </MarkdownPreview>
              </div>
            ) : (
              <div className="markdown-empty-state rejection-empty-reader">
                <strong>尚未准备{documentLabels[activeDocumentTab]}</strong>
                <p>{activeDocumentTab === 'tender' ? '可从技术方案读取招标文件，也可以直接上传并解析成 Markdown。' : '请上传一份投标文件，页面会在这里展示解析后的 Markdown 正文。'}</p>
              </div>
            )}
          </section>
        </>
      ) : step === 'items' ? (
        <>
          <section className="rejection-result-command-bar">
            <div>
              <span className="section-kicker">STEP 02</span>
              <strong>无效与废标项</strong>
              <p>先提取招标文件中的无效投标和废标项，再补充自定义检查项。</p>
              <small className="rejection-analysis-source">来源：{resultSourceLabel}</small>
            </div>
            {taskProgress && <div className="rejection-task-summary">{taskProgress}</div>}<CheckStatusBadge status={visibleExtractionStatus} label={extractionStatusLabels[visibleExtractionStatus]} />
            <button
              type="button"
              className="primary-action"
              onClick={() => void prepareInvalidBidAndRejectionItems(Boolean(visibleExtractionContent.trim()) || visibleExtractionStatus === 'error')}
              disabled={!tenderDocument || mutationDisabled}
            >
              {extractionRunning ? '解析中...' : visibleExtractionContent.trim() || visibleExtractionStatus === 'error' ? '重新解析' : '开始解析'}
            </button>
          </section>

          <div className="rejection-document-tabs" role="tablist" aria-label="无效与废标项内容切换">
            {resultTabs.map((tab) => {
              const isActive = tab.id === activeResultTab;
              return (
                <button
                  type="button"
                  className={`rejection-document-tab${isActive ? ' is-active' : ''}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`rejection-result-panel-${tab.id}`}
                  id={`rejection-result-tab-${tab.id}`}
                  key={tab.id}
                  onClick={() => setActiveResultTab(tab.id)}
                >
                  <strong>{tab.label}</strong>
                </button>
              );
            })}
          </div>

          <section
            className="rejection-reader-card rejection-result-card analysis-markdown-card"
            role="tabpanel"
            id={`rejection-result-panel-${activeResultTab}`}
            aria-labelledby={`rejection-result-tab-${activeResultTab}`}
          >
            <div className="analysis-result-head rejection-reader-head">
              <strong>{activeResultTab === 'analysis' ? '解析结果' : '自定义检查项'}</strong>
              <span>{activeResultTab === 'analysis' ? `${extractionStatusLabels[visibleExtractionStatus]} · ${resultSourceLabel}` : customCheckItemsDisabled ? '任务运行中暂不能修改自定义检查项，当前检查会使用启动任务时的内容' : '可填写补充检查口径、人工关注项或项目经验'}</span>
            </div>

            {activeResultTab === 'analysis' ? (
              visibleExtractionContent.trim() ? (
                <div className="markdown-viewer rejection-markdown-viewer rejection-result-viewer">
                  <MarkdownPreview>
                    {visibleExtractionContent}
                  </MarkdownPreview>
                </div>
              ) : (
                <div className="markdown-empty-state rejection-empty-reader">
                  <strong>{visibleExtractionStatus === 'error' ? invalidBidAndRejectionItems.error || '解析失败' : '等待解析无效与废标项'}</strong>
                  <p>{extractionRunning ? '正在提取招标文件中的无效投标、废标项和可能风险。' : '解析失败时可点击上方“重新解析”，完成后在这里查看检查依据。'}</p>
                </div>
              )
            ) : (
              <MarkdownEditor
                className="rejection-custom-editor"
                value={customCheckItems}
                onChange={setCustomCheckItems}
                disabled={customCheckItemsDisabled}
                placeholder="输入自定义检查项，例如：\n- 关注资格证明材料有效期是否覆盖投标截止时间\n- 关注技术偏离表是否遗漏关键参数响应\n- 关注关键承诺在不同章节是否一致"
              />
            )}
          </section>
        </>
      ) : (
        <>
          <section className="rejection-check-result-panel">
            <div className="rejection-check-result-title">
              <div>
                <span className="section-kicker">STEP 03</span>
                <h2>检查结果</h2>
                <p className="rejection-classic-file-context" title={`${bidDocument?.fileName || ''} · ${tenderDocument?.fileName || ''}`}>{bidDocument?.sourceProjectName || bidDocument?.fileName || '尚未选择投标文件'} · {tenderDocument?.fileName || '缺少招标文件'}</p>
              </div>
              <div className="rejection-check-result-actions">
                {taskProgress ? <div className="rejection-task-summary">{taskProgress}</div> : lastTiming}
                {checkRunning ? checkControls : <><button type="button" className="secondary-action" onClick={() => switchStep('documents')} disabled={mutationDisabled}>更换文件</button>
                <button
                  type="button"
                  className="outline-config-action"
                  onClick={openCheckConfigDialog}
                  aria-label="打开检查配置"
                  title="检查配置"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z" />
                    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.05.05a2 2 0 0 1-2.83 2.83l-.05-.05a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.04 1.56V21a2 2 0 0 1-4 0v-.08a1.7 1.7 0 0 0-1.04-1.56 1.7 1.7 0 0 0-1.87.34l-.05.05a2 2 0 0 1-2.83-2.83l.05-.05A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.04H3a2 2 0 0 1 0-4h.08A1.7 1.7 0 0 0 4.6 8.93a1.7 1.7 0 0 0-.34-1.87l-.05-.05a2 2 0 0 1 2.83-2.83l.05.05a1.7 1.7 0 0 0 1.87.34A1.7 1.7 0 0 0 10 3.01V3a2 2 0 0 1 4 0v.08a1.7 1.7 0 0 0 1.04 1.56 1.7 1.7 0 0 0 1.87-.34l.05-.05a2 2 0 0 1 2.83 2.83l-.05.05a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.56 1.04H21a2 2 0 0 1 0 4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="primary-action"
                  onClick={openCheckConfigDialog}
                  disabled={mutationDisabled}
                >
                  {checkActionLabel}
                </button></>}
              </div>
            </div>

            <div className={`rejection-check-overview ${!automatedChecksComplete || scopeComplete ? 'is-pending' : canSubmit ? 'is-ready' : gateBlockers.length ? 'is-blocked' : 'is-pending'}`}>
              <div>
                <span className="section-kicker">{selectedMode.label}</span>
                <strong>{!automatedChecksComplete ? readinessLabel : scopeComplete ? '已完成所选范围，未做全面检查' : canSubmit ? '检查已完成，可以进入提交准备' : '存在提交阻断项，请先处理'}</strong>
                {automatedChecksComplete && !canSubmit && <details className="rejection-overview-details"><summary>待处理事项 · {gateBlockers.length} 项</summary><ul className="rejection-gate-blockers">{gateBlockers.map((item) => <li key={item}>{item}</li>)}</ul></details>}
              </div>
              <dl>
                <div><dt>格式异常</dt><dd>{formatCount}</dd></div>
                <div><dt>{isFull && !skipQualification ? '资格/响应异常' : '响应异常'}</dt><dd>{visibleRejectionCheckStatus === 'success' || mediumRiskCount > 0 ? mediumRiskCount : '待确认'}</dd></div>
                <div><dt>人工风险</dt><dd>{automatedChecksComplete ? submissionRisks : '—'}</dd></div>
                <div><dt>待人工确认</dt><dd>{automatedChecksComplete ? submissionPending : '检查后确认'}</dd></div>
              </dl>
              <button type="button" className="secondary-action" onClick={() => setActiveCheckResultTab(primaryBlockerTab)}>
                {!automatedChecksComplete || (scopeComplete && !gateBlockers.length) ? '提交前自查' : canSubmit ? '查看提交前自查' : '查看待处理'}
              </button>
            </div>

            <div className="rejection-classic-results-workspace"><div className="rejection-check-result-tabs" role="tablist" aria-label="废标项检查结果类型" onKeyDown={handleTabListKeyDown}>
              {checkResultTabs.map((tab) => {
                const isActive = tab.id === activeCheckResultTab;
                const status = resultTabStatus(tab.id);
                return (
                  <button
                    type="button"
                    className={`rejection-check-result-tab${isActive ? ' is-active' : ''} is-${status}`}
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={isActive ? 0 : -1}
                    aria-controls={`rejection-check-result-panel-${tab.id}`}
                    id={`rejection-check-result-tab-${tab.id}`}
                    key={tab.id}
                    onClick={() => setActiveCheckResultTab(tab.id)}
                  >
                    <span className="rejection-check-result-tab-main">
                      <strong>{tab.label}</strong>
                      <CheckStatusBadge status={status} />
                    </span>

                  </button>
                );
              })}
            </div>

            <div
              className={`rejection-check-result-content${isCheckResultTabEnabled(activeCheckResult.id, checkOptions) ? ' is-rejection-list' : ''}`}
              role="tabpanel"
              id={`rejection-check-result-panel-${activeCheckResult.id}`}
              aria-labelledby={`rejection-check-result-tab-${activeCheckResult.id}`}
            >
              {extraFailure}{checkResultContent}
            </div></div>
          </section>

          {checkConfigDialog}

        </>
      )}

      </div>
      {lookupDialog}
      {technicalPlanDialog}

      <FloatingToolbar groups={toolbarGroups} label="废标项检查工具条" />
    </div>
  );
}

export default RejectionCheckPage;
