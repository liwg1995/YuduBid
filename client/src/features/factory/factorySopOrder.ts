import type { FactorySopDraft, FactorySopNode } from '../../shared/types/factoryRequirements';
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
  const core = ['clarify', 'design', 'implement', 'review', 'test', 'accept', 'mr', 'deliver'];
  const node = list.find(item => item.id === id);
  if (!node || core.includes(id) || node.type !== 'agent') throw Error('只能调整个人辅助节点的执行顺序。');
  const remaining = list.filter(item => item.id !== id);
  const index = remaining.findIndex(item => item.id === predecessor);
  const review = remaining.findIndex(item => item.id === 'review');
  if (index < 0 || index >= review) throw Error('辅助节点必须在需求定型之后、独立评审之前执行。');
  remaining.splice(index + 1, 0, node);
  const next = structuredClone(draft);
  next.workflow.nodes = remaining.map(item => structuredClone(item));
  next.workflow.edges = remaining.slice(1).map((item, i) => ({ id: 'e-' + i, source: remaining[i].id, target: item.id, when: 'success' }));
  return next;
}
