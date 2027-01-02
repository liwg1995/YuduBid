import type { SectionId } from '../../shared/types/navigation';
import { unwrapMarkdownDocument } from '../../shared/utils/markdownDocument.mjs';
import type { GrantApplicationPanel, GrantApplicationProfile, GrantApplicationState, GrantProposalModuleKey } from './types';

export const defaultProfile: GrantApplicationProfile = {
  level: '市级', discipline: '教育学', stage: '准备申报', direction: '', deadline: '', sourceNotes: '',
};

export const panelOrder: GrantApplicationPanel[] = ['diagnosis', 'topic-policy', 'proposal', 'review-defense'];

export const panelCopy: Record<GrantApplicationPanel, {
  section: SectionId; label: string; question: string; placeholder: string; material: string;
  result: string; action: string; check: string;
}> = {
  diagnosis: {
    section: 'grant-diagnosis', label: '启动诊断', question: '这次申报有什么困难？',
    placeholder: '例如，月底截止，已有两年的学生作业记录，还缺哪些申报材料？',
    material: '申报通知、指南、学校要求或团队情况', result: '诊断结论', action: '开始诊断',
    check: '核对申报资格、材料缺口和截止日期。',
  },
  'topic-policy': {
    section: 'grant-topic-policy', label: '选题与政策', question: '想研究什么问题？',
    placeholder: '例如，比较不同难度的作业对学习反馈的影响，推荐三个可操作的题目。',
    material: '申报指南、政策原文、文献摘要或实践案例', result: '选题方案', action: '生成选题方案',
    check: '确认研究对象、样本来源，逐条核实政策出处。',
  },
  proposal: {
    section: 'grant-proposal', label: '申报书撰写', question: '申报书有哪些撰写要求？',
    placeholder: '例如，控制在 3000 字以内，突出研究方法和一学年的实施计划。',
    material: '已有草稿、团队分工、研究基础或成果要求', result: '申报书整稿', action: '生成整稿',
    check: '检查目标、方法与预期成果是否对应，补齐团队和数据依据。',
  },
  'review-defense': {
    section: 'grant-review-defense', label: '评审与答辩', question: '想重点准备哪些答辩问题？',
    placeholder: '例如，从评审角度检查研究的可行性，列出五个可能的追问和回答思路。',
    material: '待评审的申报书、专家意见或答辩要求', result: '评审与答辩稿', action: '生成答辩稿',
    check: '核实答辩依据和成果承诺。评分仅供自查。',
  },
};

export const proposalModuleDefinitions: Array<{ key: GrantProposalModuleKey; label: string; hint: string }> = [
  { key: 'project_name', label: '课题名称', hint: '候选题与推荐题' },
  { key: 'background', label: '研究背景', hint: '政策、问题与价值' },
  { key: 'goals', label: '研究目标', hint: '总体目标与具体目标' },
  { key: 'content', label: '研究内容', hint: '研究任务与产出' },
  { key: 'methods', label: '研究方法', hint: '方法与技术路线' },
  { key: 'innovation', label: '创新点', hint: '特色与创新表达' },
  { key: 'plan', label: '实施计划', hint: '阶段、任务与风险' },
  { key: 'outcomes', label: '预期成果', hint: '成果形式与交付' },
  { key: 'foundation', label: '研究基础', hint: '前期基础与团队' },
  { key: 'guarantee', label: '保障条件', hint: '组织与资源保障' },
];

// 老项目可能按章节分别带有围栏。仅对与章节逐字一致的整稿拆分，保留手工修改的整稿。
export function grantDocumentMarkdown(source: string, modules?: GrantApplicationState['proposalModules']) {
  if (modules && /^(?:`{3,}|~{3,})[ \t]*(?:markdown|md)?[ \t]*\r?$/im.test(source)) {
    const chapters = proposalModuleDefinitions.map(({ key, label }) => ({ label, text: modules[key].trim() })).filter(item => item.text);
    const assemble = (unwrap: boolean) => chapters.map(({ label, text }) =>
      `## ${label}\n\n${unwrap ? unwrapMarkdownDocument(text) : text}`).join('\n\n');
    if (assemble(false) === source.trim()) return assemble(true);
  }
  return unwrapMarkdownDocument(source);
}

export function grantError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  return message.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '') || '操作失败，请重试。';
}
