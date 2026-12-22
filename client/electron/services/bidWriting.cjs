// 正文表达检查只产生待复核的线索。保留原文作定位依据，归一化结果不进入正文。
const { repeatedParagraphs } = require('../../src/shared/utils/expansionText.mjs');

const synonyms = [
  ['项目团队', '实施团队', '项目小组', '项目组'],
  ['我方', '本公司', '我公司', '我单位', '本单位'],
  ['用户', '客户', '使用方'],
  ['定期', '周期性', '按期'],
  ['建立', '构建', '搭建'],
  ['编制', '制定', '制订'],
  ['收集', '采集', '搜集'],
  ['梳理', '整理'],
  ['核对', '核查', '检查', '查验'],
  ['反馈', '回馈'],
  ['提交', '报送', '递交'],
  ['记录', '登记', '记载'],
  ['跟踪', '追踪', '跟进'],
  ['整改', '改正', '修正'],
  ['及时', '尽快', '第一时间'],
  ['完成', '办结'],
  ['确保', '保证', '保障'],
  ['提升', '提高'],
  ['持续', '不断'],
  ['发现', '识别'],
  ['处理', '处置'],
  ['运行', '运转'],
  ['稳定', '平稳'],
  ['人员分工', '责任分工'],
  ['时间安排', '时间节点'],
  ['工作', '任务'],
  ['有序推进', '有序开展'],
  ['之前', '前'],
  ['各个', '各'],
];
const words = new Map(synonyms.flatMap((group) => group.map((word) => [word, group[0]])));
const alternatives = new RegExp([...words.keys()].sort((a, b) => b.length - a.length).join('|'), 'g');

// 数量、时间单位、比较方向、否定或适用条件不同的相似句不建议合并。
const qualifiers =
  /不超过|不少于|不低于|不高于|不得|不能|不含|无需|必须|至少|至多|超过|低于|高于|仅限|除外|除非|否则|若|如果|不|未|无|[<>≥≤=]|允许|禁止|以上|以下|以内|以外|工作日|自然日|每(?:个)?(?:天|日|周|月|年|季度|小时|分钟|次)|[a-z]+|[+-]?\d+(?:\.\d+)?(?:%|个?(?:工作日|自然日|天|日|周|月|年|季度|小时|分钟|秒|人|台|次|套|份))?|[一二三四五六七八九十百千万两半]{1,16}(?:个)?(?:工作日|自然日|天|日|周|月|年|季度|小时|分钟|秒|人|台|次)/gi;
const slogans =
  /高度重视|全力以赴|保驾护航|精益求精|竭诚服务|以人为本|客户至上|用户至上|质量第一|服务至上|凝心聚力|不遗余力|多措并举|扎实推进|统筹兼顾|齐抓共管|群策群力|开拓创新|锐意进取|携手共进|共创辉煌|合作共赢|再上新台阶|赋能发展|不忘初心|砥砺前行|一如既往|始终如一|尽善尽美/g;
const intent = /承诺|确保|保证|保障|我(?:方|公司|单位|们)将|本公司将|竭诚为|全力|务必/;
const vague =
  /优质高效|优质|高质量|高水平|一流|最优|最佳|最好的|尽最大努力|尽快|及时(?!间|限|长|效|段|序|延|点|机)|第一时间|全方位|全力配合|积极配合|全力支持|切实做好|扎实做好|圆满完成|顺利(?:实施|开展|完成|推进|交付|进行)|保质保量|万无一失|绝对安全|满意(?:的服务|度)?|稳定运行|平稳运行|完全满足|全面满足|完全响应|全面响应|严格履行|严格按照[^。！？]{0,20}要求执行/;
const specific =
  /[0-9０-９一二三四五六七八九十百两半]{1,16}(?:个)?(?:工作日|自然日|小时|天|周|月|日|年|分钟|秒|次|人|名|台|%|％)|每(?:个)?(?:工作日|天|日|周|月|季度|年|班次)|按(?:日|周|月|季度|年)|[0-9]×[0-9]|[《》]|(?:提交|报送|出具|形成|签署|登记|填写|生成|编制|制定|提供|保存|记录|归档|留存|复核|核验|更新|建立).{0,12}(?:计划|方案|记录|报告|台账|清单|工单|日志|资料|表单|凭证|结果|编号|文档|手册|回执|审批单|时间|签字)|通过.{1,18}(?:验证|检测|验收|核验)/;
const protectedText =
  /^(?:图\s*[\d一二三四五六七八九十：:]|表\s*[\d一二三四五六七八九十：:]|示例|举例|例如|原条款|引用|反例|参考案例|招标(?:文件)?(?:要求|原文|条款)|采购(?:需求|文件|要求)|投标人(?:须|应)|供应商(?:须|应)|承诺函|声明函|致[:：])|【待|待填写|固定格式|不得修改|原文如下|逐字响应|[“”「」]|不要使用|避免使用|不得使用|严禁使用|招标原文|以下为原文|原文[：:]|照录|原样保留|承诺书[：:]/;

// 有排版标记时只读取 Markdown 段落。跳过整段引用、代码、表格、链接及图源。
function* prose(content, parser) {
  if (!/[#\x60~<>|\[\]*_]/.test(content) && !/^(?: {4}|\t|[-=]{3,}$)/m.test(content)) {
    yield* content.split(/\r?\n/);
    return;
  }
  function* visit(node) {
    if (node.type === 'paragraph') {
      if (node.children.every((c) => ['text', 'strong', 'emphasis', 'break'].includes(c.type))) {
        yield* content.slice(node.position.start.offset, node.position.end.offset).split(/\r?\n/);
      }
    } else if (['root', 'list', 'listItem'].includes(node.type)) {
      for (const child of node.children) yield* visit(child);
    }
  }
  yield* visit(parser.parse(content));
}

function expression(text) {
  if (specific.test(text.replace(/\s/g, ''))) return;
  const phrases = [...new Set(text.match(slogans))];
  const cue = text.match(vague)?.[0];
  if (cue && intent.test(text) && phrases.length < 2)
    return {
      kind: 'vague',
      title: '疑似空泛承诺',
      detail: `本段使用了“${cue}”等表述，未识别到明确的执行标准或验收凭据。`,
      suggestion: '对照招标要求，写明由谁在什么条件下执行、如何记录和验收。缺少依据的时限或指标请先核实。',
    };
  if (phrases.length >= 2 || /保驾护航|共创辉煌|再上新台阶|砥砺前行/.test(text))
    return {
      kind: 'boilerplate',
      title: '疑似模板化套话',
      detail:
        '本段包含' +
        phrases
          .slice(0, 3)
          .map((p) => '“' + p + '”')
          .join('、') +
        '，请核对这些表述是否说明了具体工作。',
      suggestion: '删减口号，保留与本节相关的工作对象、操作步骤和交付物。没有可核实的信息时请人工补充。',
    };
}

// 只为有共同条件的段落建双字倒排索引。每个词保留最早的参照和最近的候选。
function indexParagraph(postings, key, place) {
  const canonical = key
    .replace(alternatives, (word) => words.get(word))
    .replace(/我们将|我方将|将对|进行|开展|相关|相应|详细|的|并且|以及|对于/g, '');
  const grams = new Set();
  for (let i = 1; i < canonical.length; i++) grams.add(canonical.slice(i - 1, i + 1));
  if (grams.size < 22) return;
  const candidates = new Map();
  const entry = { size: grams.size, place };
  for (const gram of grams) {
    let list = postings.get(gram);
    if (!list) postings.set(gram, (list = []));
    for (const other of list) {
      if (Math.min(grams.size, other.size) < Math.max(grams.size, other.size) * 0.72) continue;
      candidates.set(other, (candidates.get(other) || 0) + 1);
    }
    if (list.length === 32) list.splice(1, 1);
    list.push(entry);
  }
  let best,
    score = 0;
  for (const [other, overlap] of candidates) {
    // Sørensen–Dice 仅用于筛选候选，不把字面相似度当成语义置信度。
    const similarity = (2 * overlap) / (grams.size + other.size);
    if (overlap >= 18 && similarity >= 0.74 && similarity > score) {
      score = similarity;
      best = other.place;
    }
  }
  return best;
}

function conditions(text) {
  const value = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s/g, '')
    .replace(/不遗余力|不忘初心|万无一失/g, '');
  return (value.match(qualifiers) || []).join('|');
}

function nearMatcher() {
  const buckets = new Map(),
    seen = new Set();
  return (text, place) => {
    const raw = text.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const key = raw.replace(/[^\p{L}\p{N}]/gu, '');
    if (key.length < 36 || seen.has(key)) return;
    seen.add(key);
    const signature = conditions(raw);
    const group = buckets.get(signature);
    if (!group) {
      buckets.set(signature, { key, place });
      return;
    }
    if (!group.postings) {
      group.postings = new Map();
      indexParagraph(group.postings, group.key, group.place);
    }
    return indexParagraph(group.postings, key, place);
  };
}

async function writingIssues(chapters, legacy = false) {
  const result = [];
  const add = ({ kind, title, detail, suggestion }, places) =>
    result.push({
      category: 'body',
      level: 'review',
      title,
      detail,
      places,
      source: '',
      writing: legacy ? undefined : { kind, suggestion },
    });
  const location = (chapter, quote, offset = 0) => ({
    id: chapter.id,
    title: chapter.title || chapter.id,
    quote: quote.trim().slice(offset, offset + 240),
  });
  const repair =
    '核对两处的适用范围。保留各节独有的措施和必要承诺，重复的背景可精简或改为指引，招标要求逐项响应的内容应保留。';
  repeatedParagraphs([...chapters.values()], (first, next) => {
    add(
      {
        kind: 'duplicate',
        title: '跨章节重复段落',
        detail: '两处长段落去除空白和常见标点后相同，请核对是否需要重复保留。',
        suggestion: repair,
      },
      [first, next].map((p) => location(chapters.get(p.id), p.paragraph)),
    );
  });
  if (legacy) return result;
  const [{ unified }, { default: parse }, { default: gfm }] = await Promise.all([
    import('unified'),
    import('remark-parse'),
    import('remark-gfm'),
  ]);
  const parser = unified().use(parse).use(gfm);
  const match = nearMatcher();
  let size = 0;
  for (const chapter of chapters.values()) {
    if (!chapter.content?.trim()) continue;
    const flagged = new Set();
    for (const line of prose(chapter.content, parser)) {
      const quote = line.trim();
      const text = quote
        .replace(/[*_]/g, '')
        .replace(/^(?:[-+•★]|\d+[、.])\s*/, '')
        .trim();
      if (text.length < 8 || protectedText.test(text)) continue;
      const place = location(chapter, quote);
      const first = match(text, place);
      if (first)
        add(
          {
            kind: 'near',
            title: '疑似近义重复',
            detail: '两段文字在归并常用近义词后有较多相同的短语，请核对是否重复描述了同一项工作。',
            suggestion: repair,
          },
          [first, place],
        );
      const issue = expression(text);
      if (issue && !flagged.has(text)) {
        flagged.add(text);
        const cue = issue.kind === 'vague' ? vague : slogans;
        const offset = quote.length > 240 ? Math.max(0, quote.search(cue) - 80) : 0;
        add(issue, [location(chapter, quote, offset)]);
      }
    }
    size += chapter.content.length;
    if (size >= 32000) {
      await new Promise((resolve) => setImmediate(resolve));
      size = 0;
    }
  }
  return result;
}
module.exports = { writingIssues, conditions };
