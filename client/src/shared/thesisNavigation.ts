import type { ThesisTutorPanel } from './types/contracts/thesisTutor';
import type { SectionId } from './types/navigation';

export const thesisTasks: Record<ThesisTutorPanel, { label: string; description: string }> = {
  diagnosis: { label: '写作计划', description: '启动诊断与时间安排' },
  topic: { label: '选题与开题', description: '确定题目与开题框架' },
  literature: { label: '文献综述', description: '文献检索策略与综述大纲' },
  methodology: { label: '研究设计', description: '研究方法、问卷与技术路线' },
  data: { label: '数据与实证', description: '数据预检与分析方法' },
  charts: { label: '图表与模型图', description: '画图、研究框架与技术路线图' },
  drafting: { label: '自动成稿', description: '基于材料生成论文初稿' },
  writing: { label: '逐章写作', description: '撰写章节正文与批注' },
  review: { label: '评审与答辩', description: '导师反馈、修改清单与答辩准备' },
  format: { label: '格式与查重', description: '引用、排版和重复表达检查' },
};

interface ThesisTaskGroup {
  label: string;
  description: string;
  panels: readonly [ThesisTutorPanel, ...ThesisTutorPanel[]];
}

// 侧栏只选任务组。组内仍使用原来的十个路由，搜索、历史版本和工作稿均可精确定位。
export const thesisTaskGroups: readonly ThesisTaskGroup[] = [
  { label: '开始与选题', description: '定计划、选题、开题', panels: ['diagnosis', 'topic'] },
  { label: '文献与研究', description: '综述、方法、数据', panels: ['literature', 'methodology', 'data'] },
  { label: '论文写作', description: '初稿、章节、图表', panels: ['drafting', 'writing', 'charts'] },
  { label: '修改与答辩', description: '评审、格式与查重', panels: ['review', 'format'] },
];

export function thesisSection(panel: ThesisTutorPanel): SectionId {
  return `thesis-${panel}`;
}

export function thesisGroupFor(panel: ThesisTutorPanel) {
  return thesisTaskGroups.find(group => group.panels.includes(panel))!;
}
