import {useCallback, useEffect, useRef} from 'react';
import type {FactoryConversationReference} from '../../shared/types/factoryConversations';
import {useToast} from '../../shared/ui/ToastProvider';

type Draft = {id: string; text?: string; references?: FactoryConversationReference[]};

// The Main process saves the entire conversation per write. Coalesce keystrokes
// and serialize updates so a previous draft can never land after a successful send.
export function useFactoryChatDraft() {
  const {showToast} = useToast();
  const pending = useRef(new Map<string, Draft>());
  const saving = useRef<Promise<void> | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);

  const flushDraft = useCallback(async () => {
    window.clearTimeout(timer.current);
    while (pending.current.size || saving.current) {
      if (!saving.current) {
        const patch = pending.current.values().next().value;
        if (!patch) return;
        pending.current.delete(patch.id);
        saving.current = window.yibiao!.factory.conversationDraft(patch)
          .catch(error => {
            // Retain failed fields, giving edits made during the write precedence.
            pending.current.set(patch.id, {...patch, ...pending.current.get(patch.id)});
            console.warn('[factory-chat-draft]', {reason: 'save-failed'});
            throw error;
          })
          .finally(() => { saving.current = undefined; });
      }
      await saving.current;
    }
  }, []);

  const saveInBackground = useCallback(() => {
    void flushDraft().catch(() => showToast('草稿保存失败，已保留当前输入。请检查本机存储后重试。', 'error'));
  }, [flushDraft, showToast]);

  const updateDraft = useCallback((patch: Draft) => {
    pending.current.set(patch.id, {...pending.current.get(patch.id), ...patch});
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(saveInBackground, 240);
  }, [saveInBackground]);

  useEffect(() => {
    window.addEventListener('pagehide', saveInBackground);
    return () => {
      window.removeEventListener('pagehide', saveInBackground);
      saveInBackground();
    };
  }, [saveInBackground]);

  return {updateDraft, flushDraft, saveInBackground};
}
