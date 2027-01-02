import { isCurrentWordExportEvent, requireWordExportSuccess, lastWordExportPercent } from '../../../shared/utils/wordExportFeedback';
import { useRef, useState } from 'react';
import type { ToastType } from '../../../shared/ui/ToastProvider';
import type { ProjectManagementProfile, ProjectModuleId } from '../types';
import {
  moduleDocumentTitles,
  modules,
  type ProjectManagementExportProgress,
} from '../model/projectManagementPageModel';
import { normalizeProjectManagementExportContent } from '../model/projectManagementExportModel';

interface UseProjectManagementExportParams {
  profile: ProjectManagementProfile;
  moduleResults: Record<string, string>;
  showToast: (message: string, type?: ToastType) => number;
}

export function useProjectManagementExport({
  profile,
  moduleResults,
  showToast,
}: UseProjectManagementExportParams) {
  const exportLock = useRef(false);
  const [pending, setPending] = useState(false);
  const [exportProgress, setExportProgress] = useState<ProjectManagementExportProgress | null>(null);
  const exporting = pending || exportProgress?.phase === 'running';

  async function exportWord(moduleId: ProjectModuleId | 'all') {
    if (exportLock.current) return;
    const stages = modules.filter(({ id }) => (moduleId === 'all' || id === moduleId) && moduleResults[id]?.trim());
    if (!stages.length) {
      showToast('请先生成或填写阶段成果', 'info');
      return;
    }
    const documentTitle = moduleId === 'all' ? '项目管理全套文档' : moduleDocumentTitles[moduleId];
    if (!window.yibiao?.export) {
      showToast('当前环境未注入导出服务', 'error');
      return;
    }

    const requestId = `project-management-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let unsubscribe: (() => void) | undefined;
    exportLock.current = true;
    setPending(true);
    try {
      setExportProgress({
        requestId,
        moduleId,
        phase: 'running',
        progress: 0,
        message: '正在准备导出 Word',
      });
      if (moduleId === 'all' && stages.length < modules.length) {
        showToast(`将导出 ${stages.length} 份成果，已跳过空白阶段`, 'info');
      }
      // 先让进度提示显示，多份长稿分批整理，避免连续占用界面线程。
      const yieldToUI = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));
      await yieldToUI();
      const outline = [];
      let start = performance.now();
      for (const { id } of stages) {
        if (performance.now() - start > 6) {
          await yieldToUI();
          start = performance.now();
        }
        const title = moduleDocumentTitles[id];
        outline.push({
          id: `project-management-${id}`,
          title,
          description: '',
          content: normalizeProjectManagementExportContent(moduleResults[id], title),
        });
      }
      unsubscribe = window.yibiao.export.onWordExportProgress((event) => {
        if (!isCurrentWordExportEvent(event, requestId) || event.phase !== 'running') return;
        setExportProgress({ ...event, moduleId });
      });
      const result = await window.yibiao.export.exportWord({
        requestId,
        project_name: profile.projectName ? `${profile.projectName}-${documentTitle}` : documentTitle,
        document_title: documentTitle,
        document_profile: 'project-management',
        project_profile: profile,
        outline,
      });
      if (result.canceled) {
        setExportProgress(null);
        showToast('已取消导出', 'info');
        return;
      }
      requireWordExportSuccess(result);
      setExportProgress({
        requestId,
        moduleId,
        phase: 'success',
        progress: 100,
        message: result.message || 'Word 已导出，请打开文档核对图片、表格和版式。',
      });
      showToast(result.message || '项目管理文档已导出 Word', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出 Word 失败';
      setExportProgress(previous => ({
        requestId,
        moduleId,
        phase: 'error',
        progress: lastWordExportPercent(previous?.requestId === requestId ? previous.progress : 0),
        message,
      }));
      showToast(message, 'error');
    } finally {
      exportLock.current = false;
      setPending(false);
      unsubscribe?.();
    }
  }

  return {
    exportProgress,
    exporting,
    exportModuleWord: (id: ProjectModuleId) => exportWord(id),
    exportAllProjectManagementWord: () => exportWord('all'),
  };
}
