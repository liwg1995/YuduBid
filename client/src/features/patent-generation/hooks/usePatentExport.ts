import { useRef, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import { isCurrentWordExportEvent, lastWordExportPercent, requireWordExportSuccess } from '../../../shared/utils/wordExportFeedback';
import type { WordExportProgressEvent } from '../../../shared/types/ipc';
import type { PatentDisclosureDraftFile } from '../types';

interface PatentExportProgressState {
  running: boolean;
  progress: number;
  message: string;
  warnings: string[];
  error?: string;
}

const initialExportProgress: PatentExportProgressState = {
  running: false,
  progress: 0,
  message: '',
  warnings: [],
};

export function usePatentExport() {
  const { showToast } = useToast();
  const active = useRef(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [exportFilePath, setExportFilePath] = useState('');
  const [exportProgress, setExportProgress] = useState(initialExportProgress);

  async function handleExportDisclosureWord(draftFile: PatentDisclosureDraftFile) {
    if (active.current) return;
    const draftContent = draftFile.content;
    if (!draftFile || !draftContent.trim()) {
      showToast('请先生成交底书草稿', 'info');
      return;
    }

    const requestId = crypto.randomUUID();
    let unsubscribe: (() => void) | undefined;
    active.current = true;
    setExportingWord(true);
    setExportFilePath('');

    setExportProgress({
      running: true,
      progress: 2,
      message: '正在准备导出 Word...',
      warnings: [],
    });

    try {
      if (!window.yibiao?.export) throw new Error('请在客户端中导出 Word。');
      unsubscribe = window.yibiao.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId)) return;

        setExportProgress((prev) => ({
          running: event.phase === 'running',
          progress: event.phase === 'error' ? prev.progress : event.progress,
          message: event.message,
          warnings: event.warnings || prev.warnings,
          error: event.phase === 'error' ? event.message : undefined,
        }));
      });

      const title = draftFile.title || '技术交底书';
      const result = await window.yibiao.export.exportWord({
        requestId,
        project_name: title,
        document_title: '专利技术交底书',
        document_profile: 'patent-disclosure',
        documentScope: 'patent',
        exportMode: 'basic',
        outline: [{
          id: '1',
          title,
          hideTitle: true,
          description: '',
          content: draftContent,
        }],
      });

      if (result?.canceled) {

        setExportFilePath('');
        setExportProgress(initialExportProgress);
        showToast('已取消导出', 'info');
        return;
      }

      requireWordExportSuccess(result);

      setExportFilePath(result?.filePath || result?.path || '');
      setExportProgress((prev) => ({
        running: false,
        progress: 100,
        message: result?.message || 'Word 已导出，请打开文档核对版式。',
        warnings: result?.warnings || prev.warnings,
      }));
      showToast(result?.message || 'Word 已导出', result?.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出 Word 失败';

      setExportFilePath('');
      setExportProgress((prev) => ({
        ...prev,
        running: false,
        progress: lastWordExportPercent(prev.progress),
        message,
        error: message,
      }));
      showToast(message, 'error');
    } finally {
      active.current = false;
      setExportingWord(false);
      unsubscribe?.();
    }
  }

  async function handleOpenExportLocation() {
    if (!exportFilePath) return;
    try {
      await window.yibiao?.export.showExportFile(exportFilePath);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法打开导出位置', 'error');
    }
  }

  function dismissExport() {
    if (active.current) return;
    setExportProgress(initialExportProgress);
    setExportFilePath('');
  }

  return { exportingWord, exportFilePath, exportProgress, handleExportDisclosureWord, handleOpenExportLocation, dismissExport };
}
