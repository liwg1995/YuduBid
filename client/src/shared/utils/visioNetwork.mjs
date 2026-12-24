// 每层最多四台。枚举层内顺序，按交叉数、再按横向距离选择整张图的排列。
function orders(names) {
  if (names.length===1) return [names];
  return names.flatMap((name,i)=>orders(names.filter((_,j)=>i!==j)).map(rest=>[name,...rest]));
}

function cost(upper,lower,links) {
  const spans=links.map(({a,b})=>[(upper.indexOf(a)+.5)/upper.length,(lower.indexOf(b)+.5)/lower.length]);
  let sum=0;
  for (const [i,[x,y]] of spans.entries()) {
    sum+=Math.abs(x-y);
    for (let j=0;j<i;j++) if ((x-spans[j][0])*(y-spans[j][1])<0) sum+=100;
  }
  return sum;
}

function arrange(rows,across,down) {
  let states=[{score:0,rows:[]}];
  rows.forEach((row,i)=>{
    const possible=orders(row).filter(seq=>across[i].every(({a,b})=>Math.abs(seq.indexOf(a)-seq.indexOf(b))===1));
    if (!possible.length) throw Error('同层链路无法平铺，请拆分网络层级');
    states=possible.map(seq=>{
      let best;
      for (const prev of states) {
        const score=prev.score+(i ? cost(prev.rows[i-1],seq,down[i-1]) : 0);
        if (!best || score<best.score) best={score,rows:[...prev.rows,seq]};
      }
      return best;
    });
  });
  return states.reduce((x,y)=>x.score<=y.score?x:y).rows;
}

export function drawNetwork(d,{node,link,equipmentLabels,label,many,pt,linesFor,devices}) {
  const tiers=many(d.tiers,2,6,'网络层级').map(t=>equipmentLabels(t?.items,1,4,10));
  const level=new Map();
  tiers.forEach((row,i)=>row.forEach(name=>{
    if (level.has(name)) throw Error('不同设备请使用唯一的名称');
    level.set(name,i);
  }));
  const peers=tiers.map(()=>[]), down=tiers.map(()=>[]);
  const adjacent=new Map([...level.keys()].map(name=>[name,new Set()]));
  for (const pair of many(d.links,1,28,'网络链路')) {
    many(pair,2,3,'链路字段');
    let [a,b]=equipmentLabels(pair.slice(0,2),2,2);
    if (!level.has(a) || !level.has(b) || adjacent.get(a).has(b)) throw Error('网络链路端点缺失或重复');
    if (level.get(a)>level.get(b)) [a,b]=[b,a];
    const i=level.get(a), same=i===level.get(b);
    if (level.get(b)>i+1) throw Error('请把链路两端放在同层或相邻层');
    const note=pair[2] ? label(pair[2],6) : '';
    if (note && (!same || tiers[i].length!==2)) throw Error('只有双设备同层互联支持链路说明');
    adjacent.get(a).add(b);
    adjacent.get(b).add(a);
    (same?peers:down)[i].push({a,b,note});
  }
  const connected=new Set([tiers[0][0]]);
  for (const a of connected) for (const b of adjacent.get(a)) connected.add(b);
  if (connected.size!==level.size) throw Error('存在未接入网络的设备或分组');

  const rows=arrange(tiers,peers,down);
  const boxes=new Map();
  let y=16;
  for (const [i,row] of rows.entries()) {
    const pitch=154/row.length;
    const w=Math.min(row.length===1?66:44,pitch-4);
    const lines=row.map(name=>linesFor(name,w,pt));
    const h=Math.max(devices?24:16,Math.max(...lines.map(t=>t.length))*pt*.47+(devices?14:4));
    row.forEach((name,j)=>{
      const box=node(1+pitch*(j+.5)-w/2,y,w,h,lines[j],devices?'paper':i%2?'light':'blue',true);
      boxes.set(name,box);
    });
    for (const {a,b,note} of peers[i]) {
      const [left,right]=[boxes.get(a),boxes.get(b)].sort((x,z)=>x.x-z.x);
      link(left,right,'straight',false,[1,.5],[0,.5]);
      if (note) node(left.x+w,y+h/2-8,right.x-left.x-w,7,note,'text',true,'text',9);
    }
    y+=h+(tiers.length===6?9:12);
  }
  // 同一节点的各个端口按对端位置排序。冗余交叉线无中间连接点。
  for (const links of down) {
    function port(a,b,side) {
      const names=links.filter(e=>e[side]===a).map(e=>side==='a'?e.b:e.a)
        .sort((x,z)=>boxes.get(x).x-boxes.get(z).x);
      return [(names.indexOf(b)+1)/(names.length+1),side==='a'?1:0];
    }
    for (const {a,b} of links) {
      link(boxes.get(a),boxes.get(b),'straight',false,port(a,b,'a'),port(b,a,'b'));
    }
  }
  return y-(tiers.length===6?9:12)+2;
}
