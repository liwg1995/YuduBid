import { panoramaFigures } from './panoramaFigures.mjs';

// 与 SVG 共用图名、检索词和示例素材。Visio 保留结构化节点和原生连接点。
const definitions = {
  techPanorama: ['综合架构', '3～6 层，每层含层名、2～4 个组件和一句职责。'],
  fourByTwo: ['综合架构', '必须有四层和贯穿各层的两项保障体系，每层 2～4 个组件。'],
  aiPanorama: ['综合架构', '3～6 个能力层，每层 2～4 个组件，另列 2～5 项全程保障。'],
  domainTopology: ['综合架构', '3～4 个安全域，每域 2～4 项设备或服务。按正文给出跨域源、目标、访问内容。'],
  moduleExchange: ['综合架构', '3～4 个模块，每个模块 2～4 个内部步骤。按正文给出发送模块、接收模块、数据。'],
  capabilityMap: ['综合架构', '3～6 个能力域，每域 2～6 项能力，另列业务目标和 2～5 项共享能力。'],
  scenarioPanorama: ['协同与交付', '3～4 个依次衔接的业务环节，每环节 2～5 个功能。给出角色、场景、支撑环境。'],
  moduleWorkflow: ['协同与交付', '3～8 个有交接的步骤，每步提供执行模块、动作和输出。'],
  governance: ['协同与交付', '3～6 个治理环节，逐环节给出 2～4 项活动和质量控制，另列 2～5 项治理保障。'],
  deliveryRoute: ['协同与交付', '3～7 个有先后顺序的实施阶段，每阶段含 2～4 项任务和交付成果。'],
};
const split = value => value.split('、');

function buildExample(type, { name, rows, sampleBands: bands, modules }) {
  const draft = { type, title: name };
  if (modules) {
    draft.groups = modules.map(([name, detail]) => ({ name, items: split(detail).slice(0, 4).map(item => item.split('+')[0]) }));
    draft.links = rows.slice(0, 8).map(row => row.slice(0, 3));
  } else if (type === 'moduleWorkflow') {
    draft.steps = rows.map(([action, owner, output]) => ({ owner, action, output }));
  } else {
    draft.rows = rows.map(([label, items, owner]) => ({ label, items: split(items), ...(owner && { owner }) }));
    if (bands?.left) draft.bands = [bands.left, bands.right];
    if (bands?.goal) draft.goal = bands.goal;
    for (const key of ['roles', 'scenes', 'support']) if (bands?.[key]) draft[key] = split(bands[key]);
  }
  return draft;
}

export const panoramas = Object.entries(definitions).map(([type, [group, rule]]) => {
  const info = panoramaFigures[type];
  const extra = info.modules ? ' links 为 2～8 条有向连线，使用已有分组原名，每对同向只写一次，名称不超过 8 字。' : '';
  return { type, group, panorama: true, rule: rule + extra, name: info.name, hint: info.hint, aliases: info.aliases,
    match: info.match, sample: buildExample(type, info) };
});

export function drawPanorama(d, kit) {
  const { node, link, pt, label, labels, many, linesFor } = kit;
  const { type } = d;
  let y = 15;
  const title = (x, top, w, h, name, role = 'accent') => node(x,top,w,h,name,role,true);
  const fit = (names, width) => Math.max(...names.map(name => linesFor(name, width, pt).length)) * pt * .48 + 3;
  function strip(key, names, max = 5) {
    const values = labels(names,2,max,8);
    const w = 130 / values.length;
    const h = Math.max(10,fit(values,w-1.4));
    title(1,y,23,h,key,'blue');
    values.forEach((v,i) => node(26+w*i,y,w-1.4,h,v,'pale'));
    y += h + 2;
  }
  if (type === 'moduleExchange' || type === 'domainTopology') return drawConnections(d,kit);
  if (type === 'moduleWorkflow') {
    const steps = many(d.steps,3,8,'协同步骤');
    ['执行模块','处理动作','输出物'].forEach((s,i) => title([1,51,105][i],y,[44,48,50][i],10,s,'title'));
    y += 12;
    let last;
    for (const step of steps) {
      const owner = label(step.owner), action = label(step.action), output = label(step.output,16);
      const h = Math.max(11,fit([owner,action],44),fit([output],50));
      const a = title(1,y,44,h,owner,'blue');
      const b = title(51,y,48,h,action);
      const c = node(105,y,50,h,output,'paper');
      link(a,b,'straight',true,[1,.5],[0,.5]);
      link(b,c,'straight',true,[1,.5],[0,.5]);
      if (last) link(last,b);
      last = b;
      y += h+6;
    }
    return y-5;
  }
  const four = type === 'fourByTwo';
  const scene = type === 'scenarioPanorama';
  const map = type === 'capabilityMap';
  const delivery = type === 'deliveryRoute';
  const governance = type === 'governance';
  const rows = many(d.rows, four ? 4 : 3, four || scene ? 4 : delivery ? 7 : 6, '分组');
  // 一轮反馈指出多处超长字段，避免每次只缩短第一项，耗尽重试仍无法落版。
  const overflow = [];
  const check = (value, limit) => {
    if (typeof value === 'string' && [...value.trim()].length > limit && overflow.length < 8)
      overflow.push('「' + value.trim().slice(0,24) + '」超过 ' + limit + ' 字');
  };
  for (const row of rows) {
    check(row?.label,8);
    if (Array.isArray(row?.items)) row.items.forEach(v=>check(v,10));
    if (governance || delivery || type==='techPanorama') check(row?.owner,16);
  }
  if ((governance || type==='aiPanorama' || scene || map) && Array.isArray(d.support))
    d.support.forEach(v=>check(v,8));
  if (overflow.length) throw Error('图中文字' + overflow.join('、') + '，请全部改用短语并保留条件');
  const names = labels(rows.map(r => r?.label), rows.length, rows.length, 8);
  const groups = rows.map(r => labels(r.items,2,map ? 6 : scene ? 5 : 4,10));

  if (scene || map) {
    if (scene) {
      strip('场景', d.scenes,6);
      strip('角色', d.roles,6);
    } else {
      title(1,y,154,10,label(d.goal,26),'blue');
      y += 13;
    }
    const columns = scene ? rows.length : rows.length === 4 ? 2 : 3;
    const gap = scene ? 6 : 3;
    const w = (154-gap*(columns-1))/columns;
    for (let start=0; start<rows.length; start+=columns) {
      const values = groups.slice(start,start+columns);
      const inner = map && columns === 2 ? 2 : 1;
      const cw = (w-3)/inner;
      const ch = Math.max(9,fit(values.flat(),cw-1));
      const hh = Math.max(10,fit(names,w));
      const height = hh + 3 + Math.ceil(Math.max(...values.map(v=>v.length))/inner)*(ch+1.4);
      const x = 1+(columns-values.length)*(w+gap)/2;
      let prev;
      values.forEach((items,i) => {
        const left = x+i*(w+gap);
        node(left,y,w,height,[],'pale');
        const head = title(left,y,w,hh,names[start+i]);
        if (scene && prev) link(prev,head,'straight',true,[1,.5],[0,.5]);
        prev = head;
        items.forEach((v,j) => node(left+2+(j%inner)*cw,y+hh+2+Math.floor(j/inner)*(ch+1.4),cw-1,ch,v,'paper'));
      });
      y += height+3;
    }
    strip(map ? '共享能力' : '支撑环境',d.support);
    return y-1;
  }

  const output = delivery || governance || type === 'techPanorama';
  const side = four ? 12 : 0;
  const startY = y;
  if (output) {
    [delivery ? '实施阶段' : governance ? '治理环节' : '技术分层',
      delivery ? '重点任务' : governance ? '处理活动' : '核心组件',
      delivery ? '交付成果' : governance ? '质量控制' : '职责'].forEach((s,i) =>
        title([1,29,115][i],y,[26,84,40][i],9,s,'title'));
    y += 11;
  }
  let previous;
  for (const [i,items] of groups.entries()) {
    const width = output ? 84 : 126-side*2;
    // 比较四列单行和两列双行的实际文字高度。短名称不必留出两行空间。
    const heightFor = count => Math.ceil(items.length/count) *
      (Math.max(9,fit(items,(width-2)/count-1.4))+1.4);
    const cols = output && items.length===4 && (kit.legacy || heightFor(2)<heightFor(4)) ? 2 : items.length;
    const cw = (width-2)/cols;
    const innerHeight = Math.max(9,fit(items,cw-1.4));
    const owner = output ? label(rows[i].owner,16) : '';
    const h = Math.max(14,fit([names[i]],26),output ? fit([owner],40) : 0,
      2.6+Math.ceil(items.length/cols)*(innerHeight+1.4));
    const head = title(1+side,y,26,h,names[i]);
    if (previous && (delivery || governance)) link(previous,head);
    previous = head;
    const band = node(29+side,y,width,h,[],i%2 ? 'pale' : 'light');
    band.children = items.map((name,j) => node(30.7+side+(j%cols)*cw,y+2+Math.floor(j/cols)*(innerHeight+1.4),
      cw-1.4,innerHeight,name,'paper'));
    if (output) node(115,y,40,h,owner,'blue',true);
    y += h+(delivery || governance ? (!kit.legacy && rows.length >= 6 ? 3.5 : 5) : 2);
  }
  if (four) labels(d.bands,2,2,9).forEach((name,i) =>
    title(i ? 145 : 1,startY,10,y-startY-2,[...name],'blue'));
  if (governance || type === 'aiPanorama') strip(governance ? '治理保障' : '全程保障',d.support);
  return y-(delivery ? (!kit.legacy && rows.length >= 6 ? 2.5 : 4) : 1);
}

// 相邻分组使用横、竖通道。跨角链路从内角穿过中央留白，双向链路分开连接。
function drawConnections(d,{ devices,node,link,label,labels,equipmentLabels,many,pt,linesFor }) {
  const groups = many(d.groups,3,4,'分组');
  const names = labels(groups.map(g=>g?.name),3,4,d.type==='moduleExchange' ? 13 : 10);
  const deviceNames = d.type==='domainTopology' ? equipmentLabels : labels;
  const items = groups.map(g => deviceNames(g.items,2,4,d.type==='moduleExchange' ? 12 : 8));
  const rows = many(d.links,2,8,'连线');
  const used = new Set();
  const connections = rows.map(row => {
    const [a,b,value] = labels(row,3,3,d.type==='moduleExchange' ? 13 : 10,false);
    label(value,10);
    const from = names.indexOf(a), to = names.indexOf(b);
    if (from < 0 || to < 0 || from === to || used.has(from*4+to)) throw Error('请核对连线方向及分组名称，同向连接只保留一次');
    used.add(from*4+to);
    return { from, to, value };
  });
  const gap = 26;
  const w = (154-gap)/2;
  const cellW = (w-6)/2;
  const cellH = Math.max(devices ? 23 : 9,...items.flat().map(v=>linesFor(v,cellW,pt).length*pt*.47+2));
  const h = 15+2*cellH;
  const cards = groups.map((g,i) => {
    const x=1+i%2*(w+gap), y=15+Math.floor(i/2)*(h+gap);
    const card = node(x,y,w,h,[],'pale');
    card.children = [node(x,y,w,10,names[i],'accent',true)];
    if (devices) card.children[0].skipIcon=true;
    const entries=items[i];
    entries.forEach((entry,j) => {
      const full = entries.length === 2 || (entries.length === 3 && j===2);
      const left = full ? x+2 : x+2+j%2*(cellW+2);
      const top = y+11.5+(entries.length===2 ? j : Math.floor(j/2))*(cellH+1.5);
      card.children.push(node(left,top,full ? w-4 : cellW,cellH,entry,'paper'));
    });
    return card;
  });
  if (new Set(connections.flatMap(({from,to}) => [from,to])).size !== groups.length)
    throw Error('存在没有连接关系的分组，请核对正文或选择分组图');
  const bottom=15+2*h+gap;
  connections.forEach(({from,to,value},i) => {
    const a=cards[from], b=cards[to];
    const direction = from<to ? 1 : -1;
    const offset = used.has(to*4+from) ? .5-direction*.22 : .5;
    if (a.y===b.y) {
      link(a,b,'straight',true,[to%2,offset],[from%2,offset]);
      node(1+w,a.y+h*offset-8,gap,7,String(i+1),'text',true,'text');
    } else if (a.x===b.x) {
      link(a,b,'straight',true,[offset,Number(to>1)],[offset,Number(from>1)]);
      node(a.x+w*offset+1,15+h+10,9,9,String(i+1),'text',true,'text');
    } else {
      // 对角双向连接分别从横边出发、竖边进入。编号放在起点正下方或上方。
      const source = [from%2 ? 5/w : 1-5/w, Number(from<2)];
      const target = [Number(to%2===0), to>1 ? 5/h : 1-5/h];
      link(a,b,'straight',true,source,target);
      node(a.x+w*source[0]-4,a.y+(from>1 ? -12 : h+5),8,7,String(i+1),'text',true,'text');
    }
    const x=1+i%2*78, y=bottom+2+Math.floor(i/2)*9;
    node(x,y,10,8,String(i+1),'accent',true);
    node(x+11,y,65,8,value,'light').skipIcon=true;
  });
  return bottom+2+Math.ceil(connections.length/2)*9;
}
