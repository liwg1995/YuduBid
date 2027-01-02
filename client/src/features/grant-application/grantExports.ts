import { isCurrentWordExportEvent, requireWordExportSuccess } from '../../shared/utils/wordExportFeedback';
import { grantDocumentMarkdown, panelCopy, panelOrder, proposalModuleDefinitions } from './grantPanels';
import type { GrantApplicationPanel, GrantApplicationState, GrantFormFieldMapping, GrantProposalModuleKey, GrantProposalModuleQuality, GrantProposalTemplateMapping, GrantProposalVisualSettings } from './types';

export type GrantWordKind = 'current' | 'all' | 'final' | 'fields' | 'template' | 'quality';
export type Progress = { label: string; percent?: number };

export async function exportGrantWord(kind: GrantWordKind, panel: GrantApplicationPanel, state: GrantApplicationState,
  onProgress: (progress: Progress) => void, chapterKey?: GrantProposalModuleKey) {
  const client = window.yibiao!;
  const name = state.projectName || state.profile.direction;
  const chapter = chapterKey && proposalModuleDefinitions.find(entry => entry.key === chapterKey);
  const title = {
    current: buildExportTitle(chapter || panelCopy[panel], name), all: buildFullExportTitle(name),
    final: buildProposalFinalPackageTitle(name), fields: buildFormFieldPackageTitle(name),
    template: buildTemplatePackageTitle(name), quality: sanitizeFileTitle(name) + '-八维检测报告',
  }[kind];
  const item = (id: string, heading: string, text: string, hideTitle = false) => ({
    id: 'grant-' + id, title: heading, hideTitle, description: '',
    content: normalizeGrantExportMarkdown(grantDocumentMarkdown(text, id === 'proposal' || id === 'proposal-final' ? state.proposalModules : undefined).trim()),
  });
  const { outputs, proposalFinalReview, proposalModuleQualityChecks, proposalVisualSettings, proposalTemplateMapping } = state;
  const outline = [];
  switch (kind) {
    case 'current':
      outline.push(chapter
        ? item(chapter.key, chapter.label, state.proposalModules[chapter.key])
        : item(panel, title, getPanelExportOutput(panel, outputs[panel]), true));
      break;
    case 'all':
      for (const stage of panelOrder) {
        const text = getPanelExportOutput(stage, outputs[stage]);
        if (text) outline.push(item(stage, panelCopy[stage].label, text));
      }
      break;
    case 'final':
      if (!outputs.proposal.trim()) throw new Error('请先撰写申报书。');
      outline.push(
        item('proposal-final', '申报书定稿', outputs.proposal),
        item('proposal-final-review', '终稿质量检查报告', proposalFinalReview.report.trim() || '尚未检查当前整稿，请在提交前完成核验。'),
      );
      if (!state.proposalIndependent) {
        outline.push(item('proposal-module-quality', '章节质量摘要', buildModuleQualitySummary(proposalModuleQualityChecks)));
      }
      outline.push(item('proposal-submit-note', '提交前核验提示', buildSubmitChecklist(proposalVisualSettings)));
      break;
    case 'fields':
      outline.push(item('form-fields', '申报表填报包', buildFormFieldPackageMarkdown((await client.grantApplication.getFormFields()).mapping), true));
      break;
    case 'template':
      if (!proposalTemplateMapping?.sections.length) throw new Error('请先导入申报模板。');
      outline.push(item('template-matched-package', '按模板栏目填报稿', buildTemplatePackageMarkdown(proposalTemplateMapping), true));
      break;
    case 'quality':
      outline.push(item('quality', '八维检测报告', qualityReport(state), true));
      break;
  }
  if (!outline[0]?.content) throw new Error('请先生成或填写正文。');
  const requestId = `grant-export-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const unsubscribe = client.export.onWordExportProgress(event => {
    if (isCurrentWordExportEvent(event, requestId)) onProgress({ label: event.message, percent: event.progress });
  });
  try {
    const result = await client.export.exportWord({ requestId, document_profile: 'grant-application', project_name: title, outline });
    if (result.canceled) return;
    requireWordExportSuccess(result);
    return result.message || 'Word 已导出';
  } finally {
    unsubscribe();
  }
}

export function qualityReport(state: GrantApplicationState) {
  const draft = state.outputs['review-defense'];
  return state.reviewDefenseReport || (isReviewQualityReportText(draft) ? draft : '');
}

function sanitizeFileTitle(value: string) {
  return String(value || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 80) || '课题申报';
}

function buildExportTitle(copy: { label: string }, projectName: string) {
  return `${sanitizeFileTitle(projectName)}-${copy.label}`;
}

function buildFullExportTitle(projectName: string) {
  return `${sanitizeFileTitle(projectName)}-全流程`;
}

function buildProposalFinalPackageTitle(projectName: string) {
  return `${sanitizeFileTitle(projectName)}-定稿包`;
}

function buildFormFieldPackageTitle(projectName: string) {
  return `${sanitizeFileTitle(projectName)}-填报包`;
}

function buildTemplatePackageTitle(projectName: string) {
  return `${sanitizeFileTitle(projectName)}-模板填报稿`;
}

function normalizeGrantExportMarkdown(markdown: string) {
  let inFence = false;
  return String(markdown || '').split(/\r?\n/).map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    return cleanupGrantExportLine(line.replace(
      /^(#{1,6})\s+(?:第[一二三四五六七八九十百千万\d]+[章节部分][：:、.\s]*)?(?:(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[.、]\s+)/,
      '$1 ',
    ));
  }).join('\n');
}

function cleanupGrantExportLine(line: string) {
  return line
    .replace(/([\u3400-\u9fff])[\t 　]+(?=[\u3400-\u9fff])/g, '$1')
    .replace(/([\u3400-\u9fff])[\t 　]+([：:，,。；;、！？!?）】》」』])/g, '$1$2')
    .replace(/([（【《「『])[\t 　]+(?=[\u3400-\u9fff])/g, '$1')
    .replace(/\*\*([\u3400-\u9fff])[\t 　]+(?=[\u3400-\u9fff])/g, '**$1')
    .replace(/([\u3400-\u9fff])[\t 　]+(?=[\u3400-\u9fff][^*]*\*\*)/g, '$1');
}

function isReviewQualityReportText(value: string) {
  const text = String(value || '').trim();
  if (!text) return false;
  const hitCount = [
    /八维检测/,
    /文本质量参考分/,
    /总体评分参考/,
    /总体判断/,
    /修改优先级/,
    /不代表.*(立项|评审)/,
  ].filter((pattern) => pattern.test(text)).length;
  return hitCount >= 2 && !/答辩问题|参考回答|答辩问答|实施管理建议/.test(text);
}

export function getPanelExportOutput(panel: GrantApplicationPanel, output: string) {
  if (panel === 'review-defense' && isReviewQualityReportText(output)) return '';
  return output.trim();
}

function buildModuleQualitySummary(qualityChecks: Record<GrantProposalModuleKey, GrantProposalModuleQuality>) {
  const statusLabels: Record<GrantProposalModuleQuality['status'], string> = {
    unchecked: '未检查',
    pass: '通过',
    warning: '需补充',
    risk: '高风险',
  };
  const lines = proposalModuleDefinitions.map((module) => {
    const quality = qualityChecks[module.key];
    const score = quality.score ? `，参考分：${quality.score}` : '';
    const summary = quality.summary ? `，结论：${quality.summary}` : '';
    return `- ${module.label}：${statusLabels[quality.status]}${score}${summary}`;
  });
  return ['# 章节质量摘要', '', ...lines].join('\n');
}

function buildFormFieldPackageMarkdown(mapping: GrantFormFieldMapping) {
  const statusLabels: Record<GrantFormFieldItemStatus, string> = {
    ready: '已填写',
    missing: '缺失',
    verify: '待核验',
    too_long: '过长',
  };
  const fieldSections = mapping.fields.flatMap((field) => [
    `## ${field.label}`,
    '',
    `- 状态：${statusLabels[field.status]}`,
    `- 字数：${field.length}`,
    `- 注意事项：${field.note}`,
    '',
    '### 推荐填报内容',
    '',
    field.content || '需补充',
    '',
  ]);
  return [
    '# 申报表填报包',
    '',
    '## 基本信息',
    '',
    `- 课题级别：${mapping.profile.level || '需补充'}`,
    `- 学科领域：${mapping.profile.discipline || '需补充'}`,
    `- 研究方向：${mapping.profile.direction || '需补充'}`,
    `- 当前阶段：${mapping.profile.stage || '需补充'}`,
    `- 截止时间：${mapping.profile.deadline || '需补充'}`,
    '',
    '## 字段概览',
    '',
    `- 字段总数：${mapping.summary.total}`,
    `- 已填写：${mapping.summary.ready}`,
    `- 缺失：${mapping.summary.missing}`,
    `- 待核验：${mapping.summary.verify}`,
    `- 过长：${mapping.summary.too_long}`,
    '',
    ...fieldSections,
    '## 使用提示',
    '',
    '导入线上申报系统前，请逐项核对事实、政策文件、文献、成果、字数限制和申报模板格式。',
  ].join('\n');
}

type GrantFormFieldItemStatus = GrantFormFieldMapping['fields'][number]['status'];

export function templateStatusLabel(status: GrantProposalTemplateMapping['sections'][number]['status']) {
  const labels = {
    matched: '已匹配',
    missing: '缺失',
    unmatched: '未匹配',
    verify: '待核验',
    too_long: '过长',
  };
  return labels[status] || '未匹配';
}

function buildTemplatePackageMarkdown(mapping: GrantProposalTemplateMapping) {
  const sectionBlocks = mapping.sections.flatMap((section) => [
    `## ${section.title}`,
    '',
    `- 匹配状态：${templateStatusLabel(section.status)}`,
    `- 匹配字段：${section.matchedFieldLabel || '未匹配'}`,
    `- 字数：${section.length}`,
    `- 注意事项：${section.note}`,
    section.instruction ? `- 模板说明：${section.instruction}` : '',
    '',
    '### 推荐填报内容',
    '',
    section.content || '需人工补充',
    '',
  ].filter(Boolean));

  return [
    '# 按模板栏目填报稿',
    '',
    `模板文件：${mapping.fileName || '未命名模板'}`,
    '',
    '## 匹配概览',
    '',
    `- 栏目总数：${mapping.summary.total}`,
    `- 已匹配：${mapping.summary.matched}`,
    `- 缺失：${mapping.summary.missing}`,
    `- 待核验：${mapping.summary.verify}`,
    `- 过长：${mapping.summary.too_long}`,
    `- 未匹配：${mapping.summary.unmatched}`,
    '',
    ...sectionBlocks,
    '## 使用提示',
    '',
    '本文件按导入模板栏目顺序整理，尚未直接写回原始模板。复制到正式申报表前，请核对栏目名称、字数限制、表格格式和需人工补充项。',
  ].join('\n');
}

function buildSubmitChecklist(settings: GrantProposalVisualSettings) {
  return [
    '# 提交前核验提示',
    '',
    '- 核对申报通知、课题指南、申报表模板和字数限制。',
    '- 核对政策、文献、数据、成果、团队基础和单位信息，删除无法证明的表述。',
    '- 检查全文中的“需补充”“待核验”“未填写”，提交前必须处理。',
    '- 检查题目、研究目标、研究内容、研究方法、实施计划和预期成果是否前后一致。',
    settings.useMermaid || settings.useTechnicalDiagram
      ? '- 检查 Mermaid 图、研究框架图和技术路线图是否与正文一致，图中不要出现正文没有支撑的信息。'
      : '- 当前未启用图示增强。如申报模板要求技术路线图，请单独补充。',
    settings.useAiImage
      ? '- AI 配图提示词仅用于生成示意图，提交前需确认申报模板是否允许配图。'
      : '- 当前未启用 AI 生图提示词。一般申报书不建议添加装饰性图片。',
    '- Word 导出后请人工检查页眉页脚、表格、标题层级、编号和 Mermaid 转图效果。',
  ].join('\n');
}
