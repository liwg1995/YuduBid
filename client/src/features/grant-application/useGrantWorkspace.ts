import { useCallback, useEffect, useRef, useState } from 'react';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useToast } from '../../shared/ui/ToastProvider';
import { grantError } from './grantPanels';
import type { GrantApplicationPanel, GrantApplicationPanelInput, GrantApplicationState, GrantProposalModuleKey } from './types';

type State = GrantApplicationState;
type Panel = GrantApplicationPanel;
type Save = () => Promise<State>;

export function useGrantWorkspace() {
  const { showToast } = useToast();
  const [state, setState] = useState<State>();
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveStatus, setSaveStatus] = useState<'pending' | 'saving' | 'saved' | 'failed'>('saved');
  const current = useRef<State | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef(new Map<string, Save>());
  const saving = useRef<Promise<boolean> | undefined>(undefined);
  const apply = useCallback((next: State) => {
    current.current = next;
    setState(next);
  }, []);

  // Save only edited targets. A late acknowledgement must not erase subsequent keystrokes.
  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (saving.current) return saving.current;
    if (!pending.current.size) return Promise.resolve(true);
    async function drain() {
      setSaveStatus('saving');
      try {
        while (pending.current.size) {
          const [target, save] = pending.current.entries().next().value!;
          const next = await save();
          if (pending.current.get(target) === save) pending.current.delete(target);
          if (!pending.current.size) apply(next);
        }
        setSaveStatus('saved');
        return true;
      } catch (error) {
        setSaveStatus('failed');
        showToast(`保存失败，${grantError(error)}`, 'error');
        return false;
      } finally {
        saving.current = undefined;
      }
    }
    saving.current = drain();
    return saving.current;
  }, [apply, showToast]);

  useEffect(() => {
    const api = window.yibiao?.grantApplication;
    if (!api) { setLoadError('请在客户端中打开课题申报。'); return; }
    let mounted = true;
    setLoadError('');
    const receive = (next: State) => {
      if (mounted && !pending.current.size && !saving.current) apply(next);
    };
    const unsubscribe = api.onEvent(receive);
    api.loadState().then(receive).catch(error => { if (mounted) setLoadError(grantError(error)); });
    const leave = registerNavigationBlocker(flush);
    const save = () => { if (pending.current.size) void flush(); };
    window.addEventListener('pagehide', save);
    window.addEventListener('blur', save);
    return () => {
      mounted = false;
      unsubscribe();
      leave();
      window.removeEventListener('pagehide', save);
      window.removeEventListener('blur', save);
      window.clearTimeout(timer.current);
      save();
    };
  }, [apply, revision, flush]);

  function queue(target: string, next: State, save: Save) {
    apply(next);
    pending.current.set(target, save);
    setSaveStatus('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 450);
  }

  function edit(panel: Panel, patch: Partial<GrantApplicationPanelInput> & { output?: string }) {
    const base = current.current!;
    const { output, ...fields } = patch;
    const input = { ...base.inputs[panel], ...fields };
    if (input.taskText.length > 30000 || input.materialText.length > 90000) {
      showToast('要求最多 3 万字，参考材料最多 9 万字。请精简后再粘贴。', 'info');
      return;
    }
    const next = {
      ...base, activePanel: panel, inputs: { ...base.inputs, [panel]: input },
      outputs: output === undefined ? base.outputs : { ...base.outputs, [panel]: output },
    };
    queue(panel, next, () => window.yibiao!.grantApplication.saveWorkspace({
      projectId: base.projectId, panel, profile: base.profile, input, output: next.outputs[panel],
    }));
  }

  function editChapter(moduleKey: GrantProposalModuleKey, content: string) {
    const base = current.current!;
    const next = { ...base, proposalModules: { ...base.proposalModules, [moduleKey]: content } };
    queue('chapter-' + moduleKey, next, () => window.yibiao!.grantApplication.saveProposalModule({
      projectId: base.projectId, moduleKey, content,
    }));
  }

  return { state, current, apply, loadError, reload: () => setRevision(value => value + 1), edit, editChapter, flush, saveStatus };
}
