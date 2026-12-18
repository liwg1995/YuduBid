import { softwareMode } from './softwareFigures.mjs';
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
  const participants = /交互|时序|发送方|接收方|参与方|数据流|流向|传输/.test(positive) ? positive.match(/(?:围绕|包括|涉及|包含|针对)([^，。；\n]+、[^，。；\n]+)(?=，|。|；|\n|$)/)?.[1]
    .split('、').map(name=>name.trim()).filter(Boolean) : undefined;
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
