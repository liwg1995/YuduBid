import type { FactorySopDraft, FactorySopNode } from '../../shared/types/factoryRequirements';
import { factoryDisplayName } from './factoryDisplayName';

// 对齐主进程 displayStage。沿用旧模板的节点 ID，不改动保存的模板。
export function factorySopStageName(node: Pick<FactorySopNode, 'id' | 'name'>) {
  if (node.id === 'accept') return '交付复核';
  if (node.id === 'mr') return '准备交付说明';
  return factoryDisplayName(node.name);
}

export function factorySopSequence(draft: FactorySopDraft): FactorySopNode[] {
  const result: FactorySopNode[] = [];
  let node = draft.workflow.nodes.find(item => !draft.workflow.edges.some(edge => edge.target === item.id));
  while (node && result.length < draft.workflow.nodes.length) {
    result.push(node);
    const next = draft.workflow.edges.find(edge => edge.source === node!.id && edge.when === 'success');
    node = draft.workflow.nodes.find(item => item.id === next?.target);
  }
  return result;
}
export function moveFactorySopNode(draft: FactorySopDraft, id: string, predecessor: string): FactorySopDraft {
  const list = factorySopSequence(draft);
  const core = ['clarify', 'requirements_check', 'design', 'design_check', 'test_design', 'development_check', 'implement', 'review', 'test', 'accept', 'mr', 'deliver'];
  const node = list.find(item => item.id === id);
  if (!node || core.includes(id) || !['agent','script','sop','preview'].includes(node.type) || node.parallelGroup) throw Error('只能调整个人辅助节点的执行顺序。');
  const remaining = list.filter(item => item.id !== id);
  const index = remaining.findIndex(item => item.id === predecessor);
  const review = remaining.findIndex(item => item.id === 'review');
  if (index < 0 || index >= review) throw Error('辅助节点必须在需求定型之后、独立评审之前执行。');
  if(remaining[index].parallelGroup&&remaining[index].parallelGroup===remaining[index+1]?.parallelGroup)throw Error('不能把顺序节点插入并行组中间。');
  remaining.splice(index + 1, 0, node);
  const next = structuredClone(draft);
  next.workflow.nodes = remaining.map(item => structuredClone(item));
  next.workflow.edges = remaining.slice(1).map((item, i) => ({ id: 'e-' + i, source: remaining[i].id, target: item.id, when: 'success' }));
  return next;
}
export function setFactorySopParallel(draft: FactorySopDraft, id: string, enabled: boolean): FactorySopDraft {
  const next = structuredClone(draft), list = factorySopSequence(next), index = list.findIndex(node => node.id === id);
  const core = ['clarify','requirements_check','design','design_check','test_design','development_check','implement','review','test','accept','mr','deliver'];
  const node = list[index], previous = list[index-1];
  if (!node || node.type !== 'agent' || core.includes(node.id) || !previous || previous.type !== 'agent' || core.includes(previous.id)) throw Error('请选择两个相邻的个人辅助节点。');
  if (enabled) {
    const old = node.parallelGroup, group = previous.parallelGroup || 'parallel_' + crypto.randomUUID().slice(0,8);
    const members = list.filter(item=>item.id===node.id||item.id===previous.id||Boolean(old&&item.parallelGroup===old)||item.parallelGroup===group);
    if (members.length>4) throw Error('每个并行组最多4个辅助节点。');
    members.forEach(item=>{item.parallelGroup=group;});
  } else {
    const old = node.parallelGroup, group = 'parallel_' + crypto.randomUUID().slice(0,8);
    for(let i=index;old&&i<list.length&&list[i].parallelGroup===old;i++)list[i].parallelGroup=group;
  }
  for(const item of list)if(item.parallelGroup&&list.filter(member=>member.parallelGroup===item.parallelGroup).length<2)delete item.parallelGroup;
  return next;
}
