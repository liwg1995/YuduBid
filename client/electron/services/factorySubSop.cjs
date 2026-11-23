const { createHash } = require('node:crypto');
const clone = value => JSON.parse(JSON.stringify(value));

function validateSubSop(reference, strict = true) {
  if (!reference || typeof reference.workflowId !== 'string' || typeof reference.input !== 'string' || reference.input.length > 2000) throw Error('子SOP配置无效，补充要求限2000字。');
  if (!strict && !reference.workflowId) return;
  if (!/^(?:custom-[a-f\d-]{36}|[a-z][a-z0-9-]{0,79})$/i.test(reference.workflowId) || !Number.isInteger(reference.version) || reference.version < 1) throw Error('请选择子SOP及已发布版本。');
  if (!/^[a-z][a-z0-9_-]{0,79}\.md$/i.test(reference.output || '')) throw Error('请选择子SOP交接产物。');
}

function freezeSubSops(selected, resolve, chain = [], budget = { nodes: 0 }) {
  const result = clone(selected), id = result.workflow.id;
  if (chain.includes(id)) throw Error('子SOP不能循环引用流程。');
  if (chain.length >= 6) throw Error('子SOP嵌套不能超过6层。');
  budget.nodes += result.workflow.nodes.length;
  if (budget.nodes > 120) throw Error('展开后的子SOP总节点不能超过120个。');
  for (const node of result.workflow.nodes) {
    delete node.sopSnapshot;
    if (node.type !== 'sop') continue;
    validateSubSop(node.subflow);
    const child = resolve(node.subflow.workflowId, node.subflow.version);
    node.subflow.name = child.workflow.name;
    if (!child.workflow.nodes.some(item => item.artifactOutputs?.some(output => output.path === node.subflow.output))) throw Error('所选子SOP版本没有声明交接产物：' + node.subflow.output);
    node.sopSnapshot = freezeSubSops(child, resolve, [...chain, id], budget);
  }
  if (chain.length === 0 && JSON.stringify(result).length > 2000000) throw Error('子SOP快照超过2MB，请缩小流程。');
  return result;
}

// Share source/ with the parent, while keeping each child's documents distinct.
function namespaceSubSop(selected, childId) {
  const result = clone(selected), mapping = {};
  for (const node of result.workflow.nodes) for (const output of node.artifactOutputs || []) {
    mapping[output.path] = 'sop_' + childId.replace(/-/g, '').slice(0,12) + '_' + output.path.slice(0,-3).slice(0,40) + '_' + createHash('sha256').update(output.path).digest('hex').slice(0,6) + '.md';
  }
  const replace = text => text.replace(/[a-z][a-z0-9_-]{0,79}\.md/gi, name => mapping[name] || name);
  for (const node of result.workflow.nodes) for (const output of node.artifactOutputs || []) output.path = mapping[output.path];
  for (const role of result.roles) role.prompt = replace(role.prompt);
  return { ...result, artifactMapping: mapping };
}

function subSopContext(value) {
  return value.parentRequirementId ? '\n当前为子流程，阶段文档路径映射：'+JSON.stringify(value.artifactMapping)+'。父流程交接资料及补充要求：'+JSON.stringify(value.parentHandoff)+'。继续使用这些资料和当前源码，不得改写父流程前序文档。' : '';
}

module.exports = { validateSubSop, freezeSubSops, namespaceSubSop, subSopContext };
