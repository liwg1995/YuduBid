function editFailure(file, action, code, count) {
  const lines = file.content.split(/\r?\n/);
  const tokens = [...new Set((action.find || '').match(/[A-Za-z_$][\w$]{3,}|[\u3400-\u9fff]{2,}/g) || [])]
    .sort((a, b) => b.length - a.length).slice(0, 8);
  const hits = [];
  for (let line = 0; line < lines.length && hits.length < 3; line++) {
    if (tokens.some(token => lines[line].includes(token)) && !hits.some(hit => line < hit.line + 5)) {
      hits.push({ line: line + 1, excerpt: lines.slice(Math.max(0, line - 2), line + 4).join('\n').slice(0, 700) });
    }
  }
  if (!hits.length) hits.push({ line: 1, excerpt: lines.slice(0, 16).join('\n').slice(0, 1200) });
  const error = Error(code === 'FACTORY_EDIT_STALE' ? '文件已变化，请重新读取后修订。'
    : code === 'FACTORY_EDIT_AMBIGUOUS' ? '原文片段出现多次，修改未保存，请使用包含上下文的唯一片段。'
      : '原文片段未匹配，修改未保存，请按当前文件原文修订。');
  error.code = code;
  error.editRecovery = {
    path: action.path, hash: file.hash, matchCount: count, candidates: hits,
    instruction: '本次未写入任何修改。以下均为当前文件原文，优先使用这些片段和最新 hash 构造唯一替换；需要补充上下文时，只读取该位置附近。禁止原样重试失败片段或擅自放宽验收条件。',
  };
  return error;
}
module.exports = { editFailure };
