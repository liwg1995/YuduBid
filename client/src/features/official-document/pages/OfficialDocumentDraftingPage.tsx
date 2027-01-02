import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircledIcon, DownloadIcon, FileTextIcon, GridIcon, MixerHorizontalIcon, Pencil2Icon,
  ClockIcon, UploadIcon, ArrowRightIcon, Cross2Icon, InfoCircledIcon,
} from '@radix-ui/react-icons';
import { AppDialog, MarkdownPreview, useAppDialog } from '../../../shared/ui';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useToast } from '../../../shared/ui/ToastProvider';
import { countReadableWords } from '../../../shared/utils/wordCount';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import { isCurrentWordExportEvent, requireWordExportSuccess, lastWordExportPercent } from '../../../shared/utils/wordExportFeedback';
import {
  buildOfficialDocumentDraftPrompt, officialDocumentTemplates, type OfficialDocumentTemplate,
  type OfficialDocumentPromptInput,
} from '../../../shared/prompts/officialDocument';
import type { AgentHostStatus, AgentRunResult, WordExportProgressEvent } from '../../../shared/types/ipc';
import type { SectionId } from '../../../shared/types/navigation';
import type { OfficialDocumentState } from '../types';
import OfficialDocumentExportFeedback from '../components/OfficialDocumentExportFeedback';
import OfficialDocumentInputForm, { WritingOptions } from '../components/OfficialDocumentInputForm';
import { DocumentEditor, MoreActions, RewriteDialog, WritingReference } from '../components/OfficialDocumentPanels';
import { RevisionLibrary, TemplateLibrary } from '../components/OfficialDocumentLibrary';
import '../officialDocument.css';

const defaultInput: OfficialDocumentPromptInput = {
  documentType: '通知',
  scenario: '',
  issuer: '',
  recipient: '',
  audienceRelation: '下行',
  facts: '',
  tone: '庄重、平实、克制',
  length: '约 800 字',
  needTitle: true,
  needSignature: true,
  specialRequirements: '',
};

const initialExportProgress = {
  running: false,
  progress: 0,
  message: '',
  error: '',
};
const SETTINGS_ACTIVE_TAB_KEY = 'yibiao-settings-active-tab';

export type OfficialDocumentInitialPanel = 'drafting' | 'check' | 'polish' | 'templates';

interface OfficialDocumentDraftingPageProps {
  initialPanel?: OfficialDocumentInitialPanel;
  onNavigate?: (section: SectionId) => void;
}

const panels = [
  ['drafting', '智能起草', FileTextIcon],
  ['check', '格式检查', CheckCircledIcon],
  ['polish', '润色改写', Pencil2Icon],
  ['templates', '模板库', GridIcon],
] as const;
type Popup = 'options' | 'prompt' | 'rewrite' | 'history' | 'reference' | 'model';
const confirmClass = 'official-document-confirm-dialog';
const sameInput = (left: OfficialDocumentPromptInput, right: OfficialDocumentPromptInput) =>
  (Object.keys(defaultInput) as Array<keyof OfficialDocumentPromptInput>).every(key => left[key] === right[key]);

function OfficialDocumentDraftingPage({ initialPanel = 'drafting', onNavigate }: OfficialDocumentDraftingPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [input, setInput] = useState<OfficialDocumentPromptInput>(defaultInput);
  const [state, setState] = useState<OfficialDocumentState | null>(null);
  const [draft, setDraft] = useState('');
  const deferredDraft = useDeferredValue(draft);
  const count = useMemo(() => countReadableWords(deferredDraft).toLocaleString(), [deferredDraft]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const exportLock = useRef(false);
  const [exportProgress, setExportProgress] = useState(initialExportProgress);
  const [missingTextModelFields, setMissingTextModelFields] = useState<string[]>([]);
  const [agentStatus, setAgentStatus] = useState<AgentHostStatus | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRunResult | null>(null);
  const [agentPlanning, setAgentPlanning] = useState(false);
  const [agentConfirmOpen, setAgentConfirmOpen] = useState(false);
  const [agentContinuousConfirmOpen, setAgentContinuousConfirmOpen] = useState(false);
  const [agentContinuousStatus, setAgentContinuousStatus] = useState<'idle' | 'running' | 'paused' | 'blocked' | 'completed'>('idle');
  const [agentContinuousMessage, setAgentContinuousMessage] = useState('');
  const [agentContinuousCycle, setAgentContinuousCycle] = useState(0);
  const agentContinuousLaunchingRef = useRef(false);
  const agentContinuousPersistenceReadyRef = useRef(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [retryInstruction, setRetryInstruction] = useState('');
  const [showResult, setShowResult] = useState(false);
  const [factsError, setFactsError] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [dismissedError, setDismissedError] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  const leaveDecision = useRef<((allowed: boolean) => void) | null>(null);
  const persisted = useRef<OfficialDocumentState | null>(null);
  const writeLock = useRef(false);
  const inputDirty = !!state && !sameInput(input, state.input);
  const draftDirty = !!state && draft !== state.draft;
  const hasUnsavedChanges = inputDirty || draftDirty;
  const task = state?.task;
  const isRunning = task?.status === 'running';
  const busy = saving || isRunning || exportProgress.running;
  const locked = busy || agentContinuousStatus === 'running';
  const revisions = state?.revisions || [];
  const review = state?.review ?? '';
  const hasDraft = !!draft.trim();
  const drafting = initialPanel === 'drafting';
  const checking = initialPanel === 'check';
  const templates = initialPanel === 'templates';
  const readingDraft = drafting && showResult && hasDraft;
  const closePopup = () => setPopup(null);
  const bridge = window.yibiao?.officialDocument;

  // 进度和其他窗口的通知只更新仍与落盘稿一致的字段，避免覆盖键入中的草稿。
  const receive = useCallback((next: OfficialDocumentState, replace = false) => {
    const previous = persisted.current;
    persisted.current = next;
    setState(next);
    if (previous?.draft !== next.draft) setRetryInstruction('');
    setInput(current => replace || !previous || sameInput(current, previous.input) ? next.input : current);
    setDraft(current => replace || !previous || current === previous.draft ? next.draft : current);
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoadError('');
    setLoading(true);
    if (!bridge) {
      setLoadError('公文写作服务尚未就绪，请检查客户端是否已启动。');
      setLoading(false);
      return;
    }
    const unsubscribe = bridge.onEvent(next => { if (mounted) receive(next); });
    bridge.loadState().then(next => {
      if (!mounted) return;
      receive(next, true);
      setShowResult(!!next.draft.trim());
    }).catch(error => {
      if (mounted) setLoadError(error instanceof Error ? error.message : '读取公文失败');
    }).finally(() => { if (mounted) setLoading(false); });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [bridge, loadRevision, receive]);

  useEffect(() => {
    setPopup(null);
    setRetryInstruction('');
    setFactsError(false);
    setExportProgress(initialExportProgress);
  }, [initialPanel]);

  useEffect(() => {
    let mounted = true;
    window.yibiao?.agent.getStatus().then((status) => {
      if (mounted) setAgentStatus(status);
    }).catch(() => {
      if (mounted) setAgentStatus(null);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setAgentRun(null);
    setAgentConfirmOpen(false);
  }, [state?.updated_at, hasUnsavedChanges]);

  useEffect(() => {
    agentContinuousPersistenceReadyRef.current = false;
    const agentBridge = window.yibiao?.agent;
    if (!agentBridge || !agentStatus?.enabled) return;
    let mounted = true;
    agentBridge.getContinuousRun({ workflowKind: 'official-document', projectId: 'workspace' }).then((run) => {
      if (!mounted) return;
      if (run) {
        setAgentContinuousStatus(run.status);
        setAgentContinuousMessage(run.status === 'running' ? '正在恢复上次连续执行并检查公文进度…' : run.message);
      }
      agentContinuousPersistenceReadyRef.current = true;
    }).catch(() => {
      if (mounted) agentContinuousPersistenceReadyRef.current = true;
    });
    return () => { mounted = false; };
  }, [agentStatus?.enabled]);

  useEffect(() => {
    const agentBridge = window.yibiao?.agent;
    if (!agentBridge || agentContinuousStatus === 'idle' || !agentContinuousPersistenceReadyRef.current) return;
    agentBridge.saveContinuousRun({
      workflowKind: 'official-document',
      projectId: 'workspace',
      status: agentContinuousStatus,
      message: agentContinuousMessage,
    }).catch(() => undefined);
  }, [agentContinuousMessage, agentContinuousStatus]);

  useEffect(() => {
    let mounted = true;
    window.yibiao?.config.load()
      .then((config) => {
        if (!mounted || !config) return;
        const missing = [
          !String(config.api_key || '').trim() ? 'API Key' : '',
          !String(config.base_url || '').trim() ? 'Base URL' : '',
          !String(config.model_name || '').trim() ? '模型名称' : '',
        ].filter(Boolean);
        setMissingTextModelFields(missing);
      })
      .catch(() => {
        if (mounted) setMissingTextModelFields([]);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // 事件到达之前同步加锁，连续点击和保存快捷键都走同一入口。
  async function runWrite(action: (api: NonNullable<typeof bridge>) => Promise<OfficialDocumentState | undefined>, message: string) {
    if (writeLock.current || exportLock.current || isRunning || !bridge) return false;
    writeLock.current = true;
    setSaving(true);
    setExportProgress(initialExportProgress);
    try {
      const next = await action(bridge);
      if (!next) return false;
      receive(next, true);
      showToast(message, 'success');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
      return false;
    } finally {
      writeLock.current = false;
      setSaving(false);
    }
  }

  async function persistChanges() {
    if (!bridge || !persisted.current) throw Error('公文写作服务尚未就绪');
    if (inputDirty) receive(await bridge.saveInput(input));
    if (draftDirty) receive(await bridge.saveDraft(draft));
    return persisted.current;
  }

  function save() {
    return runWrite(persistChanges, '已保存到本机');
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's' || event.isComposing) return;
      event.preventDefault();
      if (!locked && hasUnsavedChanges && !document.querySelector('[role="dialog"]')) void save();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });

  function finishLeaving(allow: boolean) {
    const resolve = leaveDecision.current;
    leaveDecision.current = null;
    setLeaveOpen(false);
    resolve?.(allow);
  }

  useEffect(() => registerNavigationBlocker(async destination => {
    if (destination === 'official-document-' + initialPanel) return true;
    if (writeLock.current || exportLock.current) {
      showToast('请等当前操作完成后再切换。', 'info');
      return false;
    }
    if (!hasUnsavedChanges) return true;
    if (leaveDecision.current) return false;
    return new Promise<boolean>(resolve => {
      leaveDecision.current = resolve;
      setLeaveOpen(true);
    });
  }), [hasUnsavedChanges, initialPanel, showToast]);

  useEffect(() => () => { leaveDecision.current?.(false); }, []);

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast(label + '已复制', 'success');
    } catch {
      showToast('无法写入剪贴板，请检查系统权限。', 'error');
    }
  }

  async function applyTemplate(template: OfficialDocumentTemplate) {
    if (locked) return;
    if ((input.facts.trim() || input.scenario.trim() || input.specialRequirements.trim()) && !await confirm({
      title: '使用“' + template.name + '”模板？',
      description: '将替换当前主题、材料要点和写作要求。发文单位、主送机关及已有正文会保留。',
      confirmLabel: '使用模板', cancelLabel: '返回模板库', cardClassName: confirmClass,
    })) return;
    const next = { ...input, ...template.input, documentType: template.documentType, audienceRelation: template.audienceRelation };
    if (await runWrite(async api => {
      if (draftDirty) await api.saveDraft(draft);
      return api.saveInput(next);
    }, '已应用模板，请替换材料中的占位内容')) {
      setShowResult(false);
      onNavigate?.('official-document-drafting');
    }
  }

  async function importDraft() {
    if (locked) return;
    if (hasDraft && !await confirm({
      title: '导入新草稿？', description: '成功导入后会替换正文。原稿保留在版本历史中，起草要素不变。',
      confirmLabel: '选择文件', cardClassName: confirmClass,
    })) return;
    const imported = await runWrite(async bridge => {
      await persistChanges();
      const result = await bridge.importDraft();
      if (!result.success) {
        if (result.message && !result.message.includes('取消')) throw Error(result.message);
        return;
      }
      return result.state;
    }, '已导入草稿');
    if (imported) {
      setEditorKey(key => key + 1);
      setShowResult(true);
      setFactsError(false);
    }
  }

  async function restoreRevision(content: string) {
    if (content === draft) {
      showToast('当前正文与此版本相同', 'info');
      return;
    }
    if (hasDraft && !await confirm({
      title: '恢复此版本？', description: '仅替换正文。当前稿会保留在版本历史中。',
      confirmLabel: '确认恢复', cardClassName: confirmClass,
    })) return;
    if (await runWrite(async bridge => {
      if (hasDraft) await bridge.saveRevision({ input, content: draft });
      else if (inputDirty) await bridge.saveInput(input);
      return bridge.saveDraft(content);
    }, '已恢复正文')) {
      setShowResult(true);
      setEditorKey(key => key + 1);
      closePopup();
    }
  }

  async function resetForm() {
    if (locked || !await confirm({
      title: '清空公文工作区？',
      description: '将删除起草要素、正文、检查意见和全部历史版本，无法撤销。已导出的文件不受影响。',
      confirmLabel: '确认清空', cancelLabel: '取消', danger: true, cardClassName: confirmClass,
    })) return;
    if (await runWrite(async bridge => (await bridge.clear()).state, '已清空公文工作区')) {
      setShowResult(false);
      setFactsError(false);
      setEditorKey(key => key + 1);
      setAgentContinuousStatus('idle');
      setAgentContinuousMessage('');
      setAgentRun(null);
    }
  }

  function modelReady() {
    if (!missingTextModelFields.length) return true;
    setPopup('model');
    return false;
  }

  async function generateDraft() {
    if (!input.facts.trim()) {
      setShowResult(false);
      setFactsError(true);
      requestAnimationFrame(() => document.getElementById('od-facts')?.focus());
      return false;
    }
    if (!modelReady()) return false;
    if (hasDraft && !await confirm({
      title: '重新生成草稿？', description: '将根据当前材料生成新稿，原稿保留在版本历史中。',
      confirmLabel: '重新生成', cardClassName: confirmClass,
    })) return false;
    const success = await runWrite(async bridge => {
      if (draftDirty) await bridge.saveDraft(draft);
      return bridge.generateDraft({ input });
    }, '草稿已生成');
    if (success) setShowResult(true);
    return success;
  }

  async function extractInputFromDraft() {
    if (!hasDraft || !modelReady()) return;
    if (!await confirm({
      title: '从正文提取要素？', description: '将调用文本模型重新填写文种、主题、单位等起草要素。已有正文保持不变。',
      confirmLabel: '提取要素', cardClassName: confirmClass,
    })) return;
    if (await runWrite(api => api.extractInput({ input, draft }), '已提取起草要素')) {
      setShowResult(false);
      setFactsError(false);
    }
  }

  async function checkDraft() {
    if (!hasDraft || !modelReady()) return false;
    return runWrite(api => api.checkDraft({ input, draft }), '检查已完成');
  }

  async function polishDraft() {
    if (!hasDraft || !modelReady()) return false;
    return runWrite(api => api.polishDraft({ input, draft }), '已润色，原稿可从版本历史恢复');
  }

  async function rewriteDraft(instruction: string) {
    closePopup();
    if (!hasDraft || !modelReady()) return;
    const success = await runWrite(api => api.rewriteDraft({ input, draft, instruction }), '已改写，原稿可从版本历史恢复');
    setRetryInstruction(success ? '' : instruction);
  }

  const officialAgentActionLabels: Record<string, string> = {
    'complete-input': '补充起草要素',
    'generate-draft': '生成公文草稿',
    'check-draft': '检查公文草稿',
    'polish-draft': '润色正文',
    'review-and-export': '人工复核并导出',
    'wait-active-task': '等待当前任务完成',
  };

  async function planOfficialDocumentNextStep() {
    if (!window.yibiao?.agent || locked) return;
    if (hasUnsavedChanges && !await save()) return;
    setAgentPlanning(true);
    setAgentRun(null);
    try {
      const result = await window.yibiao.agent.runShadow({
        goal: '检查当前公文写作进度并推荐一个安全的下一步',
        context: { workflowKind: 'official-document' },
      });
      setAgentRun(result);
      showToast('公文写作 Agent 已完成下一步规划', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '公文写作 Agent 规划失败', 'error');
    } finally {
      setAgentPlanning(false);
    }
  }

  function requestOfficialAgentExecution() {
    const action = agentRun?.shadowEvaluation?.agentAction;
    if (!action) return;
    if (action === 'complete-input') {
      setShowResult(false);
      onNavigate?.('official-document-drafting');
      showToast('请先补充公文材料要点', 'info');
      return;
    }
    if (action === 'review-and-export') {
      onNavigate?.('official-document-polish');
      showToast('请人工复核草稿后导出 Word', 'info');
      return;
    }
    if (action === 'wait-active-task') {
      showToast('当前已有公文任务运行，请等待完成', 'info');
      return;
    }
    setAgentConfirmOpen(true);
  }

  async function executeOfficialAgentRecommendation() {
    const action = agentRun?.shadowEvaluation?.agentAction;
    setAgentConfirmOpen(false);
    if (action === 'generate-draft') await generateDraft();
    else if (action === 'check-draft') await checkDraft();
    else if (action === 'polish-draft') await polishDraft();
    setAgentRun(null);
  }

  function requestOfficialDocumentContinuousRun() {
    if (!draft.trim() && !input.facts.trim()) {
      onNavigate?.('official-document-drafting');
      showToast('请先补充材料要点，或导入一份已有公文草稿', 'info');
      return;
    }
    if (!modelReady()) return;
    setAgentContinuousConfirmOpen(true);
  }

  function confirmOfficialDocumentContinuousRun() {
    setAgentContinuousConfirmOpen(false);
    setAgentRun(null);
    setAgentContinuousStatus('running');
    setAgentContinuousMessage('正在检查已有公文成果并安排下一步…');
  }

  function pauseOfficialDocumentContinuousRun() {
    setAgentContinuousStatus('paused');
    setAgentContinuousMessage('已暂停，当前任务完成后停止。');
  }

  useEffect(() => {
    if (agentContinuousStatus !== 'running' || loading || saving || !state || agentContinuousLaunchingRef.current) return;
    if (isRunning) {
      setAgentContinuousMessage(`正在等待${officialAgentActionLabels[
        task?.type === 'draft' ? 'generate-draft' : task?.type === 'check' ? 'check-draft' : 'polish-draft'
      ] || '当前公文任务'}完成…`);
      return;
    }

    const hasPolishedRevision = revisions.some((revision) => ['polish', 'rewrite'].includes(revision.type) && revision.content === draft);
    let nextAction: 'generate-draft' | 'check-draft' | 'polish-draft' | 'completed';
    if (!draft.trim()) nextAction = 'generate-draft';
    else if (hasPolishedRevision) nextAction = 'completed';
    else if (!review.trim() || hasUnsavedChanges) nextAction = 'check-draft';
    else nextAction = 'polish-draft';

    if (nextAction === 'completed') {
      setAgentContinuousStatus('completed');
      setAgentContinuousMessage('公文起草、检查和润色已完成，请人工核对事实、文号和落款后导出 Word。');
      onNavigate?.('official-document-polish');
      showToast('公文写作 Agent 连续执行已完成，请复核定稿', 'success');
      return;
    }

    const runners: Record<Exclude<typeof nextAction, 'completed'>, () => Promise<boolean>> = {
      'generate-draft': generateDraft,
      'check-draft': checkDraft,
      'polish-draft': polishDraft,
    };
    agentContinuousLaunchingRef.current = true;
    setAgentContinuousMessage(`正在执行：${officialAgentActionLabels[nextAction]}`);
    void runners[nextAction]().then((success) => {
      if (!success) {
        setAgentContinuousStatus('blocked');
        setAgentContinuousMessage(`${officialAgentActionLabels[nextAction]}失败，已停止连续执行。请检查错误后重试。`);
        return;
      }
      if (nextAction === 'generate-draft') onNavigate?.('official-document-check');
      if (nextAction === 'check-draft') onNavigate?.('official-document-polish');
    }).finally(() => {
      agentContinuousLaunchingRef.current = false;
      setAgentContinuousCycle((cycle) => cycle + 1);
    });
  }, [agentContinuousCycle, agentContinuousStatus, draft, hasUnsavedChanges, isRunning, loading, saving, review, revisions, state, task?.type]);

  async function exportWord() {
    if (locked || writeLock.current) return;
    if (exportLock.current) return;
    if (!draft.trim()) {
      showToast('请先生成或填写公文草稿。', 'info');
      return;
    }
    if (!window.yibiao?.export) {
      showToast('当前浏览器预览环境未连接客户端导出能力，请在 Electron 客户端中导出。', 'info');
      return;
    }

    const requestId = `official-document-export-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let unsubscribe: (() => void) | undefined;
    const title = getOfficialDocumentTitle(draft, input);

    exportLock.current = true;
    try {
      setExportProgress({
        running: true,
        progress: 0,
        message: '正在准备导出 Word。',
        error: '',
      });

      if (hasUnsavedChanges) receive(await persistChanges(), true);
      unsubscribe = window.yibiao.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId) || event.phase !== 'running') return;
        setExportProgress({
          running: true,
          progress: event.progress,
          message: event.message,
          error: '',
        });
      });

      const result = await window.yibiao.export.exportWord({
        requestId,
        document_profile: 'official-document',
        project_name: title,
        outline: [{
          id: 'official-document-draft',
          title,
          description: '',
          hideTitle: true,
          content: toOfficialDocumentMarkdown(draft, input.needTitle),
        }],
      });

      if (result.canceled) {
        setExportProgress(initialExportProgress);
        showToast('已取消导出', 'info');
        return;
      }

      requireWordExportSuccess(result);
      setExportProgress({
        running: false,
        progress: 100,
        message: result.message || 'Word 已导出，请打开文档核对版式。',
        error: '',
      });
      showToast(result.message || 'Word 已导出', result.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出 Word 失败';
      setExportProgress(previous => ({
        running: false,
        progress: lastWordExportPercent(previous.progress),
        message,
        error: message,
      }));
      showToast(message, 'error');
    } finally {
      exportLock.current = false;
      unsubscribe?.();
    }
  }

  function openTextModelSettings() {
    window.localStorage.setItem(SETTINGS_ACTIVE_TAB_KEY, 'text-model');
    onNavigate?.('settings');
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => setLoadRevision(value => value + 1)} />;
  if (loading || !state) return <WorkspaceLoading title="正在打开公文" />;

  const resultMode = readingDraft || !drafting;
  const next = (panel: OfficialDocumentInitialPanel) => onNavigate?.(`official-document-${panel}`);
  const prompt = popup === 'prompt' ? buildOfficialDocumentDraftPrompt(input) : '';
  const hasReview = !!review.trim() && !hasUnsavedChanges;
  const configMissing = missingTextModelFields.length > 0;
  const saveStatus = hasUnsavedChanges ? (draftDirty && inputDirty ? '正文和要素未保存' : draftDirty ? '正文未保存' : '要素未保存')
    : state.updated_at ? '已保存' : '';
  const modelLabel = task?.type === 'draft' ? '正在起草公文' : task?.type === 'check' ? '正在检查正文'
    : task?.type === 'extract' ? '正在提取要素' : task?.type === 'rewrite' ? '正在按要求改写' : '正在润色正文';
  const items = [
    ...(drafting ? [
      { label: '查看起草指令', run: () => setPopup('prompt') },
      { label: '从正文提取要素', run: extractInputFromDraft, disabled: !hasDraft },
    ] : []),
    { label: '写作参考', run: () => setPopup('reference') },
    { label: '保存为版本', disabled: !hasDraft, run: () => runWrite(
      api => api.saveRevision({ input, content: draft }), '已保存为历史版本') },
    { label: '版本历史', run: () => setPopup('history'), disabled: !revisions.length },
    { label: '清空', danger: true, run: resetForm },
  ];

  return <div className="od-desk">
    <div className="od-sheet">
      <header className="od-bar">
        <nav className="modern-official-stages" aria-label="公文写作">
          {panels.map(([panel, title, Icon]) =>
            <button key={panel} type="button" className={panel === initialPanel ? 'is-active' : ''}
              aria-current={panel === initialPanel ? 'page' : undefined} onClick={() => next(panel)}>
              <Icon aria-hidden />{title}
            </button>)}
        </nav>
        {!templates && <div className="official-document-draft-actions">
          <button type="button" className="od-tool" disabled={locked} onClick={importDraft} title="导入草稿" aria-label="导入草稿">
            <UploadIcon aria-hidden /><span>导入草稿</span>
          </button>
          <button type="button" className="secondary-action" disabled={locked || !hasUnsavedChanges} aria-keyshortcuts="Meta+S Control+S"
            onClick={save} title="保存到本机 (⌘ / Ctrl + S)">保存</button>
          {hasDraft && <button type="button" className="secondary-action" disabled={locked} onClick={exportWord}>
            <DownloadIcon aria-hidden />导出 Word
          </button>}
          <MoreActions items={items} disabled={locked} />
        </div>}
      </header>

      <main className={`od-content is-${initialPanel}`} key={initialPanel}>
        {templates ? <TemplateLibrary templates={officialDocumentTemplates} initialType={input.documentType}
          disabled={locked} onApply={applyTemplate} />
          : drafting ? readingDraft
            ? <article tabIndex={0} className="od-reading markdown-viewer official-document-draft-preview is-readonly">
                <MarkdownPreview>{draft}</MarkdownPreview>
              </article>
            : <OfficialDocumentInputForm input={input} invalidFacts={factsError} disabled={locked}
                onChange={value => { setInput(value); if (value.facts.trim()) setFactsError(false); }} />
          : <DocumentEditor key={editorKey} check={checking} draft={draft} disabled={locked} change={value => {
              setDraft(value);
              setExportProgress(initialExportProgress);
            }} copy={() => copy(draft, '正文')} review={review} stale={hasUnsavedChanges}
            copyReview={() => copy(review, '检查意见')} />}
      </main>

      {isRunning && <div className="od-progress"><BusinessTaskProgress label={modelLabel} status="active" /></div>}
      {task?.status === 'error' && task.id !== dismissedError && !busy &&
        <div className="od-issue" role="alert"><span>{task.message}</span>
          <button type="button" className="od-tool" aria-label="关闭提示" onClick={() => setDismissedError(task.id)}><Cross2Icon /></button>
        </div>}
      {(exportProgress.running || exportProgress.error) && <div className="od-progress">
        <OfficialDocumentExportFeedback {...exportProgress} />
        {!exportProgress.running && <button className="od-tool" type="button" aria-label="关闭导出提示"
          onClick={() => setExportProgress(initialExportProgress)}><Cross2Icon /></button>}
      </div>}

      {!templates && <footer className={`od-footer${drafting && !readingDraft ? ' official-document-generate-row' : ''}`}>
        <div className="od-meta">
          {resultMode && <span><b className="yb-figure">{count}</b> 字</span>}
          {saveStatus && <span className={hasUnsavedChanges ? 'yb-indicator modern-official-draft-status' : 'yb-indicator'}
            data-tone={hasUnsavedChanges ? 'warning' : 'success'} role="status">{saveStatus}</span>}
          {resultMode && state.importedFileName && <span title={state.importedFileName} className="od-filename">{state.importedFileName}</span>}
          {configMissing && <button type="button" className="od-tool od-link" onClick={() => setPopup('model')}>
            <InfoCircledIcon aria-hidden />配置文本模型
          </button>}
          {resultMode && revisions.length > 0 && <button type="button" className="od-tool" onClick={() => setPopup('history')}>
            <ClockIcon aria-hidden />版本历史
          </button>}
        </div>
        {drafting && !readingDraft ? <>
          <button className="od-tool od-options" type="button" disabled={locked} onClick={() => setPopup('options')}>
            <MixerHorizontalIcon aria-hidden />写作要求<span title={input.length}>{input.length}</span>
          </button>
          {hasDraft && <button className="secondary-action" type="button" onClick={() => setShowResult(true)}>查看正文</button>}
          <button type="button" className="primary-action" disabled={locked} onClick={generateDraft}>
            {isRunning && task?.type === 'draft' ? '生成中…' : hasDraft ? '重新生成' : '生成草稿'}
          </button>
        </> : readingDraft ? <>
          <button className="od-tool" type="button" onClick={() => setShowResult(false)}>修改要素</button>
          <button className="secondary-action" type="button" onClick={() => next('polish')}>编辑正文</button>
          <button className="primary-action" type="button" onClick={() => next('check')}>去检查<ArrowRightIcon /></button>
        </> : checking ? <>
          <button type="button" className={hasReview ? 'secondary-action' : 'primary-action'} onClick={checkDraft} disabled={!hasDraft || locked}>
            {isRunning && task?.type === 'check' ? '检查中…' : review ? '重新检查' : '开始检查'}
          </button>
          {hasReview && <button type="button" className="primary-action" onClick={() => next('polish')}>去润色<ArrowRightIcon /></button>}
        </> : <>
          <button type="button" className="secondary-action" onClick={() => { if (modelReady()) setPopup('rewrite'); }}
            disabled={!hasDraft || locked}>按要求改写</button>
          <button type="button" className="primary-action" disabled={!hasDraft || locked} onClick={polishDraft}
            title="精简套话，保留原意。原稿可从版本历史恢复。">
            {isRunning && task?.type === 'polish' ? '润色中…' : '润色正文'}
          </button>
        </>}
      </footer>}
    </div>

    {popup === 'options' && <WritingOptions input={input} close={closePopup} apply={setInput} />}
    {popup === 'history' && <AppDialog open title="版本历史" description="保留最近 10 个不同版本。恢复仅替换正文。"
      cardClassName="od-dialog od-history" onOpenChange={closePopup} preventClose={saving}>
      <RevisionLibrary revisions={revisions} current={draft} disabled={locked} onRestore={restoreRevision} />
    </AppDialog>}
    {popup === 'rewrite' && <RewriteDialog initial={retryInstruction} close={() => { setRetryInstruction(''); closePopup(); }} submit={rewriteDraft} />}
    {popup === 'reference' && <WritingReference type={input.documentType} close={closePopup}
      actions={<button type="button" className="secondary-action" onClick={closePopup}>关闭</button>} />}
    {popup === 'prompt' && <AppDialog open title="起草指令" cardClassName="od-dialog od-prompt" onOpenChange={closePopup}
      actions={<button type="button" className="primary-action" onClick={() => copy(prompt, '起草指令')}>复制指令</button>}>
      <pre tabIndex={0}>{prompt}</pre>
    </AppDialog>}
    {popup === 'model' && <AppDialog open title="配置文本模型" cardClassName="od-dialog" onOpenChange={closePopup}
      description={`请补充 ${missingTextModelFields.join('、')} 后再使用 AI 功能。仍可在本地编辑和导出。`}
      actions={<>
        <button type="button" className="secondary-action" onClick={closePopup}>继续编辑</button>
        <button type="button" className="primary-action" onClick={() => { closePopup(); openTextModelSettings(); }}>前往设置</button>
      </>} />}
    <AppDialog open={leaveOpen} title="保存当前修改？" cardClassName={`od-dialog ${confirmClass}`}
      description={saveStatus + '。保存后可在公文写作中继续使用这些内容。'} preventClose={saving}
      onOpenChange={open => { if (!open) finishLeaving(false); }} actions={<>
        <button type="button" className="secondary-action" disabled={saving} onClick={() => finishLeaving(false)}>继续编辑</button>
        <button type="button" className="od-tool od-danger" disabled={saving} onClick={() => {
          if (persisted.current) receive(persisted.current, true);
          finishLeaving(true);
        }}>放弃修改</button>
        <button type="button" className="primary-action" disabled={saving} onClick={async () => {
          if (await save()) finishLeaving(true);
        }}>保存并继续</button>
      </>} />

    {agentStatus?.enabled && agentStatus.agents.some((agent) => agent.id === 'official-document-agent') && initialPanel !== 'templates' && (
      <AgentFloatingPanel label="公文写作 Agent" className="official-document-agent-panel">
        <div>
          <span className="section-kicker">公文写作 Agent</span>
          <strong><span className="yb-figure" data-tone={agentContinuousStatus === 'completed' ? 'success'
            : agentContinuousStatus === 'paused' || agentContinuousStatus === 'blocked' ? 'warning'
            : agentContinuousStatus === 'running' || agentRun?.shadowEvaluation?.agentAction ? 'accent' : 'neutral'}>
            {agentContinuousStatus !== 'idle'
            ? `连续执行：${agentContinuousStatus === 'running' ? '进行中' : agentContinuousStatus === 'paused' ? '已暂停' : agentContinuousStatus === 'blocked' ? '需要处理' : '已完成'}`
            : agentRun?.shadowEvaluation?.agentAction
            ? `建议：${officialAgentActionLabels[agentRun.shadowEvaluation.agentAction] || agentRun.shadowEvaluation.agentAction}`
            : '检查公文工作区并安排下一步'}</span></strong>
          <p>{agentContinuousStatus !== 'idle' ? agentContinuousMessage : agentRun?.recommendation || 'Agent 可以规划单步，也可以一次确认后连续完成起草、检查和润色。'}</p>
        </div>
        <div className="official-document-agent-actions">
          {agentContinuousStatus === 'running' ? (
            <button type="button" className="secondary-action" onClick={pauseOfficialDocumentContinuousRun}>暂停连续执行</button>
          ) : (
            <button type="button" className="primary-action" onClick={requestOfficialDocumentContinuousRun} disabled={locked}>
              {agentContinuousStatus === 'paused' || agentContinuousStatus === 'blocked' ? '继续执行' : agentContinuousStatus === 'completed' ? '检查未完成项' : '连续执行'}
            </button>
          )}
          <button type="button" className="secondary-action" onClick={() => void planOfficialDocumentNextStep()} disabled={agentPlanning || locked}>
            {agentPlanning ? '规划中...' : agentRun ? '重新规划' : '规划下一步'}
          </button>
          {agentRun?.shadowEvaluation?.agentAction && <button type="button" className="primary-action" onClick={requestOfficialAgentExecution} disabled={locked}>执行建议</button>}
        </div>
      </AgentFloatingPanel>
    )}
    <AppDialog open={agentConfirmOpen} onOpenChange={setAgentConfirmOpen} title="确认执行 Agent 建议" cardClassName="od-dialog"
      description={`即将${officialAgentActionLabels[agentRun?.shadowEvaluation?.agentAction || ''] || '更新当前稿件'}。将调用文本模型，可能产生费用。`}
      actions={<>
        <button type="button" className="secondary-action" onClick={() => setAgentConfirmOpen(false)}>取消</button>
        <button type="button" className="primary-action" onClick={executeOfficialAgentRecommendation}>执行建议</button>
      </>} />
    <AppDialog open={agentContinuousConfirmOpen} onOpenChange={setAgentContinuousConfirmOpen} title="连续处理这份公文？" cardClassName="od-dialog"
      description="将按需起草、检查和润色正文，可能多次调用文本模型并产生费用。可随时暂停，导出前请人工核对。"
      actions={<>
        <button type="button" className="secondary-action" onClick={() => setAgentContinuousConfirmOpen(false)}>取消</button>
        <button type="button" className="primary-action" onClick={confirmOfficialDocumentContinuousRun}>开始执行</button>
      </>} />
  </div>;
}

function isPlainTitle(text: string) {
  return text.length > 0 && text.length <= 80 && !/[：:。！？；]$/.test(text)
    && !/^(?:[-+*>#|`~]|\d+[.)、]|[一二三四五六七八九十]+、)/.test(text);
}

function getOfficialDocumentTitle(draft: string, input: OfficialDocumentPromptInput) {
  const first = draft.trimStart().split(/\r?\n/, 1)[0].trim();
  if (/^#+\s+/.test(first)) return first.replace(/^#+\s+/, '').slice(0, 80);
  if (input.needTitle && isPlainTitle(first)) return first;
  return [input.issuer, input.scenario, input.documentType].filter(Boolean).join(' ').slice(0, 80);
}

function toOfficialDocumentMarkdown(draft: string, needTitle: boolean) {
  if (!needTitle) return draft;
  const lines = draft.replace(/\r\n/g, '\n').split('\n');
  const index = lines.findIndex(line => line.trim());
  if (index < 0 || !isPlainTitle(lines[index].trim()) || /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] || '')) return draft;
  lines[index] = '# ' + lines[index].trim();
  return lines.join('\n');
}

export default OfficialDocumentDraftingPage;
