import { normalizeClause, plain } from './bidText.mjs';

// 只把可唯一定位的实现/应答章节作为正文范围。目录用于补充编号，不充当正文。
const heading = /^(#{1,6})\s+(.+)$/;
const topic = /^(功能|性能|接口|安全性|可靠性|保密性|运行环境|自主可控)(?:要求|指标|需求)(?:实现方案|实现|响应|应答)?$/;
const placeholder = /^(?:待补充|待完善|待填写|待编写|略|暂无|[。．.,，、;；:：…_\s—-])+$/;
function parseTitle(raw) {
  const title = raw.replace(/\*/g,'').trim();
  const number = title.match(/^(\d+(?:\.\d+)*)[、.．\s]+/);
  return { title, number:number?.[1], key:title.slice(number?.[0].length || 0).replace(/\s+/g,'') };
}

export function indexResponseSections(tender, bid) {
  const clauses = new Map(), sections = new Map(), toc = new Map(), numbers = new Set();
  const categories = [];
  for (const [i,line] of tender.split(/\r?\n/).entries()) {
    const h = line.trim().match(heading);
    if (h) {
      const depth = h[1].length;
      categories.length = depth;
      categories[depth] = parseTitle(h[2]).key.match(topic)?.[1] ?? categories[depth - 1];
    } else if (categories.at(-1) && line.includes('★')) clauses.set(i+1,categories.at(-1));
  }
  if (!clauses.size) return () => undefined;
  let active, files = 0;
  for (const [i,raw] of bid.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(heading);
    if (!h) {
      const entry = line.match(/^(\d+(?:\.\d+)*)\s+(.{2,60}?)\s+\d{1,5}$/);
      if (entry) {
        numbers.add(entry[1]);
        const key = parseTitle(entry[2]).key;
        toc.set(key,toc.has(key) ? undefined : entry[1]);
      }
      if (active && !placeholder.test(line)) {
        if (/!\[|<img\b|<object\b|扫描件|见附件/i.test(line)) active.media = true;
        else active.hasText = true;
      }
      continue;
    }
    const level = h[1].length;
    if (active && level <= active.level) {
      active.end = i;
      active = undefined;
    }
    const { title, key, number } = parseTitle(h[2]);
    if (/^文件[:：]/.test(key)) files++;
    if (number) numbers.add(number);
    const kind = key.match(topic)?.[1];
    if (active && (!kind || kind === active.kind)) {
      if (active.headings.length < 5) active.headings.push(title);
      // 有实际指标的标题也可能是应答。只有空模板的子标题才可跳过。
      if (/[。；]|[≥≤%]|\d+(?:秒|天|台|个)|支持|承诺|提供|详见/.test(key)) active.hasText = true;
      continue;
    }
    if (!kind) continue;
    if (active) active.end = i;
    active = { kind, title, headings:[title], number:number || toc.get(key), line:i+1, level, hasText:false, media:false };
    sections.set(kind, sections.has(kind) ? undefined : active);
  }
  return (source, reference = '') => {
    const line = Number(source?.match(/招标原文第(\d+)行/)?.[1]);
    const section = sections.get(clauses.get(line));
    if (!section || files > 1) return;
    const refs = reference.match(/\d+(?:\.\d+)+/g) || [];
    const alternate = refs.some(ref => numbers.has(ref) && ref !== section.number && !ref.startsWith(section.number + '.')) ||
      /附件|附录|另见|详见|补充|见[\u4e00-\u9fff]/.test(reference);
    const title = section.number && !section.title.startsWith(section.number) ? section.number + ' ' + section.title : section.title;
    return { title, headings:section.headings, line:section.line, end:section.end ?? Infinity, empty:!section.hasText, media:section.media, alternate };
  };
}

// 历史核验记录也可能有多条候选。只按证据自身的顺序展示，绝不在全文中挑最长的相似段落。
export function readableEvidence(text) {
  return plain(text.replace(/<\/t[dh]>/gi,' | ').replace(/^\s*#{1,6}\s+/gm,'')).trim();
}
export function repeatsRequirement(answer, requirement) {
  return normalizeClause(answer) === normalizeClause(requirement);
}
