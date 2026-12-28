// 只读核查。比对值来自已启用条款，原始引文只供核验，不能再次提取补遗中的旧值。
function readConsistencyBasis(store, state) {
  const tender = state.tenderFile;
  if (!tender) return;
  const unavailable = { warning: '无法读取当前招标依据，请核对文件和标段后刷新。此次只比对正文与全局事实。' };
  try {
    if (tender.writing) {
      const active = store.readWritingBasis?.();
      return active?.id && active.id === tender.writing.id && active.entries?.length
        ? { entries: active.entries }
        : unavailable;
    }
    if (!state.selectedBidSectionId && state.bidSections?.length > 1)
      return { warning: '尚未选择标段，未将多个标段的要求混在一起核查。请先确认适用标段。' };
    if (!store.readTenderMarkdownForGeneration) return;
    const markdown = store.readTenderMarkdownForGeneration();
    return markdown?.trim()
      ? { markdown, title: tender.fileName || '招标文件', scoped: !!state.selectedBidSectionId }
      : unavailable;
  } catch {
    return unavailable;
  }
}

function* fragments(content) {
  let fence,
    comment = false,
    line = 0;
  for (const raw of (content || '').split(/\r?\n/)) {
    line++;
    const marker = raw.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    if (comment || raw.includes('<!--')) {
      comment = raw.lastIndexOf('-->') <= raw.lastIndexOf('<!--');
      continue;
    }
    if (/^\s*(?:>|!?\[.*?\]\(|<|示例|举例|例如|原条款|历史项目|参考案例)/.test(raw)) continue;
    const visible = raw.trim().replace(/^(?:#+|[-+•★]|\d+[、.])\s+/, '');
    for (const part of visible.split(/[。；;！？]|[，,](?!\d)/)) {
      const quote = part.trim();
      if (!quote || quote.length > 240 || /【待|待填|待定|待确认|[×某]{2}|[Xx]{2,}|`/.test(quote)) continue;
      const text = quote
        .replace(/[*_]/g, '')
        .replace(/^(?:★|\d+[、.])/, '')
        .replace(/^\||\|$/g, '')
        .replace(/\s+/g, '')
        .replace(/\|/g, '：')
        .replace(/:/g, '：');
      if (text) yield { quote, text, line };
    }
  }
}

const advice = {
  name: '请按招标文件中的项目全称核对，确认是否误用了其他项目名称或简称。',
  person: '请对照拟派人员表与资信材料，核对同一岗位的人选及分工。',
  period: '请核对起算点、交付范围和最新补遗，统一同一阶段的期限承诺。',
  architecture: '请核对总体技术方案，区分全系统设计与局部模块的架构。',
  performance: '请按相同的测试条件和验收口径核对指标，统一各章承诺。',
};
const personnel =
  /^(?:本项目|项目组)?(项目经理|项目负责人|技术负责人|实施负责人|运维负责人|安全负责人|质量负责人|总工程师|项目总监)(?:为|是|：|由)([\u3400-\u9fff]{2,4}?)(?:担任|先生|女士)?$/;
const period = /^(?:本项目|项目|合同)?(总工期|工期|建设工期|交付期限|交付期|实施周期|质保期限?|投标有效期)(.*)$/;
const performance =
  /^(?:本项目|本系统|系统|平台)?(?:应|可|须|需)?(?:支持)?(并发用户数?|并发人数|并发请求数?|并发|平均响应时间|响应时间|可用率|可用性|吞吐量|QPS|TPS)(.*)$/i;
const number =
  /^(?:为|是|：|应为|达到|支持)?(?:应|需|须)?(不低于|不少于|至少|不小于|≥|>=|不超过|不高于|不大于|至多|≤|<=|最多)?(\d{1,9}(?:\.\d{1,6})?)：?(个日历天|日历天|自然日|工作日|日|天|个月|月|年|人|个用户|用户|次|个|毫秒|秒|ms|s|[%％]|次\/秒|次\/s|QPS|TPS)?$/i;

function numeric(type, metric, rest, tender) {
  // 表格列的含义已由条款解析器保留。建议值不能作为硬性门槛。
  if (tender) rest = rest.replace(/^：?(?:最低要求|下限)[:：]?/, '≥').replace(/^：?(?:最高要求|上限)[:：]?/, '≤');
  const parsed = rest.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(number);
  if (!parsed) return;
  const [, limit, digits, rawUnit = ''] = parsed;
  // 正文中的区间或转述的门槛不等于明确承诺。仅对招标下限/上限做单向检查。
  if (limit && !tender) return;
  const bound = !limit ? '' : /^(不低于|不少于|至少|不小于|≥|>=)$/.test(limit) ? 'min' : 'max';
  let unit = rawUnit.toLowerCase(),
    scale = 1;
  if (type === 'period') {
    if (!unit || !/(?:天|日|月|年)$/.test(unit)) return;
    if (unit === '年') scale = 12;
    unit = /[年月]$/.test(unit) ? '个月' : unit === '工作日' ? '工作日' : '天';
    if (/^(总工期|建设工期)$/.test(metric)) metric = '工期';
    if (metric === '交付期') metric = '交付期限';
    if (metric === '质保期限') metric = '质保期';
  } else if (metric.includes('并发')) {
    if (metric === '并发' && unit !== '人' && !unit.includes('用户')) return;
    if (metric.includes('请求')) {
      if (!['', '次', '个'].includes(unit)) return;
      metric = '并发请求数';
      unit = '次';
    } else {
      if (!['', '人', '个', '个用户', '用户'].includes(unit)) return;
      metric = '并发用户数';
      unit = '人';
    }
  } else if (metric.endsWith('响应时间')) {
    if (!['ms', 's', '毫秒', '秒'].includes(unit)) return;
    if (unit === 's' || unit === '秒') scale = 1000;
    unit = '毫秒';
  } else if (metric.startsWith('可用')) {
    if (!['%', '％'].includes(unit)) return;
    metric = '可用性';
    unit = '%';
  } else {
    metric = metric.toUpperCase();
    if (metric === '吞吐量' && ['次/秒', '次/s'].includes(unit)) unit = '次/秒';
    else if (['QPS', 'TPS'].includes(metric) && (!unit || unit.toUpperCase() === metric)) unit = metric;
    else return;
  }
  const value = Number((Number(digits) * scale).toFixed(6));
  return { type, metric, unit, value, bound, display: (bound === 'min' ? '≥' : bound ? '≤' : '') + value + unit };
}

// 只匹配项目级、同口径的完整陈述。微服务与分布式可以同时成立。
function claim(text, tender) {
  const name = text.match(/^(?:本)?项目名称(?:为|是|：)(.{2,100})$/);
  if (name) {
    const value = name[1].replace(/^[《“「]|[》”」]$/g, '');
    if (value && !/^(?:详见|见附件|同上|无|暂定|按招标)/.test(value))
      return { type: 'name', metric: '项目名称', value };
    return;
  }
  const person = text.replace(/^(?:由)?([\u3400-\u9fff]{2,4})担任(?:本项目)?(.+)$/, '$2：$1').match(personnel);
  if (
    person &&
    !/负责|担任|人员|管理|专职|具有|资质|我方|我司|一名|要求|指定|公司|推荐|经验|项目|姓名|见表|详见|如下|不详|同上|岗位/.test(
      person[2],
    )
  )
    return { type: 'person', metric: person[1], value: person[2] };
  const duration = text.match(period);
  if (duration) return numeric('period', duration[1], duration[2], tender);
  const architecture = text.match(
    /^(?:本项目|本系统|项目|系统|平台)?(?:总体|整体|技术)?(?:架构|系统架构)?(?:为|是|：|采用|使用|选用)(?:基于)?(集中式|分布式|微服务|单体式?|B\/S|C\/S)(?:系统|应用|技术)?(?:架构|模式)?$/i,
  );
  if (architecture && /架构|[bc]\/s/i.test(text)) {
    const value = architecture[1].toUpperCase().replace('单体式', '单体');
    const metric = ['集中式', '分布式'].includes(value)
      ? '系统架构'
      : value.includes('/')
        ? '客户端架构'
        : '应用架构';
    return { type: 'architecture', metric, value: value + '架构' };
  }
  const perf = text.match(performance);
  if (perf) return numeric('performance', perf[1], perf[2], tender);
  const concurrent = text.match(/^(?:本系统|系统|平台)?(?:应|可|须)?支持(.+?)(?:同时在线|并发(?:访问)?)$/);
  if (concurrent && /(?:人|用户)$/.test(concurrent[1]))
    return numeric('performance', '并发用户数', concurrent[1], tender);
}

function evidenceSources({ chapter, entry, factTitle }, basis, { quote, line }) {
  if (chapter) return [{ id: chapter.id, title: chapter.title || chapter.id, quote }];
  if (factTitle) return [{ kind: 'fact', title: factTitle, quote }];
  if (entry)
    return entry.citations.map((title, i) => ({ kind: 'tender', title, quote: entry.sources[i]?.quote || quote }));
  return [
    { kind: 'tender', title: basis.title + ' · ' + (basis.scoped ? '选段内' : '') + '第 ' + line + ' 行', quote },
  ];
}

// 仅采用原文或章节路径明确给出的适用范围，不推断设备归属或把不同阶段合并。
function comparisonScope(labels) {
  const parts = ['', '', ''];
  for (const text of labels) {
    if (!text) continue;
    const lot = text.match(/第?[一二三四五六七八九十百\d]+(?:标段|标包|采购包)/)?.[0];
    const stage = text.match(/(?:第[一二三四五六七八九十\d]+|试运行|试点|实施|安装|调试|部署|运维|验收|供货|施工)阶段/)?.[0];
    const device = text.match(/(?:设备|机组|终端|服务器)[A-Za-z0-9_-]{1,40}(?![A-Za-z0-9_-])|(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{1,40}(?:设备|机组|终端|服务器)/)?.[0];
    if (lot) parts[0] = lot.replace(/^第/, '');
    if (stage) parts[1] = stage;
    if (device) parts[2] = device;
  }
  return parts.filter(Boolean).join(' · ');
}

// 正文只采集可在原句中定位、能确定含义和单位的陈述。全局事实与招标条款另行读取。
function chapterClaims(content) {
  const claims = [];
  const seen = new Set();
  for (const { text, quote } of fragments(content)) {
    const scoped = /^(.{1,35}?)：((?:总工期|工期|交付期|实施周期|响应时间|平均响应时间|可用性).+)$/.exec(text);
    const scope = scoped && comparisonScope([scoped[1]]);
    const item = claim(scope ? scoped[2] : text, false);
    if (!item) continue;
    if (scope) item.scope = scope;
    const key = JSON.stringify([item.metric, item.unit, item.value, item.scope]);
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({ ...item, quote });
  }
  return claims;
}

function checkConsistencyClaims(state, chapters, add, basis, cachedClaims) {
  const groups = new Map();
  const paths = new Map();
  function visit(nodes, parents) {
    for (const node of nodes || []) {
      const titles = [...parents, node.title];
      paths.set(node.id, titles);
      if (node.children?.length) visit(node.children, titles);
    }
  }
  visit(state.outlineData?.outline, []);
  function record(item, source, fragment) {
    const titles = source.chapter ? paths.get(source.chapter.id) || [source.chapter.title] : [];
    const scope = item.type === 'period' || item.type === 'performance' ? comparisonScope([...titles, item.scope]) : '';
    const key = item.metric + '/' + (item.unit || '') + '/' + scope;
    if (!groups.has(key)) groups.set(key, { metric: item.metric, type: item.type, scope, records: new Map() });
    const { records } = groups.get(key);
    const value = item.display || item.value;
    for (const origin of evidenceSources(source, basis, fragment)) {
      const id = JSON.stringify([origin.kind, origin.id || origin.title, value]);
      if (!records.has(id)) records.set(id, { origin: { ...origin, value }, value: item.value, bound: item.bound });
    }
  }
  function collect(content, source = {}) {
    const { chapter, factTitle } = source;
    // 只有整条事实是单一值时，才允许从标题补出字段名。
    const singleValue = factTitle && content && !/[，,。；;！？\n]/.test(content.trim().replace(/。$/, ''));
    for (const fragment of fragments(content)) {
      const item =
        claim(fragment.text, !factTitle && !chapter) ||
        (singleValue && claim(factTitle + '：' + fragment.text, false));
      if (!item) continue;
      record(item, source, fragment);
    }
  }
  if (basis?.warning) add('consistency', 'pending', '招标依据待核对', basis.warning);
  if (basis?.markdown) collect(basis.markdown);
  for (const entry of basis?.entries || []) collect(entry.text, { entry });
  for (const fact of state.globalFacts || []) collect(fact.content, { factTitle: fact.title?.trim() || '全局事实' });
  for (const chapter of chapters.values()) {
    const claims = cachedClaims?.get(chapter.id) || chapterClaims(chapter.content);
    for (const item of claims) record(item, { chapter }, item);
  }

  for (const { metric, type, scope, records } of groups.values()) {
    const rows = [...records.values()];
    const exact = rows.filter((row) => !row.bound);
    const values = new Set(exact.map((row) => row.value));
    const internal = exact.filter((row) => row.origin.kind !== 'tender');
    if (!internal.length) continue;
    let min = Infinity,
      max = -Infinity;
    for (const row of internal)
      if (typeof row.value === 'number') {
        min = Math.min(min, row.value);
        max = Math.max(max, row.value);
      }
    const violated = rows.some((row) =>
      row.bound === 'min' ? min < row.value : row.bound === 'max' && max > row.value,
    );
    if (values.size < 2 && !violated) continue;
    const evidence = rows.map((row) => row.origin);
    const places = evidence.filter((row) => !row.kind);
    const references = evidence.filter((row) => row.kind);
    add(
      'consistency',
      'review',
      (scope ? scope + ' · ' : '') + metric + '存在不同表述',
      advice[type],
      places,
      '',
      references.some((row) => row.kind === 'fact') ? 'global-facts' : undefined,
      references,
    );
  }
}
module.exports = {
  readConsistencyBasis, checkConsistencyClaims, chapterClaims,
  performanceValue: (metric, raw) => numeric('performance', metric, raw, true),
};
