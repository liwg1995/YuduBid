import { iconFor, roleSymbol, nodeSymbol, iconPaths, deviceIcon, iconSource, automaticIcon, automaticOutline } from './visioIcons.mjs';
import { figureFonts, figureThemeColors } from './figureDocument.mjs';
import { visioType, visioExample } from './visioCatalog.mjs';
import { drawPanorama } from './visioPanorama.mjs';
import { drawEr, sqlWidth } from './visioEr.mjs';
import { drawProcess } from './visioProcess.mjs';
import { drawNetwork } from './visioNetwork.mjs';
import { drawSpecial } from './visioLayouts.mjs';

export const VISIO_WIDTH_MM = 156;
export const VISIO_REVISION = 9;
const white = '#ffffff';
const original = {
  title: ['#112d41', '#112d41', white], accent: ['#126c67', '#126c67', white],
  blue: ['#e6eff9', '#9ebfd8', '#214c75'], light: ['#e1f3ef', '#9ac8c3', '#123d45'],
  pale: ['#f1f8f8', '#9ac8c3', '#123d45'],
};

export function normalizeVisio(input = {}) {
  const s = input || {};
  const theme = typeof s.theme === 'string' && Object.hasOwn(figureThemeColors, s.theme) ? s.theme : 'engineering';
  return {
    deviceView: ['logical','physical'].includes(s.deviceView) ? s.deviceView : 'auto',
    noFill: s.noFill===true,
    showTitle: s.showTitle===true,
    icons: s.icons === true, iconSet: iconSource(s.iconSet),
    detail: ['simple','standard','detailed','professional'].includes(s.detail) ? s.detail : 'auto',
    priority: ['visio','svg','only','chapter'].includes(s.priority) ? s.priority : 'auto',
    type: visioType(s.type)?.type || 'auto', theme,
    ...(theme !== 'mono' && typeof s.color === 'string' && /^#[\da-f]{6}$/i.test(s.color) && { color: s.color }),
    font: typeof s.font === 'string' && Object.hasOwn(figureFonts, s.font) ? s.font : 'yahei',
    size: [9, 10, 11, 12].includes(s.size) ? s.size : 11,
    look: ['flat', 'technical', 'outline', 'solid'].includes(s.look) ? s.look : 'flat',
  };
}

function mix(a, b, weight) {
  const channel = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map(i => Math.round(channel(a, i) * (1 - weight) + channel(b, i) * weight)
    .toString(16).padStart(2, '0')).join('');
}
function palette({ look, theme, color }) {
  const primary = color || figureThemeColors[theme];
  const ink = mix(primary, '#000000', .68);
  const tint = ratio => mix(primary, white, ratio);
  const dark = mix(primary, '#000000', .55);
  const line = mix(primary, '#000000', .24);
  const brightness = [1,3,5].map(i => parseInt(primary.slice(i, i + 2),16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const light = .2126 * brightness[0] + .7152 * brightness[1] + .0722 * brightness[2] > .179;
  const accent = [primary, light ? line : primary, light ? '#000000' : white];
  const header = [dark, dark, white];
  const plain = [white, line, ink];
  const muted = [tint(.88), tint(.55), ink];
  const base = { paper: [white, tint(.52), ink], text: [white, white, ink], accent, title: header,
    blue: [tint(.76), line, ink], light: muted, pale: [tint(.95), tint(.62), ink], arrow: line };
  if (look === 'outline') return { ...base, title: plain, accent: muted, blue: plain, light: plain, pale: plain };
  if (look === 'solid') return { ...base, light: accent, pale: header, blue: header };
  if (look === 'technical') return { ...base, blue: muted, light: plain, pale: [tint(.92), line, ink] };
  return theme === 'engineering' && !color ? { ...base, ...original, arrow: '#237e80' } : base;
}

export function label(value, max = 10) {
  if (typeof value === 'string' && [...value.trim()].length > max)
    throw Error('图中文字「' + value.trim().slice(0,32) + '」超过 ' + max + ' 字，请缩短并保留条件');
  if (typeof value !== 'string' || !value.trim() ||
      /[\x00-\x1f<>\[\]*`\uD800-\uDFFF\uFFFE\uFFFF]/u.test(value)) throw Error('图中文字为空、过长或含无效字符');
  return value.trim();
}
export function many(values, min, max, field) {
  if (!Array.isArray(values) || values.length < min || values.length > max) throw Error(field + '数量不符合要求');
  return values;
}
export function labels(values, min, max, length = 10, unique = true) {
  const list = many(values, min, max, '节点').map(value => label(value, length));
  if (unique && new Set(list).size !== list.length) throw Error('同组节点不可重复');
  return list;
}

// 型号常比普通节点名长，只为含字母和数字的设备名放宽上限。
function equipmentLabels(values, min, max, length=10) {
  const names=labels(values,min,max,24);
  for (const name of names) {
    if (name.length>length && !(/[A-Za-z]/.test(name) && /[0-9]/.test(name))) label(name,length);
  }
  return names;
}

function deviceWidth(text, pt) {
  return [...text].reduce((em,c)=>em+(/[0-9a-z]/.test(c) ? .62 : /[A-Z]/.test(c) && !/[MW]/.test(c) ? .76 : /[ ._-]/.test(c) ? .46 : 1.02),0)*pt*25.4/72;
}

// 英文型号按实际占宽估算，优先在连字符或空格处断行，保留完整型号用于查图。
function splitDevice(text, width, pt) {
  const lines=[];
  while (deviceWidth(text,pt)>width-1.6 && text.length>1) {
    let cut=text.length-1;
    while (cut>1 && deviceWidth(text.slice(0,cut),pt)>width-1.6) cut--;
    const boundary=Math.max(text.lastIndexOf('-',cut-1),text.lastIndexOf(' ',cut-1))+1;
    if (boundary && deviceWidth(text.slice(boundary),pt)<=width-1.6) cut=boundary;
    lines.push(text.slice(0,cut));
    text=text.slice(cut);
  }
  return [...lines,text];
}

// 保持画布和字号约束，在可行断点中优先保留完整量值及标点。
function splitIndicator(text, capacity, identifiers = false) {
  const chunks = identifiers
    ? text.match(/[≤≥]?[a-zA-Z0-9]+(?:[.×][a-zA-Z0-9]+)*(?:[%％]|分钟|毫秒|小时|秒|个|台|套)?|./gu)
    : text.match(/[≤≥]?\d+(?:\.\d+)?(?:[%％]|分钟|毫秒|小时|秒|个|台|套)?|./gu);
  const measure = identifiers ? s=>deviceWidth(s,72/25.4)/1.02 : s=>s.length;
  const parts = chunks.flatMap(s=>measure(s)>capacity ? [...s] : [s]);
  const best = new Array(parts.length+1);
  best[parts.length] = {cost:0, lines:[]};
  for (let i=parts.length-1; i>=0; i--) {
    let line='';
    for (let j=i; j<parts.length; j++) {
      line+=parts[j];
      const length = measure(line);
      if (length>capacity) break;
      const orphan = /[（(]$/.test(line) || /^[）)、，。]/.test(parts[j+1] || '');
      const cost = best[j+1].cost + (capacity-length)**2 + (orphan ? capacity**2*2 : 0);
      if (!best[i] || cost<best[i].cost) best[i]={cost,lines:[line,...best[j+1].lines]};
    }
  }
  return best[0]?.lines;
}

function splitText(text, width, pt, legacy, indicators) {
  const chars = [...text];
  const capacity = Math.max(1, Math.floor((width - (legacy ? 2.5 : 1.6)) * 72 / (pt * 25.4 * (legacy ? 1.04 : 1.02))));
  if (indicators && chars.length > capacity && /\d/.test(text) && !/[\uD800-\uDFFF]/.test(text))
    return splitIndicator(text,capacity);
  const length = Math.ceil(chars.length / Math.ceil(chars.length / capacity));
  const lines = [];
  while (chars.length) lines.push(chars.splice(0, length).join(''));
  return lines;
}

// 坐标单位为毫米，端口用相对坐标保存。图形移动后由 Visio 计算连线的新位置。
export function layoutVisio(input, options, legacy = false, library, revision, printMinPt = 0) {
  return makeLayout(input, options, legacy, library, {revision, printMinPt});
}

function makeLayout(input, options, legacy, library, {revision=VISIO_REVISION,thumbnail=false,printMinPt=0}) {
  const style = normalizeVisio(options);
  const type = input?.type;
  const equipment = ['network','domainTopology','deployment'].includes(type);
  const modelName = text => equipment && !legacy && /[A-Za-z]/.test(text) && /\d/.test(text);
  const linesFor = (text, width, pt) => {
    if (modelName(text)) return splitDevice(text,width,pt);
    const lines = splitText(text,width,pt,legacy,revision>=8 && input.type==='architecture' && !legacy);
    // 旧图按原版本还原。新版只重排断在标识符中间的行，参与高度测算和导出的文字完全一致。
    if (revision < 9 || legacy || !/[a-zA-Z0-9]\n[a-zA-Z0-9]/.test(lines.join('\n')) || /[\uD800-\uDFFF]/.test(text)) return lines;
    const capacity = Math.max(1, (width-1.6)*72/(pt*25.4*1.02));
    const grouped = splitIndicator(text, capacity, true);
    return grouped.length <= lines.length || input.rows ? grouped : lines;
  };
  if (!visioType(type) || (style.type !== 'auto' && type !== style.type)) throw Error('图稿与所选 Visio 图型不匹配');
  const title = label(input.title, 26);
  const colors = thumbnail ? thumbnailPalette() : palette(style);
  if (style.noFill) {
    for (const key of Object.keys(colors)) {
      if (key!=='arrow') colors[key]=thumbnail ? colors.text : [white,'#29323b','#14202b'];
    }
    if (!thumbnail) colors.arrow='#202a34';
  }
  const font = figureFonts[style.font];
  const nodes = [], edges = [];
  const pt = Math.max(style.size, printMinPt);
  const lineHeight = pt * .47;
  const round = style.look === 'flat' ? 1.35 : style.look === 'solid' ? 2 : 0;
  const weight = style.look === 'technical' ? .42 : .27;
  function node(x, y, w, h, lines, role = 'light', bold = false, shape = 'box', size = pt) {
    // 打印缩放也影响独立字号的图例、边注和关系编号。先补偿，再测量和换行。
    size = Math.max(size, printMinPt);
    const [fill, stroke, ink] = colors[role];
    const text = typeof lines === 'string' ? linesFor(lines, w, size) : lines;
    if (text.length * size * .45 > h + .1 || text.some(row => (type==='er' && input.tables && nodes.length ? sqlWidth(row,size) : equipment || (revision>=9 && /[A-Za-z0-9]/.test(row)) ? deviceWidth(row,size) : [...row].length * size * .35) > w + .1))
      throw Error('节点文字过长，请缩短名称');
    const n = { id: nodes.length + 1, x, y, w, h, lines: text, fill, stroke, ink, pt: size,
      bold, shape, ports: [], round: shape === 'pill' ? h / 2 : shape === 'box' ? round : 0,
      weight: shape === 'text' ? 0 : weight };
    if (style.noFill && shape!=='text') n.noFill=true;
    nodes.push(n);
    return n;
  }
  function port(n, fx, fy) {
    const index = n.ports.length;
    n.ports.push({ fx, fy });
    return { id: n.id, index, x: n.x + n.w * fx, y: n.y + n.h * fy };
  }
  function link(a, b, route = 'vertical', arrow = true, from = [.5, 1], to = [.5, 0], reply = false) {
    edges.push({ start: port(a, ...from), end: port(b, ...to), route, arrow, ...(reply && {reply}) });
  }
  const width = VISIO_WIDTH_MM;
  const showTitle=style.showTitle || revision<4 || legacy;
  if (showTitle) node(1, 1, width - 2, 11, [title], 'title', true, 'box', pt + 2);
  const automatic = style.iconSet.startsWith('auto');
  const devices = style.icons && style.iconSet !== 'generic' && library && equipment;
  const kit = { node, link, pt, legacy, revision, icons:style.icons, devices, equipmentLabels, lineHeight, arrow: colors.arrow, label, labels, many, linesFor };
  const graph = ['network','deployment','er','flow','bpmn','dataflow','architecture'].includes(type) && input.vertices !== undefined;
  if (input.tiers !== undefined && (type!=='network' || graph || input.hub!==undefined)) throw Error('网络分层不能混用其他结构');
  let height = type==='er' && input.tables!==undefined ? drawEr(input,kit)
    : input.tiers!==undefined ? drawNetwork(input,kit) : graph ? drawRelations(input,kit) : visioType(type).panorama ? drawPanorama(input, kit)
    : ['architecture', 'flow'].includes(type) ? drawRows(input, kit) : drawSpecial(input, kit);
  if (style.icons) {
    // 保留节点原有 ID 和端口。图标与文字作为同一个组移动，空间不够时优先显示完整文字。
    for (const box of nodes.slice(showTitle?1:0)) {
      if (box.skipIcon || box.children || box.shape!=='box' || !box.weight || !box.lines.length || box.w<23 || box.h<8) continue;
      const name = box.lines.join('');
      // 文字仍在扣除左留白后的区域居中。以最长一行的左缘定位图标，使整组居中。
      const iconX = (width, stacked) => {
        if (stacked) return box.x + (box.w - width) / 2;
        if (revision < 7) return box.x + 1.5;
        const textWidth = Math.max(...box.lines.map(line => deviceWidth(line, box.pt)));
        return box.x + Math.max(.6, (box.w - textWidth - width - 2.5) / 2);
      };
      const physical = type==='deployment' && (style.deviceView==='physical' ||
        (style.deviceView==='auto' && /机柜|上架|机架|物理部署|实物|前面板|OceanStor|(?:RH)?[125]288H/i.test(title+name)));
      const image = devices && (automatic ? automaticIcon(name, title, library, physical) : deviceIcon(name, library, physical));
      if (image) {
        const room = box.h - box.pt*.47*box.lines.length - 3;
        const stack = room>=9;
        const side = stack ? Math.min(room,15) : Math.min(box.h-2,10,box.w-4-Math.max(...box.lines.map(s=>[...s].length))*box.pt*.36);
        if (side>=5) {
          const wide = stack && image.width/image.height>=2.4;
          const scale = wide ? Math.min((box.w-6)/image.width,side/image.height) : side/Math.max(image.width,image.height);
          const w=image.width*scale, h=image.height*scale;
          const x=iconX(w, stack);
          const y=box.y+(stack ? (side-h)/2+1 : (box.h-h)/2);
          const mark=node(x,y,w,h,[],'text',false,'text');
          mark.image=image;
          box.children=[mark];
          if (stack) box.topInset=side+1;
          else box.leftInset=w+2.5;
          continue;
        }
      }
      const key = (revision >= 6 && roleSymbol(name, type))
        || (automatic && devices ? automaticOutline(name) : iconFor(name))
        || (revision >= 5 && nodeSymbol(name, type));
      if (!key) continue;
      const side = Math.min(6,box.h-3);
      const stack = box.bold && box.w<=27 && box.h>=box.lines.length*box.pt*.47+side+2;
      const inset = side+2.5;
      if (!stack && box.lines.some(s=>(revision>=9 && /[A-Za-z0-9]/.test(s) ? deviceWidth(s,box.pt) : [...s].length*box.pt*.36) > box.w-inset-1)) continue;
      const x = iconX(side, stack);
      const y = box.y+(stack ? 1.1 : (box.h-side)/2);
      const mark = node(x,y,side,side,[],'text',false,'icon-'+key);
      mark.stroke=box.ink;
      mark.weight=.36;
      box.children=[mark];
      if (stack) box.topInset=side+1;
      else box.leftInset=inset;
    }
  }
  // 在分组与图标完成后统一收掉标题区。保留标题元数据供正文图题、目录和重新编辑使用。
  if (!showTitle) {
    const dy=Math.min(...nodes.map(n=>n.y))-1;
    for (const n of nodes) n.y-=dy;
    for (const {start,end} of edges) {
      start.y-=dy;
      end.y-=dy;
    }
    height-=dy;
  }
  if (height > 222) throw Error('图稿内容过密，请精简分组或缩短节点文字');
  return { title, showTitle, width, height, nodes, edges, arrow: colors.arrow, font, pt };
}

// 多对多、回路和并行分支使用节点两侧的独立走线通道。连线随端点移动，编号与关系表对应。
function drawRelations(d,kit) {
  const {node,link,labels,many,pt,linesFor}=kit;
  const rows = many(d.vertices,2,8,'关系节点');
  const endpointLabels = d.type==='deployment' ? kit.equipmentLabels : labels;
  const names = endpointLabels(rows.map(n=>n.name),2,8,10);
  const used = new Set();
  const sides = rows.map(()=>[[],[]]);
  const channels = [[],[]];
  const relations = many(d.links,1,10,'关系').map((record,i)=>{
    many(record,3,3,'关系字段');
    const [from,to] = endpointLabels(record.slice(0,2),2,2);
    const caption = label(record[2]);
    const a = names.indexOf(from), b = names.indexOf(to);
    if (a<0 || b<0 || a===b || used.has(a*10+b)) throw Error('关系端点缺失、重复或自引用');
    used.add(a*10+b);
    const side = a<b ? 1 : 0;
    const lanes = channels[side];
    const start = Math.min(a,b), end = Math.max(a,b);
    let lane = lanes.findIndex(spans=>spans.every(([l,r])=>r<start || l>end));
    if (lane<0) lane = lanes.push([])-1;
    lanes[lane].push([start,end]);
    sides[a][side].push(i);
    sides[b][side].push(i);
    return {a,b,caption,side,lane};
  });
  const connected = new Set([0]);
  for (const a of connected) for (const e of relations) {
    if (a===e.a || a===e.b) connected.add(a===e.a ? e.b : e.a);
  }
  if (connected.size!==rows.length) throw Error('存在无关或孤立节点，请核对连线');
  if (kit.revision>=4 && ['flow','bpmn'].includes(d.type)) {
    for (const [i,row] of rows.entries()) {
      if (row.event && (d.type!=='bpmn' || !['start','end'].includes(row.event) || row.items?.length || row.gateway ||
        relations.some(e=>row.event==='start'?e.b===i:e.a===i))) throw Error('请检查开始和结束事件的类型、组件与连线方向');
      if (row.gateway && (row.items?.length || !(d.type==='flow'?['decision']:['exclusive','parallel']).includes(row.gateway)))
        throw Error('请检查网关类型，网关不包含组件');
    }
    const height=drawProcess(rows,names,relations,kit);
    if (height) return height;
  }
  let y = 15;
  const cards = rows.map((row,i)=>{
    const items = row.items?.length ? endpointLabels(row.items,1,3,10) : [];
    const w = items.length ? 62/items.length : 0;
    const titleW = items.length ? 34 : 98;
    const event = d.type==='bpmn' && ['start','end'].includes(row.event);
    if (event && (items.length || row.gateway || relations.some(e=>row.event==='start'?e.b===i:e.a===i)))
      throw Error('开始事件不能有入线，结束事件不能有出线，事件不包含组件');
    const height = Math.max(12,...sides[i].map(s=>s.length*6+3),
      ...items.map(s=>linesFor(s,w-1,pt).length*pt*.47+3), linesFor(names[i],titleW,pt).length*pt*.47+3);
    const card = node(29,y,98,height,[],event?'paper':'pale');
    if (event) {
      const symbol=node(31,y+(height-9)/2,9,9,[],'paper',true,'ellipse');
      symbol.weight=row.event==='end' ? .95 : .3;
      card.children=[symbol,node(42,y,78,height,names[i],'text',true,'text')];
      y+=height+2;
      return card;
    }
    const gate = ['parallel','exclusive','decision'].includes(row.gateway);
    card.children = [node(29,y,titleW,height,names[i],gate ? 'title' : i%2 ? 'blue' : 'accent',true)];
    if (gate) {
      card.children[0].skipIcon = true;
      if (items.length) throw Error('网关节点不填写组件');
      card.children.push(node(31,y+height/2-5,10,10,row.gateway==='parallel' ? '+' : row.gateway==='decision' ? '?' : '×','paper',true,'diamond'));
    }
    items.forEach((s,k)=>card.children.push(node(64+k*w,y+1,w-1,height-2,s,'paper')));
    y += height+2;
    return card;
  });
  relations.forEach(({a,b,caption,side,lane},i)=>{
    const port = n => (sides[n][side].indexOf(i)+.5)/sides[n][side].length;
    link(cards[a],cards[b],{ offset:(side ? 1 : -1)*(8+lane*2.1) },true,[side,port(a)],[side,port(b)]);
    // 关系编号最多两位，单行排版，不能按两个全宽汉字断行。
    const number = [String(i+1)];
    const size = Math.min(pt,10);
    node(side ? 127 : 22,cards[a].y+cards[a].h*port(a)-5.2,7,5,number,'text',true,'text',size);
    const x = 29+i%2*50, top = y+Math.floor(i/2)*10;
    node(x,top,8,8,number,'accent',true,'box',Math.min(pt,11));
    node(x+9,top,39,8,caption,'light',false,'box',Math.min(pt,9)).skipIcon=true;
  });
  return y+Math.ceil(relations.length/2)*10;
}

function drawRows(input, { node, link, pt, lineHeight, linesFor, revision, icons }) {
  const flow = input.type === 'flow';
  const rows = many(input.rows, 2, flow ? 7 : 6, '行');
  const bands = !flow && input.bands?.length ? labels(input.bands, 2, 2, 8) : [];
  const left = flow ? 7 : bands.length ? 12 : 1;
  const gap = flow ? 7 : 2;
  const top = flow ? 15 : 14;
  let y = top, previous;
  for (const [i, row] of rows.entries()) {
    // 分层图行高会按最长文本和图标占宽重新计算，指标的前提可以和数值一起换行。
    const items = labels(row?.items, 1, 4, flow ? 10 : 24);
    const count = items.length;
    const inset = flow && count === 1 ? 40 : left;
    const header = flow ? 0 : 20;
    const spacing = flow ? (count === 2 ? 22 : 5) : 1.6;
    const w = (VISIO_WIDTH_MM - inset * 2 - header - spacing * (count - 1)) / count;
    // 先为左侧图标留出位置再换行，避免长名称恰好占满一行导致图标消失。
    const textWidth = icons && revision >= 6 && w >= 23 ? w - 8.5 : w;
    const parts = items.map(text => linesFor(text, textWidth, pt));
    const heading = flow ? [] : linesFor(label(row.label, 8), header - 2, pt);
    const lines = Math.max(heading.length, ...parts.map(v => v.length));
    const bandHeight = Math.max(0, ...bands.map(text => [...text].length * (lineHeight + .23) + 4));
    const h = Math.max(flow ? 10 : 12.75, lines * (pt === 11 ? 5.2 : lineHeight) + 3, bandHeight / rows.length);
    if (!flow) node(left, y, header - 2, h, heading, 'accent', true);
    const role = flow ? (i === rows.length - 1 ? 'accent' : i ? 'light' : 'blue') : i % 2 ? 'pale' : 'light';
    const current = parts.map((lines, col) => node(inset + header + col * (w + spacing), y, w, h, lines, role, flow));
    if (flow && previous) {
      if (previous.length > 1 && count > 1 && previous.length !== count) throw Error('相邻行无法确定连线关系');
      const n = Math.max(previous.length, count);
      for (let j = 0; j < n; j++) {
        const offset = (j + .5) / n;
        link(previous[j] || previous[0], current[j] || current[0], 'vertical', true,
          [previous.length === 1 ? offset : .5, 1], [count === 1 ? offset : .5, 0]);
      }
    }
    previous = current;
    y += h + gap;
  }
  bands.forEach((text, i) => node(i ? VISIO_WIDTH_MM - 10 : 1, top, 9, y - gap - top, [...text], 'blue', true));
  return y - gap + 1;
}

export function escapeXml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// 预览和原生图稿共用单位几何路径，直线与折线均保留端点绑定。
export function paths(shape) {
  if (shape.startsWith('icon-')) return iconPaths(shape.slice(5));
  const oval = (x, y, w, h) => Array.from({ length: 65 }, (_, i) => {
    const angle = i * Math.PI / 32;
    return [x + Math.cos(angle) * w, y + Math.sin(angle) * h];
  });
  if (shape.startsWith('er-')) {
    const strokes=shape.includes('-many-') ? [[[0,.04],[.84,.5],[0,.96]]] : [[[.32,.04],[.32,.96]]];
    if (shape.includes('-required-')) strokes.push([[.7,.04],[.7,.96]]);
    if (shape.includes('-optional-')) strokes.push(oval(.73,.5,.24,.33));
    return shape.endsWith('-r') ? strokes : strokes.map(line=>line.map(([x,y])=>[1-x,y]));
  }
  switch (shape) {
    case 'ellipse': case 'ring': return [oval(.5, .5, .5, .5)];
    case 'diamond': return [[[.5,0],[1,.5],[.5,1],[0,.5],[.5,0]]];
    case 'actor': return [oval(.5,.16,.2,.16), [[.5,.32],[.5,.66]], [[0,.43],[1,.43]], [[0,1],[.5,.66],[1,1]]];
    case 'store': return [[[0,0],[1,0]],[[0,1],[1,1]]];
    case 'lifeline': return [[[.5,0],[.5,1]]];
    case 'horizontal': return [[[0,.5],[1,.5]]];
    default: return [[[0,0],[1,0],[1,1],[0,1],[0,0]]];
  }
}
export const noFill = shape => shape.startsWith('er-') || shape.startsWith('icon-') || ['text','actor','lifeline','ring','horizontal','store'].includes(shape);
export const routing = route => route?.corner==='across' ? [[0,0],[1,0],[1,1]]
  : route?.corner==='down' ? [[0,0],[0,1],[1,1]]
  : route?.fromStart ? [[0,0],[0,0,route.offset],[0,1,route.offset],[1,1]]
  : route?.bend ? [[0,0],[route.bend,0],[route.bend,1],[1,1]] : route?.offset ? [[0,0],[0,0,route.offset],[1,1,route.offset],[1,1]] : route === 'straight' ? [[0,0],[1,1]]
  : route === 'horizontal' ? [[0,0],[.5,0],[.5,1],[1,1]] : [[0,0],[0,.5],[1,.5],[1,1]];

export function preview({ width, height, nodes, edges, arrow, font }, thumbnail=false) {
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width * 8}" height="${Math.round(height * 8)}" viewBox="0 0 ${width} ${height}">`];
  parts.push(thumbnail ? '<style>svg{color-scheme:light}@media(prefers-color-scheme:dark){svg{color-scheme:dark}}</style>' : '<rect width="100%" height="100%" fill="white"/>');
  for (const { image, noFill:empty, x, y, w, h, lines, fill, stroke, ink, pt, bold, shape, round, weight, leftInset=0, topInset=0 } of nodes) {
    if (image) {
      parts.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/${image.format};base64,${image.data}"/>`);
      continue;
    }
    const style = `fill="${empty || noFill(shape) ? 'none' : fill}" stroke="${stroke}" stroke-width="${weight}"`;
    if (shape === 'box' || shape === 'pill') parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round}" ${style}/>`);
    else if (shape !== 'text') {
      const d = paths(shape).map(row => 'M' + row.map(([a,b]) => [x + w*a,y + h*b].join(',')).join('L')).join('');
      parts.push(`<path d="${d}" ${style} ${shape === 'lifeline' ? 'stroke-dasharray="2 1.5"' : ''}/>`);
    }
    const size = pt * 25.4 / 72;
    lines.forEach((text, i) => {
      const baseline = y + (h + topInset) / 2 + size * ((i - (lines.length - 1) / 2) * 1.25 + 0.35);
      parts.push(`<text x="${x + (w + leftInset) / 2}" y="${baseline}" text-anchor="middle" font-family="${font}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${ink}">${escapeXml(text)}</text>`);
    });
  }
  for (const { start, end, route, arrow: directed, reply } of edges) {
    const points = routing(route).map(([a,b,dx=0]) => [start.x + dx + (end.x-start.x)*a, start.y + (end.y-start.y)*b]);
    parts.push(`<path d="M${points.join('L')}" fill="none" stroke="${arrow}" stroke-width=".42"${reply ? ' stroke-dasharray="2 1.5"' : ''}/>`);
    if (directed) {
      const [x,y] = points.at(-2);
      const angle = Math.atan2(end.y-y, end.x-x)*180/Math.PI;
      parts.push(`<path transform="translate(${end.x} ${end.y}) rotate(${angle})" ${reply ? `d="M-2.3 1L0 0L-2.3 -1" fill="none" stroke="${arrow}" stroke-width=".42"` : `d="M0 0L-2.3 1V-1Z" fill="${arrow}"`}/>`);
    }
  }
  return parts.join('') + '</svg>';
}

// 图型列表使用独立的示意配色。SVG 图片继承宿主的明暗模式，放大和导出保留原配色。
function thumbnailPalette() {
  const ink='light-dark(#193752, #e0ebfa)';
  const line='light-dark(#7492b5, #7296bb)';
  const blue='light-dark(#4269ab, #92b5fc)';
  const green='light-dark(#14766f, #62caba)';
  const inverse='light-dark(#ffffff, #112338)';
  return {
    paper:['light-dark(#f1f6fd, #2b4059)',line,ink],
    text:['none',line,ink],
    title:[blue,blue,inverse],
    accent:[green,green,inverse],
    blue:['light-dark(#d8e7ff, #354f78)',blue,ink],
    light:['light-dark(#dbf3ef, #234949)',green,ink],
    pale:['light-dark(#e7eff9, #223449)',line,ink],
    arrow:'light-dark(#456994, #94b5e0)',
  };
}

export function visioSample(options,library,view='full') {
  const thumbnail=view==='thumbnail';
  const draft=visioExample(options?.type,options?.detail);
  return preview(makeLayout(draft,options,false,library,{thumbnail}),thumbnail);
}
