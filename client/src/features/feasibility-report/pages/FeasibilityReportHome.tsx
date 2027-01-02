import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import ProjectList from '../../../shared/ui/ProjectList';
import { isCurrentWordExportEvent, requireWordExportSuccess, lastWordExportPercent } from '../../../shared/utils/wordExportFeedback';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BidExportTemplateRecord, BidWordExportMode, OutlineItem, WordExportProgressEvent } from '../../../shared/types';
import { AppDialog, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, ToolbarDocumentIcon, useAppDialog } from '../../../shared/ui';
import { CheckIcon, ArrowLeftIcon, ReloadIcon } from '@radix-ui/react-icons';
import ReportActionMenu from '../components/ReportActionMenu';
import { useToast } from '../../../shared/ui/ToastProvider';
import {
  FEASIBILITY_STEPS,
  type FeasibilityProjectList,
  type FeasibilityProjectRecord,
  type FeasibilityReportState,
  type FeasibilityReportStep,
} from '../types';
import ProjectMaterialsPanel from '../components/ProjectMaterialsPanel';
import SourceFilesPanel from '../components/SourceFilesPanel';
import AnalysisPanel from '../components/AnalysisPanel';
import OutlinePanel from '../components/OutlinePanel';
import ParametersPanel from '../components/ParametersPanel';
import ContentPanel from '../components/ContentPanel';
import BidWordExportDialog from '../../export-format/components/BidWordExportDialog';
import { isTaskRunning } from '../components/TaskProgressCard';
import '../feasibilityReport.css';
import './modernFeasibilityReport.css';
import './feasibilityDesign.css';
import './reportWorkspace.css';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';

const emptyProjectList: FeasibilityProjectList = { projects: [] };

interface ExportProgressState {
  open: boolean;
  running: boolean;
  progress: number;
  message: string;
  warnings: string[];
  mermaidCount: number;
  filePath?: string;
  error?: string;
}

const initialExportProgress: ExportProgressState = {
  open: false,
  running: false,
  progress: 0,
  message: '',
  warnings: [],
  mermaidCount: 0,
};

function collectLeafItems(items: OutlineItem[]): OutlineItem[] {
  return items.flatMap((item) => item.children?.length ? collectLeafItems(item.children) : [item]);
}

function countMermaidDiagrams(items: OutlineItem[]) {
  return collectLeafItems(items).reduce((total, item) => total + (String(item.content || '').match(/```mermaid[\s\S]*?```/gi) || []).length, 0);
}

function requirement(step: FeasibilityReportStep, state: FeasibilityReportState) {
  if (step === 'outline' && !state.analysisMarkdown.trim()) return '请先完成资料分析';
  if (step === 'parameters' && !state.outlineData?.outline.length) return '请先生成并保存报告目录';
  if (step === 'content' && !state.outlineData?.outline.length) return '请先保存报告目录';
  if (step === 'content' && !state.keyParametersMarkdown.trim()) return '请先确认并保存关键参数';
  return '';
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || '未知错误');
}

function getFeasibilityBridge() {
  const bridge = window.yibiao?.feasibilityReport;
  if (!bridge) throw new Error('可研报告本地服务尚未就绪，请重启客户端后重试');
  return bridge;
}

function getStepLabel(step?: FeasibilityReportStep) {
  return FEASIBILITY_STEPS.find((item) => item.id === step)?.label || FEASIBILITY_STEPS[0].label;
}

function FeasibilityWorkbench({ project, onBack }: { project: FeasibilityProjectRecord; onBack: () => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [reportState, setReportState] = useState<FeasibilityReportState | null>(null);
  const [activeStep, setActiveStep] = useState<FeasibilityReportStep>('materials');
  const [loading, setLoading] = useState(true);
  const [savingStep, setSavingStep] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgressState>(initialExportProgress);
  const [exportChoiceOpen, setExportChoiceOpen] = useState(false);
  const [includePreparationNotes, setIncludePreparationNotes] = useState(true);
  const [includeAppendixTables, setIncludeAppendixTables] = useState(true);
  const [materialsDirty, setMaterialsDirty] = useState(false);
  const [materialsSaving, setMaterialsSaving] = useState(false);
  const [analysisDirty, setAnalysisDirty] = useState(false);
  const [outlineDirty, setOutlineDirty] = useState(false);
  const [parametersDirty, setParametersDirty] = useState(false);
  const [contentDirty, setContentDirty] = useState(false);
  const exportRequestRef = useRef(false);
  const [panelBusy, setPanelBusy] = useState(false);
  const unsavedChanges = materialsDirty || analysisDirty || outlineDirty || parametersDirty || contentDirty;
  const pendingPanelOperation = materialsSaving || panelBusy || exportProgress.running;
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [actionError, setActionError] = useState('');
  const [resetting, setResetting] = useState(false);
  const stepRequestRef = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { titleRef.current?.focus(); }, []);

  const confirmUnsavedChanges = useCallback(() => confirm({
    title: contentDirty ? '本节正文尚未保存' : parametersDirty ? '关键参数尚未保存' : outlineDirty ? '目录修改尚未保存' : analysisDirty ? '分析底稿尚未保存' : '项目资料尚未保存',
    description: contentDirty ? '继续后，本节正文的未保存修改会丢失。' : parametersDirty ? '继续后，这次关键参数的修改会丢失。' : outlineDirty ? '继续后，目录草稿、调整要求或未保存配置会丢失。' : analysisDirty ? '继续后，这次分析底稿的修改会丢失。' : '继续后，这次填写的项目资料修改会丢失。',
    confirmLabel: '放弃修改并继续', cancelLabel: '继续编辑', danger: true,
  }), [confirm, analysisDirty, outlineDirty, parametersDirty, contentDirty]);

  useEffect(() => {
    if (!unsavedChanges && !pendingPanelOperation && !savingStep && !resetting) return undefined;
    return registerNavigationBlocker(destination => {
      if (pendingPanelOperation || savingStep || resetting) { showToast('工作区操作尚未完成，请稍候再离开', 'info'); return Promise.resolve(false); }
      return destination === 'feasibility-report' ? Promise.resolve(true) : confirmUnsavedChanges();
    });
  }, [unsavedChanges, pendingPanelOperation, savingStep, resetting, confirmUnsavedChanges, showToast]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    setLoading(true); setLoadError('');
    void (async () => {
      try {
        const bridge = getFeasibilityBridge();
        const state = await bridge.loadState({ projectId: project.id });
        if (disposed) return;
        setReportState(state); setActiveStep(state.step);
        let version = 0;
        unsubscribe = bridge.onTaskEvent(event => {
          if (!disposed && event.feasibilityReport.projectId === project.id && (!event.task.project_id || event.task.project_id === project.id)) { version++; setReportState(event.feasibilityReport); }
        });
        const beforeReplay = version;
        try {
          const result = await bridge.getActiveTasks({ projectId: project.id });
          if (!disposed && beforeReplay === version) setReportState(result.state);
        } catch (error) { if (!disposed) setActionError(`恢复后台任务状态失败：${getErrorMessage(error)}`); }
      } catch (error) {
        if (!disposed) { setLoadError(getErrorMessage(error)); showToast(`读取项目失败：${getErrorMessage(error)}`, 'error'); }
      } finally { if (!disposed) setLoading(false); }
    })();
    return () => { disposed = true; unsubscribe?.(); };
  }, [project.id, showToast, loadRevision]);

  const changeStep = async (step: FeasibilityReportStep) => {
    if (step === activeStep || workflowBusy || stepRequestRef.current) return;
    const reason = reportState && requirement(step, reportState);
    if (reason) { showToast(reason, 'info'); return; }
    if (unsavedChanges && !await confirmUnsavedChanges()) return;
    const previousStep = activeStep;
    stepRequestRef.current = true; setActionError('');
    setSavingStep(true);
    try {
      const state = await getFeasibilityBridge().updateStep({ projectId: project.id, step });
      setReportState(state); setActiveStep(state.step);
    } catch (error) {
      setActiveStep(previousStep);
      setActionError(getErrorMessage(error));
      showToast(`保存当前步骤失败：${getErrorMessage(error)}`, 'error');
    } finally {
      stepRequestRef.current = false; setSavingStep(false);
    }
  };

  const activeDefinition = FEASIBILITY_STEPS.find((step) => step.id === activeStep) || FEASIBILITY_STEPS[0];
  const activeIndex = FEASIBILITY_STEPS.findIndex((step) => step.id === activeStep);
  const previousDefinition = FEASIBILITY_STEPS[activeIndex - 1];
  const nextDefinition = FEASIBILITY_STEPS[activeIndex + 1];
  const workflowBusy = loading || Boolean(loadError) || savingStep || pendingPanelOperation || resetting || !reportState;
  const backgroundTaskRunning = Boolean(reportState && [reportState.analysisTask, reportState.outlineTask, reportState.outlineAdjustmentTask, reportState.parametersTask, reportState.contentTask, reportState.humanWritingTask].some(isTaskRunning));
  const contentLeaves = useMemo(() => collectLeafItems(reportState?.outlineData?.outline || []), [reportState?.outlineData]);
  const completedContentCount = useMemo(() => contentLeaves.filter((item) => String(item.content || '').trim()).length, [contentLeaves]);
  const nextBlock = reportState && nextDefinition ? requirement(nextDefinition.id, reportState) : '';
  const stepDone = {
    materials: Boolean(reportState?.projectInfo.projectName.trim() && reportState.projectInfo.constructionContent.trim()),
    sources: Boolean(reportState?.sourceFiles.length),
    analysis: Boolean(reportState?.analysisMarkdown.trim()),
    outline: Boolean(reportState?.outlineData?.outline.length),
    parameters: Boolean(reportState?.keyParametersMarkdown.trim()),
    content: Boolean(completedContentCount && completedContentCount === contentLeaves.length),
  };
  const status = loadError ? '工作区读取失败' : loading ? '正在读取工作区' : resetting ? '正在重置报告'
    : materialsSaving ? '正在保存项目资料' : panelBusy ? '正在处理，请稍候' : savingStep ? '正在切换步骤'
    : unsavedChanges ? '有未保存的修改，切换前请先保存' : backgroundTaskRunning ? '任务正在后台运行'
    : nextBlock || (activeStep === 'sources' ? (reportState?.sourceFiles.length ? `已导入 ${reportState.sourceFiles.length} 份资料` : '无附件时可直接使用项目资料分析')
      : activeStep === 'content' ? (completedContentCount ? `导出前请核对图表和关键参数` : '保存至少一节正文后即可导出')
      : activeDefinition.description);
  const resetReport = async () => {
    if (workflowBusy) return;
    if (backgroundTaskRunning) {
      showToast('当前有后台生成任务正在运行，请等待任务完成或暂停正文生成后再重置', 'info');
      return;
    }
    const confirmed = await confirm({
      title: '重置可行性研究报告',
      description: '这会清空当前项目的基础资料、导入文件、分析底稿、报告目录、关键参数、正文和生成进度。项目本身仍会保留，此操作无法撤销。',
      confirmLabel: '确认重置',
      danger: true,
    });
    if (!confirmed) return;
    setResetting(true); setActionError('');
    try {
      const result = await getFeasibilityBridge().clear({ projectId: project.id });
      setReportState(result.state);
      setActiveStep('materials');
      showToast(result.message || '可研报告已重置', 'success');
    } catch (error) { setActionError(getErrorMessage(error)); showToast(`重置可研报告失败：${getErrorMessage(error)}`, 'error'); }
    finally { setResetting(false); }
  };

  const exportWord = async (mode: Exclude<BidWordExportMode, 'original-template'> = 'word-optimization', template?: BidExportTemplateRecord) => {
    if (exportRequestRef.current || pendingPanelOperation || backgroundTaskRunning) return;
    if (contentDirty) { showToast('请先保存或撤销正文修改后再导出', 'info'); return; }
    if (!reportState?.outlineData?.outline.length || !completedContentCount) {
      showToast('当前没有可导出的正文', 'info');
      return;
    }
    if (completedContentCount < contentLeaves.length && !await confirm({
      title: '导出未完成报告',
      description: `当前仍有 ${contentLeaves.length - completedContentCount} 个小节没有正文，Word 中将仅包含已完成内容。`,
      confirmLabel: '继续导出',
    })) return;

    exportRequestRef.current = true;
    const requestId = `feasibility-export-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const mermaidCount = countMermaidDiagrams(reportState.outlineData.outline);
    let unsubscribe: (() => void) | undefined;
    try {
      setExportProgress({
        open: true,
        running: true,
        progress: 0,
        message: mermaidCount
          ? `检测到 ${mermaidCount} 张 Mermaid 图，导出时会转换为 Word 图片，可能需要稍等。`
          : '正在准备导出可行性研究报告 Word。',
        warnings: [],
        mermaidCount,
      });
      unsubscribe = window.yibiao?.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId) || event.phase !== 'running') return;
        setExportProgress((current) => ({
          ...current,
          open: true,
          running: true,
          progress: event.progress,
          message: event.message,
          warnings: event.warnings || current.warnings,
        }));
      });
      const result = await window.yibiao?.export.exportWord({
        requestId,
        documentScope: 'bid',
        exportMode: mode,
        exportFormat: template?.config,
        templateId: template?.templateId,
        documentProfile: 'feasibility-report',
        document_title: '可行性研究报告',
        project_name: reportState.projectInfo.projectName || reportState.projectName,
        construction_unit: reportState.projectInfo.constructionUnit,
        feasibility_options: {
          project_id: reportState.projectId,
          includePreparationNotes,
          includeAppendixTables,
          project_info: reportState.projectInfo,
        },
        outline: reportState.outlineData.outline,
      });
      if (!result) throw new Error('Word 导出服务尚未就绪，请重启客户端后重试');
      if (result.canceled) {
        setExportProgress(initialExportProgress);
        showToast('已取消导出', 'info');
        return;
      }
      requireWordExportSuccess(result);
      setExportProgress((current) => ({
        ...current,
        open: true,
        running: false,
        progress: 100,
        message: result.message || '可行性研究报告 Word 已导出，请打开文档核对图片、表格和版式。',
        warnings: result.warnings || current.warnings,
        filePath: result.path || result.filePath,
      }));
      showToast(result.message || '可行性研究报告 Word 已导出', result.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = getErrorMessage(error);
      setExportProgress((current) => ({ ...current, open: true, running: false, progress: lastWordExportPercent(current.progress), message, error: message }));
      showToast(`导出失败：${message}`, 'error');
    } finally {
      unsubscribe?.(); exportRequestRef.current = false;
    }
  };

  const modern = getStoredUiAppearance() === 'modern';
  const goBack = async () => {
    if (unsavedChanges && !await confirmUnsavedChanges()) return;
    onBack();
  };
  const name = reportState?.projectInfo.projectName || reportState?.projectName || project.name;
  return (
    <div className={`fr-workspace ${modern ? 'modern-feasibility-workbench' : 'feasibility-workbench'}`}>
      <header className="fr-context">
        <button className="secondary-action fr-back" type="button" aria-label="返回项目列表" title="返回项目列表"
          disabled={savingStep || pendingPanelOperation || resetting} onClick={() => void goBack()}>
          <ArrowLeftIcon aria-hidden /><span>项目列表</span>
        </button>
        <h1 ref={titleRef} title={name} tabIndex={-1}>{name}</h1>
        <ReportActionMenu label="项目操作" disabled={workflowBusy} actions={[
          { label: '查看项目资料', disabled: activeStep === 'materials', onSelect: () => void changeStep('materials') },
          { label: '重置报告', danger: true, disabled: backgroundTaskRunning, onSelect: () => void resetReport() },
        ]}/>
      </header>
      <nav aria-label="可研报告步骤" className="fr-steps">
        {FEASIBILITY_STEPS.map((step, index) => {
          const current = step.id === activeStep;
          const reason = reportState && requirement(step.id, reportState);
          const done = !current && stepDone[step.id];
          return <button key={step.id} type="button" title={reason || step.description}
            aria-label={step.label + (reason ? '，' + reason : done ? '，已完成' : '')}
            aria-current={current ? 'step' : undefined} className={done ? 'is-done' : undefined}
            aria-disabled={Boolean(reason)} disabled={workflowBusy} onClick={() => void changeStep(step.id)}>
            <span className="yb-step-number" data-state={current ? 'current' : done ? 'done' : undefined} aria-hidden>
              {done ? <CheckIcon /> : index + 1}
            </span>{step.label}
          </button>;
        })}
      </nav>
      <main className={modern ? 'modern-feasibility-stage' : 'feasibility-step-page'}>
        <div className="feasibility-step-content">
          {actionError && <div className="feasibility-operation-error" role="alert"><strong>操作未完成</strong><span>{actionError}</span></div>}
          {loadError ? <div className="feasibility-workspace-load-error" role="alert"><strong>项目工作区读取失败</strong><p>{loadError}</p><button type="button" className="secondary-action" onClick={() => setLoadRevision(value => value + 1)}>重新读取工作区</button></div> : loading ? <div role="status">正在读取项目工作区…</div> : reportState && activeStep === 'materials' ? (
            <ProjectMaterialsPanel projectId={project.id} state={reportState} disabled={savingStep || resetting || backgroundTaskRunning} onStateChange={setReportState} onDirtyChange={setMaterialsDirty} onSavingChange={setMaterialsSaving} />
          ) : reportState && activeStep === 'sources' ? (
            <SourceFilesPanel projectId={project.id} state={reportState} disabled={savingStep || resetting || backgroundTaskRunning} onBusyChange={setPanelBusy} onStateChange={setReportState} />
          ) : reportState && activeStep === 'analysis' ? (
            <AnalysisPanel projectId={project.id} state={reportState} disabled={savingStep || resetting || backgroundTaskRunning} onDirtyChange={setAnalysisDirty} onBusyChange={setPanelBusy} onStateChange={setReportState} />
          ) : reportState && activeStep === 'outline' ? (
            <OutlinePanel projectId={project.id} state={reportState} disabled={savingStep || resetting || backgroundTaskRunning} onDirtyChange={setOutlineDirty} onBusyChange={setPanelBusy} onStateChange={setReportState} />
          ) : reportState && activeStep === 'parameters' ? (
            <ParametersPanel projectId={project.id} state={reportState} disabled={savingStep || resetting || backgroundTaskRunning} onDirtyChange={setParametersDirty} onBusyChange={setPanelBusy} onStateChange={setReportState} />
          ) : reportState && activeStep === 'content' ? (
            <ContentPanel projectId={project.id} state={reportState} disabled={savingStep || resetting || exportProgress.running || Boolean(reportState && [reportState.analysisTask, reportState.outlineTask, reportState.outlineAdjustmentTask, reportState.parametersTask].some(isTaskRunning))} onDirtyChange={setContentDirty} onBusyChange={setPanelBusy} onStateChange={setReportState} />
          ) : (
            <section className="feasibility-step-loading">
              <strong>正在读取{activeDefinition.label}</strong>
              <p>正在从本地项目工作区恢复可研报告编制状态。</p>
            </section>
          )}
        </div>
        <footer className="fr-footer" aria-label="可研报告步骤操作">
          <span role="status" className={loadError ? 'is-error' : unsavedChanges ? 'is-dirty' : backgroundTaskRunning ? 'is-running' : undefined}>{status}</span>
          {previousDefinition && <button type="button" className="secondary-action" disabled={workflowBusy}
            title={`返回${previousDefinition.label}`} onClick={() => void changeStep(previousDefinition.id)}>
            <ToolbarArrowLeftIcon />上一步
          </button>}
          {nextDefinition ? <button type="button" className="primary-action" disabled={workflowBusy || Boolean(nextBlock)}
            title={nextBlock || `进入${nextDefinition.label}`} onClick={() => void changeStep(nextDefinition.id)}>
            下一步<span> · {nextDefinition.label}</span><ToolbarArrowRightIcon />
          </button> : <button type="button" className="primary-action"
            disabled={workflowBusy || unsavedChanges || backgroundTaskRunning || !completedContentCount}
            title={contentDirty ? '请先保存本节' : !completedContentCount ? '尚无正文可导出' : status}
            onClick={() => setExportChoiceOpen(true)}>
            <ToolbarDocumentIcon />{exportProgress.running ? '正在导出…' : '导出 Word'}
          </button>}
        </footer>
      </main>
      <BidWordExportDialog
        open={exportChoiceOpen}
        onOpenChange={setExportChoiceOpen}
        disabled={exportProgress.running}
        onConfirm={exportWord}
        title="导出可行性研究报告"
        kicker="可研报告 Word 导出"
        description="选择正文排版和附加页。Visio 图会嵌入可编辑对象，请在支持的桌面版 Word 中打开。"
        extraOptions={<div className="bid-export-choice-list" aria-label="可研报告附加内容">
          <label className="bid-export-choice"><input type="checkbox" checked={includePreparationNotes} onChange={(event) => setIncludePreparationNotes(event.target.checked)} /><span><strong>编制信息页</strong><small>列出项目名称、建设单位及待填写的编制人员信息。</small></span></label>
          <label className="bid-export-choice"><input type="checkbox" checked={includeAppendixTables} onChange={(event) => setIncludeAppendixTables(event.target.checked)} /><span><strong>项目基本情况附表</strong><small>汇总当前项目资料中的规模、周期、投资和资金来源。</small></span></label>
        </div>}
      />
      <Dialog.Root
        open={exportProgress.open}
        onOpenChange={(open) => {
          if (!open && !exportProgress.running) setExportProgress(initialExportProgress);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="export-progress-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">Word 导出</span>
              <Dialog.Title>{exportProgress.running ? '正在导出 Word' : exportProgress.error ? '导出失败' : '导出完成'}</Dialog.Title>
              <Dialog.Description>
                {exportProgress.error ? '导出未完成，请根据下方提示处理后重试。' : !exportProgress.running ? '已生成 Word 文件，可查看保存位置。' : exportProgress.mermaidCount > 0
                  ? `本次包含 ${exportProgress.mermaidCount} 张 Mermaid 图，导出时会在本地转换成 Word 图片，无需联网，图较多时可能需要稍等。`
                  : '正在将可研正文、表格和图片写入 Word 文档。'}
              </Dialog.Description>
            </div>
            <div className="export-progress-body">
              <BusinessTaskProgress label="Word 导出" percent={exportProgress.progress} status={exportProgress.error ? 'exception' : exportProgress.running ? 'active' : 'success'} />
              <p>{exportProgress.message || '正在处理导出任务，请稍候。'}</p>
              {!exportProgress.running && exportProgress.filePath ? (
                <div className="export-file-path">
                  <span>生成路径</span>
                  <button
                    type="button"
                    title="点击打开文件所在文件夹"
                    onClick={async () => {
                      try {
                        await window.yibiao?.export.showExportFile(exportProgress.filePath!);
                      } catch (error) {
                        showToast(`打开生成路径失败：${getErrorMessage(error)}`, 'error');
                      }
                    }}
                  >
                    {exportProgress.filePath}
                  </button>
                </div>
              ) : null}
              {exportProgress.warnings.length ? (
                <div className="export-warning-list">
                  <strong>需要核对</strong>
                  {exportProgress.warnings.map((warning, index) => <small key={`${index}-${warning}`}>{warning}</small>)}
                </div>
              ) : null}
            </div>
            {!exportProgress.running ? (
              <div className="content-regenerate-actions">
                <Dialog.Close className="primary-action" type="button">知道了</Dialog.Close>
              </div>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function FeasibilityReportHome() {
  const { showToast } = useToast();
  const [projectList, setProjectList] = useState<FeasibilityProjectList>(emptyProjectList);
  const [activeProject, setActiveProject] = useState<FeasibilityProjectRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [renameTarget, setRenameTarget] = useState<FeasibilityProjectRecord | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [pendingDeleteProject, setPendingDeleteProject] = useState<FeasibilityProjectRecord | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const scrollPosition = useRef(0);
  const returnProjectId = useRef('');
  const loadSequence = useRef(0);
  const dialogReturnFocusRef = useRef<HTMLElement | null>(null);
  const restoreDialogFocus = (event: Event) => {
    if (dialogReturnFocusRef.current?.isConnected) { event.preventDefault(); dialogReturnFocusRef.current.focus(); }
    else if (!activeProject) { const search = rootRef.current?.querySelector<HTMLInputElement>('input'); if (search) { event.preventDefault(); search.focus(); } }
  };
  const rememberActionFocus = (project: FeasibilityProjectRecord) => {
    dialogReturnFocusRef.current = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-menu-id]') || []).find(button => button.dataset.projectMenuId === project.id) || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  };

  const loadProjects = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true); setLoadError('');
    try { const list = await getFeasibilityBridge().listProjects(); if (sequence === loadSequence.current) setProjectList(list); }
    catch (error) { if (sequence === loadSequence.current) { setLoadError(getErrorMessage(error)); showToast(`读取可研项目失败：${getErrorMessage(error)}`, 'error'); } }
    finally { if (sequence === loadSequence.current) setLoading(false); }
  }, [showToast]);
  useEffect(() => { void loadProjects(); }, [loadProjects]);
  useLayoutEffect(() => {
    if (activeProject || loading || busy || !returnProjectId.current || !rootRef.current) return;
    const source = Array.from(rootRef.current.querySelectorAll<HTMLButtonElement>('[data-project-id]')).find(button => button.dataset.projectId === returnProjectId.current);
    if (source) source.focus({ preventScroll: true });
    else rootRef.current.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    returnProjectId.current = '';
  }, [activeProject, loading, busy, projectList]);

  const beginOperation = () => { if (busyRef.current) return false; busyRef.current = true; setBusy(true); setDialogError(''); setActionError(''); return true; };
  const finishOperation = () => { busyRef.current = false; setBusy(false); };
  const openCreate = () => { dialogReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setDialogError(''); setCreateDialogOpen(true); };
  const openRename = (project: FeasibilityProjectRecord) => { rememberActionFocus(project); setDialogError(''); setRenameTarget(project); setRenameValue(project.name); };
  const openDelete = (project: FeasibilityProjectRecord) => { rememberActionFocus(project); setDialogError(''); setPendingDeleteProject(project); };

  const createProject = async (name: string, enter: boolean) => {
    if (!beginOperation()) return;
    try {
      const result = await getFeasibilityBridge().createProject({ projectName: name });
      setProjectList(result.projects); setProjectName(''); setCreateDialogOpen(false);
      scrollPosition.current = 0;
      returnProjectId.current = result.project.id;
      if (enter) setActiveProject(result.project);
      showToast('可研项目已创建', 'success');
    } catch (error) { setDialogError(getErrorMessage(error)); showToast(`创建项目失败：${getErrorMessage(error)}`, 'error'); }
    finally { finishOperation(); }
  };
  const enterProject = async (project: FeasibilityProjectRecord) => {
    if (!beginOperation()) return;
    returnProjectId.current = project.id;
    try { await getFeasibilityBridge().switchProject({ projectId: project.id }); setActiveProject(project); }
    catch (error) { setActionError(getErrorMessage(error)); showToast(`进入项目失败：${getErrorMessage(error)}`, 'error'); }
    finally { finishOperation(); }
  };
  const renameProject = async () => {
    if (!renameTarget || busyRef.current) return;
    if (!renameValue.trim()) { setDialogError('项目名称不能为空'); nameRef.current?.focus(); return; }
    if (!beginOperation()) return;
    try {
      setProjectList(await getFeasibilityBridge().renameProject({ projectId: renameTarget.id, name: renameValue.trim() }));
      setRenameTarget(null); showToast('项目名称已更新', 'success');
    } catch (error) { setDialogError(getErrorMessage(error)); showToast(`重命名失败：${getErrorMessage(error)}`, 'error'); }
    finally { finishOperation(); }
  };
  const deleteProject = async () => {
    if (!pendingDeleteProject || !beginOperation()) return;
    try {
      setProjectList(await getFeasibilityBridge().deleteProject({ projectId: pendingDeleteProject.id }));
      setPendingDeleteProject(null); showToast('可研项目已删除', 'success');
    } catch (error) { setDialogError(getErrorMessage(error)); showToast(`删除项目失败：${getErrorMessage(error)}`, 'error'); }
    finally { finishOperation(); }
  };
  const dialogNotice = dialogError ? <div className="feasibility-operation-error" role="alert">{dialogError}</div> : null;
  return <>
    <div ref={rootRef} style={activeProject ? { display: 'none' } : undefined} className="modern-feasibility-projects">
      <ProjectList title="可研报告" moduleId="presales" description="整理项目资料，编制报告目录、正文和投资测算。"
        headerClass="feasibility-projects-heading" bodyClass="feasibility-project-table-scroll" nameClass="feasibility-project-title"
        visible={!activeProject} scrollPosition={scrollPosition} progressLabel="编写进度" placeholder="搜索可研项目名称"
        busy={busy} loading={loading} emptyTitle={loadError ? '项目列表未能读取' : '还没有可研项目'}
        onCreate={openCreate} actions={<button type="button" className="secondary-action" disabled={busy || loading}
          onClick={() => void loadProjects()}><ReloadIcon aria-hidden />刷新</button>}
        notice={<>
          {loadError && <div className="feasibility-operation-error" role="alert"><strong>项目列表读取失败</strong><span>{loadError}</span><button type="button" className="secondary-action" onClick={() => void loadProjects()}>重新读取项目</button></div>}
          {actionError && <div className="feasibility-operation-error" role="alert"><strong>操作未完成</strong><span>{actionError}</span></div>}
        </>}
        entries={projectList.projects.map(project => ({
          id: project.id, name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
          active: project.isActive || project.id === projectList.activeProjectId, stage: getStepLabel(project.step),
          progress: { value: project.contentCompleted || 0, total: project.contentTotal || 0, unit: '节' },
          open: () => void enterProject(project),
          actions: [
            { key: 'rename', label: '重命名', onClick: () => openRename(project) },
            { key: 'delete', label: '删除项目', danger: true, onClick: () => openDelete(project) },
          ],
        }))} />
      {createDialogOpen && <ProjectCreateDialog title="新建可研项目" formId="feasibility-create-form"
        description="项目名称将用作报告标题，后续可在项目资料中修改。" placeholder="例如，滨江科创园建设项目"
        name={projectName} onNameChange={setProjectName} busy={busy} error={dialogError}
        onCreate={createProject} onCloseAutoFocus={restoreDialogFocus}
        onCancel={() => { setCreateDialogOpen(false); setProjectName(''); }} />}
      <AppDialog onCloseAutoFocus={restoreDialogFocus} open={Boolean(renameTarget)} onOpenChange={open => { if (!open && !busy) setRenameTarget(null); }} preventClose={busy} title="重命名可研项目" cardClassName="fr-name-dialog" description="项目列表和报告标题将同时更新，已生成的正文保持原样。" actions={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setRenameTarget(null)}>取消</button><button type="submit" form="feasibility-rename-form" className="primary-action" disabled={busy}>{busy ? '正在保存…' : '保存名称'}</button></>}>
        <form id="feasibility-rename-form" onSubmit={event => { event.preventDefault(); void renameProject(); }}>{dialogNotice}<label className="feasibility-create-field"><span>项目名称</span><input ref={nameRef} value={renameValue} disabled={busy} aria-required="true" onChange={event => { setRenameValue(event.target.value); if (dialogError === '项目名称不能为空') setDialogError(''); }} autoFocus /></label></form>
      </AppDialog>
      <AppDialog onCloseAutoFocus={restoreDialogFocus} open={Boolean(pendingDeleteProject)} onOpenChange={open => { if (!open && !busy) setPendingDeleteProject(null); }} preventClose={busy} title="确认删除可研项目" description={`将永久删除“${pendingDeleteProject?.name || ''}”及其本地资料、目录和正文，删除后无法恢复。`} actions={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setPendingDeleteProject(null)}>取消</button><button type="button" className="danger-action" disabled={busy} onClick={() => void deleteProject()}>{busy ? '正在删除…' : '确认删除'}</button></>}>{dialogNotice}</AppDialog>
    </div>
    {activeProject && <FeasibilityWorkbench project={activeProject} onBack={() => { setActiveProject(null); void loadProjects(); }} />}
  </>;
}

export default FeasibilityReportHome;
