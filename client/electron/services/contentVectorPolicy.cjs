const { createHash } = require('node:crypto');
const { rankVisio, visioType } = require('../../src/shared/utils/visioCatalog.mjs');
const { drawingText } = require('./figureEvidence.cjs');
const { chartType } = require('./bidFigureSpecial.cjs');
const { matchLayout, layouts } = require('./bidFigureLayouts.cjs');

const charts = new Set(['bars', 'trend', 'share', 'matrix', 'funnel', 'wbs']);
const planTypes = { architecture:'architecture', 'data-flow':'dataflow', topology:'network', deployment:'deployment' };
const svgTypes = { network:'mesh', usecase:'useCase', venn:'cards', prototype:'cards' };
const visioTypes = {
  mesh:'network', zones:'domainTopology', cluster:'deployment', rack:'deployment', disaster:'deployment',
  umlSequence:'sequence', branch:'bpmn', useCase:'usecase', dfd:'dataflow', hierarchy:'org', exploded:'architecture',
  modules:'architecture', cycle:'flow', timeline:'flow',
};
const visual = /优势|亮点|特色|特点|价值|效益|目标|对比|比较|愿景|要点|理念|占比|统计|趋势/;
const reference = /术语|编制依据|参考文件|声明|承诺书|名词解释|引用标准/;
const network = /交换机|防火墙|路由器|接入点|网络拓扑|组网/;
const links = /上联|下联|互联|直连|连接|双归属|链路|接入至/;

// 图型先于格式。正文中有明确关系时，标题、旧编排和格式偏好不能覆盖它。
function relationship(body, ranked) {
  // 不传标题时，只有命中目录中整组结构证据才会达到 6 分。
  const structured = ranked.find(row => row.score >= 6);
  if (structured) return structured.item.type;
  if (/主键|primary key/i.test(body) && /外键|foreign key|references\s+\w/i.test(body)) return 'er';
  if ((network.test(body) && links.test(body)) || /[A-Z]+[-_]?[0-9]+(?:双上联|上联|下联|双归属)/i.test(body)) return 'network';
  if (/跨部门|泳道/.test(body)) return 'swimlane';
  if (/并行分支|条件分支|BPMN|排他网关/i.test(body) ||
      (/若|如果|通过后|合格后|审批通过|审核通过/.test(body) && /否则|不通过|未通过|不合格|退回|驳回/.test(body))) return 'bpmn';
  if (/请求|调用/.test(body) && /响应报文|返回结果|返回响应|回调/.test(body)) return 'sequence';
  if (/部署|运行于/.test(body) && /服务器|容器|主机|集群/.test(body)) return 'deployment';
  if (/数据流|数据采集|数据传输|数据发送|数据上报/.test(body) && /汇入|写入|推送|流向|接入|入库/.test(body)) return 'dataflow';
  if (/依次|首先|第一步|操作步骤|办理步骤/.test(body) && /、|再|随后|然后|第二步|最后|→/.test(body)) return 'flow';
}

// 上级目录用于消歧，同级标题只能加强本节已有线索，不能借用其他章节的事实。
function directoryHints(context) {
  const parents = context.parentChapters || [];
  const path = parents.map(row => row.title).filter(Boolean).join(' / ').slice(-100);
  const siblings = context.siblingChapters || [];
  const index = context.siblingIndex ?? siblings.indexOf(context.item);
  const nearby = [siblings[index - 1], siblings[index + 1]].filter(Boolean).map(row => row.title).join(' ');
  return { path, nearby };
}

function analyzeSection(context, content, plan) {
  const title = context.item.title || '';
  const source = drawingText(content);
  // 否定范围与未确定的链路不能为图型加分，完整正文仍提供给绘图模型。
  const body = source.replace(/(?:不涉及|不包含|不采用|无需配置|不支持|未明确|尚未确定|不允许|禁止|不得|不直接|不连接|不互联|不直连|不予)[^，,。；;！？\n]*/g, '').trim();
  const { path, nearby } = directoryHints(context);
  const periods = new Set(body.match(/第?[一二三四五六七八九十\d]+(?:年\d+月|周|月|天)/g));
  const ranked = rankVisio('', body).filter(({item}) => item.type !== 'gantt' || periods.size >= 2);
  const relation = relationship(body, ranked);
  const bodyKind = matchLayout('', body);
  const titled = matchLayout(title, body);
  const chart = ['bars','share','trend','gantt'].includes(titled) ? titled :
    /占比|趋势|逐月|逐年|性能对比|数量统计|容量对比|对比分析/.test(body) && chartType(body, body);
  const points = (body.match(/、|以及|[；;]|(?:^|\n)\s*(?:[-+]|\d+[.、]|[一二三四五六七八九十]+、)|[一二三四五六七八九十]是/g) || []).length >= 2;
  const facts = points || body.split(/[。！？\n]/).filter(part => part.length >= 5).length >= 3;
  const hinted = ranked.find(({item}) => item.match.test(title)) ||
    ranked.find(({item}) => item.match.test(path)) || ranked.find(({item}) => item.match.test(nearby));
  const planned = plan?.diagram?.needed && Object.hasOwn(planTypes, plan.diagram.type) ? planTypes[plan.diagram.type] : undefined;
  const specific = ranked.find(({item}) => item.panorama || !['architecture','flow','deployment','mindmap','network'].includes(item.type));
  // 目录从最近一级向外查找，避免远处的大章标题压过直属父节。
  const parent = (context.parentChapters || []).slice().reverse()
    .map(row => rankVisio(row.title || '')[0]?.item.type).find(Boolean);
  const contextual = parent === 'network' && links.test(body) ? 'network' :
    parent === 'deployment' && /服务器|容器|主机|集群/.test(body) ? 'deployment' :
    parent === 'org' && /负责|牵头|下设/.test(body) ? 'org' : undefined;
  const strong = relation || contextual;
  const excluded = /(?:^|[。；;！\n])\s*(?:本章|本节|本小节|本部分)?(?:不需要|无需|不必|禁止|不)(?:添加|生成|绘制|插入)?(?:配图|图示|插图|图表|示意图)(?=[。；;！\n]|$)/.test(source) ||
    /^(?:本项目|本节|方案)?(?:不含|不涉及|不包含|无需|不需要)[^。！？]*[。！？]?$/.test(source);
  const needed = !!body && !excluded && !reference.test(title) && (
    (strong && body.length >= 8) || chart || points ||
    (facts && (bodyKind || titled || specific || visual.test(title) || plan?.illustration_needed)) ||
    (body.length >= 16 && (planned || hinted || (plan?.illustration_needed && (bodyKind || titled))))
  );
  let suggested = hinted?.item.type || bodyKind || specific?.item.type || planned || titled;
  // 设备枚举不能推导物理链路，泛化的架构标题也不能把并列要点变成分层关系。
  if (['network', 'mesh'].includes(suggested) && !links.test(body) && !planned) suggested = 'cards';
  if (suggested === 'architecture' && !planned && !/层|架构|模块|子系统|组件|组成/.test(body)) suggested = 'cards';
  const kind = chart || strong || suggested || 'cards';
  const svgKind = kind === 'gantt' && chart !== 'gantt' ? 'timeline' :
    svgTypes[kind] || (Object.hasOwn(layouts, kind) ? kind : 'cards');
  const visioKind = visioTypes[kind] || (visioType(kind) ? kind : 'mindmap');
  const candidates = [...new Set([visioKind, ...ranked.map(row => row.item.type), 'flow', 'architecture'])].slice(0, 4);
  const score = (strong || chart ? 10 : specific || bodyKind ? 6 : 3) +
    (plan?.illustration_needed ? 2 : 0) + (hinted ? 1 : 0);
  return { needed: Boolean(needed), score, kind, svgKind, candidates, path, strong, title,
    fingerprint: createHash('sha256').update(source.replace(/\s+/g, ' ')).digest('hex') };
}

function selectFormat(profile, priority) {
  const { kind, strong, title } = profile;
  if (charts.has(kind) || ['flow','cycle','timeline','cards','ring','mindmap'].includes(kind)) {
    if (kind === 'cards' && !visual.test(title) && priority === 'visio') return 'visio';
    return 'svg';
  }
  if (!strong && (visual.test(title) || priority === 'svg') && !['prototype','venn'].includes(kind)) return 'svg';
  if (strong || visioType(kind)?.panorama || ['network','mesh','er','deployment','sequence','dataflow','architecture','org','gantt','bpmn','swimlane','branch'].includes(kind)) return 'visio';
  return priority === 'visio' || ['prototype','venn'].includes(kind) ? 'visio' : 'svg';
}

function chooseVector(title, content, plan, priority = 'auto', context = { item: { title } }) {
  const profile = analyzeSection(context, content, plan);
  const format = selectFormat(profile, priority);
  const reason = format === 'visio' ? visioType(profile.candidates[0]).name : layouts[profile.svgKind].split(/[，。]/)[0];
  return { ...profile, format, reason };
}

// 在整份目录中按内容去重。相邻同类图降序安排，名额充足时保留不同的工程关系。
function selectSections(rows, limit) {
  const seen = new Set(rows.filter(row => row.hasFigure).map(row => row.profile?.fingerprint).filter(Boolean));
  const pending = rows.filter(row => row.eligible && !row.hasFigure);
  const byScore = (a, b) => Number(!!b.chosen) - Number(!!a.chosen) || b.score - a.score;
  const unique = pending.sort(byScore).filter(row => {
    const key = row.profile?.fingerprint;
    if (!key) return true;
    if (!row.required && seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const previous = new Map();
  for (const row of unique) {
    const kind = row.profile?.kind;
    if (kind) {
      const positions = previous.get(kind) || new Set();
      if (!row.required && (positions.has(row.index - 1) || positions.has(row.index + 1))) row.score -= 3;
      else positions.add(row.index);
      previous.set(kind, positions);
    }
  }
  return unique.sort(byScore).slice(0, limit);
}

module.exports = { chooseVector, selectSections };

