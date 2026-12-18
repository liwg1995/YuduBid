// 只把经过正文核验的值交给绘图函数。模型不提供 SVG、坐标或样式。
const units = /^(\d{1,9}(?:\.\d{1,4})?)(%|台|套|人次|人|个|件|次|项|万元|元|天|周|月|小时|分钟|秒|毫秒|万次|户|吨|米|平方米|GB|MB|TB|GBps|Mbps|Gbps|ms|s|QPS|kW|kWh)$/;
const compact = text => text.normalize('NFKC').replace(/\s/g, '');
const specs = {
  bars: '柱状对比图，提取同一指标不同类别的实际数值',
  trend: '趋势折线图，按原文时间或测试阶段先后排列同一指标，label 为时间或阶段',
  share: '占比环图，仅提取同一整体的完整百分比构成，合计须为 100%',
  mesh: '多节点网络拓扑图，label 为正文中的节点名，links 为直接相连的其他节点名数组。仅提取原文明确描述的连接，每条边只需列一次，不推测链路',
  cluster: '等轴测集群部署图，每项为正文明确列出的一个节点或服务组，展示功能，不推断设备数量及网络连线',
  exploded: '分层拆解图，按正文从上至下的实际层级列出每层名称和功能，不虚构物理尺寸',
};
const charts = ['bars', 'trend', 'share'];
for (const kind of charts) specs[kind] += '。label 逐字摘录，detail 只填原文中紧跟该名称的非负数字和单位，如 120台、35%、80ms。单位必须相同，禁止换算、估计或把编号当作数值';

function chartType(title, source) {
  const groups = new Map();
  for (const match of source.normalize('NFKC').matchAll(/\d+(?:\.\d+)?\s*([%A-Za-z]+|万元|元|台|套|人次|人|个|件|次|项|天|周|月|小时|分钟|秒|毫秒|万次|户|吨|米|平方米)/g)) {
    const unit = match[1];
    if (units.test('1'+unit)) groups.set(unit,(groups.get(unit)||0)+1);
  }
  if ((groups.get('%') || 0) >= 3 && /占比|构成比例|比例分布/.test(title)) return 'share';
  if (![...groups.values()].some(count => count >= 3)) return;
  if (/趋势|逐月|逐年|变化曲线|增长情况/.test(title)) return 'trend';
  if (/数量|性能对比|用量|容量对比|资源配置|统计|对比分析/.test(title)) return 'bars';
}

function chartValues(items, source, kind) {
  const body = compact(source);
  let unit, lastPosition = -1;
  const values = items.map(row => {
    const value = compact(row.detail);
    const match = units.exec(value);
    if (!match || (unit && unit !== match[2])) throw Error('图表需要相同单位的非负数值');
    unit = match[2];
    const label = compact(row.label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const literal = value.replace('.', '\\.');
    const position = body.search(new RegExp(`(?<![0-9A-Za-z])${label}(?:为|共|计|占|达到|:|=)?${literal}(?![A-Za-z/次时分秒套日月年人天米²³])`));
    if (position < 0) throw Error('正文中未找到对应的名称和数值');
    if (kind === 'trend' && position <= lastPosition) throw Error('趋势数据需按正文顺序排列');
    lastPosition = position;
    return Number(match[1]);
  });
  if (!Math.max(...values)) throw Error('图表缺少非零数据');
  if (kind === 'share' && (unit !== '%' || Math.abs(values.reduce((sum,v)=>sum+v,0)-100)>1e-7))
    throw Error('占比图需要同一整体合计为 100% 的数据');
  return values;
}

function topology(items, source) {
  const labels = items.map(item => item.label);
  const edges = new Set();
  const body = compact(source);
  for (const [i,row] of items.entries()) {
    if (!Array.isArray(row.links) || row.links.length >= labels.length) throw Error('请列出每个节点的直接连接');
    for (const name of row.links) {
      const j = labels.indexOf(name);
      const linked = (a,b) => ['连接','连接至','直连','接入','对接','→','—','与'].some(verb =>
        verb === '与' ? ['相连','直连','连接','互联'].some(end => body.includes(compact(a+verb+b+end))) : body.includes(compact(a+verb+b)));
      if (j<0 || j===i || !(linked(row.label,name) || linked(name,row.label))) throw Error('拓扑连接缺少正文依据');
      edges.add([Math.min(i,j),Math.max(i,j)].join(':'));
    }
  }
  const pairs = [...edges].map(edge => edge.split(':').map(Number));
  const seen = new Set([0]);
  for (const node of seen) for (const [a,b] of pairs) {
    if (node===a) seen.add(b);
    if (node===b) seen.add(a);
  }
  if (seen.size !== items.length) throw Error('拓扑中存在未连接的节点');
  return pairs;
}

function renderSpecial(kind, items, source, tools) {
  const { parts, rect, dot, text, line, detail, colors, ink, pale, color, number, each, draw } = tools;
  const n = items.length;
  if (charts.includes(kind)) {
    const values = chartValues(items,source,kind);
    if (kind === 'share') {
      const circumference = 2*Math.PI*180;
      let offset = 0;
      each(items, (row,i)=>{
        const arc = values[i]*circumference/100;
        if (arc) parts.push(`<circle cx="320" cy="390" r="180" transform="rotate(-90 320 390)" stroke="${colors[i]}" fill="none" stroke-width="92" stroke-dasharray="${arc} ${circumference-arc}" stroke-dashoffset="${-offset}"/>`);
        offset += arc;
        const y=390+(i-(n-1)/2)*100;
        rect(610,y-41,565,82,pale);
        dot(657,y,12,colors[i]);
        text(805,y+9,row.label,26,ink,true);
        text(1056,y+9,row.detail,28,colors[i],true);
      });
      text(320,392,'100%',58,ink,true);
      text(320,438,'合计',24);
      return;
    }
    const step=1110/n, max=Math.max(...values);
    const points=values.map((v,i)=>[65+step*(i+.5),565-360*v/max]);
    for(let i=0;i<=4;i++) line(`M65 ${565-i*90}H1175`,i?'#dbe5f2':'#8097b4',2);
    if(kind==='trend') line('M'+points.join('L'),color,6);
    each(points, ([x,y],i)=>{
      const c=kind==='trend'?color:colors[i];
      if (kind==='trend') {dot(x,y,13,c);dot(x,y,6,'white');}
      else rect(x-57,y,114,565-y,c,5);
      text(x,y-29,items[i].detail,22,ink,true);
      text(x,618,items[i].label,24);
    });
  } else if (kind==='mesh') {
    const positions=items.map((_,i)=>[620+440*Math.sin(i*2*Math.PI/n),390-198*Math.cos(i*2*Math.PI/n)]);
    for (const [a, b] of topology(items, source))
      draw([a, b], () => line(`M${positions[a]}L${positions[b]}`, '#6a8fb6', 4));
    each(positions, ([x,y],i)=>{
      rect(x-145,y-70,290,140,pale);
      rect(x-145,y-70,290,50,colors[i]);
      text(x,y-37,items[i].label,24,'white',true);
      items[i].detail.match(/.{1,12}/gu).forEach((t,j)=>text(x,y+16+28*j,t,21));
    });
  } else if (kind==='exploded') {
    const pitch=460/n;
    line('M311 132V636','#c5d6e6',2);
    each(items, (row,i)=>{
      const y=380+(i-(n-1)/2)*pitch, c=colors[i];
      parts.push(`<g transform="translate(311 ${y})"><path d="M-250 0L0 -68L250 0L0 68Z" fill="${c}"/><path d="M-250 0L0 68L250 0V17L0 85L-250 17Z" fill="${ink}"/></g>`);
      text(311,y+6,number(i),25,'white',true);
      line(`M561 ${y}H632`,c,3);
      dot(632,y,6,c);
      text(905,y-6,row.label,25,c,true);
      text(905,y+28,row.detail,22);
    });
  } else if (kind==='cluster') {
    const step=1150/n;
    parts.push('<path d="M48 342L168 267H1192L1072 342Z" fill="#d9e6f3"/><path d="M48 342H1072L1192 267V292L1072 367H48Z" fill="#a4bcd5"/>');
    each(items, (row,i)=>{
      const x=45+step*(i+.5),c=colors[i];
      parts.push(`<g transform="translate(${x} 178)"><path fill="${c}" d="M-83 0H31V143H-83Z"/><path fill="${ink}" d="M31 0L83 -33V110L31 143Z"/><path fill="${c}" opacity=".65" d="M-83 0L-31 -33H83L31 0Z"/></g>`);
      for(let j=0;j<3;j++){rect(x-72,193+j*28,92,19,ink,3);dot(x+8,202+j*28,4,'#73e9d0');}
      text(x-26,305,number(i),21,'white',true);
      line(`M${x} 368v46`,c,3);
      dot(x,415,6,c);
      text(x,463,row.label,23,c,true);
      detail(x,510,row.detail);
    });
    text(620,650,'节点功能示意 · 图标不代表设备数量或物理位置',19,'#516880');
  }
}
module.exports = { specs, chartType, renderSpecial };
