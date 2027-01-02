import { useEffect, useState } from 'react';
import type { PatentDisclosureDraft, PatentDisclosureDraftFile } from '../types';
import { errorMessage } from '../model/patentWorkflow';
import type { PatentWorkspace } from './usePatentWorkspace';

export function usePatentDraft(workspace: PatentWorkspace, meta?: PatentDisclosureDraft) {
  const { readDraft } = workspace;
  const [file, setFile] = useState<PatentDisclosureDraftFile>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const id = meta?.id;
  const stamp = meta?.updated_at;
  useEffect(() => {
    setError('');
    if (!meta) return;
    let active = true;
    readDraft(meta).then(result => { if (active) setFile(result); })
      .catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [id, stamp, readDraft, attempt]);
  return {
    file: file?.id === id && file?.updated_at === stamp ? file : undefined,
    error,
    retry: () => setAttempt(count => count + 1),
  };
}
