// 只在测试中模拟独立审读。指向首句的引用仍须通过真实的端点与消息核对。
function reviewed(draft) {
  const edges = draft.items?.[0]?.from ? draft.items : draft.messages || (draft.type !== 'network' && draft.links) || [];
  return {issues:[], refs:edges.map(()=>[1])};
}
module.exports = { reviewed };
