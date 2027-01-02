import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppDialog } from '../../../shared/ui/AppDialogProvider';
import { useToast } from '../../../shared/ui/ToastProvider';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import type { PatentDisclosureDraft, PatentDisclosureDraftFile, PatentGenerationState } from '../types';
import { currentDraft, errorMessage, patentApi, selectedPoint, taskInProgress, type Navigate, type WorkSection } from '../model/patentWorkflow';
import { usePatentExport } from './usePatentExport';

type Panel = 'case' | 'files' | 'help' | 'records' | 'versions' | 'quality' | { facts: string };
type Operation = 'scan' | 'mine' | 'point' | 'suggest' | 'facts' | 'topic' | 'case' | 'draft' | 'analysis' | 'revise' | 'activate' | 'clear';
type LoadedDraft = { key: string; promise: Promise<PatentDisclosureDraftFile> };

export function usePatentWorkspace(state: PatentGenerationState, section: WorkSection, update: (value: PatentGenerationState) => void, navigate: Navigate) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [pending, setPending] = useState<Operation>();
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>();
  const [editing, setEditing] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const location = useRef(section);
  location.current = section;
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  const files = useRef<LoadedDraft[]>([]);
  const word = usePatentExport();
  const point = selectedPoint(state);
  const draft = currentDraft(state);
  const busy = !!pending || taskInProgress(state.task) || word.exportingWord;
  const paused = state.task?.type === 'patent-mining' && state.task.status === 'paused';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { setError(''); }, [section]);
  useEffect(() => registerNavigationBlocker(async destination => {
    if (word.exportingWord && (!destination.startsWith('patent-') || destination === 'patent-projects')) {
      showToast('正在导出 Word，请等待导出完成。', 'info');
      return false;
    }
    if (destination === section) return true;
    return flush.current?.() ?? true;
  }), [section, showToast, word.exportingWord]);

  // 连续切页共享正在读取的请求；只保留最近两版，保存或修订后用更新时间使缓存失效。
  const readDraft = useCallback((file: PatentDisclosureDraft) => {
    const key = file.id + ':' + file.updated_at;
    const cached = files.current.find(entry => entry.key === key);
    if (cached) return cached.promise;
    const promise = patentApi().readDisclosureDraft(file.id).catch(reason => {
      files.current = files.current.filter(entry => entry.key !== key);
      throw reason;
    });
    files.current = [{ key, promise }, ...files.current.slice(0, 1)];
    return promise;
  }, []);

  function open(next?: Panel) {
    setError('');
    setPanel(next);
  }

  async function run(name: Operation, action: () => Promise<PatentGenerationState | void>, success?: string) {
    if (lock.current || busy) return false;
    lock.current = true;
    setError('');
    try {
      if (flush.current && !await flush.current()) return false;
      setPending(name);
      const next = await action();
      if (!mounted.current) return false;
      if (next) update(next);
      const warnings = name === 'draft' && next ? currentDraft(next)?.qualityWarnings : undefined;
      if (warnings?.length) showToast(`初稿已保存，有 ${warnings.length} 项待核对。`, 'info');
      else if (success) showToast(success, 'success');
      return true;
    } catch (reason) {
      const message = errorMessage(reason);
      if (mounted.current) {
        setError(message);
        showToast(message, 'error');
      }
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setPending(undefined);
    }
  }

  async function selectSource() {
    if (state.miningResult.length && !await confirm({
      title: '重新选择资料？', description: '选好新目录后将清空当前候选点和补充事实。已生成的交底书可在版本记录中查看。',
      confirmLabel: '选择新目录',
    })) return;
    await run('scan', async () => {
      const result = await patentApi().selectProject();
      if (result.success) return result.state;
    });
  }

  async function startMining() {
    if (!state.project) { await selectSource(); return false; }
    if (state.miningResult.length && !paused && !await confirm({
      title: '重新挖掘专利点？', description: '将重新扫描项目并调用文本模型。成功后替换当前候选点和补充事实，保留交底书历史版本。',
      confirmLabel: '重新挖掘',
    })) return false;
    let completed = false;
    await run('mine', async () => {
      const next = await patentApi().startMining({ resume: paused });
      completed = next.task?.status === 'success';
      return next;
    });
    return completed;
  }

  async function controlMining(action: 'pause' | 'stop') {
    try {
      const api = patentApi();
      await (action === 'pause' ? api.pauseMining() : api.stopMining());
    } catch (reason) {
      showToast(errorMessage(reason), 'error');
    }
  }

  async function choosePoint(id: string) {
    if (draft && point?.id !== id && !await confirm({
      title: '改用这个主专利点？', description: '当前交底书将保留在版本记录中。切回原专利点后可以继续使用。',
      confirmLabel: '切换主专利点',
    })) return;
    if (await run('point', () => patentApi().selectPatentPoint(id)) && location.current === 'patent-mining') {
      navigate('patent-disclosure');
    }
  }

  function suggestFacts(pointId: string) {
    return run('suggest', () => patentApi().generateFactSupplements(pointId), '已生成建议，请核对并填写真实情况');
  }

  async function generateDraft() {
    if (draft && !await confirm({
      title: '重新生成交底书？', description: '根据当前主专利点和已核实的内容生成新版本。原稿仍可查看和导出。',
      confirmLabel: '生成新版本',
    })) return false;
    return run('draft', () => patentApi().generateDisclosureDraft(), '交底书已生成');
  }

  async function revise(kind: 'correct' | 'merge', instruction: string) {
    const ok = await run('revise', async () => {
      const result = await patentApi().generateRevision({ kind, instruction });
      const { draft: file } = result;
      files.current = [{ key: file.id + ':' + file.updated_at, promise: Promise.resolve(file) }, ...files.current.slice(0, 1)];
      return result.state;
    }, '已生成修订版，原稿已保留');
    if (ok && location.current === 'patent-iteration') navigate('patent-disclosure');
    return ok;
  }

  async function reset() {
    if (!await confirm({
      title: '重置当前案件？', description: '将清空当前项目里的专利点、交底书、查新和修订记录，且无法恢复。保留源目录和已导出的文件。',
      danger: true, confirmLabel: '重置案件',
    })) return;
    await run('clear', async () => (await patentApi().clear()).state);
  }

  return {
    state, section, point, draft, busy, paused, pending, panel, open, error, setError, editing, setEditing,
    flush, readDraft, update, navigate, run, selectSource, startMining, controlMining, choosePoint,
    suggestFacts, generateDraft, revise, reset, word,
  };
}

export type PatentWorkspace = ReturnType<typeof usePatentWorkspace>;
export interface WorkspaceProps { workspace: PatentWorkspace }
