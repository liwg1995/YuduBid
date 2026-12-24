// 对可分层的流程直接在箭头旁标注条件。多重回路、密集交叉或含子组件时沿用编号图例。
export function drawProcess(rows, names, relations, {node,link,pt,linesFor,revision}) {
  if (rows.some((r,i)=>r.items?.length || ((r.event || r.gateway) && [...names[i]].length>7)) || relations.some(r=>[...r.caption].length>6)) return;
  const ranks=rows.map(()=>0);
  // 深度优先查找回边，再对剩下的有向无环图求最长路径，允许模型乱序给出节点。
  const active=new Set(),done=new Set(),back=new Set(),order=[];
  function visit(i) {
    if (done.has(i)) return;
    active.add(i);
    for (const edge of relations) if (edge.a===i) {
      if (active.has(edge.b)) back.add(edge);
      else visit(edge.b);
    }
    active.delete(i);
    done.add(i);
    order.unshift(i);
  }
  rows.forEach((_,i)=>{if(!relations.some(e=>e.b===i)) visit(i);});
  rows.forEach((_,i)=>visit(i));
  for (const i of order) for (const e of relations) {
    if (e.a===i && !back.has(e)) ranks[e.b]=Math.max(ranks[e.b],ranks[i]+1);
  }
  const levels=Array.from({length:Math.max(...ranks)+1},()=>[]);
  ranks.forEach((rank,i)=>levels[rank].push(i));
  if (levels.some(level=>level.length>2)) return;
  const bypass=relations.filter(e=>ranks[e.b]!==ranks[e.a]+1);
  // 右侧分支可沿图外侧直接回到单节点，不必改用编号图例。左侧回线仍需避开同层任务。
  const outsideReturn = e => revision >= 6 && ranks[e.a]>ranks[e.b] &&
    levels[ranks[e.a]][1]===e.a && !rows[e.a].gateway && !rows[e.a].event &&
    !rows[e.b].gateway && !rows[e.b].event;
  if (bypass.length>1 || bypass.some(e=>(levels[ranks[e.a]].length>1 && !outsideReturn(e)) || levels[ranks[e.b]].length>1)) return;
  const labelSize = revision >= 6 ? Math.min(pt, 9.75) : 9;
  const split=i=>levels[ranks[i]].length>1;
  if (relations.some(e=>split(e.a) && split(e.b) && (levels[ranks[e.a]][0]===e.a) !== (levels[ranks[e.b]][0]===e.b))) return;
  const heights=levels.map(ids=>Math.max(12,...ids.map(i=>rows[i].event || rows[i].gateway
    ? 19 : linesFor(names[i],48,pt).length*pt*.48+3)));
  if (heights.reduce((n,h)=>n+12+h,5)>222) return;
  const middle=bypass.length ? 65 : 78;
  let y=15;
  const boxes=[];
  for (const [rank,level] of levels.entries()) {
    const height=heights[rank];
    level.forEach((i,j)=>{
      const x=middle+(j-(level.length-1)/2)*61;
      const r=rows[i];
      if (r.event || r.gateway) {
        const event=!!r.event, size=event?10:12;
        const glyph=event ? [] : r.gateway==='parallel' ? '+' : r.gateway==='exclusive' ? '×' : '?';
        const card=node(x-size/2,y,size,size,glyph,'paper',true,event?'ellipse':'diamond');
        card.weight=r.event==='end' ? .95 : .4;
        // 左下方留出标题位置，避开分流和汇合的水平线。
        card.children=[node(x-28,y+size,26,7,names[i],'text',true,'text',labelSize)];
        boxes[i]=card;
      } else {
        boxes[i]=node(x-24,y,48,height,names[i],'blue',true);
      }
    });
    y+=height+12;
  }
  const text=(x,y,caption)=>node(x,y,23,6,caption,'text',false,'text',labelSize);
  for (const edge of relations) {
    const {a,b,caption}=edge, from=boxes[a], to=boxes[b];
    if (bypass.includes(edge)) {
      const dx=129-from.x-from.w;
      link(from,to,{offset:dx,fromStart:true},true,[1,.5],[1,.5]);
      text(131,(from.y+from.h/2+to.y+to.h/2)/2-3,caption);
      continue;
    }
    const dy=to.y-from.y-from.h;
    const branch=split(b) && !split(a);
    const join=split(a) && !split(b);
    // 分流从菱形左右顶点引出，汇合时从两侧进入，避免在同一端口叠放箭头。
    if (branch || join) {
      const task=branch?to:from, gate=branch?from:to;
      const side=Number(task.x+task.w/2>middle);
      const gatePort=[side,.5];
      if (branch) link(gate,task,{corner:'across'},true,gatePort,[.5,0]);
      else link(task,gate,{corner:'down'},true,[.5,1],gatePort);
      text(task.x+task.w/2+(side?2:-25),branch ? to.y-9 : from.y+from.h+3,caption);
    } else {
      link(from,to,'straight',true,[.5,1],[.5,0]);
      text(from.x+from.w/2+2,to.y-Math.min(dy,12)/2-3,caption);
    }
  }
  return y-10;
}
