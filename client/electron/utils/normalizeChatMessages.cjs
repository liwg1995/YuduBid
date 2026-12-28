function normalizeChatMessages(messages) {
  const source = Array.isArray(messages) ? messages : [];
  const systemContent = source
    .filter((message) => message?.role === 'system')
    .map((message) => message.content)
    .filter((content) => Array.isArray(content) ? content.length > 0 : typeof content === 'string' && content.trim());
  if (!systemContent.length) return source.filter((message) => message?.role !== 'system');

  const content = systemContent.some(Array.isArray)
    ? systemContent.flatMap((part, index) => [
      ...(index ? [{ type: 'text', text: '\n\n' }] : []),
      ...(Array.isArray(part) ? part : [{ type: 'text', text: part }]),
    ])
    : systemContent.join('\n\n');
  return [
    { role: 'system', content },
    ...source.filter((message) => message?.role !== 'system'),
  ];
}

// 分组预估与实际发出请求前的上下文检查共用输出预留规则。
function textInputTokenLimit(contextTokens, outputTokens) {
  const limit = Number(contextTokens);
  if (!limit) return Infinity;
  return limit - Math.min(Number(outputTokens) || 1024, Math.floor(limit / 2));
}

module.exports = { normalizeChatMessages, textInputTokenLimit };
