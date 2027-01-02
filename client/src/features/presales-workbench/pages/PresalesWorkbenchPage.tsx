import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, FileTextIcon, GearIcon, Pencil2Icon, UploadIcon } from '@radix-ui/react-icons';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import { emptyProfile, ProjectProfileForm, MaterialEntryDialog, PresentationForm, DiagramForm } from '../components/PresalesStageForms';
import PresalesExportMenu from '../components/PresalesExportMenu';
import PresalesPackagePreviewDialog from '../components/PresalesPackagePreviewDialog';
import { AsyncDialogRoot, AsyncDialogContent, AsyncDialogClose } from '../../../shared/ui/AsyncDialog';
import EmptyState from '../../../shared/ui/EmptyState';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import PresalesArchitectureForm from '../components/PresalesArchitectureForm';
import PresalesResearchForm from '../components/PresalesResearchForm';
import PresalesAnalysisForm from '../components/PresalesAnalysisForm';
import { isCurrentWordExportEvent, requireWordExportSuccess, lastWordExportPercent } from '../../../shared/utils/wordExportFeedback';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownPreview from '../../../shared/ui/MarkdownPreview';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { AgentHostStatus, AgentRunResult, WordExportProgressEvent } from '../../../shared/types/ipc';
import type { SectionId } from '../../../shared/types/navigation';
import type {
  PresalesAnalysisInput,
  PresalesArchitectureInput,
  PresalesDiagramInput,
  PresalesManualMaterialInput,
  PresalesPresentationInput,
  PresalesProjectProfile,
  PresalesProjectState,
  PresalesResearchInput,
} from '../types';
import '../presalesWorkbench.css';
import './presalesDesk.css';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';

const emptyAnalysisInput: PresalesAnalysisInput = {
  rawNotes: '',
  knownSystems: '',
  businessPainPoints: '',
  stakeholders: '',
  constraints: '',
};

const emptyManualMaterialInput: PresalesManualMaterialInput = {
  title: '',
  customerBackground: '',
  meetingNotes: '',
  currentSituation: '',
  openQuestions: '',
};

const emptyResearchInput: PresalesResearchInput = {
  meetingGoal: '',
  attendeeInfo: '',
  knownQuestions: '',
  timeBox: '60 分钟',
};

const emptyArchitectureInput: PresalesArchitectureInput = {
  solutionScope: '',
  architecturePreferences: '',
  integrationNotes: '',
  nonFunctionalRequirements: '',
  deliveryConstraints: '',
};

const diagramTypeOptions = ['系统上下文图', '技术架构图', '业务流程图', '系统集成图', '部署架构图', '数据架构图', '实施路线图'];

const emptyDiagramInput: PresalesDiagramInput = {
  selectedDiagramTypes: diagramTypeOptions,
  diagramFocus: '',
  styleRequirements: '使用 Mermaid 稳定语法，节点命名简洁，信息不足处标注“待确认”。',
};

const presentationTypeOptions = ['高管简报', '方案汇报', '技术深潜', '客户交流会', 'PoC 汇报'];
const deliveryModeOptions = [
  { value: 'customer', label: '客户正式版' },
  { value: 'internal', label: '内部准备版' },
];
const pptLayoutTypeOptions = [
  { value: 'auto', label: '自动判断' },
  { value: 'pain-matrix', label: '痛点矩阵页' },
  { value: 'architecture', label: '架构说明页' },
  { value: 'roadmap', label: '路线图页' },
  { value: 'action-plan', label: '行动计划页' },
  { value: 'visual-brief', label: '图表简报页' },
  { value: 'point-bullets', label: '观点要点页' },
  { value: 'two-column', label: '双栏论证页' },
  { value: 'briefing-notes', label: '图表备注页' },
];
const pptStyleOptions = [
  { value: 'auto', label: '智能匹配' },
  { value: 'cyber-01-crimson', label: '01 经典深红咨询风' },
  { value: 'cyber-02-burgundy-gray', label: '02 冷灰勃艮第' },
  { value: 'cyber-03-ivory-wine', label: '03 暖象牙暗酒红' },
  { value: 'cyber-04-ivory-blue', label: '04 象牙白深蓝' },
  { value: 'cyber-05-gray-green', label: '05 浅灰白墨绿' },
  { value: 'cyber-06-paper-copper', label: '06 纸张米色铜棕' },
  { value: 'cyber-07-black-gold', label: '07 纯净浅灰黑金' },
  { value: 'cyber-08-white-purple', label: '08 冷白灰深紫' },
  { value: 'midnight-executive', label: '午夜商务' },
  { value: 'tech-deep-space', label: '科技深空' },
  { value: 'ocean-gradient', label: '海洋渐变' },
  { value: 'teal-trust', label: '青绿信任' },
  { value: 'charcoal-minimal', label: '炭灰极简' },
  { value: 'warm-clay', label: '暖陶简约' },
  { value: 'coral-energy', label: '珊瑚活力' },
];

const emptyPresentationInput: PresalesPresentationInput = {
  presentationType: '方案汇报',
  pptStyle: 'auto',
  deliveryMode: 'customer',
  audience: '',
  pageCount: '12-15 页',
  presentationGoal: '',
  emphasis: '',
};

type PresalesStepId = 'project' | 'materials' | 'analysis' | 'research' | 'architecture' | 'diagrams' | 'presentation';
type PresalesGenerationStepId = 'analysis' | 'research' | 'architecture' | 'diagrams' | 'presentation';
type LocalTaskProgress = {
  progress: number;
  message: string;
  status: 'running' | 'success' | 'error';
  outputs?: Array<{ type: 'pptx' | 'html'; fileName: string; filePath: string }>;
  outputDir?: string;
};
type WordExportProgressState = {
  running: boolean;
  progress: number;
  message: string;
  error: string;
  filePath?: string;
};
type OutlineExportProgressState = {
  message: string;
  error: string;
  filePath?: string;
};
type PresentationOutlinePageDraft = {
  id: string;
  title: string;
  layoutType: string;
  bodyLines: string[];
};

const workflowSteps: Array<{ id: PresalesStepId; title: string }> = [
  { id: 'project', title: '项目资料' },
  { id: 'materials', title: '客户材料' },
  { id: 'analysis', title: '客户分析' },
  { id: 'research', title: '调研准备' },
  { id: 'architecture', title: '方案架构' },
  { id: 'diagrams', title: '图表草稿' },
  { id: 'presentation', title: '汇报材料' },
];

const outputNames = {
  analysis: '分析报告', research: '调研提纲', architecture: '方案架构', diagrams: '图表草稿', presentation: '汇报页纲',
};

interface PresalesWorkbenchPageProps {
  onNavigate?: (section: SectionId) => void;
}

function getPresalesBridge() {
  const bridge = window.yibiao?.presalesWorkbench;
  if (!bridge) {
    throw new Error('售前工作台本地服务未就绪，请重启客户端后重试。');
  }
  return bridge;
}

function formatDateTime(value?: string) {
  return value ? new Date(value).toLocaleString() : '尚未生成';
}

function hasText(value?: string) {
  return Boolean(value?.trim());
}

function getRecommendedStep(state: PresalesProjectState): PresalesStepId {
  if (state.task?.status === 'running' || state.task?.status === 'error') return state.task.type;
  // 已经开始编制的项目可以没有附件，重开时直接继续，避免反复回到空材料页。
  const stages = workflowSteps.slice(2);
  if (isStepDone(state, 'presentation')) return 'presentation';
  if (!stages.some(step => isStepDone(state, step.id))) {
    if (!isStepDone(state, 'project')) return 'project';
    if (!state.materials.length) return 'materials';
  }
  return stages.find(step => !isStepDone(state, step.id))?.id || 'presentation';
}

function getGenerationProgressMessage(type: PresalesGenerationStepId, progress: number) {
  const labels: Record<PresalesGenerationStepId, string[]> = {
    analysis: ['整理项目资料和客户材料', '提炼客户画像与业务现状', '识别痛点、约束和待确认问题', '整理客户分析报告'],
    research: ['读取客户分析结论', '设计调研议程和问题路径', '生成 Q&A 预案和信息清单', '整理调研准备包'],
    architecture: ['汇总需求、约束和调研目标', '构建方案能力框架', '梳理集成、部署和交付边界', '整理方案架构草案'],
    diagrams: ['读取方案架构和关键场景', '设计图表类型和表达重点', '生成 Mermaid 图表草稿', '校验图表说明和待确认项'],
    presentation: ['汇总项目资料和前序成果', '规划汇报结构和页面节奏', '生成页面标题、要点和讲解备注', '整理 PPT 页纲'],
  };
  const index = progress < 24 ? 0 : progress < 52 ? 1 : progress < 82 ? 2 : 3;
  return labels[type][index];
}

function isStepDone(state: PresalesProjectState | null, stepId: PresalesStepId) {
  if (!state) return false;
  switch (stepId) {
    case 'project':
      return hasText(state.profile.customerName) || hasText(state.profile.industry) || hasText(state.profile.keyBackground);
    case 'materials':
      return state.materials.length > 0;
    case 'analysis':
      return hasText(state.analysisResult.markdown);
    case 'research':
      return hasText(state.researchResult.markdown);
    case 'architecture':
      return hasText(state.architectureResult.markdown);
    case 'diagrams':
      return hasText(state.diagramResult.markdown);
    case 'presentation':
      return hasText(state.presentationResult.markdown);
    default:
      return false;
  }
}

function cleanPresentationLine(line: string) {
  return line
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[-*+]\s*/, '')
    .replace(/^\d+[.)、]\s*/, '')
    .replace(/\*\*/g, '')
    .trim();
}

function stripPresentationTitle(line: string) {
  return cleanPresentationLine(line)
    .replace(/^(第\s*)?\d+\s*(页|P)?\s*[:：.\-、]?\s*/i, '')
    .replace(/^页面标题\s*[:：]\s*/, '')
    .trim();
}

function getPptStyleLabel(value: string) {
  return pptStyleOptions.find((option) => option.value === value)?.label || '智能匹配';
}

function getDeliveryModeLabel(value: string) {
  return deliveryModeOptions.find((option) => option.value === value)?.label || '客户正式版';
}

function getPptLayoutTypeLabel(value: string) {
  return pptLayoutTypeOptions.find((option) => option.value === value)?.label || '自动判断';
}

function getPresentationLayoutValue(title: string, index: number) {
  if (/痛点|挑战|问题|现状|优先级/.test(title)) return 'pain-matrix';
  if (/架构|能力|系统|集成|部署|技术/.test(title)) return 'architecture';
  if (/路线|计划|阶段|里程碑|实施|推进/.test(title)) return 'roadmap';
  if (/行动|下一步|责任|决策|确认|收口/.test(title)) return 'action-plan';
  if (/图表|流程|素材|表达|Mermaid|可视化/i.test(title)) return 'visual-brief';
  return ['point-bullets', 'two-column', 'briefing-notes'][index % 3];
}

function getPresentationLayoutType(title: string, index: number) {
  return getPptLayoutTypeLabel(getPresentationLayoutValue(title, index));
}

function parsePresentationOutlineDraft(markdown?: string) {
  const lines = String(markdown || '').split(/\r?\n/);
  const pages: PresentationOutlinePageDraft[] = [];
  const preamble: string[] = [];
  let current: PresentationOutlinePageDraft | null = null;

  lines.forEach((line) => {
    const trimmed = line.trim();
    const headingMatch = trimmed.match(/^#{1,4}\s*((?:第\s*)?\d+\s*(?:页|P)?\s*[:：.\-、]\s*.+)$/i);
    const listTitleMatch = trimmed.match(/^[-*+]\s*(?:页码\s*[:：]?\s*)?(?:第\s*)?(\d+)\s*(?:页|P)?\s*[:：.\-、]\s*(.+)$/i);
    if (headingMatch || listTitleMatch) {
      if (current) pages.push(current);
      const title = stripPresentationTitle(headingMatch ? headingMatch[1] : `${listTitleMatch?.[1]} ${listTitleMatch?.[2]}`);
      current = {
        id: `outline-${pages.length}`,
        title: title || `汇报页面 ${pages.length + 1}`,
        layoutType: 'auto',
        bodyLines: [],
      };
      return;
    }
    if (current) {
      const layoutMatch = cleanPresentationLine(line).match(/^版式类型\s*[:：]\s*(.+)$/);
      if (layoutMatch) {
        const matched = pptLayoutTypeOptions.find((option) => option.label === layoutMatch[1] || option.value === layoutMatch[1]);
        if (matched) { current.layoutType = matched.value; return; }
      }
      const field = cleanPresentationLine(line).match(/^(?:页面标题|标题)\s*[:：]\s*(.+)$/);
      if (field) current.title = field[1];
      current.bodyLines.push(line);
    } else preamble.push(line);
  });

  if (current) pages.push(current);
  return { preamble: preamble.join('\n'), pages };
}

function buildPresentationOutlineMarkdown(pages: PresentationOutlinePageDraft[], preamble: string) {
  const sections = pages.map((page, index) => {
    const layout = page.layoutType !== 'auto' ? [`- 版式类型：${getPptLayoutTypeLabel(page.layoutType)}`] : [];
    // 导出器优先采用显式标题字段，编辑标题时同步更新它，并保留大纲前言和各页原文。
    const body = page.bodyLines.map(line => /^(?:页面标题|标题)\s*[:：]/.test(cleanPresentationLine(line))
      ? `- 页面标题：${page.title.trim()}` : line);
    return [`## 第 ${index + 1} 页：${page.title.trim()}`, ...layout, ...body].join('\n').trimEnd();
  });
  return [preamble.trimEnd(), ...sections].filter(Boolean).join('\n\n');
}

function buildPresalesProposalWordOutline(state: PresalesProjectState) {
  const profile = state.profile;
  const projectName = profile.projectName || profile.customerName || '售前方案';
  const projectSummary = [
    '| 字段 | 内容 |',
    '| --- | --- |',
    `| 项目名称 | ${projectName} |`,
    `| 客户名称 | ${profile.customerName || '待确认'} |`,
    `| 行业领域 | ${profile.industry || '待确认'} |`,
    `| 当前阶段 | ${profile.currentStage || '待确认'} |`,
    `| 机会来源 | ${profile.opportunitySource || '待确认'} |`,
    `| 负责人 | ${profile.owner || '待确认'} |`,
    `| 预估价值 | ${profile.expectedValue || '待确认'} |`,
    `| 决策时间 | ${profile.decisionDate || '待确认'} |`,
  ].join('\n');

  const normalizeProposalMarkdown = (markdown: string | undefined) => {
    return String(markdown || '')
      .replace(/^#{1,6}\s+/gm, '## ')
      .replace(/^(#{2}\s*)\s*(?:\d+(?:\.\d+)*|[（(]?\d+[）)]|[一二三四五六七八九十]+)[、.)．]?\s*/gm, '$1')
      .replace(/^\s*(项目名称|客户名称|行业领域|当前阶段|机会来源|负责人|预估价值|决策时间)：\s*/gm, '$1：')
      .trim();
  };

  return [
    {
      id: 'presales-proposal-background',
      title: '项目背景与客户理解',
      description: '',
      content: [
        '## 项目基本信息',
        projectSummary,
        '',
        profile.keyBackground || '项目背景待补充。',
        '',
        '## 客户材料摘要',
        state.materials.length ? state.materials.map((item, index) => `${index + 1}. ${item.name}（${item.type || '客户材料'}）`).join('\n') : '暂无导入或手动录入的客户材料。',
      ].join('\n'),
    },
    {
      id: 'presales-proposal-analysis',
      title: '客户现状、痛点与需求分析',
      description: '',
      content: normalizeProposalMarkdown(state.analysisResult.markdown) || '暂无客户分析报告，请先生成客户分析。',
    },
    {
      id: 'presales-proposal-objectives',
      title: '建设目标与方案定位',
      description: '',
      content: [
        '本方案围绕客户当前阶段的业务目标、技术约束和后续推进要求展开，重点说明建设目标、方案边界、关键能力和实施路径。',
        '',
        normalizeProposalMarkdown(state.researchResult.markdown) || '暂无调研准备包，可作为后续补充。',
      ].join('\n'),
    },
    {
      id: 'presales-proposal-architecture',
      title: '总体方案架构',
      description: '',
      content: normalizeProposalMarkdown(state.architectureResult.markdown) || '暂无方案架构草案，请先生成方案架构。',
    },
    {
      id: 'presales-proposal-diagrams',
      title: '关键图表与能力说明',
      description: '',
      content: normalizeProposalMarkdown(state.diagramResult.markdown) || '暂无图表草稿，可补充系统上下文图、技术架构图、流程图和部署图。',
    },
    {
      id: 'presales-proposal-delivery',
      title: '实施路径、风险与待确认事项',
      description: '',
      content: [
        normalizeProposalMarkdown(state.presentationResult.markdown) || '暂无汇报页纲，可补充汇报重点和下一步行动。',
        '',
        '## 后续建议',
        '- 补齐客户现有系统清单、接口边界、部署约束和安全要求。',
        '- 明确客户侧业务负责人、技术负责人和决策路径。',
        '- 根据客户反馈更新方案范围、实施计划和预算测算。',
      ].join('\n'),
    },
  ];
}

function PresalesWorkbenchPage({ onNavigate }: PresalesWorkbenchPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [settingsStep, setSettingsStep] = useState<PresalesGenerationStepId>();
  const [editingOutline, setEditingOutline] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [state, setState] = useState<PresalesProjectState | null>(null);
  const exportsPage = useCollectionPage(state?.exportRecords ?? [], { label: '导出记录', resetKey: String(recordsOpen) });
  const [activeStep, setActiveStep] = useState<PresalesStepId>('project');
  const [profileDraft, setProfileDraft] = useState<PresalesProjectProfile>(emptyProfile);
  const [analysisDraft, setAnalysisDraft] = useState<PresalesAnalysisInput>(emptyAnalysisInput);
  const [researchDraft, setResearchDraft] = useState<PresalesResearchInput>(emptyResearchInput);
  const [architectureDraft, setArchitectureDraft] = useState<PresalesArchitectureInput>(emptyArchitectureInput);
  const [diagramDraft, setDiagramDraft] = useState<PresalesDiagramInput>(emptyDiagramInput);
  const [presentationDraft, setPresentationDraft] = useState<PresalesPresentationInput>(emptyPresentationInput);
  const [manualMaterialDraft, setManualMaterialDraft] = useState<PresalesManualMaterialInput>(emptyManualMaterialInput);
  const [manualMaterialOpen, setManualMaterialOpen] = useState(false);
  const [activeMaterialId, setActiveMaterialId] = useState('');
  const materialList = state?.materials ?? [];
  const materialsPage = useCollectionPage(materialList, {
    label: '客户材料', compact: true, scrollListIntoView: true,
    selection: {
      index: materialList.findIndex(item => item.id === activeMaterialId),
      onSelect: index => setActiveMaterialId(materialList[index].id),
    },
  });
  const [materialPreview, setMaterialPreview] = useState({ requestKey: '', markdown: '', error: '', loading: false });
  const [materialPreviewRevision, setMaterialPreviewRevision] = useState(0);
  const materialRequestKey = `${state?.projectId || ''}:${activeMaterialId}`;
  const currentMaterialPreview = materialPreview.requestKey === materialRequestKey
    ? materialPreview
    : { markdown: '', error: '', loading: Boolean(activeMaterialId) };
  const [localTaskProgress, setLocalTaskProgress] = useState<Partial<Record<PresalesGenerationStepId, LocalTaskProgress>>>({});
  const [pptExportProgress, setPptExportProgress] = useState<Omit<LocalTaskProgress, 'progress'> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isSavingManualMaterial, setIsSavingManualMaterial] = useState(false);
  const [isGeneratingAnalysis, setIsGeneratingAnalysis] = useState(false);
  const [isGeneratingResearch, setIsGeneratingResearch] = useState(false);
  const [isGeneratingArchitecture, setIsGeneratingArchitecture] = useState(false);
  const [isGeneratingDiagrams, setIsGeneratingDiagrams] = useState(false);
  const [isGeneratingPresentation, setIsGeneratingPresentation] = useState(false);
  const [isExportingPackage, setIsExportingPackage] = useState(false);
  const [isPreviewingPackage, setIsPreviewingPackage] = useState(false);
  const [isExportingPptx, setIsExportingPptx] = useState(false);
  const [isExportingOutline, setIsExportingOutline] = useState(false);
  const [wordExportProgress, setWordExportProgress] = useState<WordExportProgressState>({
    running: false,
    progress: 0,
    message: '',
    error: '',
  });
  const [outlineExportProgress, setOutlineExportProgress] = useState<OutlineExportProgressState>({ message: '', error: '' });
  const [presentationExportFormats, setPresentationExportFormats] = useState<{ pptx: boolean; html: boolean }>({ pptx: true, html: false });
  const [presentationExportOptionsOpen, setPresentationExportOptionsOpen] = useState(false);
  const [deckSettings, setDeckSettings] = useState({ deliveryMode: 'customer', pptStyle: 'auto' });
  const [useAiVisuals, setUseAiVisuals] = useState(false);
  const [imageModelAvailability, setImageModelAvailability] = useState<{ available: boolean; message?: string }>({ available: false, message: '正在检测生图模型' });
  const [packagePreviewOpen, setPackagePreviewOpen] = useState(false);
  const [packagePreviewMarkdown, setPackagePreviewMarkdown] = useState('');
  const [pptStructurePreviewOpen, setPptStructurePreviewOpen] = useState(false);
  const [outlineDraftPages, setOutlineDraftPages] = useState<PresentationOutlinePageDraft[]>([]);
  const [agentStatus, setAgentStatus] = useState<AgentHostStatus | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRunResult | null>(null);
  const [isAgentPlanning, setIsAgentPlanning] = useState(false);
  const [agentConfirmOpen, setAgentConfirmOpen] = useState(false);
  const [agentContinuousConfirmOpen, setAgentContinuousConfirmOpen] = useState(false);
  const [agentContinuousStatus, setAgentContinuousStatus] = useState<'idle' | 'running' | 'paused' | 'blocked' | 'completed'>('idle');
  const [agentContinuousMessage, setAgentContinuousMessage] = useState('一次确认后，自动衔接售前五阶段成果生成。');
  const [agentContinuousCycle, setAgentContinuousCycle] = useState(0);
  const agentContinuousLaunchingRef = useRef(false);
  const agentContinuousPersistenceReadyRef = useRef(false);
  const generationLockRef = useRef(false);
  const exporting = isExportingPackage || isPreviewingPackage || isExportingPptx || isExportingOutline || wordExportProgress.running;
  const workspaceBusy = exporting || isLoading || isSaving || isImporting || isSavingManualMaterial
    || isGeneratingAnalysis || isGeneratingResearch || isGeneratingArchitecture
    || isGeneratingDiagrams || isGeneratingPresentation || state?.task?.status === 'running';

  const activeProjectName = useMemo(() => {
    return state?.profile.projectName?.trim() || state?.profile.customerName?.trim() || '未命名售前项目';
  }, [state]);

  const savedOutline = useMemo(() => parsePresentationOutlineDraft(state?.presentationResult.markdown),
    [state?.presentationResult.markdown]);
  const outlineDirty = useMemo(() => editingOutline && JSON.stringify(outlineDraftPages) !== JSON.stringify(savedOutline.pages),
    [editingOutline, outlineDraftPages, savedOutline]);
  const changed = (draft: unknown, saved: unknown) => Boolean(state) && JSON.stringify(draft) !== JSON.stringify(saved);
  const dirty = {
    project: changed(profileDraft, state?.profile),
    materials: manualMaterialOpen && Object.values(manualMaterialDraft).some(text => text.trim()),
    analysis: changed(analysisDraft, state?.analysisInput),
    research: changed(researchDraft, state?.researchInput),
    architecture: changed(architectureDraft, state?.architectureInput),
    diagrams: changed(diagramDraft, state?.diagramInput),
    presentation: changed(presentationDraft, state?.presentationInput),
  };
  const dirtyStep = workflowSteps.find(({ id }) => dirty[id] || (id === 'presentation' && outlineDirty));
  useEffect(() => {
    if (!dirtyStep && !isSaving && !isImporting && !isSavingManualMaterial && !exporting) return;
    return registerNavigationBlocker(destination => {
      if (destination === 'presales-workbench') return Promise.resolve(true);
      if (isSaving || isImporting || isSavingManualMaterial || exporting) {
        showToast('操作完成后再离开工作台', 'info');
        return Promise.resolve(false);
      }
      return confirm({
        title: '离开售前工作台？', description: '工作台中有未保存的修改，离开后将丢失。',
        cancelLabel: '继续编辑', confirmLabel: '放弃修改并离开', danger: true,
      });
    });
  }, [dirtyStep, isSaving, isImporting, isSavingManualMaterial, exporting, confirm, showToast]);

  const presentationWarnings = useMemo(() => {
    if (!state) return [];
    const items: string[] = [];
    if (!savedOutline.pages.length) items.push('未识别到编号页标题，请核对页纲格式。');
    else if (savedOutline.pages.length < 4) items.push('内容页较少，请核对是否覆盖了汇报目标。');
    if (!hasText(state.profile.customerName)) items.push('项目资料缺少客户名称。');
    if (!hasText(state.profile.industry)) items.push('项目资料缺少行业信息。');
    if (!state.materials.length) items.push('尚未添加客户材料。');
    if (!hasText(state.analysisResult.markdown)) items.push('尚未生成客户分析。');
    if (!hasText(state.architectureResult.markdown)) items.push('尚未生成方案架构。');
    if (!hasText(state.diagramResult.markdown)) items.push('尚未生成图表草稿。');
    return items;
  }, [state, savedOutline]);

  function applyState(nextState: PresalesProjectState, savedStep?: PresalesStepId) {
    setState(nextState);
    setAgentRun(null);
    setAgentConfirmOpen(false);
    setProfileDraft((current) => savedStep !== 'project' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.profile) ? current : nextState.profile);
    setAnalysisDraft((current) => savedStep !== 'analysis' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.analysisInput) ? current : nextState.analysisInput);
    setResearchDraft((current) => savedStep !== 'research' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.researchInput) ? current : nextState.researchInput);
    setArchitectureDraft((current) => savedStep !== 'architecture' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.architectureInput) ? current : nextState.architectureInput);
    setDiagramDraft((current) => savedStep !== 'diagrams' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.diagramInput) ? current : nextState.diagramInput);
    setPresentationDraft((current) => savedStep !== 'presentation' && state?.projectId === nextState.projectId
      && JSON.stringify(current) !== JSON.stringify(state.presentationInput) ? current : nextState.presentationInput);
    setActiveMaterialId((current) => {
      if (current && nextState.materials.some((material) => material.id === current)) return current;
      return nextState.materials[0]?.id || '';
    });
  }

  useEffect(() => {
    setLoadError(''); setIsLoading(true);
    let mounted = true;
    Promise.resolve().then(() => {
      const bridge = getPresalesBridge();
      return Promise.all([
        bridge.loadState(),
        Promise.resolve().then(() => bridge.getImageModelAvailability())
          .catch((error) => ({ available: false, message: error?.message || '生图模型状态读取失败' })),
      ]);
    })
      .then(([nextState, availability]) => {
        if (!mounted) return;
        applyState(nextState);
        setActiveStep(getRecommendedStep(nextState));
        setImageModelAvailability(availability);
      })
      .catch((error) => {
        if (!mounted) return;
        setLoadError(error instanceof Error ? error.message : String(error)); showToast(error?.message || '请稍后重试', 'error', { title: '售前工作台加载失败' });
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [showToast, loadRevision]);

  useEffect(() => {
    let mounted = true;
    window.yibiao?.agent.getStatus()
      .then((status) => {
        if (mounted) setAgentStatus(status);
      })
      .catch(() => {
        if (mounted) setAgentStatus(null);
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    agentContinuousPersistenceReadyRef.current = false;
    agentContinuousLaunchingRef.current = false;
    setAgentContinuousStatus('idle');
    setAgentContinuousMessage('一次确认后，自动衔接售前五阶段成果生成。');
    const agentBridge = window.yibiao?.agent;
    const projectId = state?.projectId;
    if (!agentBridge || !agentStatus?.enabled || !projectId) return;
    let mounted = true;
    agentBridge.getContinuousRun({ workflowKind: 'presales', projectId }).then((run) => {
      if (!mounted) return;
      if (run) {
        setAgentContinuousStatus(run.status);
        setAgentContinuousMessage(run.status === 'running' ? '正在恢复上次连续执行并检查售前项目进度…' : run.message);
      }
      agentContinuousPersistenceReadyRef.current = true;
    }).catch(() => {
      if (mounted) agentContinuousPersistenceReadyRef.current = true;
    });
    return () => { mounted = false; };
  }, [agentStatus?.enabled, state?.projectId]);

  useEffect(() => {
    const agentBridge = window.yibiao?.agent;
    const projectId = state?.projectId;
    if (!agentBridge || !projectId || agentContinuousStatus === 'idle' || !agentContinuousPersistenceReadyRef.current) return;
    agentBridge.saveContinuousRun({
      workflowKind: 'presales',
      projectId,
      status: agentContinuousStatus,
      message: agentContinuousMessage,
    }).catch(() => undefined);
  }, [agentContinuousMessage, agentContinuousStatus, state?.projectId]);

  useEffect(() => {
    setOutlineDraftPages(savedOutline.pages);
    setEditingOutline(false);
  }, [savedOutline]);

  useEffect(() => {
    if (!activeMaterialId || activeStep !== 'materials') return;
    let mounted = true;
    setMaterialPreview({ requestKey: materialRequestKey, markdown: '', error: '', loading: true });

    Promise.resolve().then(() => getPresalesBridge().readMaterialMarkdown(activeMaterialId))
      .then((markdown) => {
        if (mounted) setMaterialPreview({ requestKey: materialRequestKey, markdown, error: '', loading: false });
      })
      .catch((error) => {
        if (!mounted) return;
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[presales:material-preview] 读取失败', { projectId: state?.projectId, materialId: activeMaterialId, message });
        setMaterialPreview({ requestKey: materialRequestKey, markdown: '', error: message, loading: false });
        showToast(message, 'error', { title: '材料预览失败' });
      });

    return () => { mounted = false; };
  }, [materialRequestKey, activeMaterialId, activeStep, materialPreviewRevision, showToast]);

  async function saveInputs(step: Exclude<PresalesStepId, 'materials'>, advance = false) {
    if (workspaceBusy || generationLockRef.current) return;
    setIsSaving(true);
    try {
      const api = getPresalesBridge();
      const save = {
        project: () => api.saveProfile(profileDraft),
        analysis: () => api.saveAnalysisInput(analysisDraft),
        research: () => api.saveResearchInput(researchDraft),
        architecture: () => api.saveArchitectureInput(architectureDraft),
        diagrams: () => api.saveDiagramInput(diagramDraft),
        presentation: () => api.savePresentationInput(presentationDraft),
      };
      applyState(await save[step](), step);
      if (advance) setActiveStep('materials');
      showToast(step === 'project' ? '项目资料已保存' : '生成设置已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '保存失败' });
    } finally {
      setIsSaving(false);
    }
  }

  async function savePresentationOutlineDraft() {
    if (workspaceBusy || generationLockRef.current) return;
    if (!outlineDraftPages.length || outlineDraftPages.some(page => !page.title.trim())) {
      showToast('请填写每一页的标题', 'info');
      return;
    }
    setIsSaving(true);
    try {
      const markdown = buildPresentationOutlineMarkdown(outlineDraftPages, savedOutline.preamble);
      const nextState = await getPresalesBridge().savePresentationResult({ markdown });
      applyState(nextState);
      setEditingOutline(false);
      showToast('汇报页纲已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '保存大纲失败' });
    } finally {
      setIsSaving(false);
    }
  }

  async function importMaterial() {
    if (workspaceBusy || generationLockRef.current) return;
    setIsImporting(true);
    try {
      const result = await getPresalesBridge().importMaterial();
      if (!result.success) {
        showToast(result.message || '已取消选择', 'info');
        return;
      }
      applyState(result.state);
      if (result.material) setActiveMaterialId(result.material.id);
      showToast(result.message || '客户材料导入完成', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '导入失败' });
    } finally {
      setIsImporting(false);
    }
  }

  async function saveManualMaterial() {
    if (workspaceBusy || generationLockRef.current) return;
    setIsSavingManualMaterial(true);
    try {
      const result = await getPresalesBridge().saveManualMaterial(manualMaterialDraft);
      if (!result.success) {
        showToast(result.message || '请先填写客户线索', 'info');
        return;
      }
      applyState(result.state);
      if (result.material) setActiveMaterialId(result.material.id);
      setManualMaterialDraft(emptyManualMaterialInput);
      setManualMaterialOpen(false);
      showToast(result.message || '手动客户信息已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '保存失败' });
    } finally {
      setIsSavingManualMaterial(false);
    }
  }

  async function runGeneration(
    type: PresalesGenerationStepId,
    runner: () => Promise<PresalesProjectState>,
    setRunning: (value: boolean) => void,
    successMessage: string,
  ): Promise<boolean> {
    if (generationLockRef.current || workspaceBusy) return false;
    generationLockRef.current = true;
    setRunning(true);
    setLocalTaskProgress((current) => ({
      ...current,
      [type]: {
        progress: 0,
        message: `正在生成${workflowSteps.find((step) => step.id === type)?.title || '售前成果'}`,
        status: 'running',
      },
    }));
    try {
      const nextState = await runner();
      applyState(nextState, type);
      setSettingsStep(current => current === type ? undefined : current);
      setLocalTaskProgress((current) => ({
        ...current,
        [type]: {
          progress: 100,
          message: successMessage,
          status: 'success',
        },
      }));
      showToast(successMessage, 'success');
      return true;
    } catch (error) {
      console.warn('[presales:generation] 生成失败', { projectId: state?.projectId, stage: type, message: error instanceof Error ? error.message : String(error) });
      setLocalTaskProgress((current) => ({
        ...current,
        [type]: {
          progress: current[type]?.progress ?? 0,
          message: error instanceof Error ? error.message : '生成失败',
          status: 'error',
        },
      }));
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '生成失败' });
      try {
        applyState(await getPresalesBridge().loadState());
      } catch {
        // ignore refresh failure after generation error
      }
      return false;
    } finally {
      setRunning(false);
      generationLockRef.current = false;
    }
  }

  async function generateAnalysis() {
    return runGeneration('analysis', async () => {
      await getPresalesBridge().saveAnalysisInput(analysisDraft);
      return getPresalesBridge().generateAnalysis();
    }, setIsGeneratingAnalysis, '客户分析报告已生成');
  }

  async function generateResearch() {
    return runGeneration('research', async () => {
      await getPresalesBridge().saveResearchInput(researchDraft);
      return getPresalesBridge().generateResearch();
    }, setIsGeneratingResearch, '调研准备包已生成');
  }

  async function generateArchitecture() {
    return runGeneration('architecture', async () => {
      await getPresalesBridge().saveArchitectureInput(architectureDraft);
      return getPresalesBridge().generateArchitecture();
    }, setIsGeneratingArchitecture, '方案架构草案已生成');
  }

  async function generateDiagrams() {
    return runGeneration('diagrams', async () => {
      await getPresalesBridge().saveDiagramInput(diagramDraft);
      return getPresalesBridge().generateDiagrams();
    }, setIsGeneratingDiagrams, '图表草稿已生成');
  }

  async function generatePresentation() {
    return runGeneration('presentation', async () => {
      await getPresalesBridge().savePresentationInput(presentationDraft);
      return getPresalesBridge().generatePresentation();
    }, setIsGeneratingPresentation, '汇报材料页纲已生成');
  }

  const agentActionLabels: Record<string, string> = {
    'select-project': '选择售前项目',
    'complete-profile': '完善项目资料',
    'add-materials': '补充客户材料',
    analysis: '生成客户分析',
    research: '生成调研准备包',
    architecture: '生成方案架构',
    diagrams: '生成图表草稿',
    presentation: '生成汇报页纲',
    'wait-active-task': '等待当前任务完成',
    'review-and-export': '人工复核并导出',
  };

  async function planNextWithAgent() {
    if (workspaceBusy || generationLockRef.current || !state?.projectId || !window.yibiao?.agent) return;
    setIsAgentPlanning(true);
    setAgentRun(null);
    try {
      const result = await window.yibiao.agent.runShadow({
        goal: '检查当前售前项目进度并推荐一个安全的下一步',
        context: { workflowKind: 'presales', projectId: state.projectId },
      });
      setAgentRun(result);
      showToast('售前 Agent 已完成下一步规划', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '售前 Agent 规划失败', 'error');
    } finally {
      setIsAgentPlanning(false);
    }
  }

  function requestAgentExecution() {
    if (workspaceBusy || generationLockRef.current) return;
    const action = agentRun?.shadowEvaluation?.agentAction;
    if (!action) return;
    if (action === 'add-materials') {
      setActiveStep('materials');
      showToast('请先导入材料或手动录入客户线索', 'info');
      return;
    }
    if (action === 'complete-profile' || action === 'select-project') {
      setActiveStep('project');
      showToast('请先完善当前售前项目资料', 'info');
      return;
    }
    if (action === 'review-and-export') {
      setActiveStep('presentation');
      showToast('五阶段成果已完成，请人工复核后导出', 'info');
      return;
    }
    if (action === 'wait-active-task') {
      showToast('当前已有售前任务运行，请等待任务完成', 'info');
      return;
    }
    if (['analysis', 'research', 'architecture', 'diagrams', 'presentation'].includes(action)) {
      setAgentConfirmOpen(true);
    }
  }

  async function executeAgentRecommendation() {
    const action = agentRun?.shadowEvaluation?.agentAction as PresalesGenerationStepId | undefined;
    setAgentConfirmOpen(false);
    if (!action || !['analysis', 'research', 'architecture', 'diagrams', 'presentation'].includes(action)) return;
    setActiveStep(action);
    const runners: Record<PresalesGenerationStepId, () => Promise<boolean>> = {
      analysis: generateAnalysis,
      research: generateResearch,
      architecture: generateArchitecture,
      diagrams: generateDiagrams,
      presentation: generatePresentation,
    };
    await runners[action]();
    setAgentRun(null);
  }

  function requestPresalesContinuousRun() {
    if (!state) return;
    const profileReady = hasText(state.profile.customerName) || hasText(state.profile.industry) || hasText(state.profile.keyBackground);
    if (!profileReady) {
      setActiveStep('project');
      showToast('请先完善客户名称、行业或项目背景', 'info');
      return;
    }
    if (!state.materials.length) {
      setActiveStep('materials');
      showToast('请先导入材料或手动录入客户线索', 'info');
      return;
    }
    setAgentContinuousConfirmOpen(true);
  }

  function confirmPresalesContinuousRun() {
    setAgentContinuousConfirmOpen(false);
    setAgentRun(null);
    setAgentContinuousStatus('running');
    setAgentContinuousMessage('正在检查已有成果并安排下一阶段…');
  }

  function pausePresalesContinuousRun() {
    setAgentContinuousStatus('paused');
    setAgentContinuousMessage('连续执行已暂停；当前生成请求完成后，不会自动启动下一阶段。');
  }

  useEffect(() => {
    if (agentContinuousStatus !== 'running' || !state || isLoading || agentContinuousLaunchingRef.current) return;
    if (state.task?.status === 'running' || isGeneratingAnalysis || isGeneratingResearch || isGeneratingArchitecture || isGeneratingDiagrams || isGeneratingPresentation) {
      setAgentContinuousMessage('正在等待当前售前生成任务完成…');
      return;
    }

    const stages: Array<{ id: PresalesGenerationStepId; ready: boolean; run: () => Promise<boolean> }> = [
      { id: 'analysis', ready: hasText(state.analysisResult.markdown), run: generateAnalysis },
      { id: 'research', ready: hasText(state.researchResult.markdown), run: generateResearch },
      { id: 'architecture', ready: hasText(state.architectureResult.markdown), run: generateArchitecture },
      { id: 'diagrams', ready: hasText(state.diagramResult.markdown), run: generateDiagrams },
      { id: 'presentation', ready: hasText(state.presentationResult.markdown), run: generatePresentation },
    ];
    const nextStage = stages.find((stage) => !stage.ready);
    if (!nextStage) {
      setAgentContinuousStatus('completed');
      setAgentContinuousMessage('售前五阶段成果已全部生成，请人工复核后导出项目包或汇报材料。');
      setActiveStep('presentation');
      showToast('售前 Agent 连续执行已完成，请复核成果', 'success');
      return;
    }

    agentContinuousLaunchingRef.current = true;
    setActiveStep(nextStage.id);
    setAgentContinuousMessage(`正在执行：${agentActionLabels[nextStage.id]}`);
    void nextStage.run().then((success) => {
      if (!success) {
        setAgentContinuousStatus('blocked');
        setAgentContinuousMessage(`${agentActionLabels[nextStage.id]}失败，已停止连续执行。请检查错误后重试。`);
      }
    }).finally(() => {
      agentContinuousLaunchingRef.current = false;
      setAgentContinuousCycle((cycle) => cycle + 1);
    });
  }, [agentContinuousCycle, agentContinuousStatus, isGeneratingAnalysis, isGeneratingArchitecture, isGeneratingDiagrams, isGeneratingPresentation, isGeneratingResearch, isLoading, state]);

  async function exportPresentationOutline() {
    setIsExportingOutline(true);
    setOutlineExportProgress({ message: '正在导出售前汇报页纲。', error: '' });
    try {
      const result = await getPresalesBridge().exportPresentationOutline();
      if (result.canceled) {
        setOutlineExportProgress({ message: '', error: '' });
        showToast('已取消导出', 'info');
        return;
      }
      if (!result.success) throw new Error(result.message || '导出页纲失败');
      setOutlineExportProgress({
        message: result.message || '售前汇报页纲已导出，点击下方路径可打开导出目录。',
        error: '',
        filePath: result.filePath || '',
      });
      applyState(result.state);
      showToast(result.message || '售前汇报页纲已导出', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出页纲失败';
      setOutlineExportProgress({ message, error: message });
      showToast(message, 'error', { title: '导出页纲失败' });
    } finally {
      setIsExportingOutline(false);
    }
  }

  async function exportProjectPackage() {
    setIsExportingPackage(true);
    try {
      const result = await getPresalesBridge().exportProjectPackage();
      if (!result.success) {
        showToast(result.message || '已取消导出', 'info');
        return;
      }
      applyState(result.state);
      showToast(result.message || '售前项目包已导出', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '导出失败' });
    } finally {
      setIsExportingPackage(false);
    }
  }

  async function previewProjectPackage() {
    setIsPreviewingPackage(true);
    try {
      const result = await getPresalesBridge().previewProjectPackage();
      applyState(result.state);
      setPackagePreviewMarkdown(result.markdown);
      setPackagePreviewOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '预览失败' });
    } finally {
      setIsPreviewingPackage(false);
    }
  }

  type PresentationExportFormatState = { pptx: boolean; html: boolean };

  async function exportPresentationPptx(selectedFormats: PresentationExportFormatState = presentationExportFormats) {
    const formats = [
      selectedFormats.pptx ? 'pptx' : '',
      selectedFormats.html ? 'html' : '',
    ].filter(Boolean) as Array<'pptx' | 'html'>;
    if (!formats.length) {
      showToast('请至少选择一种导出格式', 'info');
      return;
    }
    setIsExportingPptx(true);
    setPptExportProgress({ message: '正在保存汇报设置', status: 'running' });
    try {
      applyState(await getPresalesBridge().savePresentationInput({ ...presentationDraft, ...deckSettings }), 'presentation');
      setPptExportProgress({ message: '正在导出汇报材料', status: 'running' });
      const result = await getPresalesBridge().exportPresentationPptx({ useAiVisuals: useAiVisuals && selectedFormats.pptx && imageModelAvailability.available, formats });
      if (result.canceled) {
        setPptExportProgress(null);
        showToast('已取消导出', 'info');
        return;
      }
      if (!result.success) throw new Error(result.message || '导出汇报材料失败');
      applyState(result.state);
      setPptExportProgress({
        message: result.fileName ? `已导出 ${result.fileName}` : '汇报材料导出完成',
        status: 'success',
        outputs: result.outputs || (result.filePath && result.fileName ? [{ type: 'pptx', fileName: result.fileName, filePath: result.filePath }] : []),
        outputDir: result.outputDir,
      });
      showToast(result.message || '售前汇报材料已导出', 'success');
    } catch (error) {
      setPptExportProgress({
        message: error instanceof Error ? error.message : '导出汇报材料失败',
        status: 'error',
      });
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '导出汇报材料失败' });
    } finally {
      setIsExportingPptx(false);
    }
  }

  function confirmPresentationExport() {
    const selectedFormats = { ...presentationExportFormats };
    if (!selectedFormats.pptx && !selectedFormats.html) {
      showToast('请至少选择一种导出格式', 'info');
      return;
    }
    setPresentationExportOptionsOpen(false);
    void exportPresentationPptx(selectedFormats);
  }

  async function exportPresalesProposalWord() {
    if (!state) {
      showToast('售前项目尚未加载完成', 'info');
      return;
    }
    if (!window.yibiao?.export) {
      showToast('当前环境未连接 Word 导出能力，请在客户端中导出。', 'info');
      return;
    }

    const requestId = `presales-proposal-word-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let unsubscribe: (() => void) | undefined;
    const projectName = state.profile.projectName || state.profile.customerName || '售前方案';

    try {
      setWordExportProgress({
        running: true,
        progress: 0,
        message: '正在准备导出售前方案 Word。',
        error: '',
        filePath: '',
      });
      unsubscribe = window.yibiao.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId) || event.phase !== 'running') return;
        setWordExportProgress((current) => ({
          ...current,
          progress: event.progress,
          message: event.message,
        }));
      });

      const nextState = await getPresalesBridge().savePresentationInput(presentationDraft);
      applyState(nextState);
      const result = await window.yibiao.export.exportWord({
        requestId,
        project_name: `${projectName}售前方案`,
        document_profile: 'presales-proposal',
        document_title: `${projectName}售前方案`,
        project_profile: {
          projectName: nextState.profile.projectName || projectName,
          customerName: nextState.profile.customerName || '待确认',
          industry: nextState.profile.industry || '待确认',
          currentStage: nextState.profile.currentStage || '待确认',
          owner: nextState.profile.owner || '待确认',
        },
        outline: buildPresalesProposalWordOutline(nextState),
      });
      if (result.canceled) {
        setWordExportProgress({ running: false, progress: 0, message: '', error: '', filePath: '' });
        showToast('已取消导出', 'info');
        return;
      }
      requireWordExportSuccess(result);
      const exportedFilePath = result.filePath || result.path || '';
      setWordExportProgress({
        running: false,
        progress: 100,
        message: result.message || '售前方案 Word 已导出，点击下方路径可打开导出目录。',
        error: '',
        filePath: exportedFilePath,
      });
      if (exportedFilePath) {
        try {
          const recorded = await getPresalesBridge().recordExport({
            type: 'word',
            filePath: exportedFilePath,
            pptStyle: presentationDraft.pptStyle,
            deliveryMode: presentationDraft.deliveryMode,
            useAiVisuals: false,
            pageCount: 0,
          });
          applyState(recorded.state);
        } catch (recordError) {
          showToast(recordError instanceof Error ? recordError.message : 'Word 已导出，但导出记录写入失败', 'info');
        }
      }
      showToast(result.message || '售前方案 Word 已导出', result.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出售前方案失败';
      setWordExportProgress(previous => ({
        running: false,
        progress: lastWordExportPercent(previous.progress),
        message,
        error: message,
        filePath: '',
      }));
      showToast(message, 'error', { title: '导出失败' });
    } finally {
      unsubscribe?.();
    }
  }

  async function showExportFile(filePath: string) {
    try {
      await getPresalesBridge().showExportFile(filePath);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '打开位置失败' });
    }
  }

  async function clearExportRecords() {
    if (!await confirm({ title: '清除导出记录？', description: '已导出的文件会保留在原位置。', confirmLabel: '清除记录', danger: true })) return;
    try {
      const result = await getPresalesBridge().clearExportRecords();
      applyState(result.state);
      showToast('已清除导出记录，导出的文件不会被删除。', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error', { title: '清除记录失败' });
    }
  }

  function getExportRecordTypeLabel(type: string) {
    if (type === 'html') return 'HTML 演示';
    if (type === 'word') return 'Word 方案';
    if (type === 'outline') return '汇报页纲';
    return 'PPTX';
  }

  function getExportDirectoryDisplay(filePath: string) {
    const normalized = String(filePath || '');
    const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
    return index > 0 ? normalized.slice(0, index) : normalized;
  }

  function renderTaskCard(type: PresalesGenerationStepId) {
    const localTask = localTaskProgress[type];
    const remoteTask = state?.task && state.task.type === type ? state.task : null;
    const task = localTask || remoteTask;
    if (!task || task.status === 'success') return null;
    const progress = Math.max(0, Math.min(100, task.progress ?? 0));
    return <div role={task.status === 'error' ? 'alert' : 'status'} className="ps-task">
      <BusinessTaskProgress label={task.message || getGenerationProgressMessage(type, progress)}
        percent={task.status === 'error' || localTask ? undefined : progress} status={task.status === 'error' ? 'exception' : 'active'} />
    </div>;
  }

  function openDeckOptions() {
    setDeckSettings({ deliveryMode: presentationDraft.deliveryMode, pptStyle: presentationDraft.pptStyle });
    setUseAiVisuals(false);
    setPresentationExportOptionsOpen(true);
  }

  function renderPresentationExportOptionsDialog() {
    const { pptx, html } = presentationExportFormats;
    return <AppDialog open={presentationExportOptionsOpen} onOpenChange={setPresentationExportOptionsOpen}
      title="导出演示文稿" description="选择文件格式和交付版本。" cardClassName="ps-dialog ps-exports"
      actions={<>
        <button type="button" className="secondary-action" onClick={() => setPresentationExportOptionsOpen(false)}>取消</button>
        <button type="button" className="primary-action" onClick={confirmPresentationExport}
          disabled={(!pptx && !html) || workspaceBusy}>确定导出</button>
      </>}>
      <fieldset className="ps-fields ps-dialog-scroll" disabled={workspaceBusy}>
        <div className="ps-diagrams is-wide">
          <label><input type="checkbox" checked={pptx} onChange={event => setPresentationExportFormats({ pptx: event.target.checked, html })} />PPTX</label>
          <label><input type="checkbox" checked={html} onChange={event => setPresentationExportFormats({ pptx, html: event.target.checked })} />HTML 演示</label>
        </div>
        <label><span>交付版本</span>
          <select value={deckSettings.deliveryMode} onChange={event => setDeckSettings({ ...deckSettings, deliveryMode: event.target.value })}>
            {deliveryModeOptions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label><span>演示风格</span>
          <select value={deckSettings.pptStyle} onChange={event => setDeckSettings({ ...deckSettings, pptStyle: event.target.value })}>
            {pptStyleOptions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {pptx && <div className="is-wide ps-visuals">
          <label><input type="checkbox" checked={useAiVisuals} disabled={!imageModelAvailability.available}
            onChange={event => setUseAiVisuals(event.target.checked)} />使用 AI 配图</label>
          <small>{imageModelAvailability.available ? '将调用已配置的图片模型，可能产生费用。' : '启用前请在设置中测试图片模型。'}</small>
        </div>}
      </fieldset>
    </AppDialog>;
  }

  function renderPptExportProgressDialog() {
    return (
      <AsyncDialogRoot busy={isExportingPptx}
        open={Boolean(pptExportProgress)}
        onOpenChange={(open) => {
          if (!open && !isExportingPptx) setPptExportProgress(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <AsyncDialogContent className="presales-ppt-export-dialog">
            <div className="presales-ppt-export-head">
              <div>
                <Dialog.Title>{isExportingPptx ? '正在导出售前汇报材料' : pptExportProgress?.status === 'error' ? '汇报材料导出失败' : '汇报材料导出完成'}</Dialog.Title>
                <Dialog.Description>
                  {isExportingPptx ? '系统正在保存设置、组装页面并写入所选格式，请稍候。' : '售前汇报材料导出结果。'}
                </Dialog.Description>
              </div>
              {!isExportingPptx ? (
                <AsyncDialogClose className="detail-help-close" type="button" aria-label="关闭导出进度">×</AsyncDialogClose>
              ) : null}
            </div>
            <div className="presales-export-feedback">
              <BusinessTaskProgress label={pptExportProgress?.message || '正在准备导出'} status={pptExportProgress?.status === 'error' ? 'exception' : pptExportProgress?.status === 'success' ? 'success' : 'active'} />
              <p>
                {pptExportProgress?.status === 'success'
                  ? '汇报材料已生成并记录到当前项目的导出记录中。'
                  : pptExportProgress?.status === 'error'
                    ? '导出未完成，请根据提示调整后重试。'
                    : '导出期间请不要关闭客户端，完成后会显示导出路径。'}
              </p>
            </div>
            {pptExportProgress?.status === 'success' && pptExportProgress.outputs?.length ? (
              <div className="presales-export-path-list">
                {pptExportProgress.outputs.map((output) => (
                  <button key={`${output.type}-${output.filePath}`} type="button" onClick={() => showExportFile(output.filePath)}>
                    <span>{output.type === 'html' ? 'HTML 演示' : 'PPTX'}</span>
                    <strong>{output.filePath}</strong>
                  </button>
                ))}
              </div>
            ) : null}
            {!isExportingPptx ? (
              <div className="presales-package-preview-actions">
                <AsyncDialogClose className="primary-action" type="button">知道了</AsyncDialogClose>
              </div>
            ) : null}
          </AsyncDialogContent>
        </Dialog.Portal>
      </AsyncDialogRoot>
    );
  }

  function renderWordExportProgressDialog() {
    const open = wordExportProgress.running || Boolean(wordExportProgress.message);
    if (!open) return null;
    const progress = Math.max(0, Math.min(100, wordExportProgress.progress || 0));
    return (
      <AsyncDialogRoot busy={wordExportProgress.running}
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !wordExportProgress.running) {
            setWordExportProgress({ running: false, progress: 0, message: '', error: '', filePath: '' });
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <AsyncDialogContent className="presales-ppt-export-dialog">
            <div className="presales-ppt-export-head">
              <div>
                <Dialog.Title>{wordExportProgress.running ? '正在导出售前方案 Word' : wordExportProgress.error ? '售前方案 Word 导出失败' : '售前方案 Word 导出完成'}</Dialog.Title>
                <Dialog.Description>{wordExportProgress.running ? '系统正在整理正文、标题、编号和版式。' : wordExportProgress.error ? '请根据下方提示调整后重试。' : '可在 Word 或 WPS 中继续微调目录和页码。'}</Dialog.Description>
              </div>
              {!wordExportProgress.running ? (
                <AsyncDialogClose className="detail-help-close" type="button" aria-label="关闭 Word 导出进度">×</AsyncDialogClose>
              ) : null}
            </div>
            <div className="presales-export-feedback">
              <BusinessTaskProgress label={wordExportProgress.message || '正在准备 Word 导出'} percent={progress} status={wordExportProgress.error ? 'exception' : wordExportProgress.running ? 'active' : 'success'} />
            </div>
            {!wordExportProgress.running && !wordExportProgress.error && wordExportProgress.filePath ? (
              <div className="presales-export-path-list">
                <button type="button" onClick={() => showExportFile(wordExportProgress.filePath || '')}>
                  <span>点击打开导出目录</span>
                  <strong title={wordExportProgress.filePath}>{getExportDirectoryDisplay(wordExportProgress.filePath)}</strong>
                </button>
              </div>
            ) : null}
            {!wordExportProgress.running ? (
              <div className="presales-package-preview-actions">
                <AsyncDialogClose className="primary-action" type="button">知道了</AsyncDialogClose>
              </div>
            ) : null}
          </AsyncDialogContent>
        </Dialog.Portal>
      </AsyncDialogRoot>
    );
  }

  function renderOutlineExportDialog() {
    const open = Boolean(outlineExportProgress.message);
    if (!open) return null;
    return (
      <Dialog.Root
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isExportingOutline) {
            setOutlineExportProgress({ message: '', error: '', filePath: '' });
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="presales-ppt-export-dialog">
            <div className="presales-ppt-export-head">
              <div>
                <Dialog.Title>导出售前汇报页纲</Dialog.Title>
                <Dialog.Description>页纲会保存为 Markdown 文件，可继续交给其他 AI 或 PPT 工具使用。</Dialog.Description>
              </div>
              {!isExportingOutline ? (
                <Dialog.Close className="detail-help-close" type="button" aria-label="关闭页纲导出结果">×</Dialog.Close>
              ) : null}
            </div>
            <div className="presales-export-feedback">
              <BusinessTaskProgress label={outlineExportProgress.message} status={outlineExportProgress.error ? 'exception' : isExportingOutline ? 'active' : 'success'} />
              {outlineExportProgress.error && <p>导出未完成，请根据提示调整后重试。</p>}
            </div>
            {!isExportingOutline && !outlineExportProgress.error && outlineExportProgress.filePath ? (
              <div className="presales-export-path-list">
                <button type="button" onClick={() => showExportFile(outlineExportProgress.filePath || '')}>
                  <span>点击打开导出目录</span>
                  <strong title={outlineExportProgress.filePath}>{getExportDirectoryDisplay(outlineExportProgress.filePath)}</strong>
                </button>
              </div>
            ) : null}
            {!isExportingOutline ? (
              <div className="presales-package-preview-actions">
                <Dialog.Close className="primary-action" type="button">知道了</Dialog.Close>
              </div>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  function updateOutlineDraftPage(index: number, patch: Partial<PresentationOutlinePageDraft>) {
    setOutlineDraftPages((current) => current.map((page, pageIndex) => (pageIndex === index ? { ...page, ...patch } : page)));
  }

  function moveOutlineDraftPage(index: number, direction: -1 | 1) {
    setOutlineDraftPages((current) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(nextIndex, 0, item);
      return next;
    });
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => setLoadRevision(value => value + 1)} />;
  if (isLoading || !state) return <WorkspaceLoading title="正在读取售前工作台" />;

  const stepIndex = workflowSteps.findIndex(step => step.id === activeStep);
  const nextStep = workflowSteps[stepIndex + 1];
  const materials = materialList;
  const generationStep = activeStep === 'project' || activeStep === 'materials' ? undefined : activeStep;
  const results = {
    analysis: state.analysisResult, research: state.researchResult, architecture: state.architectureResult,
    diagrams: state.diagramResult, presentation: state.presentationResult,
  };
  const result = generationStep && results[generationStep];
  const hasResult = hasText(result?.markdown);
  const arranging = activeStep === 'presentation' && editingOutline;
  const reading = hasResult && !arranging && settingsStep !== activeStep && !dirty[activeStep];
  const running = generationStep && (localTaskProgress[generationStep]?.status === 'running'
    || (state.task?.type === activeStep && state.task.status === 'running'));
  const panel = arranging ? 'outline' : reading ? 'result' : activeStep;
  const canExportDeck = Boolean(savedOutline.pages.length);

  const openStep = (step: PresalesStepId) => {
    setSettingsStep(undefined);
    setActiveStep(step);
  };
  const withSavedContent = (run: () => void) => {
    if (dirtyStep) {
      openStep(dirtyStep.id);
      showToast('请先保存“' + dirtyStep.title + '”中的修改', 'info');
    } else run();
  };
  const startGeneration = async (step: PresalesGenerationStepId) => {
    if (workspaceBusy) return;
    if (dirty.project) {
      openStep('project');
      showToast('请先保存项目资料，再生成' + outputNames[step], 'info');
      return;
    }
    if (hasResult && !await confirm({
      title: '重新生成' + outputNames[step] + '？',
      description: '生成成功后会替换当前成果，其他阶段的内容会保留。', confirmLabel: '重新生成', danger: true,
    })) return;
    const run = {
      analysis: generateAnalysis, research: generateResearch, architecture: generateArchitecture,
      diagrams: generateDiagrams, presentation: generatePresentation,
    };
    await run[step]();
  };
  const cancelOutline = async () => {
    if (outlineDirty && !await confirm({ title: '放弃页纲修改？', description: '将恢复上次保存的标题、顺序和版式。',
      confirmLabel: '放弃修改', cancelLabel: '继续编排', danger: true })) return;
    setOutlineDraftPages(savedOutline.pages);
    setEditingOutline(false);
  };
  const closeMaterial = async () => {
    if (dirty.materials && !await confirm({ title: '放弃这份材料？', description: '本次录入的内容还没有保存。',
      confirmLabel: '放弃录入', cancelLabel: '继续填写', danger: true })) return;
    setManualMaterialDraft(emptyManualMaterialInput);
    setManualMaterialOpen(false);
  };
  const materialActions = <div className="ps-actions">
    <button type="button" className="secondary-action" disabled={workspaceBusy} onClick={() => setManualMaterialOpen(true)}>
      <Pencil2Icon aria-hidden />手动录入
    </button>
    <button type="button" className={materials.length ? 'secondary-action' : 'primary-action'} disabled={workspaceBusy}
      onClick={importMaterial}><UploadIcon aria-hidden />{isImporting ? '解析中…' : '导入材料'}</button>
  </div>;

  return (
    <div className={`ps-desk${getStoredUiAppearance() === 'modern' ? ' modern-presales-workbench' : ''}`}>
      <header className="ps-heading">
        {onNavigate && <button type="button" className="ps-back" aria-label="返回售前项目" title="返回售前项目"
          onClick={() => onNavigate('presales-projects')}><ArrowLeftIcon aria-hidden /><span>售前项目</span></button>}
        <h1 title={activeProjectName}>{activeProjectName}</h1>
        <button type="button" className="secondary-action ps-package" disabled={workspaceBusy}
          aria-label="预览项目包" title="预览项目包" onClick={() => withSavedContent(previewProjectPackage)}>
          <FileTextIcon aria-hidden /><span>{isPreviewingPackage ? '预览中…' : '预览项目包'}</span>
        </button>
        <PresalesExportMenu busy={workspaceBusy} primary={reading && activeStep === 'presentation'} options={[
          { label: '售前方案 · Word', run: () => withSavedContent(exportPresalesProposalWord) },
          { label: '汇报页纲 · Markdown', disabled: !hasText(state.presentationResult.markdown), run: () => withSavedContent(exportPresentationOutline) },
          { label: '演示文稿 · PPTX / HTML', disabled: !canExportDeck, run: () => withSavedContent(openDeckOptions) },
          { label: '导出项目包', run: () => withSavedContent(exportProjectPackage) },
          { label: '导出记录', run: () => setRecordsOpen(true) },
        ]} />
      </header>
      <main className={`ps-sheet${reading || arranging || (activeStep === 'materials' && materials.length) ? ' is-document' : ''}`}>
        <div className="modern-presales-flow">
          <nav aria-label="售前工作阶段">
            {workflowSteps.map((step, index) => {
              const current = activeStep === step.id;
              const changed = dirty[step.id] || (step.id === 'presentation' && outlineDirty);
              const done = isStepDone(state, step.id);
              return <button key={step.id} type="button" onClick={() => openStep(step.id)}
                title={changed ? step.title + '有未保存的修改' : step.title}
                aria-current={current ? 'step' : undefined} className={changed ? 'has-draft' : done ? 'is-done' : ''}
                aria-label={step.title + (changed ? '，未保存' : done ? '，已完成' : '')}>
                <span className="yb-step-number" data-state={current ? 'current' : done && !changed ? 'done' : undefined} aria-hidden>
                  {done && !changed ? <CheckIcon /> : index + 1}
                </span>{step.title}
              </button>;
            })}
          </nav>
        </div>
        {agentStatus?.enabled && agentStatus.agents.some((agent) => agent.id === 'presales-agent') ? (
          <AgentFloatingPanel label="售前 Agent" className="presales-agent-panel">
            <div>
              <span className="section-kicker">售前 Agent</span>
              <strong><span className="yb-figure" data-tone={agentContinuousStatus === 'completed' ? 'success'
                : agentContinuousStatus === 'paused' || agentContinuousStatus === 'blocked' ? 'warning'
                : agentContinuousStatus === 'running' || agentRun?.shadowEvaluation?.agentAction ? 'accent' : 'neutral'}>
                {agentContinuousStatus !== 'idle'
                ? `连续执行：${agentContinuousStatus === 'running' ? '进行中' : agentContinuousStatus === 'paused' ? '已暂停' : agentContinuousStatus === 'blocked' ? '需要处理' : '已完成'}`
                : agentRun?.shadowEvaluation?.agentAction
                ? `建议：${agentActionLabels[agentRun.shadowEvaluation.agentAction] || agentRun.shadowEvaluation.agentAction}`
                : '让 Agent 检查当前项目并安排下一步'}</span></strong>
              <p>{agentContinuousStatus !== 'idle' ? agentContinuousMessage : agentRun?.recommendation || 'Agent 可以规划单步，也可以一次确认后连续生成五阶段成果。'}</p>
            </div>
            <div className="presales-agent-actions">
              {agentContinuousStatus === 'running' ? (
                <button type="button" className="secondary-action" onClick={pausePresalesContinuousRun}>暂停连续执行</button>
              ) : (
                <button type="button" className="primary-action" onClick={requestPresalesContinuousRun} disabled={isLoading || Boolean(state?.task?.status === 'running')}>
                  {agentContinuousStatus === 'paused' || agentContinuousStatus === 'blocked' ? '继续连续执行' : agentContinuousStatus === 'completed' ? '检查未完成项' : '连续执行'}
                </button>
              )}
              <button type="button" className="secondary-action" onClick={planNextWithAgent} disabled={workspaceBusy || isAgentPlanning}>
                {isAgentPlanning ? '规划中...' : agentRun ? '重新规划' : '规划下一步'}
              </button>
              {agentRun?.shadowEvaluation?.agentAction ? (
                <button type="button" className="primary-action" onClick={requestAgentExecution} disabled={workspaceBusy}>
                  执行建议
                </button>
              ) : null}
            </div>
          </AgentFloatingPanel>
        ) : null}

        <Dialog.Root open={agentContinuousConfirmOpen} onOpenChange={setAgentContinuousConfirmOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="content-regenerate-modal" />
            <Dialog.Content className="presales-agent-confirm-dialog">
              <Dialog.Title>确认售前连续执行</Dialog.Title>
              <Dialog.Description>
                Agent 将为“{activeProjectName}”依次生成尚未完成的客户分析、调研准备、方案架构、图表草稿和汇报页纲。该过程复用当前输入与生成方法，可能产生多次模型费用；失败时会停止，导出仍需人工确认。
              </Dialog.Description>
              <div className="presales-section-actions">
                <Dialog.Close asChild><button type="button" className="secondary-action">取消</button></Dialog.Close>
                <button type="button" className="primary-action" onClick={confirmPresalesContinuousRun}>开始连续执行</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <Dialog.Root open={agentConfirmOpen} onOpenChange={setAgentConfirmOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="content-regenerate-modal" />
            <Dialog.Content className="presales-agent-confirm-dialog">
              <Dialog.Title>确认执行 Agent 建议</Dialog.Title>
              <Dialog.Description>
                将为“{activeProjectName}”执行“{agentActionLabels[agentRun?.shadowEvaluation?.agentAction || ''] || '下一阶段'}”。该操作复用现有售前生成方法，可能产生模型费用并更新当前项目结果。
              </Dialog.Description>
              <div className="presales-section-actions">
                <Dialog.Close asChild><button type="button" className="secondary-action">取消</button></Dialog.Close>
                <button type="button" className="primary-action" onClick={() => void executeAgentRecommendation()} disabled={workspaceBusy}>确认执行</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <div key={panel + activeStep} className={'ps-body is-' + panel} aria-label={workflowSteps[stepIndex].title}>
          {generationStep && renderTaskCard(generationStep)}
          {activeStep === 'project' ? (
            <ProjectProfileForm disabled={workspaceBusy} value={profileDraft} onChange={setProfileDraft} />
          ) : activeStep === 'materials' ? (
            materials.length === 0 ? (
              <EmptyState className="ps-empty" title="添加客户材料" hint="导入客户文件，或记录走访和沟通内容。">
                {materialActions}
              </EmptyState>
            ) : (
              <div className="ps-materials">
                <aside>
                  <h2>客户材料 · <b className="yb-figure" data-tone="accent">{materials.length}</b></h2>
                  <div>{materialsPage.items.map(material => (
                    <button type="button" key={material.id} aria-current={material.id === activeMaterialId ? 'true' : undefined}
                      onClick={() => setActiveMaterialId(material.id)}>
                      <strong>{material.name}</strong>
                      <small>{material.type || '客户材料'} · {new Date(material.importedAt).toLocaleDateString()}</small>
                    </button>
                  ))}</div>
                  {materialsPage.pagination}
                </aside>
                <article key={activeMaterialId} className="ps-reader" tabIndex={0} aria-label="材料预览">
                  {currentMaterialPreview.loading ? <p role="status">正在读取材料…</p>
                    : currentMaterialPreview.error ? <div role="alert">
                      <p>{currentMaterialPreview.error}</p>
                      <button type="button" className="secondary-action" onClick={() => setMaterialPreviewRevision(v => v + 1)}>重试</button>
                    </div> : currentMaterialPreview.markdown.trim() ? <MarkdownPreview>{unwrapMarkdownDocument(currentMaterialPreview.markdown)}</MarkdownPreview>
                    : <p>材料中没有可预览的文字。</p>}
                </article>
              </div>
            )
          ) : arranging ? (
            <ol className="ps-arrange">
              {outlineDraftPages.map((page, index) => (
                <li key={page.id}>
                  <span>{index + 1}</span>
                  <input aria-label={`第 ${index + 1} 页标题`} disabled={workspaceBusy} value={page.title}
                    placeholder="请输入页面标题" aria-invalid={!page.title.trim()}
                    onChange={event => updateOutlineDraftPage(index, { title: event.target.value })} />
                  <select aria-label={`第 ${index + 1} 页版式`} disabled={workspaceBusy} value={page.layoutType}
                    onChange={event => updateOutlineDraftPage(index, { layoutType: event.target.value })}>
                    {pptLayoutTypeOptions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <div className="ps-actions">
                    <button type="button" disabled={workspaceBusy || index === 0} onClick={() => moveOutlineDraftPage(index, -1)}>上移</button>
                    <button type="button" disabled={workspaceBusy || index === outlineDraftPages.length - 1} onClick={() => moveOutlineDraftPage(index, 1)}>下移</button>
                    <button type="button" disabled={workspaceBusy || outlineDraftPages.length <= 1} onClick={async () => {
                      if (await confirm({ title: '删除这一页？', description: `保存页纲后，“${page.title}”的内容将被移除。`,
                        confirmLabel: '删除此页', danger: true })) setOutlineDraftPages(current => current.filter(item => item.id !== page.id));
                    }}>删除</button>
                  </div>
                </li>
              ))}
            </ol>
          ) : reading && result ? (
            <article className="ps-reader" aria-label={generationStep && outputNames[generationStep]}>
              <MarkdownPreview>{unwrapMarkdownDocument(result.markdown)}</MarkdownPreview>
            </article>
          ) : activeStep === 'analysis' ? (
            <PresalesAnalysisForm disabled={workspaceBusy} value={analysisDraft} onChange={setAnalysisDraft} />
          ) : activeStep === 'research' ? (
            <PresalesResearchForm disabled={workspaceBusy} value={researchDraft} onChange={setResearchDraft} />
          ) : activeStep === 'architecture' ? (
            <PresalesArchitectureForm disabled={workspaceBusy} value={architectureDraft} onChange={setArchitectureDraft} />
          ) : activeStep === 'diagrams' ? (
            <DiagramForm disabled={workspaceBusy} value={diagramDraft} onChange={setDiagramDraft} options={diagramTypeOptions} />
          ) : (
            <PresentationForm disabled={workspaceBusy} value={presentationDraft} onChange={setPresentationDraft} options={presentationTypeOptions} />
          )}
        </div>
        <footer className="ps-footer">
          <span role="status" className={isSaving ? 'is-saving' : dirty[activeStep] || arranging && outlineDirty ? 'is-dirty' : undefined}>
            {isSaving ? '正在保存…' : dirty[activeStep] || arranging && outlineDirty ? '有未保存的修改'
              : arranging ? <>共 <b className="yb-figure">{outlineDraftPages.length}</b> 页</> : reading && result ? '更新于 ' + formatDateTime(result.updatedAt)
              : activeStep === 'project' ? '更新于 ' + formatDateTime(state.updated_at)
              : activeStep === 'materials' ? '' : activeStep === 'analysis' ?
                (materials.length ? <>将引用项目资料和 <b className="yb-figure">{materials.length}</b> 份客户材料</> : '可直接使用项目资料分析')
              : activeStep === 'diagrams' ? <>已选 <b className="yb-figure">{diagramDraft.selectedDiagramTypes.length}</b> 种图表</> : ''}
          </span>
          {activeStep === 'materials' && materials.length > 0 && materialActions}
          <div className="ps-actions">
            {activeStep === 'project' && dirty.project && <>
              <button type="button" className="secondary-action" disabled={workspaceBusy} onClick={() => saveInputs('project')}>保存资料</button>
              <button type="button" className="primary-action" disabled={workspaceBusy} onClick={() => saveInputs('project', true)}>保存并继续<ArrowRightIcon /></button>
            </>}
            {generationStep && (arranging ? <>
              <button type="button" className="secondary-action" disabled={workspaceBusy} onClick={cancelOutline}>取消编排</button>
              <button type="button" className="primary-action" disabled={workspaceBusy || !outlineDirty} onClick={savePresentationOutlineDraft}>保存页纲</button>
            </> : reading ? <>
              <button type="button" className="secondary-action" disabled={workspaceBusy} onClick={() => setSettingsStep(generationStep)}>
                <GearIcon aria-hidden />调整设置
              </button>
              {generationStep === 'presentation' && <>
                {canExportDeck && <button type="button" className="secondary-action" disabled={workspaceBusy}
                  onClick={() => setEditingOutline(true)}>编排页纲</button>}
                <button type="button" className="secondary-action" onClick={() => setPptStructurePreviewOpen(true)}>页纲检查</button>
              </>}
            </> : <>
              {hasResult && <button type="button" className="secondary-action" disabled={workspaceBusy} onClick={async () => {
                if (dirty[generationStep]) {
                  if (!await confirm({ title: '撤销设置修改？', description: '恢复上次保存的设置，保留已生成的内容。',
                    confirmLabel: '撤销修改', cancelLabel: '继续编辑', danger: true })) return;
                  const restore = {
                    analysis: () => setAnalysisDraft(state.analysisInput), research: () => setResearchDraft(state.researchInput),
                    architecture: () => setArchitectureDraft(state.architectureInput), diagrams: () => setDiagramDraft(state.diagramInput),
                    presentation: () => setPresentationDraft(state.presentationInput),
                  };
                  restore[generationStep]();
                }
                setSettingsStep(undefined);
              }}>{dirty[generationStep] ? '撤销修改' : '返回成果'}</button>}
              {dirty[generationStep] && <button type="button" className="secondary-action" disabled={workspaceBusy}
                onClick={() => saveInputs(generationStep)}>保存设置</button>}
              <button type="button" className="primary-action" disabled={workspaceBusy || generationStep === 'diagrams' && !diagramDraft.selectedDiagramTypes.length}
                onClick={() => startGeneration(generationStep)}>
                {running ? '生成中…' : (hasResult ? '重新生成' : '生成') + outputNames[generationStep]}
              </button>
            </>)}
            {nextStep && (reading || activeStep === 'project' && !dirty.project || activeStep === 'materials') && (
              <button type="button" disabled={isImporting || isSaving}
                className={activeStep === 'materials' && !materials.length ? 'secondary-action' : 'primary-action'}
                onClick={() => openStep(nextStep.id)}>
                {activeStep === 'materials' && !materials.length ? '跳过' : '下一步'}<span> · {nextStep.title}</span><ArrowRightIcon aria-hidden />
              </button>
            )}
          </div>
        </footer>
      </main>
      <MaterialEntryDialog open={manualMaterialOpen} disabled={workspaceBusy} value={manualMaterialDraft}
        onChange={setManualMaterialDraft} onClose={closeMaterial} onSave={saveManualMaterial} />
      <AppDialog title="页纲检查" cardClassName="ps-dialog" open={pptStructurePreviewOpen} onOpenChange={setPptStructurePreviewOpen}
        description={canExportDeck ? `${savedOutline.pages.length} 页内容，演示文稿另含封面和目录。` : '请核对页纲的页面标题。'}>
        <div className="ps-dialog-scroll">
          <ul className={presentationWarnings.length ? 'ps-checks has-warnings' : 'ps-checks'}>
            {presentationWarnings.length ? presentationWarnings.map(item => <li key={item}>{item}</li>) : <li>项目资料和主要成果齐备。</li>}
          </ul>
          <ol className="ps-structure">
            {savedOutline.pages.map((page, index) => <li key={page.id}>
              <span><b className="yb-figure" data-tone="accent">{index + 1}.</b> {page.title}</span>
              <small>{page.layoutType === 'auto' ? getPresentationLayoutType(page.title, index) : getPptLayoutTypeLabel(page.layoutType)}</small>
            </li>)}
          </ol>
        </div>
      </AppDialog>
      <AppDialog title="导出记录" cardClassName="ps-dialog" open={recordsOpen} onOpenChange={setRecordsOpen}
        actions={state.exportRecords.length > 0 && <button className="secondary-action" type="button" onClick={clearExportRecords}>清除记录</button>}>
        <div className="ps-dialog-scroll" key={exportsPage.page}>
          {!state.exportRecords.length ? <EmptyState title="还没有导出记录" /> : exportsPage.items.map(record => (
            <div className="ps-history" key={record.id}>
              <div>
                <strong>{record.fileName}</strong>
                <small>{formatDateTime(record.exportedAt)} · {getExportRecordTypeLabel(record.type)}
                  {record.type !== 'word' && <> · <b className="yb-figure">{record.pageCount || '–'}</b> 页</>}
                  {['pptx', 'html'].includes(record.type) && ` · ${getPptStyleLabel(record.pptStyle)} · ${getDeliveryModeLabel(record.deliveryMode)}${record.useAiVisuals ? ' · 含 AI 配图' : ''}`}
                </small>
                <small title={record.filePath}>{record.filePath}</small>
              </div>
              <button type="button" className="secondary-action" onClick={() => showExportFile(record.filePath)}>打开位置</button>
            </div>
          ))}
        </div>
        {exportsPage.pagination}
      </AppDialog>
      {renderPresentationExportOptionsDialog()}
      {renderPptExportProgressDialog()}
      {renderWordExportProgressDialog()}
      {renderOutlineExportDialog()}
      <PresalesPackagePreviewDialog open={packagePreviewOpen} onOpenChange={setPackagePreviewOpen} markdown={packagePreviewMarkdown}
        exporting={isExportingPackage} onExport={exportProjectPackage} />

    </div>
  );
}

export default PresalesWorkbenchPage;
