import type { ThesisTutorState, ThesisTutorCheckItem } from '../types';
import { buildDataPreflight } from './thesisTutorPreflightModel';
import { createLocalCheckItem } from './thesisTutorWorkspaceModel';

export function suggestedChecks(state: ThesisTutorState) {
  const { profile, references, checkItems, feedbackItems, chapters } = state;
  const dataPreflight = buildDataPreflight(state);
  const defaults: Array<Partial<ThesisTutorCheckItem> & { title: string }> = [
    { category: 'format', title: '标题层级、编号和目录一致性', severity: 'high', suggestion: '核对章节标题、目录编号、图表编号和正文标题是否一致。' },
    { category: 'citation', title: '正文引用与参考文献对应关系', severity: 'high', suggestion: '逐条核对正文引用是否进入参考文献列表，参考文献是否在正文出现。' },
    { category: 'citation', title: '参考文献格式', severity: 'medium', suggestion: `按 ${profile.citationFormat || '学校要求'} 检查作者、年份、题名、期刊、页码、DOI 或链接格式。` },
    { category: 'duplication', title: '重复表达和套话段落', severity: 'medium', suggestion: '标记重复定义、重复背景介绍和泛泛表述，合并或改为具体论证。' },
    { category: 'ai_tone', title: 'AI 味与空泛表达', severity: 'medium', suggestion: '检查“具有重要意义”“显著提升”等泛化表达，替换为材料支撑的具体表述。' },
    { category: 'logic', title: '段落衔接和论证闭环', severity: 'high', suggestion: '检查每节是否有问题提出、证据支撑、分析解释和小结回扣。' },
  ];

  const riskyReferenceCount = references.filter((reference) => reference.verificationStatus !== 'verified').length;
  const openFeedbackCount = feedbackItems.filter((item) => item.status !== 'done' && item.status !== 'deferred').length;
  const draftedChapterCount = chapters.filter((chapter) => chapter.draft.trim() || chapter.status === 'drafted' || chapter.status === 'done').length;
  const dynamicChecks: Array<Partial<ThesisTutorCheckItem> & { title: string }> = [
    references.length === 0
      ? { category: 'citation', title: '缺少文献与证据链', severity: 'high', suggestion: '先在文献与证据链中录入真实文献、政策、案例或数据证据，避免正文无依据。' }
      : riskyReferenceCount > 0
        ? { category: 'citation', title: '待核验或慎用证据处理', severity: 'high', suggestion: `当前仍有 ${riskyReferenceCount} 条证据未标记为已核验。正式正文引用前，请补核验来源和备注。` }
        : { category: 'citation', title: '已核验证据使用一致性', severity: 'medium', suggestion: '检查已核验证据是否在正文中有明确用途，避免参考文献堆砌。' },
    dataPreflight.tone !== 'ready'
      ? { category: 'logic', title: '数据真实性与实证边界', severity: 'high', suggestion: `${dataPreflight.summary} 终稿中不得提前写确定性统计结论。` }
      : { category: 'logic', title: '数据分析结果与文字一致', severity: 'high', suggestion: '检查描述统计、相关/回归/访谈编码等结论是否与真实数据或分析结果一致。' },
    chapters.length === 0 || draftedChapterCount === 0
      ? { category: 'logic', title: '章节草稿完整性', severity: 'high', suggestion: '当前章节草稿不足，建议先自动成稿或逐章写作，再进入终稿审查。' }
      : { category: 'logic', title: '章节内容完整性', severity: 'medium', suggestion: `检查 ${draftedChapterCount}/${chapters.length} 个已有章节是否覆盖研究问题、文献、方法、分析和结论。` },
    openFeedbackCount > 0
      ? { category: 'other', title: '导师反馈关闭情况', severity: 'high', suggestion: `还有 ${openFeedbackCount} 条导师反馈未关闭，提交前请逐项处理或记录暂缓原因。` }
      : { category: 'other', title: '导师反馈回看', severity: 'medium', suggestion: '回看导师反馈闭环，确认已处理意见在正文中有对应修改。' },
    { category: 'format', title: '封面、摘要、关键词、目录和致谢完整性', severity: 'medium', suggestion: '按学校模板检查封面信息、摘要关键词、目录、致谢、声明页等是否齐全。' },
  ];

  const existingTitles = new Set(checkItems.map((item) => item.title.trim()));
  return [...defaults, ...dynamicChecks]
    .filter((item) => !existingTitles.has(item.title.trim()))
    .map((item) => ({
      ...createLocalCheckItem(item.title),
      ...item,
      status: 'unchecked' as const,
    }));
}
