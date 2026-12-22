import { directedKinds, softwareMode } from './softwareFigures.mjs';
// 先按分句处理否定，防止图型匹配抢先命中被排除的图名。正文提示仍保留完整要求。
function drawingIntent(direction) {
  const positive = [];
  let prohibited = false;
  let requested = false;
  let explicit = '';
  const clauses = direction.split(/[，,。！？；;\n]|(?=改用|改为|改成|换成|换用|而是|只画|只绘制)/);
  for (const clause of clauses) {
    const text = clause.trim();
    if (!text) continue;
    const negative = /(?:不要|无需|不必|禁止|取消|不需要|不再|不用|不允许|勿|不(?=配|插|用|加|画|绘|出|生成|提供|添加|含|带))\s*(?!(?:遗漏|漏掉|删|少于|低于|超过|改变|修改|保留原文))[^，。；\n]{0,18}图|(?:只写|仅写|只要|仅需)(?:纯)?文字/.test(text);
    if (negative) {
      prohibited = true;
      continue;
    }
    positive.push(text);
    if (/^(?:请)?(?:改用|改为|改成|换成|换用|而是|只画|只绘制).*图/.test(text)) explicit = text;
    if (explicit || /(?:画|绘制|绘出|生成|添加|提供|补充|采用|使用|保留|换成|只要|需要|请用|^用)[^图]{0,12}图/.test(text)) requested = true;
  }
  const included = positive.join('，');
  return { noFigure: prohibited && !requested, figureDirection: explicit || included, positive: included, requested };
}

// 只约束点名的交互对象。“模块内部包括…”后的功能清单不能成为跨模块连线端点。
function interactionParticipants(text) {
  if (!/交互|时序|协作图|发送方|接收方|参与[方者]|数据流|流向|传输|连线/.test(text)) return;
  const clauses = text.split('，').filter(clause=>clause.includes('、'));
  for (const rule of [
    /(?:参与方|参与者|连线端点|交互对象|交互双方)\s*(?:分别为|为|是|包括|包含|有|[：:])\s*[：:]?(.+)$/,
    /(?:(?:[两二三四五六七八九十\d]+[大个]?|主要|核心|一级|顶层|各)(?:模块|子系统)|主模块)\s*(?:分别为|为|是|包括|包含|有|[：:])\s*[：:]?(.+)$/,
    /(?:围绕|涉及|针对)(.+)$/,
  ]) {
    for (const clause of clauses) {
      const list = clause.match(rule)?.[1];
      if (!list?.includes('、') || /内部(?:包括|包含|涉及|有)|子功能|功能清单/.test(clause)) continue;
      const names = list.trim().replace(/(?:之间|间)的?(?:信息|数据)?(?:交互|流向|交换|传输)(?:关系|图|设计)?$/, '')
        .replace(/(?:这|等)?[两二三四五六七八九十\d]+[大个]?(?:模块|子系统|参与方|对象)$/, '')
        .split('、').map(s=>s.trim()).filter(Boolean);
      if (names.length > 1) return [...new Set(names)];
    }
  }
}

export function participantProblem(kind, names, source) {
  if (!names?.length || !directedKinds.includes(kind)) return '';
  if (names.length < 2 || names.length > 6)
    return `指定了 ${names.length} 个参与方，每张图需要 2 至 6 个。请调整绘图方向，只列主模块或分图绘制。`;
  if (names.some(name=>[...name].length > 16)) return '参与方名称最多 16 字，请使用正文中的短名称。';
  const compact = s=>s.normalize('NFKC').replace(/\s/g,'');
  const text = compact(source);
  const missing = names.find(name=>!text.includes(compact(name)));
  return missing ? `绘图依据中找不到参与方「${missing}」，请核对原文名称或调整绘图方向。` : '';
}

export function moduleInteraction(direction) {
  return /(?:模块|子系统)(?:之间|间)(?:的)?(?:信息|数据)?(?:交互|交换|流向)|跨模块(?:信息|数据)?交互/.test(direction)
    && /子模块|子功能|模块内部|内部(?:包含|包括)/.test(direction);
}

// 逐节确认的图型在全局未变时保留。修改全局后采用新选择，逐线表必须使用连线图。
export function retrySvgMode(current = 'auto', previous, failed, paired, direction) {
  let mode = current === previous && failed ? failed : current;
  if (mode === 'auto' && moduleInteraction(direction)) mode = 'moduleExchange';
  if (paired && !directedKinds.includes(mode)) return directedKinds.includes(failed) ? failed : 'sequence';
  return mode;
}

// 只在本节明确指定篇幅时提取概述目标，不让其他章节或全局补充说明改变替换范围。
export function directionDetails(direction, scoped = direction) {
  const clause = scoped.split(/[。！？；;\n]/).find(text =>
    /概括|概述|简述|摘要|总结|压缩|精简/.test(text) && /\d\s*字/.test(text)
    && !/新增|追加|补充|至少|不少于/.test(text));
  const words = Number(clause?.match(/(?:^|[^\d])([1-9]\d{1,3})\s*字/)?.[1]);
  const summaryWords = words && words <= 5000 ? words : undefined;
  // “图表”同时约束两项。单独禁图或禁表仍然允许用户保留另一项。
  const noTable = /(?:不要|不需要|不必|无需|不用|禁止|不再|取消|不允许|勿|不)\s*(?:新增|添加|补充|使用|附|配|加|插入|生成|做|制|输出|提供|出现|包含|含|带)?\s*(?:任何|新的|额外的)?\s*(?:图(?:片|示)?\s*(?:和|、|或|与|以及|及)?\s*)?表(?:格|单)?(?=[，,。！？；;、\s]|$)|(?:只写|仅写|只要|仅需)(?:纯)?文字/.test(direction);
  const { noFigure, figureDirection, positive, requested } = drawingIntent(direction);
  const wantsFigure = !noFigure && (requested || !!softwareMode(positive) || /(?:配|附|出|画|绘制|绘|绘出|画出|生成|添加|提供|补充)[^。；，\n]{0,12}图|流向图|数据流图|时序图|逐线(?:说明)?表/.test(positive));
  const flowTable = !noTable && wantsFigure && /流向|数据流|交互|时序|逐线表/.test(positive) &&
    /每条线|连线|逐条|逐线|箭头|每条边/.test(positive) && /用表|列表|表格|制表|逐线(?:说明)?表|连线说明表/.test(positive);
  const participants = interactionParticipants(positive);
  return {direction,figureDirection,summaryWords,noFigure,noTable,wantsFigure,flowTable,participants};
}

export function expansionDirections(sections, requirement, sectionOptions = {}) {
  const headings = sections.map(({id, title}) => {
    const text = title.trim().replace(/．/g, '.');
    const number = text.match(/^\d+(?:[.-]\d+)*(?![\d.-])/)?.[0];
    const name = text.slice(number?.length || 0).replace(/^[、.\s]+/, '').split(/[（(]/)[0].trim();
    return {id, name, number};
  });
  const common = [], specific = new Map();
  let current;
  for (const sentence of requirement.split(/(?<=[。！？；;\n])/)) {
    const text = sentence.trim().replace(/．/g, '.').replace(/^(?:关于|针对|对于|请将|请把|请对|第)\s*/, '');
    if (!text) continue;
    const number = text.match(/^\d+(?:[.-]\d+)+(?![\d.-])|^\d+(?=[、：:\s])/)?.[0];
    const short = text.match(/^(.{2,40}?)这(?:一|个|层|节|章)/)?.[1];
    const matches = headings.filter(h => number ? h.number === number :
      h.name && (text.startsWith(h.name) || (short && h.name.startsWith(short))));
    const best = matches.filter(h => number || !matches.some(other => other.name.length > h.name.length && text.startsWith(other.name)));
    if (best.length === 1) current = best[0].id;
    else if (number || matches.length || /^(?:请)?(?:全篇|全文|全局|整体要求|统一要求|共同要求|所有章|所有小节|全部章|各章|每章|每节|通用要求)/.test(text)) current = undefined;
    // 有明确章节的连续句沿用该章，出现下一章或全局标记再切换。
    if (current) specific.set(current,(specific.get(current) || '') + sentence);
    else if (!number) common.push(sentence);
  }
  return new Map(headings.map(({id}) => {
    const local = [specific.get(id), sectionOptions[id]?.direction].filter(Boolean).join('。');
    const direction = [common.join('').trim(), local].filter(Boolean).join('。');
    const scoped = local || (sections.length===1 ? direction : '');
    const details = directionDetails(direction, scoped);
    // 全局配图要求适用于普通小节，概述只有本节明确要求配图时才参与。
    const overviewFigure = details.wantsFigure && !!scoped && (scoped === direction || directionDetails(scoped).wantsFigure);
    return [id, {...details,overviewFigure}];
  }));
}
