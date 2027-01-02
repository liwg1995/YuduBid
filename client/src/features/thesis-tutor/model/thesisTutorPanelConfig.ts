import { thesisTasks } from '../../../shared/thesisNavigation';
import type { ThesisTutorPanel } from '../types';

export interface ThesisTutorPanelCopy {
  label: string;
  question: string;
  action: string;
  resultTitle: string;
  resultHelp: string;
  guide: string;
  example: string;
  sourcePlaceholder: string;
}

export const panelCopy: Record<ThesisTutorPanel, ThesisTutorPanelCopy> = {
  diagnosis: {
    label: thesisTasks.diagnosis.label,
    question: '论文写到哪一步了？',
    action: '制定计划',
    resultTitle: '写作计划',
    resultHelp: '生成后可继续编辑路径、任务和时间安排。',
    guide: '写下专业、进度和截止时间，看看这周先做什么、还缺哪些材料。还没定题也可以。',
    example: '我是教育学硕士，想研究初中数学作业。还有六周开题，题目没定，每周能用八小时。',
    sourcePlaceholder: '粘贴导师要求、培养方案或开题时间安排。没有材料也可以先制定计划。',
  },
  topic: {
    label: thesisTasks.topic.label,
    question: '想研究什么问题？',
    action: '生成选题方案',
    resultTitle: '选题与开题方案',
    resultHelp: '用于比较候选题、锁定题目并继续扩展开题报告。',
    guide: '说说感兴趣的方向和能拿到的材料，比较可行的题目，再列出开题提纲。',
    example: '我能接触两个初二班级，有一学期的作业记录。请围绕分层作业提出三个题目，比较研究难度。',
    sourcePlaceholder: '粘贴政策文件摘要、案例背景、导师建议、已有题目或可获得数据说明。',
  },
  literature: {
    label: thesisTasks.literature.label,
    question: '想梳理哪方面的文献？',
    action: '生成综述',
    resultTitle: '文献综述工作稿',
    resultHelp: '用于整理检索式、主题分类、综述大纲和综述段落。',
    guide: '输入主题可获得检索词和综述提纲。已有文献时，可以添加摘要或从文献库导入题录。',
    example: '请围绕分层作业与学习投入，列出中英文检索词，按研究方法整理综述提纲。',
    sourcePlaceholder: '粘贴文献标题、作者年份、摘要、核心观点，或从 Zotero/知网导出的题录。',
  },
  methodology: {
    label: thesisTasks.methodology.label,
    question: '打算怎样开展研究？',
    action: '设计研究方案',
    resultTitle: '研究设计方案',
    resultHelp: '用于确认方法路线、样本、变量、数据收集和分析步骤。',
    guide: '描述研究对象和想回答的问题，得到研究方法、样本选择和资料收集建议。',
    example: '想了解分层作业如何影响初中生的学习投入。两个班能做对比研究吗？还需要访谈哪些人？',
    sourcePlaceholder: '粘贴已有变量、假设、问卷草稿、访谈提纲、样本来源或案例资料。',
  },
  data: {
    label: thesisTasks.data.label,
    question: '想用数据验证什么？',
    action: '检查数据',
    resultTitle: '数据与实证预检',
    resultHelp: '用于确认数据是否可用、适合哪些分析、哪些结论不能提前写。',
    guide: '写明数据来源、样本量和字段，先检查数据能回答哪些问题，再选择分析方法。',
    example: '有两个班共 86 人的匿名记录，包含每周作业用时和订正率。能否比较两组的变化？',
    sourcePlaceholder: '粘贴数据字段、变量定义、样本量、问卷题项、公开数据来源、已有统计表或分析结果。',
  },
  charts: {
    label: thesisTasks.charts.label,
    question: '想用图表说明什么？',
    action: '生成图表',
    resultTitle: '图表与模型图',
    resultHelp: '结果会优先输出 Mermaid 代码块，可继续编辑、复制或随 Word 导出转换为图片。',
    guide: '描述要展示的关系，生成可编辑的图。也可以直接选用图表模板。',
    example: '画一张研究流程图，按问卷设计、预测试、正式调查、数据分析、访谈解释的顺序排列。',
    sourcePlaceholder: '粘贴研究问题、变量关系、技术路线、章节目录、数据处理步骤、导师要求或已有图的文字说明。',
  },
  drafting: {
    label: thesisTasks.drafting.label,
    question: '这次想写哪部分初稿？',
    action: '生成初稿',
    resultTitle: '论文初稿',
    resultHelp: '用于核对初稿、补充材料和逐章修改。',
    guide: '添加开题报告或笔记，再写明范围和字数，生成可编辑的初稿。',
    example: '根据参考材料写一版 1,500 字的绪论，讲清研究背景和研究问题，缺材料的地方请标出。',
    sourcePlaceholder: '粘贴开题报告、文献摘要、导师要求、已有目录、数据说明或章节草稿。材料越完整，成稿越贴近论文。',
  },
  writing: {
    label: thesisTasks.writing.label,
    question: '这一章要解决什么问题？',
    action: '撰写章节',
    resultTitle: '章节工作稿',
    resultHelp: '用于继续编辑正文、批注问题、保存版本或导出 Word。',
    guide: '写下本章的目标和要点。各章单独保存，点击章节名即可切换。',
    example: '写第二章的研究现状，按主题比较文献的结论和分歧，最后指出还没有解决的问题。',
    sourcePlaceholder: '粘贴真实文献摘要、引用来源、章节草稿、导师批注意见或数据说明。',
  },
  review: {
    label: thesisTasks.review.label,
    question: '想先改稿，还是准备答辩？',
    action: '生成评审建议',
    resultTitle: '评审与答辩清单',
    resultHelp: '整理修改顺序、答辩问题和自述稿。',
    guide: '添加论文或导师意见，说明想改进的地方，就能得到修改清单或答辩练习题。',
    example: '导师认为样本量偏小。请列出答辩时可能被问到的三个问题，并给出回答思路。',
    sourcePlaceholder: '粘贴导师反馈、论文摘要、目录、正文片段、PPT 内容或自述稿。',
  },
  format: {
    label: thesisTasks.format.label,
    question: '要检查哪段文字？',
    action: '开始检查',
    resultTitle: '格式与表达检查稿',
    resultHelp: '用于逐项修改格式、引用和表达问题，不提供规避检测的方法。',
    guide: '粘贴正文或添加材料，检查格式、引用和重复表达。正式查重率以学校系统为准。',
    example: '请按学校要求检查摘要与参考文献，标出重复表达的段落，并逐条说明怎么改。',
    sourcePlaceholder: '粘贴正文片段、参考文献、学校格式要求、查重报告摘要或 AI 检测反馈。',
  },
};

export const panelOrder = Object.keys(panelCopy) as ThesisTutorPanel[];
export const degreeOptions = ['本科', '硕士', '博士'];
export const degreeTypeOptions = ['学术学位', '专业学位'];
export const stageOptions = ['没方向', '有方向没定题', '题目已定', '正在写卡住了', '快写完需检查'];
export const citationOptions = ['GB/T 7714', 'APA 7th', 'MLA 9th', 'IEEE', 'Chicago', 'Vancouver'];
export const researchTypeOptions = ['未确定', '理论/综述', '案例研究', '问卷实证', '统计/计量', '实验研究', '设计/系统实现', '混合研究'];
export const writingScopeOptions = ['章节初稿', '整篇初稿框架', '摘要与关键词', '绪论初稿', '文献综述初稿', '研究设计初稿', '结论与展望', '按导师意见重写'];
