import { useEffect, useRef, useState } from 'react';
import { useAppDialog, useToast } from '../../../shared/ui';
import type { FeasibilityBackgroundTaskState, FeasibilityReportState } from '../types';
import { isTaskRunning } from './TaskProgressCard';
import FeasibilityMarkdownWorkspace from './FeasibilityMarkdownWorkspace';
import AnalysisTaskFeedback from './AnalysisTaskFeedback';

interface Props {
  projectId: string;
  state: FeasibilityReportState;
  disabled?: boolean;
  onStateChange: (state: FeasibilityReportState) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error || '操作失败'); }

export default function AnalysisPanel({ projectId, state, disabled = false, onStateChange, onDirtyChange, onBusyChange }: Props) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(state.analysisMarkdown);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [operationError, setOperationError] = useState('');
  const [submittedTask, setSubmittedTask] = useState<FeasibilityBackgroundTaskState>();
  const task = submittedTask && state.analysisTask?.task_id !== submittedTask.task_id ? submittedTask : state.analysisTask;
  const running = isTaskRunning(task);
  const canAnalyze = Boolean(state.projectInfo.projectName.trim());
  const hasResult = Boolean(state.analysisMarkdown.trim());
  const hasLaterWork = Boolean(state.outlineData || state.keyParametersMarkdown || Object.keys(state.contentSections).length);
  const busyRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dirty = editing && draft !== state.analysisMarkdown;
  const locked = disabled || running || saving || starting;
  const content = editing ? draft : state.analysisMarkdown;
  useEffect(() => { if (!editing) setDraft(state.analysisMarkdown); }, [editing, state.analysisMarkdown]);
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => { onBusyChange?.(saving || starting); return () => onBusyChange?.(false); }, [saving, starting, onBusyChange]);
  // 后台事件已接管后不再保留启动响应，避免后续新任务被旧响应遮挡。
  useEffect(() => { if (submittedTask && state.analysisTask?.task_id === submittedTask.task_id) setSubmittedTask(undefined); }, [submittedTask, state.analysisTask]);

  const start = async () => {
    if (busyRef.current || locked || !canAnalyze) return;
    busyRef.current = true; setStarting(true); setOperationError('');
    try {
      if ((dirty || hasResult || hasLaterWork) && !await confirm({
        title: '重新分析项目资料',
        description: `${dirty ? '这次未保存的修改将被放弃。' : ''}新分析成功保存后会替换原底稿，并清空已有报告目录、关键参数和正文。`, confirmLabel: '确认重新分析', danger: true,
      })) return;
      const bridge = window.yibiao?.feasibilityReport;
      if (!bridge) throw new Error('可研报告本地服务尚未就绪');
      const nextTask = await bridge.startAnalysis({ projectId });
      setSubmittedTask(nextTask); setEditing(false);
      showToast('项目分析已在后台启动', 'info');
    } catch (error) { const message = `启动分析失败：${errorMessage(error)}`; setOperationError(message); showToast(message, 'error'); }
    finally { busyRef.current = false; setStarting(false); }
  };
  const save = async () => {
    if (busyRef.current || locked) return;
    if (!draft.trim()) { setOperationError('分析底稿不能为空，请填写后保存。'); rootRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus(); return; }
    busyRef.current = true; setSaving(true); setOperationError('');
    try {
      if (hasLaterWork && !await confirm({ title: '保存分析底稿', description: '修改分析底稿后，已有报告目录、关键参数和正文将被清空。', confirmLabel: '保存并清空下游', danger: true })) return;
      const bridge = window.yibiao?.feasibilityReport;
      if (!bridge) throw new Error('可研报告本地服务尚未就绪');
      onStateChange(await bridge.saveAnalysis({ projectId, markdown: draft }));
      setEditing(false); showToast('分析底稿已保存', 'success');
      requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-analysis-edit]')?.focus());
    } catch (error) { const message = `保存分析底稿失败：${errorMessage(error)}`; setOperationError(message); showToast(message, 'error'); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()); }
    finally { busyRef.current = false; setSaving(false); }
  };
  const cancelEdit = async () => {
    if (locked || busyRef.current) return;
    busyRef.current = true;
    try {
      if (dirty && !await confirm({ title: '分析底稿尚未保存', description: '取消后，这次修改会丢失。', confirmLabel: '放弃修改' })) return;
      setEditing(false); setDraft(state.analysisMarkdown); setOperationError('');
      requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-analysis-edit]')?.focus());
    } finally { busyRef.current = false; }
  };
  const inputSummary = state.sourceFiles.length ? `项目基础信息和 ${state.sourceFiles.length} 份资料` : '已保存的项目基础信息';
  const status = saving ? '保存中' : editing ? dirty ? '未保存修改' : '编辑中' : hasResult ? '已保存结果' : '尚未生成';
  return <div className="feasibility-analysis-panel" ref={rootRef}>
    {operationError && <div className="feasibility-operation-error" role="alert">{operationError}</div>}
    {!editing && <AnalysisTaskFeedback task={task} hasResult={hasResult} />}
    <FeasibilityMarkdownWorkspace title="分析底稿" content={content} editing={editing} disabled={locked} status={status}
      statusTone={saving ? 'accent' : editing ? dirty ? 'warning' : 'accent' : hasResult ? 'success' : 'neutral'}
      note={editing && hasLaterWork ? '保存后将清空目录、参数和正文' : inputSummary}
      onChange={value => {
        setDraft(value);
        if (value.trim()) setOperationError(current => current === '分析底稿不能为空，请填写后保存。' ? '' : current);
      }}
      empty={<div className="feasibility-pane-empty">
        <strong>{running ? '正在分析项目资料' : task?.status === 'error' ? '本次分析未完成' : '提取项目事实、信息缺口与风险'}</strong>
        <p>{!canAnalyze ? '请先填写并保存报告项目名称。' : `分析依据为${inputSummary}。`}</p>
      </div>}
      generate={<button type="button" className={hasResult ? 'secondary-action' : 'primary-action'}
        disabled={locked || !canAnalyze} onClick={() => void start()}>
        {starting ? '正在启动…' : running ? '分析中…' : task?.status === 'error' ? '重试分析' : hasResult ? '重新分析' : '开始分析'}
      </button>}
      actions={editing ? <>
        <button type="button" className="secondary-action" disabled={locked} onClick={() => void cancelEdit()}>取消编辑</button>
        <button type="button" className="primary-action" disabled={locked || !dirty} onClick={() => void save()}>{saving ? '保存中…' : '保存底稿'}</button>
      </> : <button data-analysis-edit type="button" className="secondary-action" disabled={locked || !hasResult}
        onClick={() => {
          setDraft(state.analysisMarkdown); setEditing(true); setOperationError('');
          requestAnimationFrame(() => rootRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus());
        }}>编辑底稿</button>}
    />
  </div>;
}
