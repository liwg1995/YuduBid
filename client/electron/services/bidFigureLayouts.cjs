const { balanceLastLine } = require('./figureTextLines.cjs');
// 固定画布与受控图元。所有文字在 bidFigure.validate 中校验。
const { specs, chartType, renderSpecial } = require('./bidFigureSpecial.cjs');
const { advanced, previewLayers } = require('./bidFigureStudio.cjs');
const { softwareSpecs } = require('../../src/shared/prompts/bidFigure.cjs');
const { softwareMode } = require('../../src/shared/utils/softwareFigures.mjs');
const { hasCycleEvidence, supportsReturn } = require('./figureEvidence.cjs');

// 明确列举且数量与名称完全吻合时，只保留同级成员。贯通机制、验收动作不另算一层。
// 不按数字截断，遇到缺项或多个匹配时仍交给正文复核。
function listedGroups(draft, source) {
  if (draft.kind === 'flow') {
    const paths = [...source.matchAll(/按([^，。；\n]{4,72})的流水线/g)];
    if (paths.length !== 1) return draft;
    const names = paths[0][1].split('、');
    if (names.length >= 3 && draft.items.length > names.length &&
        names.every((name,i)=>name === draft.items[i].label))
      return { ...draft, items:draft.items.slice(0,names.length) };
    return draft;
  }
  if (!['exploded','architecture','diagram','cards'].includes(draft.kind)) return draft;
  const sets = [];
  for (const match of source.matchAll(/(?:采用|由|分为|划分为)([^。；，\n]{4,96}?)([三四五六七八3-8])个(层次|层级|功能组|功能单元)/g)) {
    const count = Number(match[2]) || '零一二三四五六七八'.indexOf(match[2]);
    if (draft.items.length <= count) continue;
    const names = match[1].split(/、|以及|和|与|及/);
    if (names.length !== count || names.some(name=>name.length<2)) continue;
    const found = names.map(name=>draft.items.filter(({label})=>{
      const stem = label.replace(/(?:功能组|功能单元|层)$/,'');
      return stem.length >= 2 && (name === label || name === stem || (stem.length>=4 && name.endsWith(stem)));
    }));
    const keep = new Set(found.flat());
    if (keep.size === count && found.every(group=>group.length===1)) sets.push(keep);
  }
  return sets.length === 1 ? { ...draft, items:draft.items.filter(item=>sets[0].has(item)) } : draft;
}

// 没有整环依据时保留原有事实，交给无方向的布局复核，避免靠删掉一根线留下错误的顺序。
function parallelLayout(draft, source) {
  if (draft.kind !== 'cycle' || supportsReturn(draft.items, source)) return draft;
  const title = draft.title.replace(/闭环(?:结构图?|流程图?|图)?/g, '').trim();
  return { ...draft, kind: 'cards', title: title || '主要环节' };
}

// 分栏前优先在完整的标准编号、数值和单位之间断行。固定框放不下时保持原有行数上限。
function labelLines(value, width, balanced = false) {
  const chars = [...value], rows = [];
  const cuts = new Set();
  for (const m of value.matchAll(/[A-Za-z0-9]+(?:[./×-][A-Za-z0-9]+)*(?:%|秒|分钟|小时|工作日|年|月|日|个|地)?/gu)) {
    const start = [...value.slice(0,m.index)].length;
    for (let i=1; i<m[0].length; i++) cuts.add(start+i);
  }
  for (let start=0; start<chars.length;) {
    const remaining = Math.ceil((chars.length-start)/width)-1;
    const lineSize = balanced ? Math.ceil((chars.length-start)/(remaining+1)) : width;
    let end = Math.min(chars.length,start+lineSize);
    const limit = chars.length-remaining*width;
    while (end>limit && (cuts.has(end) || /[，、。；）]/.test(chars[end]))) end--;
    if (cuts.has(end)) {
      const next = start + lineSize;
      end = next;
      while (end<start+width && cuts.has(end)) end++;
      if (cuts.has(end)) end=next;
    }
    rows.push(chars.slice(start,end).join(''));
    start=end;
  }
  return balanceLastLine(rows, line => [...line].length <= width);
}

const layouts = {
  ...softwareSpecs,
  ...advanced,
  ...specs,
  sequence: '交互时序图，按发生顺序提取消息，label 为消息名，detail 为说明，每项增加 from 和 to，逐字摘录正文中发送方与接收方名称，各不超过 16 字，共 2 至 6 方，不绘制自调用',
  swimlane: '跨部门泳道图，按先后顺序提取操作，label 为动作，每项增加 owner，逐字摘录正文中责任方名称，不超过 8 字，共 2 至 5 方',
  rack: '机柜设备示意图，仅列出正文明确存在的机架设备类别和用途，不推断数量、规格或实际位置',
  fishbone: '原因分析鱼骨图，title 为待分析的问题，label 为原因分类，detail 为正文明确列出的原因',
  funnel: '筛选漏斗图，按逐步收窄的筛选环节排序，宽度仅示意阶段，不得推测数量或比例',
  wbs: '工作分解结构图，title 为总任务，label 为并列工作包，detail 为工作范围或交付成果',
  mindmap: '主题思维导图，提取围绕同一主题的并列分支，无先后顺序',
  pyramid: '分级金字塔，按由高到低的层级排列，不得把并列事项虚构为等级',
  ring: '要点环形图，提取并列维度，不表示比例或先后关系',
  modules: '等轴测组件标注图，提取同一系统的功能组件及其作用，不推断物理连接',
  cards: '分栏要点卡片，每项为一个独立的能力、要求或措施',
  architecture: '系统架构图，按从上到下的系统层次排列',
  network: '星形网络拓扑图，首项为中心节点，其余节点直接与中心连接',
  flow: '业务流程图，按业务办理先后顺序排列',
  gantt:
    '甘特图，按计划阶段排列。每项另外提供 period，逐字摘录正文中对应的“第1至3天”或“第1-3周”等明确区间，所有阶段使用同一单位，严禁估算日期',
  org: '组织架构图，首项为负责人或上级部门，其他为直接下级',
  timeline: '时间轴，label 为原文时间或阶段，detail 为里程碑',
  cycle: '闭环流程图，最后一步必须有依据回到首步',
  dataflow: '数据流向图，按从数据源到输出的真实方向排列',
  iso: '等轴测架构图，按系统组成排列',
};

function matchLayout(title, body = '') {
  const source = body.slice(0, 10000);
  // 表中的并列流程、验收对应关系和年度服务期限没有天然的首尾箭头。
  if (/需求满足性|要求响应|符合性|响应映射/.test(title) && /验证方法|验证方式|响应措施/.test(source)) return 'diagram';
  if (/任务理解|交付要求|质保要求/.test(title) && /质保/.test(source) && /上报|故障响应|响应时限/.test(source)) return 'cards';
  if (/工作流程|业务流程/.test(title) && /触发条件|触发事件/.test(source) && /流程名称|业务流程|流程类别/.test(source)) return 'diagram';
  if (/待补证/.test(source) && /依据状态/.test(source) && /验证方式|验收方式/.test(source) &&
      !/流程图|时序图|拓扑图/.test(title)) return 'diagram';
  // 现状、依据和并列验证范围里常提到业务“流程”，不能由此推断各项先后。
  if (/现状分析|国内外现状|依据文件|使用需求理解/.test(title) &&
      !/流程图|时间轴|按时间顺序|演进路线/.test(title)) return 'diagram';
  if (/数据流向/.test(title) && (source.match(/验证.{0,8}覆盖/g)||[]).length >= 2 &&
      !/依次|随后|流向|流入|传送至|传递给|发送至/.test(source)) return 'cards';
  // 结构说明中的局部调用关系不应盖过正文明确的分层。
  if (/(?:软件|系统|模块)结构(?:图)?$/.test(title) &&
      /[二三四五六七八九2-9]层结构|分层架构|分层设计|划分为.{0,16}层/.test(source.slice(0,400)))
    return 'architecture';
  if (source && /使用模式|功能概述|关键技术|核验要点/.test(title) &&
      !/依次|顺序|先后|下一步|→/.test(source.slice(0,250)) && !hasCycleEvidence(source)) return 'cards';
  if (/闭环/.test(title) && !hasCycleEvidence(source)) return 'diagram';
  const software = softwareMode(title);
  if (software) return software;
  const periods = new Map();
  for (const [, period, unit] of source.matchAll(/(第?\d{1,4}(?:天|周|月)?(?:至|到|[-~～—])第?\d{1,4}(天|周|月))/g)) {
    if (!periods.has(unit)) periods.set(unit, new Set());
    periods.get(unit).add(period);
  }
  if ([...periods.values()].some(set => set.size >= 3) && /工期|进度|计划|甘特/.test(title)) return 'gantt';
  const chart = chartType(title, source);
  if (chart) return chart;
  const rules = [
    [/条件分支|分支流程|判断流程/, 'branch'],
    [/多向数据流|双向数据流|多方数据交换/, 'exchange'],
    [/系统集成关系|接口集成关系/, 'integration'],
    [/分区网络部署|安全域部署|安全分区网络/, 'zones'],
    [/容灾双中心|双中心容灾|两地三中心/, 'disaster'],
    [/多级组织|多层组织/, 'hierarchy'],
    [/追踪矩阵|关系矩阵|矩阵关系/, 'matrix'],
    [/技术路线图|技术演进路线/, 'roadmap'],
    [/星形网络|星型网络/, 'network'],
    [/多节点拓扑|网状拓扑|网络拓扑|网络互联/, 'mesh'],
    [/服务器集群|集群部署|计算集群|集群节点/, 'cluster'],
    [/层级拆解|分层设计|分层部署|分层模型|分层结构/, 'exploded'],
    [/时序图|交互时序|调用链路|接口调用流程|请求响应流程/, 'sequence'],
    [/泳道图|跨部门协作流程|多方协同流程|审批流转/, 'swimlane'],
    [/机柜部署|机柜布局|机架设备|服务器上架|机柜设备/, 'rack'],
    [/鱼骨图|根因分析|原因分析|故障成因/, 'fishbone'],
    [/逐级筛选|筛选流程|漏斗分析|逐层过滤/, 'funnel'],
    [/工作分解|任务分解|工作包划分|\bWBS\b/i, 'wbs'],
    [/闭环|持续改进|循环管理/, 'cycle'],
    [/数据流|数据交换|数据传输链路|数据采集与处理/, 'dataflow'],
    [/组织架构|组织机构|管理组织|项目经理负责制/, 'org'],
    [/星型|星形|中心节点|核心交换机连接/, 'network'],
    [/优先级|分级管理|等级划分|金字塔/, 'pyramid'],
    [/里程碑|时间轴|进度计划|实施阶段|阶段划分|实施进度/, 'timeline'],
    [/流程|操作步骤|实施步骤|处置程序|依次执行/, 'flow'],
    [/分层架构|系统架构|平台架构|总体架构|展现层|业务层/, 'architecture'],
    [/硬件组成|机柜|机房|设备布局|集群部署|等轴测/, 'iso'],
    [/功能模块|组件|模块组成|部署架构|系统组成/, 'modules'],
    [/需求分析|功能清单|范围划分|思维导图/, 'mindmap'],
    [/保障体系|评价维度|核心优势|能力体系/, 'ring'],
  ];
  for (const text of [title, source]) {
    // 指标说明中常出现“打包流程”等局部词语，不应据此把整组并列约束画成时序。
    if (text === source && /要求|指标|约束|重难点/.test(title) &&
        !/步骤|依次|阶段|先后顺序/.test(source.slice(0,180)) &&
        (source.match(/(?:不(?:大于|小于|高于|低于|少于|超过)|[≥≤]|[<>]=?)\s*\d/g)||[]).length >= 3)
      return 'diagram';
    const systemKind = text === source && softwareMode(text);
    if (systemKind) return systemKind;
    // 测试记录、交付清单里出现“网络拓扑”不等于本节给出了设备之间的连线。
    const hit = rules.find(([pattern, kind]) => {
      if (!pattern.test(text)) return false;
      if (text === source && kind === 'rack' && !/机柜|机架|[0-9]+\s*U\b/i.test(source)) return false;
      if (kind === 'cycle' && !hasCycleEvidence(source)) return false;
      if (text === source && kind === 'mesh' &&
          !/直连|连接到|相连|上联|下联|互连|接入到|接至|连接至|互联至|链路[：:]/.test(source) &&
          /(?:网络拓扑|网络互联)[^。；;\n]{0,28}(?:记录|清单|文档|报告|材料)/.test(source)) return false;
      return true;
    });
    if (hit) return hit[1];
  }
}

function autoLayout(title, body = '') {
  const matched = matchLayout(title, body);
  if (matched) return matched;
  const source = body.slice(0, 256);
  // 未说明顺序或层级时只使用并列布局。同一章节重试时保持稳定。
  let hash = 0;
  for (const ch of title + source) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return ['cards', 'ring', 'mindmap', 'diagram'][hash % 4];
}
// 只在表达同一种关系的图型之间选择。数值图、拓扑和有特定含义的图保留原匹配结果。
const alternatives = [
  ['cards', 'mindmap', 'ring', 'diagram'],
  ['architecture', 'exploded'],
  ['flow', 'info'],
  ['modules', 'iso'],
];

function chooseLayout(preferred, nearby = [], counts = new Map()) {
  const group = alternatives.find(kinds => kinds.includes(preferred));
  if (!group) return preferred;
  // 先避开左右相邻的图，再考虑近期重复和全文使用次数；同分保留章节首选。
  const rank = kind => [
    nearby.slice(0, 2).filter(value => value === kind).length,
    // 两种兼容布局隔一节应同型，给尚未完成的中间章节留出另一种。
    group.length === 2
      ? nearby.slice(2, 4).filter(value => group.includes(value) && value !== kind).length
      : nearby.slice(2, 6).filter(value => value === kind).length,
    counts.get(kind) || 0,
    Number(kind !== preferred),
  ];
  const compare = (a, b) => {
    const left = rank(a), right = rank(b);
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
    return 0;
  };
  return [...group].sort(compare)[0];
}

function createLayoutPlan(ids) {
  // 按目录位置预留图型，避免并发请求完成顺序影响相邻关系。状态仅在本任务内共享。
  const positions = new Map(ids.map((id, index) => [id, index]));
  const assigned = new Map();
  const counts = new Map();
  function reserve(id, preferred) {
    const index = positions.get(id);
    if (index === undefined) return preferred;
    const old = assigned.get(index);
    if (old) counts.set(old, counts.get(old) - 1);
    const neighbors = [];
    for (let distance = 1; distance <= 3; distance++) {
      neighbors.push(assigned.get(index-distance), assigned.get(index+distance));
    }
    const kind = chooseLayout(preferred, neighbors, counts);
    assigned.set(index, kind);
    counts.set(kind, (counts.get(kind) || 0) + 1);
    return kind;
  }
  return { reserve, get: id => assigned.get(positions.get(id)) };
}

function renderLayout(kind, items, color, raw, source, preview) {
  const parts = [];
  const { each, draw, related } = previewLayers(parts, items, preview);
  const ink = '#18324d',
    pale = '#edf3fa',
    teal = '#16776f';
  const rect = (x, y, w, h, c, r = 12) =>
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`);
  const line = (d, c = color, w = 4) =>
    parts.push(`<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linejoin="round"/>`);
  const text = (x, y, t, size = 24, c = ink, bold = false, limit) =>
    parts.push(
      `<text x="${x}" y="${y}" text-anchor="middle" fill="${c}" font-size="${size}"${limit ? ` data-max-size="${limit}"` : ''} font-weight="${bold ? 'bold' : 'normal'}">${t}</text>`,
    );
  const dot = (x, y, r, c) => parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`);
  const detail = (x, y, t) => labelLines(t,9).forEach((s, j) => text(x, y + j * 28, s, 21));
  const card = (x, y, row, c = color) => {
    rect(x - 107, y - 86, 214, 172, pale);
    rect(x - 107, y - 86, 214, 50, c);
    text(x, y - 50, row.label, 22, 'white', true);
    // 说明在标题下方的 122 单位可用高度内垂直居中，为放大字号和标题阴影留出间距。
    const lines = labelLines(row.detail,9,true);
    const count = lines.length;
    for (let i = 0; i < count; i++) {
      const value = lines[i];
      text(x, y + 36 + (i - (count - 1) / 2) * 28, value, 21, ink, false, count === 3 ? 29 : 34);
    }
  };
  const n = items.length;
  const colors = [color, teal, '#4764ad', '#764a92', '#a55728'];
  const number = i => String(i + 1).padStart(2, '0');
  if (Object.hasOwn(specs, kind)) {
    renderSpecial(kind, items, source, { parts, rect, dot, text, line, detail, colors, ink, pale, color, number, each, draw });
  } else if (kind === 'swimlane') {
    const actors = [...new Set(items.map(row=>row.owner))];
    if (actors.length < 2 || actors.length > 5 || actors.some(actor => !source.includes(actor)))
      throw Error('请从正文逐字提取 2 至 5 个参与方');
    const width = 1140 / actors.length;
    const center = actor => 50 + (actors.indexOf(actor) + 0.5) * width;
    actors.forEach((actor, i) => {
      const x = center(actor);
      rect(x-width/2+4, 144, width-8, 516, i%2 ? '#f2f8f7' : pale);
      rect(x-width/2+4, 137, width-8, 60, colors[i]);
      draw(related(actor, ['owner']), () => text(x, 176, actor, 24, 'white', true));
    });
    const step = 450 / n;
    each(items, (row,i) => {
      const y = 205 + step * (i+0.5);
        const x = center(row.owner), c = colors[actors.indexOf(row.owner)];
        if (i) {
          const prev = center(items[i-1].owner);
          line(`M${prev} ${y-step+29}V${y-step/2}H${x}V${y-31}m-7 -8l7 8l7 -8`,ink,3);
        }
        rect(x-106,y-28,212,56,c);
        text(x,y+8,number(i)+'  '+row.label,19,'white',true);
    });
  } else if (kind === 'rack') {
    const pitch = 436/n;
    parts.push(`<path d="M402 155l94 -44h340l-94 44Z" fill="#c2d5e7"/><path d="M742 155l94 -44v478l-94 44Z" fill="#7792af"/>`);
    rect(402,155,340,478,ink,5);
    rect(420,170,304,448,'#354e6d',2);
    each(items, (row,i)=>{
      const y=176+pitch*i, left=i%2===0, c=colors[i];
      rect(429,y,286,pitch-8,'#dce8f4',4);
      rect(440,y+9,55,pitch-26,c,4);
      text(468,y+pitch/2+4,number(i),21,'white',true);
      for(let j=0;j<10;j++) rect(517+j*14,y+pitch/2-18,7,29,'#6e87a3',2);
      dot(687,y+pitch/2-5,7,teal);
      const cy=y+pitch/2-4, x=left?200:1034, anchor=left?430:715;
      line(`M${anchor} ${cy}H${left?363:865}`,c,3);
      dot(anchor,cy,6,c);
      rect(x-166,cy-65,332,130,pale);
      text(x,cy-22,row.label,24,c,true);
      labelLines(row.detail,14).forEach((t,j)=>text(x,cy+13+j*27,t,21));
    });
    text(620,673,'功能示意 · 不代表实际安装位置或尺寸',19,'#516880');
  } else if (kind === 'fishbone') {
    line('M58 390H950m-18 -12l18 12l-18 12',ink,5);
    rect(956,306,247,168,ink,24);
    const lines = raw.title.trim().match(/.{1,10}/gu);
    lines.forEach((t,j)=>text(1079,399+(j-(lines.length-1)/2)*32,t,22,'white',true));
    each(items, (row,i)=>{
      const above=i%2===0, count=above?Math.ceil(n/2):Math.floor(n/2);
      const x=50+(Math.floor(i/2)+.5)*865/count, y=above?213:561;
      line(`M${x} ${y}L${x+88} 390`,colors[i],4);
      dot(x+88,390,7,colors[i]);
      card(x,y,row,colors[i]);
    });
  } else if (kind === 'funnel') {
    const step=510/n;
    each(items, (row,i)=>{
      const top=290-168*i/n, bottom=290-168*(i+1)/n, y=134+step*i;
      parts.push(`<path d="M${338-top} ${y}h${2*top}L${338+bottom} ${y+step-8}h${-2*bottom}Z" fill="${colors[i]}"/>`);
      text(338,y+step/2+4,row.label,24,'white',true);
      line(`M${348+top} ${y+step/2}H665`,colors[i],3);
      dot(665,y+step/2,6,colors[i]);
      text(941,y+step/2+8,row.detail,23,ink);
    });
  } else if (kind === 'wbs') {
    const step=1160/n;
    rect(287,138,666,80,color,16);
    text(620,188,raw.title.trim(),26,'white',true);
    line(`M620 218V275M${40+step/2} 275H${1200-step/2}`,color,4);
    each(items, (row,i)=>{
      const x=40+(i+.5)*step;
      line(`M${x} 275V360`,color,4);
      dot(x,275,7,colors[i]);
      rect(x-106,355,212,223,pale);
      rect(x-106,355,212,65,colors[i]);
      text(x,396,row.label,22,'white',true);
      detail(x,472,row.detail);
    });
  } else if (kind === 'mindmap' || kind === 'modules') {
    const core = kind === 'modules';
    const positions = items.map((row, i) => {
      const left = i % 2 === 0;
      const count = left ? Math.ceil(n / 2) : Math.floor(n / 2);
      const y = 392 + (Math.floor(i / 2) - (count - 1) / 2) * 180;
      const x = left ? 220 : 1020;
      const edge = left ? 397 : 843;
      const anchor = left ? 525 : 715;
      line(core ? `M${edge} ${y}H${(edge+anchor)/2}L${anchor} ${y*.56+172}`
        : `M620 392C${anchor} 392 ${anchor} ${y} ${edge} ${y}`, colors[i], 3);
      return { row, x, y, anchor, edge };
    });
    if (!core) {
      rect(478, 324, 284, 136, color, 32);
      const lines = labelLines(raw.title.trim(),11);
      lines.forEach((t, i) => text(620, 400 + (i-(lines.length-1)/2)*32, t, 22, 'white', true));
    }
    each(positions, ({row,x,y,anchor,edge}, i) => {
      if (core) {
        const cy = y*.56+172;
        parts.push(`<g transform="translate(${anchor} ${cy})"><path d="M-81 -12L0 -51L81 -12L0 27Z" fill="${colors[i]}" opacity=".8"/><path d="M-81 -12L0 27V54L-81 15Z" fill="${colors[i]}"/><path d="M0 27L81 -12V15L0 54Z" fill="${ink}"/></g>`);
        text(anchor, cy-4, number(i), 24, 'white', true);
      }
      rect(x-177, y-70, 354, 140, pale, 16);
      dot(edge,y,6,colors[i]);
      text(x, y-23, (core ? number(i)+'  ' : '')+row.label, 25, colors[i], true);
      labelLines(row.detail,14).forEach((t,j)=>text(x,y+14+j*28,t,21));
    });
  } else if (kind === 'pyramid' || kind === 'ring') {
    const step = 510 / n;
    each(items, (row,i)=>{
      const y = 132 + i * step, mid = y + step/2, c = colors[i];
      if (kind === 'pyramid') {
        const half = 248 / n;
        parts.push(`<path d="M${310-i*half} ${y}h${2*i*half}l${half} ${step-7}H${310-(i+1)*half}Z" fill="${c}"/>`);
        text(310,mid+16,number(i),23,'white',true);
      } else {
        const angle = 2*Math.PI/n;
        const point = (a,r) => [310+r*Math.sin(a),387-r*Math.cos(a)];
        const a = i*angle;
        line(`M${point(a+.025,174)}A174 174 0 0 1 ${point(a+angle-.025,174)}`,c,82);
        const [x1,y1] = point(a+angle/2,174);
        text(x1,y1+9,number(i),27,'white',true);
      }
      rect(600,y,580,step-8,pale);
      rect(600,y,8,step-8,c,4);
      text(890,mid-12,number(i)+'   '+row.label,25,c,true);
      text(890,mid+23,row.detail,23);
    });
    if(kind==='ring') {
      text(310,385,String(n),64,color,true);
      text(310,430,'关键要点',24,ink,true);
    }
  } else if (kind === 'gantt') {
    const spans = raw.items.map((row) => {
      const period = String(row.period || '').replace(/\s/g, '');
      const m = /^第?(\d{1,4})(天|周|月)?(?:至|到|[-~～—])第?(\d{1,4})(天|周|月)$/.exec(period);
      if (!m || (m[2] && m[2] !== m[4]) || !source.replace(/\s/g, '').includes(period) || +m[1] < 1 || +m[3] < +m[1])
        throw Error('甘特图需要正文中明确的同单位起止区间');
      return { start: +m[1], end: +m[3], unit: m[4], period };
    });
    if (new Set(spans.map((s) => s.unit)).size !== 1) throw Error('甘特图的时间单位不一致');
    const last = Math.max(...spans.map((s) => s.end)),
      step = 510 / n;
    const ticks = Math.min(last, 8);
    for (let i = 0; i < ticks; i++) {
      const day = Math.floor((i * last) / ticks) + 1,
        x = 416 + ((day - 1) * 750) / last;
      line(`M${x} 160V655`, '#c5d6e6', 2);
      text(x, 145, day + spans[0].unit, 18);
    }
    each(items, (row, i) => {
      const { start, end, period } = spans[i],
        y = 170 + i * step;
      rect(50, y, 335, step - 9, pale);
      text(217, y + step / 2 - 10, row.label, 24, ink, true);
      text(217, y + step / 2 + 20, period, 19);
      rect(
        416 + ((start - 1) * 750) / last,
        y + step / 2 - 21,
        Math.max(1, ((end - start + 1) * 750) / last),
        34,
        i % 2 ? teal : color,
        4,
      );
    });
  } else if (kind === 'architecture') {
    const step = 510 / n;
    each(items, (row, i) => {
      const y = 140 + i * step;
      rect(70 + i * 14, y, 1100 - i * 28, step - 15, pale);
      rect(70 + i * 14, y, 300, step - 15, i % 2 ? teal : color);
      text(220 + i * 14, y + step / 2, row.label, 26, 'white', true);
      text(764, y + step / 2, row.detail, 25);
    });
  } else if (kind === 'org' || kind === 'network') {
    const nodes = items.slice(1).map((row, i) => ({ row, x: 620 + (i - (n - 2) / 2) * 288, y: 535 }));
    if (kind === 'org') {
      line('M620 285V374');
      line(`M${nodes[0].x} 374H${nodes.at(-1).x}`);
      for (const { x } of nodes) line(`M${x} 374V475`);
      draw(0, () => card(620, 218, items[0]));
    } else {
      for (const [i, node] of nodes.entries()) {
        node.x = i % 2 ? 1040 : 200;
        node.y = n === 3 ? 370 : i < 2 ? 235 : 540;
        line(`M620 377L${node.x} ${node.y}`, teal);
      }
      dot(620, 377, 157, pale);
      dot(620, 377, 145, 'white');
      draw(0, () => card(620, 377, items[0]));
    }
    each(nodes, ({ x, y, row }) => card(x, y, row, teal), (_, i) => i + 1);
  } else if (kind === 'cycle') {
    const points = items.map((row, i) => {
      const a = (2 * Math.PI * i) / n - Math.PI / 2;
      return { x: 620 + 440 * Math.cos(a), y: 398 + 192 * Math.sin(a), row };
    });
    for (const [i, p] of points.entries()) {
      const q = points[(i + 1) % n],
        angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
      line(`M${p.x} ${p.y}L${q.x} ${q.y}`);
      parts.push(
        `<path transform="translate(${(p.x + q.x) / 2} ${(p.y + q.y) / 2}) rotate(${angle})" d="M-12 -11L11 0L-12 11Z" fill="${color}"/>`,
      );
    }
    each(points, ({ x, y, row }, i) => card(x, y, row, i % 2 ? teal : color));
  } else {
    const step = 1160 / n;
    if (kind === 'timeline') line('M72 370H1168');
    each(items, (row, i) => {
      const x = 40 + step * (i + 0.5),
        c = i % 2 ? teal : color;
      if (kind === 'timeline') {
        dot(x, 370, 14, c);
        line(`M${x} 370V${i % 2 ? 460 : 280}`, c);
        card(x, i % 2 ? 528 : 215, row, c);
      } else if (kind === 'iso') {
        const y = i % 2 ? 335 : 253;
        parts.push(
          `<g transform="translate(${x} ${y})"><path d="M-97 0L0 -50L97 0L0 50Z" fill="${c}" opacity=".7"/><path d="M-97 0L0 50V96L-97 46Z" fill="${c}"/><path d="M0 50L97 0V46L0 96Z" fill="${ink}"/></g>`,
        );
        text(x, y + 9, String(i + 1).padStart(2, '0'), 28, 'white', true);
        text(x, y + 143, row.label, 23, ink, true);
        detail(x, y + 185, row.detail);
      }
    });
  }
  return parts.join('');
}
module.exports = { listedGroups, parallelLayout, labelLines, layouts, matchLayout, autoLayout, renderLayout, chooseLayout, createLayoutPlan };
