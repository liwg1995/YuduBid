// 解析器供清单、语义检查与导出共用，避免加粗、空行导致三处评分项错位。
export function scoringRules(markdown = '') {
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  const matches = [...text.matchAll(/(?:\*\*)?【评分项名称】[ \t*]*[:：][ \t*]*([^\n]*)/g)];
  const rules = [];
  const seen = new Map();
  for (const [index, match] of matches.entries()) {
    const title = match[1].replace(/\*+\s*$/, '').trim();
    const details = text.slice(match.index + match[0].length, matches[index + 1]?.index ?? text.length)
      .replace(/【原文第 \d+ 段】\s*$/, '').trim();
    const standard =
      /【评分标准】[ \t*]*[:：][ \t*]*([\s\S]*?)(?=(?:\*\*)?【(?:数据来源|权重\/分值|原文位置|来源)】|$)/
        .exec(details)?.[1]
        .replace(/\*+\s*$/, '')
        .trim() || '';
    const rule = { title: title || '未命名评分项', details, standard };
    if (!title || !standard) {
      rules.push(rule);
      continue;
    }
    // 仅忽略明确标注的出处。分值、额外条件或来源标段不同，仍是独立评分项。
    const sources = [];
    const conditions = details.replace(/^(?:\*\*)?【(?:数据来源|原文位置|来源)】[ \t*]*[:：].*$/gm, line => {
      sources.push(line);
      return '';
    });
    const scopes = sources.join(' ').match(/(?:第\s*)?[一二三四五六七八九十百千零〇两\d]+\s*(?:标段|标包|分包|采购包|包件|包)/g);
    const key = JSON.stringify([title, conditions.trim(), scopes]);
    const previous = seen.get(key);
    if (previous) {
      for (const source of sources) {
        if (!previous.details.split('\n').includes(source)) previous.details += '\n' + source;
      }
    } else {
      seen.set(key, rule);
      rules.push(rule);
    }
  }
  return rules;
}
