// 物理数据模型。表内每一行独立定位，外键引用是生成连线的唯一依据。
const keys = new Set(['PK','FK','UK','PK/FK','FK/UK','-']);
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,30}$/;
const sqlType = /^(?:[A-Z][A-Z0-9_]*(?: [A-Z]+){0,2})(?:\(\d{1,4}(?:,\d{1,2})?\))?$/;
function id(value) {
  if (typeof value!=='string' || !identifier.test(value)) throw Error('表名、字段名请使用英文标识符，最多 31 个字符');
  return value;
}
const lower = text=>text.toLowerCase();
function schema(d,many) {
  const index=new Map();
  const tables=many(d.tables,2,6,'数据表').map(t=>{
    const name=id(t?.name);
    if (index.has(lower(name))) throw Error('数据表名重复');
    const fields=new Map();
    const columns=many(t.columns,1,8,'数据表字段').map(c=>{
      const field=id(c?.name);
      if (fields.has(lower(field))) throw Error('表内字段名重复');
      const type=String(c.sqlType||'').trim().toUpperCase();
      if (type.length>24 || !sqlType.test(type)) throw Error('请填写字段类型，未明确时使用 TBD');
      if (!keys.has(c.key)) throw Error('字段键类型无效');
      const ref=c.references||'';
      if (typeof ref!=='string' || Boolean(ref)!==c.key.includes('FK')) throw Error('外键必须给出引用表和字段，其他字段不填引用');
      if (c.nullable!==undefined && typeof c.nullable!=='boolean') throw Error('字段可空性必须为布尔值');
      const column={field,type,key:c.key,ref,nullable:c.nullable};
      fields.set(lower(field),column);
      return column;
    });
    if (columns.filter(c=>c.key.includes('PK')).length!==1) throw Error('每张表需指定一个单字段主键');
    const table={name,columns,fields,neighbors:new Set()};
    index.set(lower(name),table);
    return table;
  });
  const relations=[];
  for (const table of tables) for (const column of table.columns) {
    if (!column.ref) continue;
    const parts=column.ref.split('.');
    const parent=index.get(lower(parts[0]));
    const target=parts.length===2 && parent?.fields.get(lower(parts[1]));
    if (!target || target===column || !/PK|UK/.test(target.key)) throw Error('外键目标必须是已存在的主键或唯一键');
    if (column.type!==target.type && ![column.type,target.type].includes('TBD')) throw Error('外键与被引用字段的类型不一致');
    parent.neighbors.add(table);
    table.neighbors.add(parent);
    relations.push({table,column,parent,target,one:/PK|UK/.test(column.key)});
  }
  const seen=new Set([tables[0]]);
  for (const table of seen) for (const other of table.neighbors) seen.add(other);
  if (seen.size!==tables.length) throw Error('存在未建立外键关系的表');
  return {tables,relations};
}

// 仅用于英文 SQL 标识符。按宽字符估算行宽，优先在下划线后换行。
export function sqlWidth(s,size) {
  return [...s].reduce((n,c)=>n+(/[MW@]/.test(c) ? 1 : /[a-z0-9_.,()]/.test(c) ? .61 : .74),0)*size*25.4/72;
}
function wrap(text,w,size) {
  const result=[];
  while (sqlWidth(text,size)>w-1.8) {
    let i=text.length-1;
    while (i>1 && sqlWidth(text.slice(0,i),size)>w-1.8) i--;
    const j=text.lastIndexOf('_',i-1);
    if (j>i*.55) i=j+1;
    result.push(text.slice(0,i));
    text=text.slice(i);
  }
  return result.concat(text);
}
// 表按两列摆放。最多六张表，比较排列时优先避免跨行穿插和同一键的端口重合。
function place(tables,relations) {
  let best;
  function visit(order,rest) {
    if (rest.length) {
      rest.forEach((t,i)=>visit([...order,t],rest.filter((_,j)=>i!==j)));
      return;
    }
    const positions=new Map(order.map((t,i)=>[t,i]));
    const spans=[],ports=new Map();
    let score=0;
    for (const {parent,table,target,column} of relations) {
      const a=positions.get(parent), b=positions.get(table);
      const outer=a%2===b%2;
      const rowA=Math.floor(a/2),rowB=Math.floor(b/2);
      score+=Math.abs(rowA-rowB)*4+(outer?1:0);
      const side=outer?a%2:1-a%2;
      if (ports.get(target)===side) score+=8;
      ports.set(target,side);
      if (!outer) {
        const p=rowA+parent.columns.indexOf(target)/10, q=rowB+table.columns.indexOf(column)/10;
        const pair=a%2?[q,p]:[p,q];
        for (const [x,y] of spans) if ((pair[0]-x)*(pair[1]-y)<0) score+=30;
        spans.push(pair);
      }
    }
    if (!best || score<best.score) best={score,order};
  }
  visit([],tables);
  return best.order;
}

export function drawEr(d,{node,link,many,pt,arrow}) {
  if (d.vertices || d.entities || d.relations || d.links) throw Error('表关系必须通过外键引用生成');
  const {tables,relations}=schema(d,many);
  const order=place(tables,relations);
  order.forEach((table,i)=>{table.side=i%2;});
  // 表外侧用于同列关系，中央用于跨列关系。给相互覆盖的折线分配不同通道。
  const pad=[0,1].map(side=>relations.some(e=>e.table.side===side && e.parent.side===side)?12:1);
  const gap=20, w=(156-gap-pad[0]-pad[1])/2;
  const size=Math.min(10,pt), keyW=tables.some(t=>t.columns.some(c=>c.key.includes('/')))?12:9;
  const typeW=Math.min(27,Math.max(17,...tables.flatMap(t=>t.columns.map(c=>sqlWidth(c.type,9)+2.1))));
  const fieldW=w-typeW-keyW;
  for (const table of tables) {
    table.head=wrap(table.name,w,size);
    table.headH=table.head.length*size*.48+3;
    table.h=table.headH;
    for (const col of table.columns) {
      col.nameLines=wrap(col.field,fieldW,9);
      col.typeLines=wrap(col.type,typeW,9);
      col.h=Math.max(col.nameLines.length,col.typeLines.length)*4.4+2;
      col.mid=table.h+col.h/2;
      table.h+=col.h;
    }
  }
  const heights=[0,1].map(side=>order.filter(t=>t.side===side).reduce((n,t,i)=>n+t.h+(i?16:0),0));
  const available=Math.max(...heights);
  const tops=heights.map((h,i)=>16+(available-h)/2+(i?0:5));
  for (const table of order) {
    const {side,h}=table;
    const x=pad[0]+side*(w+gap);
    let y=tops[side];
    tops[side]+=h+16;
    const card=table.card=node(x,y,w,h,[],'paper');
    card.round=0;
    card.children=[];
    function cell(left,width,height,lines,role,bold=false,font=9) {
      const n=node(x+left,y,width,height,lines,role,bold,'box',font);
      n.skipIcon=true;
      n.round=0;
      n.weight=.16;
      card.children.push(n);
    }
    cell(0,w,table.headH,table.head,'title',true,size);
    y+=table.headH;
    for (const [i,col] of table.columns.entries()) {
      const role=i%2?'pale':'paper';
      col.center=card.y+col.mid;
      const key=col.key==='-'?'':col.key;
      cell(0,keyW,col.h,key?[key]:[],key.includes('PK')?'accent':key?'blue':role,true);
      cell(keyW,fieldW,col.h,col.nameLines,role);
      cell(keyW+fieldW,typeW,col.h,col.typeLines,role);
      y+=col.h;
    }
  }

  const lanes=[[],[],[]],marks=new Set();
  function mark(table,col,side,kind) {
    const card=table.card;
    const key=[card.id,col.mid,side,kind].join('/');
    if (marks.has(key)) return;
    marks.add(key);
    const n=node(card.x+(side?w:-5.5),col.center-2,5.5,4,[],'text',false,'er-'+kind+(side?'-r':'-l'));
    n.stroke=arrow;
    n.weight=.34;
    card.children.push(n);
  }
  const span=e=>Math.abs(e.column.center-e.target.center);
  for (const {table,column,parent,target,one} of relations.sort((a,b)=>span(a)-span(b))) {
    const same=parent.side===table.side;
    const a=same?parent.side:1-parent.side,b=same?a:1-a;
    const rail=lanes[same?a:2];
    const [lo,hi]=[column.center,target.center].sort((u,v)=>u-v);
    let lane=rail.findIndex(spans=>spans.every(([l,r])=>r+1<lo || hi+1<l));
    if (lane<0) lane=rail.push([])-1;
    if (lane>=(same?3:5)) throw Error('外键关系过密，请按业务模块拆图');
    rail[lane].push([lo,hi]);
    const offset=[0,-1,1,-2,2][lane]*1.65;
    const route=same?{offset:(a?1:-1)*(7+lane*2)}:{bend:.5+(a?offset:-offset)/gap};
    link(parent.card,table.card,route,false,[a,target.mid/parent.h],[b,column.mid/table.h]);
    mark(parent,target,a,column.nullable===true?'optional':column.nullable===false?'required':'one');
    mark(table,column,b,one?'one':'many');
  }
  return Math.max(...tops)-14;
}
