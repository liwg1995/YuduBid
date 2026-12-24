// 画布宽 156 mm，前 12 mm 为标题。模型只给出业务内容，不能指定路径和坐标。
export function drawSpecial(d, kit) {
  const { node, link, pt, label, labels, many } = kit;
  const text = (x,y,w,h,value,bold = false) => node(x,y,w,h,value,'text',bold,'text');
  const row = (entries, y, role, h = 15) => {
    const w = (158 - entries.length * 4) / entries.length;
    return entries.map((name, i) => node(1 + i*(w+4),y,w,h,name,role,true));
  };
  const named = (values, max = 6) => labels(values, 2, 4, max);
  const group = (entries, min, max) => {
    many(entries, min, max, '分组');
    labels(entries.map(item => item?.name), min, max, 7);
    return entries;
  };
  const sideLink = (a,b,arrow = false) => link(a,b,'straight',arrow,[1,.5],[0,.5]);
  const actorIndex = (actors, name) => {
    const i = actors.indexOf(name);
    if (i < 0) throw Error('找不到对应的参与者');
    return i;
  };

  switch (d.type) {
    case 'deployment': {
      let y = 15;
      for (const zone of group(d.zones, 2, 5)) {
        const hosts = many(zone.hosts, 1, 3, '主机');
        const machineH = kit.devices ? (d.zones.length===5 ? 25 : 26) : 9;
        node(1,y,24,machineH+14,label(zone.name,7),'accent',true).skipIcon = !!kit.devices;
        node(27,y,128,machineH+14,[],'pale');
        const w = 126 / hosts.length;
        hosts.forEach((host,i) => {
          many(host,2,2,'部署设备');
          const [machine] = kit.equipmentLabels([host[0]],1,1,8);
          const service = label(host[1],8);
          node(29+i*w,y+2,w-2,machineH,machine,kit.devices ? 'paper' : 'blue',true);
          node(29+i*w,y+machineH+3,w-2,9,service,kit.devices ? 'blue' : 'paper').skipIcon = !!kit.devices;
        });
        y += machineH+16;
      }
      return y-1;
    }
    case 'network': {
      const h = kit.devices ? 29 : 15;
      const mid = kit.devices ? 25 : 12;
      const top = row(kit.equipmentLabels(d.upstream,1,4),15,kit.devices ? 'paper' : 'blue',h);
      const hub = node(44,24+h,68,mid,kit.equipmentLabels([d.hub],1,1)[0],kit.devices ? 'paper' : 'accent',true);
      if (kit.devices) { hub.weight=.6; hub.stroke=kit.arrow; }
      const bottom = row(kit.equipmentLabels(d.downstream,1,4),33+h+mid,kit.devices ? 'paper' : 'light',h);
      for (const [level, nodes] of [top,bottom].entries()) {
        nodes.forEach((n,i) => link(hub,n,'vertical',false,[(i+.5)/nodes.length,level],[.5,1-level]));
      }
      return 34+h*2+mid;
    }
    case 'org': {
      const teams = group(d.teams,2,4);
      const root = node(44,15,68,12,label(d.root),'accent',true);
      const units = row(teams.map(t => t.name),36,'blue');
      let height = 52;
      units.forEach((unit,i) => {
        link(root,unit,'vertical',false,[(i+.5)/units.length,1],[.5,0]);
        const roles = labels(teams[i].roles,0,3,7);
        roles.forEach((role,j) => {
          const child = node(unit.x+5,56+j*16,unit.w-5,14,role,'light');
          // 由小组侧边引出，避免将同级岗位串成上下级。
          link(unit,child,'horizontal',false,[.04,1],[0,.5]);
          height = Math.max(height, child.y + child.h + 1);
        });
      });
      return height;
    }
    case 'dataflow':
    case 'er': {
      const er = d.type === 'er';
      const list = er ? group(d.entities,2,4) : many(d.nodes,2,5,'数据流节点');
      const links = many(er ? d.relations : d.data,list.length-1,list.length-1,'关系');
      if (!er && kit.revision>=4) {
        // 两列折返，横向写数据名，换行时沿同一列向下传递。
        let prev,kind;
        list.forEach((item,i)=>{
          const [type,name]=labels(item,2,2,10,false);
          const shape={'外部实体':'box','处理':'pill','存储':'store'}[type];
          if (typeof shape!=='string' || (i && kind!=='处理' && type!=='处理')) throw Error('请检查数据流节点类型，每条数据流至少经过一个处理节点');
          const right=i%4===1 || i%4===2;
          const y=17+Math.floor(i/2)*35;
          const current=node(right?104:2,y,50,15,name,type==='处理'?'accent':'light',true,shape);
          if (type==='外部实体') current.round=0;
          if (i) {
            const caption=label(links[i-1]);
            if (i%2) {
              const side=Number(right);
              link(prev,current,'straight',true,[side,.5],[1-side,.5]);
              node(54,y,48,7,caption,'text',false,'text',10);
            } else {
              link(prev,current,'straight');
              const width=[...caption].length*3.8+3;
              node(right?126-width:30,y-15,width,10,caption,'text',false,'text',10);
            }
          }
          prev=current;
          kind=type;
        });
        return prev.y+17;
      }
      let y = 15, previous;
      list.forEach((item,i) => {
        let current;
        if (er) {
          const fields = labels(item.fields,1,3,8);
          current = node(1,y,154,17,[],'pale');
          node(2,y+1,34,15,item.name,'accent',true);
          const w = 118/fields.length;
          fields.forEach((name,j) => node(37+w*j,y+1,w-1,15,name,'paper'));
        } else {
          const [kind,name] = labels(item,2,2,10,false);
          const shape = { '外部实体':'box', '处理':'pill', '存储':'store' }[kind];
          if (typeof shape !== 'string') throw Error('数据流节点类型无效');
          current = node(3,y,76,12,name,kind === '处理' ? 'accent' : 'light',true,shape);
          node(85,y,68,12,kind,'pale');
        }
        if (previous) {
          link(previous,current,'vertical',!er);
          if (er) {
            const [a,relation,b] = labels(links[i-1],3,3,10,false);
            if (![a,b].every(v => ['1','N'].includes(v))) throw Error('实体关系基数无效');
            text(13,y-11,60,11,relation,true);
            text(79,y-11,10,5.5,a);
            text(79,y-5.5,10,5.5,b);
          } else text(45,y-11,80,11,label(links[i-1]));
        }
        previous = current;
        y += current.h+11;
      });
      return y-10;
    }
    case 'sequence':
    case 'swimlane': {
      const swim = d.type === 'swimlane';
      const actors = named(swim ? d.lanes : d.actors,10);
      const steps = swim ? many(d.steps,3,7,'步骤') : many(d.messages,2,10,'消息');
      const w = 156/actors.length;
      const header = kit.legacy ? 10 : Math.max(10,...actors.map(s=>kit.linesFor(s,w-2,pt).length*pt*.48+2));
      const top = 16+header;
      const step = swim ? 22 : kit.legacy ? 14 : 16;
      const h = steps.length*step;
      const tracks = actors.map((name,i) => {
        node(i*w+1,15,w-2,header,name,'accent',true);
        return node(i*w+1,top,w-2,h,[],swim ? 'paper' : 'blue',false,swim ? 'box' : 'lifeline');
      });
      let last;
      steps.forEach((fields,i) => {
        const n = swim ? 2 : 3;
        const reply=!swim && fields?.[3]==='return';
        const values = labels(fields,n,reply?4:n,10,false);
        const index = actorIndex(actors, values[0]);
        const y = top+i*step;
        if (swim) {
          const current = node(index*w+3,y+3,w-6,15,values[1],'light',true);
          if (last) link(last,current);
          last = current;
        } else {
          const dest = actorIndex(actors, values[1]);
          if (dest === index) {
            const sign = index === actors.length-1 ? -1 : 1;
            const center = (index+.5)*w;
            link(tracks[index],tracks[index],{ offset:sign*9 },true,[.5,(i*step+3)/h],[.5,(i*step+13)/h]);
            node(center+(sign>0 ? 11 : -49),y+1,38,13,values[2],'text',false,'box',Math.min(pt,10)).weight = 0;
            return;
          }
          const fy = (i*step + 12)/h;
          link(tracks[index],tracks[dest],'straight',true,[.5,fy],[.5,fy],reply);
          const left = (Math.min(index,dest)+.5)*w;
          // 文本底色遮住中间生命线，但不遮住两端。
          node(left+2,y+1,Math.abs(dest-index)*w-4,10,values[2],'text',false,'box',Math.min(pt,10)).weight = 0;
        }
      });
      return h+top+1;
    }
    case 'bpmn': {
      const choices = many(d.branches,2,2,'互斥分支');
      const start = node(3,29,9,9,[],'blue',false,'ellipse');
      text(1,39,14,8,'开始');
      const task = node(19,25,35,17,label(d.task),'light',true);
      const gate = node(61,25,17,17,'×','blue',true,'diamond');
      text(37,14,39,10,label(d.gateway,8),true);
      sideLink(start,task,true);
      sideLink(task,gate,true);
      const names = new Set();
      choices.forEach((choice,i) => {
        const [condition,action] = labels(choice,2,2,8,false);
        names.add(condition);
        const y = 16+19*i;
        const task = node(103,y,33,16,action,'light',true);
        const end = node(144,y+3.5,9,9,[],'paper',true,'ellipse');
        end.weight = .95;
        link(gate,task,'horizontal',true,[1,.5],[0,.5]);
        sideLink(task,end,true);
        text(76,i ? 45 : 14,26,9,label(condition,5));
      });
      if (names.size !== 2) throw Error('互斥条件不能重复');
      return 55;
    }
    case 'usecase': {
      const roles = group(d.roles,1,2);
      const actions = roles.map(role => labels(role.actions,1,3,8));
      const h = actions.flat().length*17;
      node(44,15,110,h+13,[],'paper');
      node(46,16,106,10,label(d.system),'accent',true);
      let y = 27;
      actions.forEach((items,i) => {
        const center = y+items.length*8.5;
        const actor = node(13,center-8,9,11,[],'blue',false,'actor');
        actor.stroke = kit.arrow;
        actor.weight = .55;
        text(1,center+3,40,6,roles[i].name,true);
        items.forEach(name => {
          const use = node(59,y+1,80,14,name,'light',true,'ellipse');
          link(actor,use,'straight',false,[1,.43],[0,.5]);
          y += 17;
        });
      });
      return h+29;
    }
    case 'gantt': {
      const periods = labels(d.periods,2,8,5);
      const tasks = many(d.tasks,2,8,'任务');
      const w = 115 / periods.length;
      const h = kit.legacy ? 19 : 20;
      node(1,15,38,h,'任务','accent',true);
      periods.forEach((t,i) => node(40+w*i,15,w-1,h,t,'blue',true));
      const bars = [];
      const names = labels(tasks.map(t=>t[0]),2,8,10);
      const milestones = new Set(d.milestones ? labels(d.milestones,0,tasks.length) : []);
      if ([...milestones].some(s=>!names.includes(s))) throw Error('请使用已有的任务名称标记里程碑');
      tasks.forEach((task,i) => {
        const [name,start,end] = many(task,3,3,'任务字段');
        if (!Number.isInteger(start) || !Number.isInteger(end) || start<1 || end<start || end>periods.length)
          throw Error('甘特图时间范围无效');
        const y = 35+i*14;
        node(1,y,38,13,label(name,10),'light');
        periods.forEach((_,j) => node(40+w*j,y,w-1,13,[],'paper'));
        if (milestones.has(name) && start !== end) throw Error('里程碑只占一个时间段');
        bars.push(milestones.has(name) ? node(36+w*(start-.5),y+2.5,8,8,[],'accent',true,'diamond')
          : node(41+w*(start-1),y+3,w*(end-start+1)-3,7,[],'accent'));
      });
      many(d.dependencies ?? [],0,10,'任务依赖').forEach(pair=>{
        const [a,b] = labels(pair,2,2).map(s=>actorIndex(names,s));
        if (tasks[a][2]>=tasks[b][1]) throw Error('前置任务应在后续任务开始前完成');
        // 在相邻任务条之间的列缝转弯，避免跨周依赖线切穿中间的任务条。
        const from=bars[a].x+bars[a].w;
        const to=bars[b].x;
        const gap=40+w*tasks[a][2]-.5;
        const bend=(gap-from)/(to-from);
        link(bars[a],bars[b],bend>0 && bend<1 ? {bend} : 'horizontal',true,[1,.5],[0,.5]);
      });
      return 35+tasks.length*14;
    }
    case 'mindmap':
    case 'fishbone': {
      const fish = d.type === 'fishbone';
      const branches = group(fish ? d.causes : d.branches,2,6);
      if (fish) {
        const axis = node(1,42,122,1,[],'blue',false,'horizontal');
        axis.weight = .65;
        const effect = node(127,33,28,19,label(d.effect,8),'accent',true);
        sideLink(axis,effect,true);
        const w = 123 / Math.ceil(branches.length/2);
        branches.forEach((branch,i) => {
          const top = i%2 === 0;
          const x = 1+Math.floor(i/2)*w;
          const y = top ? 15 : 51;
          const items = labels(branch.items,1,2,7);
          const cause = node(x,y,w-3,19,[branch.name,...items],'light');
          link(cause,axis,'straight',false,[.5,top ? 1 : 0],[(x-1+w*.88)/122,.5]);
        });
        return 71;
      }
      if (kit.revision>=4) {
        // 分支高度由叶子数量决定，左右两边独立居中，叶子随父节点连接。
        const arms=branches.map((b,i)=>({name:b.name,side:i%2,items:labels(b.items,1,3,9)}));
        const totals=[0,1].map(side=>arms.reduce((n,b)=>n+(b.side===side ? b.items.length*10+5 : 0),0));
        const height=Math.max(30,...totals);
        const tops=totals.map(h=>15+(height-h)/2);
        const root=node(64,15+height/2-10,28,20,label(d.root,8),'accent',true,'pill');
        for (const {name,items,side} of arms) {
          const top=tops[side], cy=top+items.length*5;
          const branch=node(side?98:37,cy-6,21,12,name,'blue',true,'pill',9);
          link(root,branch,'straight',false,[side,.5],[1-side,.5]);
          items.forEach((item,i)=>{
            const leaf=node(side?123:1,top+i*10,32,10,item,'text',false,'text',9);
            link(branch,leaf,'straight',false,[side,(i+.5)/items.length],[1-side,.5]);
          });
          tops[side]+=items.length*10+5;
        }
        return height+16;
      }
      const h = 24 * Math.ceil(branches.length/2);
      const root = node(62,15+(h-19)/2,32,19,label(d.root,8),'accent',true);
      branches.forEach((branch,i) => {
        const right = i%2;
        const count = Math.ceil((branches.length-right)/2);
        const pos = (Math.floor(i/2)+.5)/count;
        const y = 15+h*pos-10;
        const child = node(right ? 102 : 1,y,53,20,[branch.name,...labels(branch.items,1,3,9)],'light',false,'box',Math.min(pt,10));
        link(root,child,'horizontal',false,[right,pos],[1-right,.5]);
      });
      return h+16;
    }
    case 'venn': {
      const a = node(1,15,98,65,[],'blue',false,'ring');
      const b = node(57,15,98,65,[],'pale',false,'ring');
      a.weight = b.weight = .55;
      // 两个透明轮廓保留交集，不用遮罩覆盖文字。
      a.stroke = b.stroke = kit.arrow;
      text(9,33,46,30,[label(d.left,6),...labels(d.leftOnly,1,2,6)],true);
      text(59,33,38,30,labels(d.common,1,2,6),true);
      text(101,33,46,30,[label(d.right,6),...labels(d.rightOnly,1,2,6)],true);
      return 81;
    }
    case 'prototype': {
      const menu = labels(d.menu,2,5,6);
      const cols = named(d.columns,5);
      const records = many(d.records,1,4,'示例记录');
      const h = Math.max(29+records.length*15,menu.length*12);
      node(1,15,154,h+4,[],'paper');
      menu.forEach((name,i) => node(3,17+i*12,30,11,name,name===d.page ? 'accent' : 'pale',true));
      text(36,17,72,10,label(d.page),true);
      node(113,17,39,10,label(d.action,7),'accent',true);
      const w = 117/cols.length;
      cols.forEach((name,j) => node(36+j*w,29,w-1,13,name,'blue',true));
      records.forEach((record,i) => labels(record,cols.length,cols.length,8,false)
        .forEach((name,j) => node(36+j*w,43+i*15,w-1,14,name,'paper')));
      return h+20;
    }
    default: throw Error('不支持的 Visio 图型');
  }
}
