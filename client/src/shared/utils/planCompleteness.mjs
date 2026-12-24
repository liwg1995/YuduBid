import { bodyBlocks, normalizeClause, phrases } from './bidText.mjs';

const topics = /功能|性能|架构|部署|安装|调试|接口|安全|保密|环境|运维|运行|迁移|实施|开发|培训|服务|交付|验收|进度|质量|测试|控制|技术|保障|应急|设计|配置|维护|管理|标准|工期|施工|建设|集成|组织|售后|风险|备份|恢复|网络|数据|方案/;
const administrative = /投标人须知|投标邀请|招标公告|资格|商务|评标|评分|报价|保证金|目录|索引|偏离表|签字|合同条款|投标文件格式|其他要求|其它要求/;
const empty = /^(?:无|不涉及|不适用|无要求|无需提供|暂无|无此项)[。；;]?$/;
const core = title => normalizeClause(title).replace(/^[\d.、)]+/, '').replace(/(?:实施方案|要求|方案|实现|说明|计划|措施|设计|内容|章节)+$/, '');
const excerpt = text => text.length > 125 ? text.slice(0, 125) + '…' : text;

function tenderTopics(text) {
  const topicsByTitle = new Map();
  function add(title, line, paragraphs = []) {
    title = title.replace(/^[\s\d.、（）()]+/, '').replace(/[：:。；]+$/, '').trim();
    if (title.length < 2 || title.length > 50 || administrative.test(title) || !topics.test(title)) return;
    if (paragraphs.length && paragraphs.every(p => empty.test(p.trim()))) return;
    if (!topicsByTitle.has(title)) topicsByTitle.set(title, { title, line, paragraphs });
  }
  let section;
  function flush() {
    if (section?.paragraphs.length) add(section.title, section.line, section.paragraphs);
  }
  for (const block of bodyBlocks(text)) {
    const { text: value, line } = block;
    if (block.heading) {
      flush();
      section = { title: value, line, paragraphs: [] };
    } else section?.paragraphs.push(value);
    const list = value.match(/(?:技术方案|实施方案|投标方案|技术文件|技术部分)[^。；]{0,16}?(?:包括|包含|涵盖|提供)(?:以下内容)?[：:]?([^。；]+)/);
    if (list) for (const title of list[1].split(/[、,，]/)) add(title, line);
  }
  flush();
  return [...topicsByTitle.values()];
}

// 仅定位章节和可复核的正文。相似措辞、标题或响应表都不能单独证明方案完整。
export function planCompleteness(tender, bid) {
  if (!tender?.trim() || !bid?.trim()) return [];
  const sections = [];
  const index = new Map();
  for (const block of bodyBlocks(bid)) {
    if (block.heading || !sections.length) sections.push({ title: block.section, line: block.line, level: block.level || 1, parts: [] });
    if (block.heading || administrative.test(block.section)) continue;
    const text = normalizeClause(block.text);
    const part = { ...block, normalized: text };
    sections.at(-1).parts.push(part);
    for (const token of phrases(text, 5)) {
      if (!index.has(token)) index.set(token, []);
      index.get(token).push(part);
    }
  }

  return tenderTopics(tender).map(({ title, line, paragraphs }) => {
    const key = core(title) || normalizeClause(title);
    const available = sections.filter(s => !administrative.test(s.title));
    const exact = available.filter(s => core(s.title) === key);
    const matches = exact.length ? exact : available.filter(s => normalizeClause(s.title).includes(key));
    const originals = new Set(paragraphs.map(normalizeClause));
    const meaningful = part => !originals.has(part.normalized) && part.normalized.length >= 28 &&
      !/(?:本节|本章|本部分|内容|方案).{0,14}(?:后续.{0,8}(?:说明|补充|完善)|正在编写|暂未完成|待补充|尚未编写)/.test(part.normalized) &&
      !/^(?:完全)?(?:满足|响应|符合)(?:招标|全部|上述|本项)?要求[。;，,]*$/.test(part.normalized);
    const details = [];
    let parent;
    for (const s of sections) {
      if (parent && s.level <= parent.level) parent = undefined;
      if (!parent && matches.includes(s)) parent = s;
      if (parent) details.push(...s.parts);
    }
    let evidence = details.find(meaningful);
    let status, label, advice;
    if (evidence) {
      status = 'located';
      label = '已定位正文';
      advice = '已找到章节和正文，请核对是否覆盖各项要求。';
    } else if (matches.length) {
      status = 'thin';
      label = '实施细节待核对';
      advice = '仅找到标题、简短应答或与要求相同的文字，请核对实施步骤、方法和交付物。';
      evidence = details[0] || { section: matches[0].title, line: matches[0].line, text: '仅定位到标题' };
    } else {
      const hits = new Map();
      for (const token of phrases([...originals].join('；'), 5)) {
        for (const part of index.get(token) || []) hits.set(part, (hits.get(part) || 0) + 1);
      }
      let best = 0;
      for (const [part, count] of hits) {
        if (count > best) { best = count; evidence = part; }
      }
      if (!evidence && key.length >= 3) evidence = sections.flatMap(s => s.parts).find(part => part.normalized.includes(key));
      status = evidence ? 'review' : 'missing';
      label = evidence ? '相关内容待核对' : '未定位对应章节';
      advice = evidence ? '正文中有相关表述，请核对分散在其他章节的内容。' : '请核对不同命名的章节、图表或附件，确认缺失后再补充。';
    }
    return { title, source: '招标第' + line + '行', status, label, advice,
      location: evidence ? [evidence.section, '投标第' + evidence.line + '行'].filter(Boolean).join(' · ') : '',
      excerpt: evidence ? excerpt(evidence.text) : '' };
  });
}
