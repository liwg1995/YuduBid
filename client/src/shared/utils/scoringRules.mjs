// 两端共用同一套成册规则。完整解析仍可查看全部项目，关键项由当前成册范围决定。
export function scopedAnalysisTasks(tasks, mode, scope = 'technical') {
  const withBusiness = scope === 'business' || scope === 'complete';
  const scoped = tasks.map(task => {
    if (task.id === 'techRequirements') return { ...task, required: scope !== 'business' };
    if (task.id === 'businessScoring') return { ...task, required: withBusiness };
    if (task.id === 'responseFileRequirements' && withBusiness) {
      return { ...task, required: true, description: '提取当前成册范围的文件组成、规定表单及响应要求。' };
    }
    return task;
  });
  return mode === 'key' ? scoped.filter(task => task.required) : scoped;
}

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

// 如有独立条件，目录关联和正文复核按相同规则拆分。目录只用于安排写作，复核仍从当前招标原文取证。
export function conditionParts(standard) {
  const compact = text => text.replace(/[\s*|]/g, '');
  const points = /^(?:每(?:项|条|个|提供一项)|各|共|合计|最高|最多|满分|本项|全部满足|满足要求|满足)?(?:可?得|加|计|扣|为|不超过)?\d+(?:\.\d+)?分$/;
  const conjunction = /以及|并且|同时|且|并(?!发|行|联|网|存|入)|和(?!平|谐)|(?<!参)与|(?<!涉|普|触)及(?!时|格|以上|以下|其)/u;
  const parts = standard.replace(/<br\s*\/?>/gi, '\n')
    .split(/[；;。！？、，\n]|,(?!\d{3}(?:\D|$))|[①-⑳]|[（(]\d+[）)]/u)
    .flatMap(part => part.split(conjunction))
    .map(part => part.trim().replace(/^\d+[.．](?!\d)\s*/, ''))
    .filter(part => part && !points.test(compact(part)) &&
      !/^(?:\d+|不得分|不计分|缺项不得分|包括|包含|如下)[：:]?$/.test(compact(part)));
  return parts.length > 1 ? parts : [];
}

export function scoringPoints(rules) {
  return rules.flatMap(({ title, standard, details }, i) => {
    const score = Number(details.match(/【权重\/分值】[ \t*]*[:：][ \t*]*(\d+(?:\.\d+)?)/)?.[1]);
    const source = details.match(/【(?:数据来源|原文位置|来源)】[ \t*]*[:：][ \t*]*([^\n]+)/)?.[1]?.trim();
    const parts = conditionParts(standard);
    const points = parts.length ? parts : [standard || title];
    return points.map((point, j) => ({
      id: `S${i+1}.${j+1}`, group: title, weight: score > 0 ? score / points.length : 1,
      title: title === point ? title : title + ' · ' + point, standard: point, source,
    }));
  });
}
