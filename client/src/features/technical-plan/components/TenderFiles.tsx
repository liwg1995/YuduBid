import { bidDocumentComponents } from '../../../shared/ui/bidDocumentComponents';
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { FileTextIcon, PlusIcon, UploadIcon } from '@radix-ui/react-icons';
import { AppDialog, isLibreOfficeRequiredMessage, MarkdownPreview, useAppDialog, useDocumentParseNotice, useToast } from '../../../shared/ui';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';
import type {
  TechnicalPlanProjectPayload,
  TechnicalPlanState,
  TenderDocument,
  TenderDraft,
  TenderEdit,
} from '../../../shared/types/contracts/technicalPlan';
import './tenderFiles.css';
import { reviewScope } from '../../../shared/utils/tenderReviewScope.mjs';
import type { TenderConsistencyCheck, TenderRemovalImpact as RemovalImpact, TenderReviewScope } from '../../../shared/types/contracts/tenderRequirements';
import TenderRequirementReview, { TenderConsistencyDialog } from './TenderRequirementReview';
import TenderRemovalImpact, { scopeLabels } from './TenderRemovalImpact';

export const tenderImportHint = '可直接拖入或选择多份招标文件、技术附件和 Excel 清单。';

export function writingStatus(file: TechnicalPlanState['tenderFile']) {
  const basis = file?.writing
    ? `当前写作依据为${file.writing.title}的 ${file.writing.count} 条已确认要求。${file.writing.pending ? '新增附件尚未用于写作，请核对要求。' : ''}`
    : '当前仅使用主文件。核对要求后可启用多文件写作。';
  return `共 ${file?.fileCount ?? 1} 份文件。${basis}`;
}

const parsingStatus = '正在选择和解析文件…';

interface Props extends TechnicalPlanProjectPayload {
  tenderFile: TechnicalPlanState['tenderFile'];
  disabled: boolean;
  onApplied: (state: TechnicalPlanState, markdown: string) => void;
}

function useTenderDrop(disabled: boolean, add: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  return {
    'data-tender-drag': dragging && !disabled ? 'active' : undefined,
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      setDragging(!disabled);
    },
    onDragLeave(event: DragEvent) {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
    },
    onDrop(event: DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      setDragging(false);
      if (!disabled) add(Array.from(event.dataTransfer.files));
    },
  };
}

export default function useTenderFiles({ workflowKind, projectId, tenderFile, disabled, onApplied }: Props) {
  const [open, setOpen] = useState<'review' | { files?: File[] }>();
  const dropZone = useTenderDrop(disabled || !!open, (files) => setOpen({ files }));
  useEffect(() => setOpen(undefined), [workflowKind, projectId]);
  const { showToast, dismissToast } = useToast();
  const savedNotice = useRef<number | null>(null);
  // 离开当前项目或再开弹窗时，移除上次保存提示，避免叠在下一组按钮上。
  useEffect(() => {
    if (open) return;
    return () => {
      if (savedNotice.current !== null) dismissToast(savedNotice.current);
      savedNotice.current = null;
    };
  }, [open, workflowKind, projectId, dismissToast]);
  const count = tenderFile?.fileCount ?? 1;
  const actions = (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        className={count > 1 ? 'secondary-action' : 'primary-action is-primary'}
        onClick={() => setOpen({})}
      >
        {tenderFile ? '添加或管理文件' : '选择文件（可多选）'}
      </button>
      {count > 1 && (
        <button
          type="button"
          className="primary-action is-primary tender-review-trigger"
          disabled={disabled}
          onClick={() => setOpen('review')}
        >
          核对要求
        </button>
      )}
      {open === 'review' && (
        <TenderRequirementReview
          key={projectId}
          projectId={projectId}
          workflowKind={workflowKind}
          applied={(state, text) => {
            onApplied(state, text);
            savedNotice.current = showToast(state.globalFacts.length ? '已切换写作依据，保留事实大纲。请重新解析要求并复核正文。' : '已切换写作依据。请重新解析要求并生成事实大纲。', 'success');
          }}
          close={() => setOpen(undefined)}
        />
      )}
      {open && open !== 'review' && (
        <TenderManager
          initialFiles={open.files}
          key={workflowKind + ':' + projectId}
          project={{ workflowKind, projectId }}
          onApplied={(state, text, message) => {
            onApplied(state, text);
            savedNotice.current = showToast(message, 'success', { duration: 3000 });
          }}
          close={() => setOpen(undefined)}
        />
      )}
    </>
  );
  return { actions, dropZone };
}

function TenderManager({
  project,
  initialFiles,
  onApplied,
  close,
}: {
  project: TechnicalPlanProjectPayload;
  initialFiles?: File[];
  onApplied: (state: TechnicalPlanState, markdown: string, message: string) => void;
  close: () => void;
}) {
  const api = window.yibiao!.technicalPlan.manageTenderFiles;
  const { confirm } = useAppDialog();
  const { showDocumentParseNotice } = useDocumentParseNotice();
  const [draft, setDraft] = useState<TenderDraft>();
  const [selected, setSelected] = useState('');
  const [changes, setChanges] = useState<Record<string, Partial<Pick<TenderDocument, 'category' | 'scope'>>>>({});
  const [status, setStatus] = useState('正在读取文件清单…');
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const [impact, setImpact] = useState<RemovalImpact>();
  const [checked, setChecked] = useState<number[]>([]);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [completedBatches, setCompletedBatches] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [checks, setChecks] = useState<TenderConsistencyCheck[]>([]);
  const { workflowKind, projectId } = project;
  const session = useRef('');
  const busy = !!status;
  const lockClose = busy && status !== parsingStatus;
  const files = draft?.files || [];
  const original = draft?.original || [];
  const active = files.find((row) => row.id === selected) || files[0];
  const attrs = (row: TenderDocument) => ({ category: row.category, scope: row.scope, ...changes[row.id] });
  const modified = files.filter((row, i) => {
    const initial = original.find((old) => old.id === row.id);
    return (
      !initial ||
      row.version !== initial.version ||
      initial.category !== attrs(row).category ||
      initial.scope !== attrs(row).scope.trim() ||
      (i === 0 && draft?.primaryChanged)
    );
  });
  const dirty = !!modified.length || !!draft?.removed.length;
  const firstSingle = !original.length && files.length === 1 && !draft?.hasReview;
  const replacing = !!original.length && draft?.primaryChanged;
  const clearing = !!original.length && !files.length;
  const removingPrimary = !!original.length && !files.some(row => row.id === original[0].id);
  const basisCount = draft?.basisFileCount ?? (draft?.usingBasis ? original.length : 0);
  const resetBasis = original.slice(0, basisCount).some((row, i) =>
    !files[i] || row.id !== files[i].id || row.version !== files[i].version ||
    row.category !== attrs(files[i]).category || row.scope !== attrs(files[i]).scope.trim());
  const inspectRemoval = !replacing && original.slice(1, basisCount).some(old => !files.some(file => file.id === old.id));
  const hasPending = basisCount > 0 && !resetBasis && files.length > basisCount;
  const removed = draft?.removed.length || 0;
  const replaced = modified.filter(row => original.some(old => old.id === row.id && old.version !== row.version)).length;
  const needsConfirm = !!(replacing || removed || replaced || draft?.hasReview || resetBasis);
  const primaryChange = clearing ? '移除全部招标文件' : '更换主文件';
  const nextStep = clearing ? '继续前需重新导入并解析招标文件。' : '请按新主文件重新解析。';
  const reviewTextHint = '保留的正文可能仍含旧要求，请复核。';
  const resetHint = workflowKind === 'existing-plan-expansion'
    ? '将改回主文件，清空原解析、事实大纲、核对报告和生成断点，保留原稿和目录。'
    : '将改回主文件，清空原解析、事实大纲、商务草稿、报告、附表、调整记录和断点，保留目录。';
  const effect = !original.length
    ? '应用后默认使用主文件。可在「核对要求」中启用多文件写作。'
    : replacing
      ? workflowKind === 'existing-plan-expansion'
        ? primaryChange + '会清空标段、解析、事实大纲和生成断点。原方案、目录和已扩写正文会保留。' + nextStep + reviewTextHint
        : primaryChange + '会清空标段、解析、生成设置、事实大纲、目录、全部正文（包括手动修改）、生成进度、附表和商务草稿。' + nextStep + '目录和正文需重新生成。'
      : resetBasis
        ? resetHint + '需重新解析要求并生成事实大纲。' + (inspectRemoval ? '' : '正文保留。' + reviewTextHint)
        : basisCount
          ? '继续使用原写作依据，现有解析、事实大纲、目录、正文及进度均保留。' +
            (hasPending ? '未启用的附件需核对并切换后才会用于写作。' : '')
          : '继续使用主文件。现有解析、标段、事实大纲、目录、正文及进度均保留。';
  const reviewHint = draft?.hasReview ? '原多文件核对结果将清除。' : '';
  const primaryHint = removingPrimary && files.length ? '将以「' + files[0].fileName + '」作为新主文件。' : '';
  const backupHint = '应用前自动保存项目快照，可在项目列表中恢复。';

  const fileChange = (current: TenderDraft) => ({
    ...project, token: current.token,
    attributes: current.files.map(row => ({ id: row.id, version: row.version, ...attrs(row) })),
  });
  const startReview = async () => {
    if (!draft || busy) return;
    setError('');
    setChecked([]);
    setImpact(undefined);
    setAiNotice('');
    setCompletedBatches(0);
    if (inspectRemoval) {
      setStatus('正在检查受影响的章节…');
      try {
        const result = await api({ ...fileChange(draft), action: 'removal-impact' });
        if (session.current !== draft.token) return;
        setImpact(result.impact);
      } catch (e) {
        setError(toChineseErrorMessage(e, '正文检查失败，请重新核对。'));
        return;
      } finally {
        setStatus('');
      }
    }
    setReview(true);
  };

  const runReview = async (scope: TenderReviewScope) => {
    const plan = impact?.aiPlan;
    if (!draft || !impact || !plan?.batches || busy) return;
    const { batches, chapters, includesOriginal } = reviewScope(plan, scope);
    if (!batches) return;
    const accepted = await confirm({
      title: completedBatches ? '继续 AI 深度复核？' : '开始 AI 深度复核？',
      description: (completedBatches ? '已完成 ' + completedBatches + ' 批，只继续剩余的 ' +
        (batches - completedBatches) + ' 批。' : '') + '本次按「' + scopeLabels[scope.mode] + '」复核，共 ' + batches + ' 批。将 ' +
        plan.changes + ' 项条款差异和所选 ' + chapters + ' 节正文片段' + (includesOriginal ? '（含保留的原稿文字）' : '') +
        '发送给设置中的文本模型，可能产生费用。' + (plan.skipped ? '另有 ' + plan.skipped + ' 项过长条款需人工核对。' : '') +
        '可随时停止。复核只生成建议，不会移除文件或改动正文。',
      confirmLabel: completedBatches ? '继续复核' : '开始复核', cancelLabel: '取消',
    });
    if (!accepted || session.current !== draft.token) return;
    setError('');
    setAiNotice('');
    setAiRunning(true);
    setStatus('正在准备 AI 复核…');
    let active = true;
    const progress = () => api({ ...project, action: 'removal-review-progress', token: draft.token });
    const timer = window.setInterval(() => {
      void progress().then(({ batch }) => {
        if (active && batch && session.current === draft.token)
          setStatus('AI 复核中 · 第 ' + batch + ' / ' + batches + ' 批');
      }).catch(() => {});
    }, 700);
    try {
      const result = await api({ ...fileChange(draft), action: 'review-removal', impactToken: impact.stamp, confirmReview: true, scope });
      if (session.current !== draft.token) return;
      if ('cancelled' in result) setAiNotice('已停止复核，保留本地结果和勾选。');
      else {
        setImpact(result.impact);
        return;
      }
    } catch (e) {
      if (session.current === draft.token)
        setError('AI 复核未完成，已保留本地结果和勾选。' + toChineseErrorMessage(e, '请检查文本模型配置。'));
    } finally {
      active = false;
      window.clearInterval(timer);
      if (session.current === draft.token) {
        const saved = await progress().catch(() => undefined);
        setCompletedBatches(saved?.completed || 0);
      }
      setAiRunning(false);
      setStopping(false);
      setStatus('');
    }
  };
  const stopReview = async () => {
    if (!draft || stopping) return;
    setStopping(true);
    try {
      await api({ ...project, action: 'stop-removal-review', token: draft.token });
    } catch (e) {
      setStopping(false);
      setError(toChineseErrorMessage(e, '未能停止复核。'));
    }
  };

  const save = async (current: TenderDraft, confirmed: boolean) => {
    setStatus('正在保存文件和项目快照…');
    const result = await api({
      ...fileChange(current),
      action: 'apply',
      ...(impact && { impactToken: impact.stamp, indices: checked }),
      confirmPrimary: confirmed && !!replacing,
      confirmReset: confirmed,
    });
    if (session.current !== current.token) return;
    session.current = '';
    const message = impact ? '已移除附件并改用主文件。' +
      (checked.length ? '已更新 ' + checked.length + ' 处正文。' : '全部正文已保留。') + '请重新解析要求。' : result.message;
    onApplied(result.state, result.markdown, message);
    if (result.checks?.length) setChecks(result.checks);
    else close();
  };

  const reportImportError = (e: unknown, batchSize?: number) => {
    const message = toChineseErrorMessage(e, '未能调整文件');
    if (isLibreOfficeRequiredMessage(message)) showDocumentParseNotice(message);
    else setError(batchSize && batchSize > 1 ? '本批文件未添加。' + message : message);
  };

  useEffect(() => {
    let stopped = false;
    const cancel = (token: string) => void api({ workflowKind, projectId, action: 'cancel', token }).catch(() => {});
    void (async () => {
      // StrictMode 会在同一轮挂载后立即清理并重挂。只为仍在使用的弹窗创建主进程会话。
      await Promise.resolve();
      if (stopped) return;
      try {
        const initial = await api({ workflowKind, projectId, action: 'begin' });
        if (stopped) {
          cancel(initial.token);
          return;
        }
        session.current = initial.token;
        // 点击入口只打开管理器。直接拖到导入卡片的文件在同一会话暂存，失败也保留原清单。
        if (initialFiles) {
          setStatus(parsingStatus);
          try {
            const added = await api({ workflowKind, projectId, action: 'add', token: initial.token, droppedFiles: initialFiles });
            if (!stopped) {
              setDraft(added);
              setSelected(added.selectedId || '');
            }
            return;
          } catch (e) {
            if (stopped) return;
            reportImportError(e, initialFiles.length);
          }
        }
        setDraft(initial);
      } catch (e) {
        if (!stopped) setError(toChineseErrorMessage(e, '读取文件失败'));
      } finally {
        if (!stopped) setStatus('');
      }
    })();
    return () => {
      stopped = true;
      if (session.current) cancel(session.current);
      session.current = '';
    };
  }, [workflowKind, projectId, initialFiles]);

  useEffect(() => {
    setPreview('');
    setPreviewError('');
    if (!draft || !active) return;
    let stale = false;
    void api({ workflowKind, projectId, action: 'preview', token: draft.token, id: active.id })
      .then((r) => {
        if (!stale) setPreview(r.markdown);
      })
      .catch((e) => {
        if (!stale) setPreviewError(toChineseErrorMessage(e, '预览失败'));
      });
    return () => {
      stale = true;
    };
  }, [workflowKind, projectId, draft?.token, active?.id, active?.version, active?.contentHash]);
  useEffect(() => {
    if (!review)
      document.querySelector('.tender-file-list [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active?.id, review]);

  const edit = async (action: 'add' | 'replace' | 'primary' | 'remove', droppedFiles?: File[]) => {
    if (!draft || busy) return;
    setError('');
    setStatus(action === 'add' || action === 'replace' ? parsingStatus : '正在更新清单…');
    try {
      const payload: TenderEdit = action === 'add'
        ? { action, token: draft.token, id: active?.id, droppedFiles }
        : { action, token: draft.token, id: active.id };
      const result = await api({ ...project, ...payload });
      if (session.current !== result.token) return;
      setDraft(result);
      setSelected(result.selectedId || '');
    } catch (e) {
      if (session.current !== draft.token) return;
      reportImportError(e, droppedFiles?.length);
    } finally {
      setStatus('');
    }
  };
  const dropZone = useTenderDrop(busy || !draft || review, (files) => void edit('add', files));
  const apply = async () => {
    if (!draft || !dirty || busy) return;
    setError('');
    try {
      if (needsConfirm) {
        const counts = [removed && '移除 ' + removed + ' 份', replaced && '替换 ' + replaced + ' 份'].filter(Boolean);
        const aiEdits = checked.filter(i => impact?.edits[i].ai).length;
        const deletions = checked.filter(i => impact?.edits[i].removeSentence).length;
        const editHint = !impact ? '' : checked.length
          ? '将修改 ' + new Set(checked.map(i => impact.edits[i].id)).size + ' 节中勾选的 ' + checked.length + ' 处正文' +
            (aiEdits ? '，含 ' + aiEdits + ' 处 AI 提示的修改' : '') +
            (deletions ? '，其中删除 ' + deletions + ' 个完整句子' : '') + '，可能包含手动编辑。其余正文保留。'
          : '未勾选修改，全部正文保留。';
        const accepted = await confirm({
          title: impact ? (checked.length ? '移除附件并应用所选修改？' : '移除附件并保留全部正文？') : clearing ? '确定移除全部招标文件？' : replacing ? '确定更换主文件？' : resetBasis ? '改回主文件并清空旧成果？' : '确定应用文件变更？',
          description: [counts.length ? '将' + counts.join('、') + '文件。电脑上的原文件不受影响。' : '', primaryHint, effect, editHint, reviewHint, backupHint].join(''),
          confirmLabel: impact ? (checked.length ? '确认移除并修改' : '确认移除') : clearing ? '确认移除并清空' : replacing ? '确认更换并清空' : resetBasis ? '确认清空并应用' : '确认变更',
          cancelLabel: '取消',
          danger: true,
        });
        if (!accepted || session.current !== draft.token) return;
      }
      await save(draft, needsConfirm);
    } catch (e) {
      setError(toChineseErrorMessage(e, '未能保存文件'));
    } finally {
      setStatus('');
    }
  };
  const cancel = async () => {
    if (lockClose) return;
    if (
      !dirty ||
      (await confirm({
        title: '放弃本次文件调整？',
        description: '本次暂存的文件和设置将被丢弃，项目保持原样。',
        confirmLabel: '放弃调整',
        cancelLabel: '继续编辑',
        danger: true,
      }))
    )
      close();
  };
  const change = (value: Partial<Pick<TenderDocument, 'category' | 'scope'>>) => {
    setChanges((prev) => ({ ...prev, [active.id]: { ...prev[active.id], ...value } }));
  };
  if (checks.length) return <TenderConsistencyDialog title="附件已移除" checks={checks} close={close} />;
  return (
    <AppDialog
      open
      title={review ? '确认文件变更' : '招标文件管理'}
      cardClassName="tender-files-dialog"
      description={review ? '请核对主文件和本次变更。' : '可拖入或分批添加文件。首份默认为主文件，选中文件可替换、移除或设为主文件。'}
      preventClose={lockClose}
      onOpenChange={(next) => {
        if (!next) void cancel();
      }}
      actions={
        <>
          <span className="tender-files-status" role="status">
            {status || (review && impact && '已选 ' + checked.length + ' 处正文修改') ||
              (inspectRemoval && !review && '核对变更时将自动检查正文') || (!review && draft?.message) || (removed ? '待移除 ' + removed + ' 份，尚未应用' : dirty ? '更改尚未应用' : '共 ' + files.length + ' 份文件')}
          </span>
          <button
            type="button"
            className="secondary-action"
            disabled={lockClose}
            onClick={() => {
              if (!review) return void cancel();
              setReview(false);
              setImpact(undefined);
              setChecked([]);
              setError('');
            }}
          >
            {review ? '返回编辑' : '取消'}
          </button>
          {aiRunning ? (
            <button type="button" className="secondary-action" disabled={stopping} onClick={() => void stopReview()}>
              {stopping ? '正在停止…' : '停止复核'}
            </button>
          ) : review ? (
            <button
              type="button"
              className={needsConfirm ? 'danger-action' : 'primary-action'}
              disabled={busy}
              onClick={() => void apply()}
            >
              {checked.length ? '移除并修改正文' : impact ? '移除并保留正文' : clearing ? '移除全部文件' : replacing ? '确认更换主文件' : '确认应用'}
            </button>
          ) : (
            <button
              type="button"
              className="primary-action"
              disabled={!dirty || busy || !!previewError}
              onClick={() => {
                setError('');
                if (firstSingle) void apply();
                else void startReview();
              }}
            >
              {firstSingle ? '确认导入' : '核对变更'}
            </button>
          )}
        </>
      }
    >
      {error && (
        <div className="tender-files-error" role="alert">
          {error}
        </div>
      )}
      {review ? (
        <div className="tender-files-review">
          <strong>
            {clearing ? '将移除全部招标文件' : '主文件　' + (replacing ? original[0].fileName + ' → ' : '') + files[0].fileName}
          </strong>
          <p className={needsConfirm ? 'is-warning' : ''}>
            {removed > 0 && '仅从当前项目移除，电脑上的原文件不受影响。'}
            {effect}
            {reviewHint}
            {original.length > 0 && backupHint}
          </p>
          <ul>
            {modified.map((row) => {
              const old = original.find((o) => o.id === row.id);
              return (
                <li key={row.id}>
                  <b>
                    {!old
                      ? '添加'
                      : old.version !== row.version
                        ? '替换'
                        : row === files[0] && replacing
                          ? '设为主文件'
                          : '调整属性'}
                  </b>
                  <span>
                    {old && old.version !== row.version ? old.fileName + ' → ' : ''}
                    {row.fileName}
                    <small>
                      {attrs(row).category} · {attrs(row).scope.trim() || '全部标段'} · v{row.version}
                    </small>
                  </span>
                </li>
              );
            })}
            {draft?.removed.map((name, i) => (
              <li key={i}>
                <b>移除</b>
                <span>{name}</span>
              </li>
            ))}
          </ul>
          {impact && <TenderRemovalImpact key={impact.stamp} impact={impact} checked={checked} disabled={busy}
            onChange={setChecked} review={runReview} running={aiRunning} notice={aiNotice} completed={completedBatches} />}
        </div>
      ) : (
        <div className="tender-files-grid" {...dropZone}>
          <section className="tender-files-nav">
            <header>
              <strong>文件清单 · {files.length}</strong>
              <button
                type="button"
                className={files.length ? 'secondary-action' : 'primary-action'}
                disabled={busy || !draft}
                onClick={() => void edit('add')}
              >
                <PlusIcon />
                添加文件
              </button>
            </header>
            <div className="tender-file-list">
              {files.map((row, i) => (
                <button
                  type="button"
                  key={row.id}
                  aria-current={row === active}
                  disabled={busy}
                  onClick={() => setSelected(row.id)}
                >
                  <FileTextIcon aria-hidden />
                  <span title={row.fileName}>{row.fileName}</span>
                  <small>
                    {i === 0 && <b>主文件</b>}
                    {hasPending && i >= basisCount && <b>未启用</b>}
                    {attrs(row).category} · v{row.version}
                    {modified.includes(row) && ' · 待应用'}
                  </small>
                </button>
              ))}
            </div>
          </section>
          {active ? (
            <section className="tender-files-detail">
              <header>
                <div>
                  <strong>{active.fileName}</strong>
                  <small>
                    {active.parserLabel} · {active.markdownChars.toLocaleString()} 字 · v{active.version}
                    {!active.sourceHash && ' · 仅保留解析文本'}
                  </small>
                </div>
                <div className="tender-files-operations">
                  {active !== files[0] && (
                    <button type="button" disabled={busy} onClick={() => void edit('primary')}>
                      设为主文件
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => void edit('replace')}>
                    替换
                  </button>
                  <button
                    type="button"
                    className="tender-file-remove"
                    title={original.some(row => row.id === active.id) ? '仅从当前项目移除，核对并确认后生效' : '移除本次添加的文件'}
                    disabled={busy}
                    onClick={() => void edit('remove')}
                  >
                    移除
                  </button>
                </div>
              </header>
              <div className="tender-files-fields">
                <label>
                  文件类型
                  <select
                    value={attrs(active).category}
                    disabled={busy}
                    onChange={(e) => change({ category: e.target.value })}
                  >
                    {draft?.categories.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label>
                  适用标段
                  <input
                    disabled={busy}
                    value={attrs(active).scope}
                    placeholder="全部标段"
                    maxLength={100}
                    onChange={(e) => change({ scope: e.target.value })}
                  />
                </label>
              </div>
              <div
                key={active.id + active.version}
                className="tender-files-preview markdown-viewer"
                tabIndex={0}
                aria-label="文件正文预览"
              >
                {previewError ? (
                  <p role="alert">{previewError}</p>
                ) : preview ? (
                  <MarkdownPreview components={bidDocumentComponents}>{preview}</MarkdownPreview>
                ) : (
                  '正在读取预览…'
                )}
              </div>
            </section>
          ) : (
            <button
              type="button"
              className="tender-files-empty"
              disabled={busy || !draft}
              onClick={() => void edit('add')}
            >
              <UploadIcon width={26} height={26} aria-hidden />
              <strong>{status || (clearing ? '全部文件待移除' : draft ? '拖入文件，或点击选择' : '文件清单读取失败')}</strong>
              {clearing ? (
                <>
                  <span>点击「核对变更」查看对后续步骤的影响，确认后才会移除。</span>
                  <span>也可以拖入文件或点击这里重新选择。</span>
                </>
              ) : (
                <>
                  <span>支持多选，可添加招标文件、技术附件和 Excel 清单</span>
                  <span>添加后可在这里预览，确认后才会保存到项目。</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </AppDialog>
  );
}
