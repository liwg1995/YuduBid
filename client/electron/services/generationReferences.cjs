// 开始任务前统一核对文档状态。扩写同时拿到同一批已验证的条目，避免检查后又读到旧稿。
function inspectReferences(knowledgeBase, ids, names = {}) {
  const missing = [], records = [];
  if (!ids?.length) return { missing, records };
  let documents = [];
  try {
    documents = knowledgeBase?.list?.().documents || [];
  } catch {
    console.warn('[generation-references] 无法读取资料清单');
  }
  const byId = new Map(documents.map(doc => [doc.id, doc]));
  for (const [index, id] of ids.entries()) {
    const document = byId.get(id);
    const name = document?.file_name || names[id] || `第 ${index + 1} 份参考文档`;
    let reason;
    try {
      if (document && document.status !== 'success') reason = document.status === 'error' ? '处理失败' : '尚未处理完成';
      else if (!document && knowledgeBase?.list) reason = '已移除或不可用';
      else {
        const items = knowledgeBase?.readItems?.(id)?.filter(item =>
          item.id && item.title?.trim() && (item.resume || item.summary)?.trim() && item.content?.trim());
        if (!items?.length) reason = '没有可引用的条目';
        else for (const item of items) records.push({ documentId:id, document:name, id:item.id, title:item.title, content:item.content });
      }
    } catch {
      reason = '无法读取';
    }
    if (reason) missing.push({ id, name, reason });
  }
  return { missing, records };
}

function missingReferences(knowledgeBase, ids, names) {
  return inspectReferences(knowledgeBase, ids, names).missing;
}

module.exports = { missingReferences, inspectReferences };
