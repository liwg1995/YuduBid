import { useState } from 'react';
import type { WordExportProgressEvent } from '../../../shared/types/ipc';
import { useAppDialog } from '../../../shared/ui';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { isCurrentWordExportEvent, requireWordExportSuccess } from '../../../shared/utils/wordExportFeedback';
import { auditThesisEvidence } from '../model/thesisTutorEvidenceAudit';
import {
  buildChapterExportMarkdown, buildCheckExportMarkdown, buildFeedbackExportMarkdown, buildProfileExportMarkdown, buildReferenceExportMarkdown,
  panelCopy, panelOrder, toMarkdownList, truncateExportText,
} from '../model/thesisTutorPageModel';
import { feedbackEnabledPanels, referenceEnabledPanels } from '../model/thesisTutorWorkspaceOptions';
import type { ThesisTutorPanel, ThesisTutorState } from '../types';
import { getPaper, type RunAction } from './useThesisTutorLifecycle';

export const evidencePanels = new Set<ThesisTutorPanel>(['literature', 'drafting', 'writing', 'review', 'format']);

function wordOutline(state: ThesisTutorState, panel: ThesisTutorPanel, report: boolean) {
  const { sourceText, profile, chapters, activeChapterId, references, feedbackItems, checkItems, panelResults } = state;
  const { input, draft, chapter } = getPaper(state, panel);
  const document = {
    id: `thesis-result-${panel}`, title: chapter?.title || panelCopy[panel].resultTitle, description: panelCopy[panel].resultHelp,
    content: unwrapMarkdownDocument(draft), hideTitle: !report,
  };
  if (!report) return [document];
  const outline = [
    { id: 'thesis-profile', title: '论文档案与本次任务', description: '', content: buildProfileExportMarkdown(profile, panel, input, sourceText) },
    document,
  ];
  const add = (id: string, title: string, content: string) => {
    if (content) outline.push({ id: `thesis-${id}`, title, description: '', content });
  };
  const summaries = panelOrder.filter(p => p !== panel && panelResults[p]?.content.trim())
    .map(p => `**${panelCopy[p].label}**　${truncateExportText(unwrapMarkdownDocument(panelResults[p]!.content), 900)}`);
  if (summaries.length) add('workflow-results', '其他阶段成果摘要', toMarkdownList(summaries));
  if (['writing', 'review', 'format'].includes(panel)) add('chapter-workspace', '章节与草稿', buildChapterExportMarkdown(chapters, activeChapterId));
  if (referenceEnabledPanels.has(panel)) add('reference-workspace', '文献与证据', buildReferenceExportMarkdown(references));
  if (feedbackEnabledPanels.has(panel)) add('feedback-workspace', '导师反馈', buildFeedbackExportMarkdown(feedbackItems));
  if (panel === 'format') add('check-workspace', '格式与查重检查清单', buildCheckExportMarkdown(checkItems));
  return outline;
}

export function useThesisTutorOperations(run: RunAction, panel: ThesisTutorPanel, reset: (stage: ThesisTutorPanel) => void) {
  const { confirm } = useAppDialog();
  const [progress, setProgress] = useState<WordExportProgressEvent>();

  function word(report: boolean) {
    return run('导出 Word', async (_, current) => {
      const { draft } = getPaper(current, panel);
      if (!draft.trim()) throw new Error('请先填写工作稿');
      if (evidencePanels.has(panel)) {
        const audit = auditThesisEvidence(unwrapMarkdownDocument(draft), current.references);
        const warning = audit.items.length ? `有 ${audit.items.length} 个证据编号需要核对。` :
          (panel === 'writing' || panel === 'drafting') && !audit.markerCount ? '工作稿还没有标注证据编号。' : '';
        if (warning && !await confirm({ title: '导出前请核对引用', description: `${warning}请在正式提交前核验文献与原文位置。`,
          cancelLabel: '返回核对', confirmLabel: '继续导出' })) return null;
      }
      const requestId = `thesis-tutor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const service = window.yibiao!.export;
      const stop = service.onWordExportProgress(event => { if (isCurrentWordExportEvent(event, requestId)) setProgress(event); });
      try {
        setProgress({ requestId, phase: 'running', progress: 1, message: '正在准备导出 Word' });
        const result = await service.exportWord({
          requestId,
          project_name: `${current.profile.title || '论文导师'}-${panelCopy[panel].label}${report ? '-报告' : ''}`,
          document_profile: 'official-document',
          outline: wordOutline(current, panel, report),
        });
        if (result.canceled) return null;
        requireWordExportSuccess(result);
      } finally {
        stop();
        setProgress(undefined);
      }
    }, 'Word 文档已导出');
  }
  function backup(zip: boolean) {
    return run('导出论文', async api => {
      const result = zip ? await api.exportProjectPackage() : await api.exportWorkspace();
      if (result.canceled) return null;
      if (!result.success) throw new Error(result.message || '导出失败');
    }, zip ? '论文项目包已导出' : '论文备份已导出');
  }
  async function replace(clear: boolean) {
    const approved = await confirm(clear ? {
      title: '清空论文工作区？', description: '将清空论文档案、所有阶段的工作稿、参考材料、资料库和历史版本。请先导出备份。',
      confirmLabel: '清空论文', danger: true, cardClassName: 'thesis-tutor-clear-card',
    } : {
      title: '导入论文备份或项目包？', description: '选择 JSON 或 ZIP 文件后，会替换本机的论文档案、工作稿和资料库。请先备份当前论文。',
      confirmLabel: '选择文件', danger: true,
    });
    if (!approved) return;
    let next: ThesisTutorPanel = 'diagnosis';
    const ok = await run(clear ? '清空论文' : '导入论文', async api => {
      if (clear) return (await api.clear()).state;
      const result = await api.importWorkspace();
      if (result.canceled) return null;
      if (!result.success) throw new Error(result.message || '导入失败');
      next = result.state.activePanel;
      return result.state;
    }, clear ? '论文工作区已清空' : '论文已导入');
    if (ok) reset(next);
  }
  return { progress, word, backup, replace };
}
