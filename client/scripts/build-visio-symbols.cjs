// 仅在维护素材时离线运行。所有图形由几何基元绘制，无字体、标识和厂商图片依赖。
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const base = path.join(__dirname, '../electron/assets/device-symbols');
const { models } = require(path.join(base, 'models.json'));
const roles = ['router','wirelessRouter','gateway','core','switch','balancer','vpn','firewall','accessPoint',
  'database','server','files','web','storage','pc','laptop','phone','printer','camera','cloud'];
const ink = '#142f49', silver = '#b5d5e4', white = '#f3fcff', aqua = '#55efd1';
const accents = { Huawei:'#087e85', Cisco:'#1767aa', Dell:'#305895', Fortinet:'#ba4431', Juniper:'#177462' };

function draw({role, vendor, model='', u=1, ports=12, optical=0}, panel=false) {
  const h = panel ? 34 : 84;
  const scale = panel ? 5 : 2;
  const canvas=createCanvas(128*scale,h*scale);
  const ctx=canvas.getContext('2d');
  ctx.scale(scale,scale);
  ctx.lineJoin='round';
  ctx.lineCap='round';
  function shape(d,fill,stroke,width=1.3) {
    const p=typeof d==='string'?new Path2D(d):d;
    if(fill) {ctx.fillStyle=fill;ctx.fill(p);}
    if(stroke) {ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke(p);}
  }
  function box(x,y,w,height,fill,r=1.5,stroke) {
    const p=new Path2D();
    p.roundRect(x,y,w,height,r);
    shape(p,fill,stroke);
  }
  function oval(x,y,rx,ry,fill,stroke) {
    const p=new Path2D();
    p.ellipse(x,y,rx,ry,0,0,2*Math.PI);
    shape(p,fill,stroke);
  }
  const line = (d,color=white,width=3)=>shape(d,null,color,width);
  const accent=accents[vendor] || '#1765a0';
  function shield(x,y) {
    ctx.save();ctx.translate(x,y);
    shape('M0 -20 L20 -13 V-2 Q20 14 0 24 Q-20 14 -20 -2 V-13Z',ink,white,2);
    line('M-10 0 L-2 8 L11 -7',aqua,4);
    ctx.restore();
  }
  function waves(y) {
    ctx.save();ctx.translate(64,y);
    line('M-25 -13 Q0 -34 25 -13 M-14 -3 Q0 -15 14 -3',accent,5);
    oval(0,5,4,4,accent);
    ctx.restore();
  }
  function rack() {
    const drives=['server','storage','files','web'].includes(role);
    const face=panel ? (u>1?29:21) : (u>1?33:24);
    const y=panel?(h-face)/2:76-face;
    const x=panel?2:6, w=panel?124:103;
    if(!panel) {
      shape('M6 '+y+' l15 -21 h102 l-14 21Z',accent,ink);
      shape('M109 '+y+' l14 -21 v'+face+' l-14 21Z','#244760',ink);
      for(let j=0;j<4;j++) line('M'+(113+j*2)+' '+(y+1-j*3)+' v'+(face-9),ink,1.3);
      line('M25 '+(y-10)+' h29 m9 0 h30',white,2);
    }
    box(x,y,w,face,ink,2,ink);
    box(x+1.5,y+1.5,w-3,face-3,'#345878');
    box(x+2,y+1.5,w-4,3,accent);
    box(x+3,y+5,12,face-7,ink);
    for(let i=0;i<3;i++) oval(x+6+2.9*i,y+9,1,1,i===2?'#f9b948':aqua);
    line('M'+(x+6)+' '+(y+face-6)+' h6',silver,1.5);
    // 面板表示设备类别、机箱高度及接口疏密，不能用来推断物理端口位置。
    const count=drives ? (/24SFF/.test(model)?24: /12LFF/.test(model)?12: role==='storage'?16:8) : ports;
    const rows=count>14 || (drives&&u>1)?2:1;
    const cols=Math.ceil(count/rows);
    const pitch=Math.min(drives?22:12,(w-21)/cols);
    const dy=(face-9)/rows;
    for(let i=0;i<count;i++) {
      const xx=x+18+Math.floor(i/rows)*pitch, yy=y+6+(i%rows)*dy;
      const width=pitch*.86;
      box(xx,yy,width,dy*.91,ink,.4);
      if(drives) {
        box(xx+.7,yy+1,width-1.4,dy*.42,'#7595ac',.4);
        box(xx+1,yy+dy*.62,Math.min(width/2,4),1,aqua,.3);
      } else {
        box(xx+.3,yy+.6,width-.6,dy*.26,i>=count-optical?'#ffca69':silver,.2);
        if(width>=4) box(xx+.6,yy+dy*.63,1.5,1.1,aqua,.2);
      }
    }
    if(!panel && (role==='core' || role==='balancer')) {
      shape('M21 13 H90 V7 L107 17 L90 27 V21 H21 Z',accent);
      if(role==='core') shape('M103 29 H37 V24 L20 33 L37 42 V36 H103 Z',ink);
      else line('M66 25 V32 M31 40 V32 H96 V40 M66 32 V40',ink);
    }
  }
  if(panel) rack();
  else if(role==='firewall') {
    box(11,12,95,59,'#932e2b',4);
    for(let row=0;row<4;row++) for(let x=13-(row%2)*15;x<103;x+=31) {
      const left=Math.max(13,x);
      box(left,14+row*14,Math.min(x+29,104)-left,12,row%2?'#e9603c':'#fa8055',1);
    }
    shield(95,52);
  } else if(role==='accessPoint') {
    waves(28);
    oval(64,58,48,19,ink);
    oval(64,53,48,18,white,accent);
    oval(64,53,22,8,accent);
    oval(64,53,14,4,white);
    box(58,67,12,2,aqua);
  } else if(role==='router' || role==='wirelessRouter') {
    if(role==='wirelessRouter') {waves(23);ctx.translate(12,19);ctx.scale(.82,.78);}
    oval(64,54,51,23,ink);
    box(13,29,102,26,ink);
    oval(64,29,51,23,accent,ink);
    line('M36 29 H92 M44 23 L35 29 L44 35 M84 23 L93 29 L84 35 M64 13 V45 M57 18 L64 13 L71 18 M57 40 L64 45 L71 40');
    for(let i=0;i<7;i++) box(38+i*8,58,6,5,i<2?aqua:silver,1);
  } else if(role==='database') {
    for(const y of [54,34,14]) {
      oval(64,y+14,37,12,ink);
      box(27,y,74,14,ink);
      oval(64,y,37,11,'#29879c',white);
      oval(88,y+14,2,2,aqua);
    }
  } else if(role==='pc'||role==='laptop'||role==='web') {
    box(20,8,88,55,ink,4);
    box(24,12,80,44,accent,2);
    if(role==='laptop') shape('M20 65 H108 L121 74 H7Z',ink);
    else {box(55,61,18,10,ink);box(38,71,52,5,ink);}
    if(role==='web') {
      oval(64,34,18,18,null,white);oval(64,34,8,18,null,white);line('M46 34 H82',white,1.8);
    } else line('M32 22 L41 30 L32 38 M49 39 H61',aqua);
  } else if(role==='cloud') {
    shape('M31 68 A21 21 0 0 1 29 26 A29 27 0 0 1 82 23 A18 18 0 0 1 107 36 A17 17 0 0 1 104 68Z',accent,ink);
    line('M49 52 V28 M40 37 L49 28 L58 37 M76 28 V52 M67 43 L76 52 L85 43');
  } else if(role==='camera') {
    line('M62 41 L51 70 H26',ink,8);
    shape('M17 27 L38 9 L108 24 L88 57 L17 42Z',accent,ink);
    oval(96,43,15,20,ink);oval(96,43,10,14,silver);oval(97,43,6,10,ink);
    line('M32 25 L67 33',aqua,3);
  } else if(role==='phone') {
    box(43,4,42,76,ink,6);box(47,11,34,56,accent,2);oval(64,73,3,3,aqua);
    line('M55 24 Q55 44 74 51 M55 24 L60 29 M74 51 L70 45',white,5);
  } else if(role==='printer') {
    box(35,5,58,65,white,2,ink);box(18,24,92,36,accent,5,ink);
    oval(98,34,3,3,aqua);box(32,44,64,8,ink);box(36,48,56,30,white,1,ink);
    line('M45 56 H83 M45 63 H83 M45 70 H66',accent,2);
  } else {
    rack();
    if(role==='vpn') shield(79,28);
    if(role==='gateway') line('M30 20 H94 M40 12 L30 20 L40 28 M84 12 L94 20 L84 28',accent,5);
    if(role==='files') shape('M50 10 H72 L78 16 H104 V44 H50Z','#ffc051',ink);
  }
  return canvas.toBuffer('image/png');
}

for (const {name,spec,panel} of [
  ...roles.map(role=>({name:role,spec:{role,u:role==='server'?2:1,ports:role==='core'?24:12}})),
  ...['server','storage'].map(role=>({name:role+'-panel',spec:{role,u:2},panel:true})),
  ...models.map(spec=>({name:spec.model,spec,panel:spec.role!=='accessPoint'})),
]) {
  fs.writeFileSync(path.join(base,name+'.png'),draw(spec,panel));
}
