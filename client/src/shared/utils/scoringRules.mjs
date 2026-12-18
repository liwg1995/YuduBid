// 解析器供清单、语义检查与导出共用，避免加粗、空行导致三处评分项错位。
export function scoringRules(markdown = '') {
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  const matches = [...text.matchAll(/(?:\*\*)?【评分项名称】[ \t*]*[:：][ \t*]*([^\n]*)/g)];
  return matches.map((match, index) => {
    const title = match[1].replace(/\*+\s*$/, '').trim();
    const details = text.slice(match.index + match[0].length, matches[index + 1]?.index ?? text.length).trim();
    const standard =
      /【评分标准】[ \t*]*[:：][ \t*]*([\s\S]*?)(?=(?:\*\*)?【(?:数据来源|权重\/分值|原文位置|来源)】|$)/
        .exec(details)?.[1]
        .replace(/\*+\s*$/, '')
        .trim() || '';
    return { title: title || '未命名评分项', details, standard };
  });
}
