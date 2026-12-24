const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
const AdmZip = require('adm-zip');
const { deviceKey, vendorId, iconSource } = require('../../src/shared/utils/visioIcons.mjs');
const { importStencil } = require('./visioStencil.cjs');

const mib = 1024 * 1024;
const digest = data => createHash('sha256').update(data).digest('hex');
const directory = app => path.join(app.getPath('userData'),'visio-icons');
const cache = new Map();

// 先限制像素数，再交给图像解码器；只接受 PNG / JPEG，不把外部 SVG、路径或 XML 带入图稿。
function dimensions(b) {
  if (b.length < 24) return;
  if (b.readUInt32BE(0)===0x89504e47 && b.readUInt32BE(4)===0x0d0a1a0a)
    return ['png',b.readUInt32BE(16),b.readUInt32BE(20)];
  if (b.readUInt16BE(0)!==0xffd8) return;
  for (let i=2; i+9<b.length && b[i]===255;) {
    const marker = b[i+1];
    if ([192,193,194].includes(marker)) return ['jpeg',b.readUInt16BE(i+7),b.readUInt16BE(i+5)];
    if (marker===218) break;
    i += 2+b.readUInt16BE(i+2);
  }
}
function picture(bytes, mode='import') {
  const [format,width,height] = dimensions(bytes) || [];
  if (!width || !height || width*height>8000000 || Math.max(width,height)>6000) return;
  // Visio 会把直接打包的 CMYK JPEG 当作 BMP，表现为空白。导入时统一解码为 PNG。
  if (mode!=='stored') {
    const { nativeImage } = require('electron');
    let image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return;
    const limit=mode==='panel' ? 800 : 112;
    if (Math.max(width,height)>limit)
      image=image.resize(width>height ? {width:limit} : {height:limit});
    return picture(image.toPNG(),'stored');
  }
  if (format!=='png') return;
  return {format,width,height,data:bytes.toString('base64')};
}

function latestLibrary(app) {
  const file=path.join(directory(app),'latest.txt');
  if (!fs.existsSync(file)) return;
  try {
    const id=fs.readFileSync(file,'utf8').trim();
    if (/^[a-f0-9]{64}$/.test(id) && readLibrary(app,id)) return id;
  } catch (error) {
    console.debug('[visio] 本地图标库无法读取，使用内置图标', error.code || error.name);
  }
}

function pinIconSource(app, id) {
  return id==='auto' ? 'auto:v2:'+(latestLibrary(app) || 'builtin') : id;
}

// 只读取安装包内预生成的 PNG，不接受正文或模型提供的文件路径。
let bundled;
function deviceSymbols() {
  if (bundled) return bundled;
  const base=path.join(__dirname,'../assets/device-symbols');
  const symbols={};
  for (const file of fs.readdirSync(base)) {
    if (!file.endsWith('.png')) continue;
    const name=file.slice(0,-4);
    const key=/^[A-Z0-9]/.test(name) ? 'model:'+name.toUpperCase().replaceAll('-','')
      : 'builtin:'+({ 'server-panel':'panelServer','storage-panel':'panelStorage' }[name] || name);
    const image=picture(fs.readFileSync(path.join(base,file)),'stored');
    if (image) symbols[key]=image;
  }
  bundled=symbols;
  return symbols;
}

function readLibrary(app, id) {
  if (iconSource(id).startsWith('auto')) {
    const pinned=pinIconSource(app,id);
    const version=pinned.split(':').at(-1);
    const icons={};
    try {
      if (pinned.startsWith('auto:v2:')) Object.assign(icons,deviceSymbols());
      else {
        // 兼容第一版图稿的匹配规则，旧设备类别使用相应的通用符号。
        for (const [key,icon] of Object.entries(readLibrary(app,'cisco'))) icons['cisco:'+key]=icon;
      }
    } catch (error) {
      console.debug('[visio] 内置素材不可用，保留线框', error.code || error.name);
    }
    if (version!=='builtin') {
      try { Object.assign(icons,readLibrary(app,version)); }
      catch (error) { console.debug('[visio] 本地图标不可用，使用内置素材',error.code || error.name); }
    }
    return icons;
  }
  if (vendorId(id)==='generic') return;
  if (id==='cisco') {
    const legacy={};
    for (const [key,icon] of Object.entries(deviceSymbols())) {
      if (key.startsWith('builtin:') && !key.startsWith('builtin:panel')) legacy[key.slice(8)]=icon;
    }
    return legacy;
  }
  const key=path.join(directory(app),id+'.json');
  if (cache.has(key)) return cache.get(key);
  if (!fs.existsSync(key) || fs.statSync(key).size>4*mib) return;
  const json = fs.readFileSync(key,'utf8');
  if (digest(json)!==id) return;
  const icons = {};
  for (const [role,data] of Object.entries(JSON.parse(json))) {
    if (/^[a-zA-Z]+$/.test(role)) icons[role]=picture(Buffer.from(data,'base64'),'stored');
  }
  if (cache.size>=6) cache.delete(cache.keys().next().value);
  cache.set(key,icons);
  return icons;
}

// 同一批次按图元名称评分。模具里的故障态、背板和子部件不能当成正常设备。
function candidate(raw, source='') {
  const name = raw.replace(/\.(png|jpe?g)$/i,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
  if (/故障|失效|离线|告警|异常|损坏|宕机|背面|后视|背板|模块|单板|电源|failure|failed|fault|alarm|offline|broken|rear|back view|module|power supply|filler|load switch|wall switch|dimmer switch/i.test(name)) return;
  const front = /正面|前视|前面板|front\b/i.test(name);
  const role = deviceKey(name) || (front && deviceKey(source));
  if (!role) return;
  const panel = role==='server' ? 'panelServer' : role==='storage' ? 'panelStorage' : undefined;
  // 标准通用图元优于带业务或产品限定的变体。相同名称优先使用紧凑、无留白的图。
  const exact = /^(?:(?:general|generic) )?(?:router|switch|server|firewall|core switch|gateway|load balancer|ap|pc|database|storage array|file server|web server|vpn|laptop|printer|ip phone|wireless router|路由器|核心交换机|交换机|防火墙|服务器|数据库|存储阵列|无线接入点|网关|负载均衡|终端)$/i;
  const score = (exact.test(name) ? 100 : /^(core switch|access switch|general router|general server|firewall|核心交换机|接入交换机|pc\b)/i.test(name) ? 80 : 40)
    - (/virtual|video phone|虚拟|硬终端|cloud |云端/i.test(name) ? 25 : 0);
  return {role,panel,front,score,name};
}

async function importIcons(app, files, baseId) {
  const icons = {}, best = {};
  let total = 0, count = 0;
  function accept(name, input, source) {
    const match = candidate(name,source);
    if (!match || ++count>512) return;
    const bytes = typeof input==='string' ? fs.statSync(input).size<=4*mib && fs.readFileSync(input) : input();
    if (!bytes || bytes.length>4*mib) return;
    const [,w,h] = dimensions(bytes) || [];
    if (!w || !h) return;
    const panel = match.panel && w/h>=2.4;
    if (match.front && !panel) return;
    const role = panel ? match.panel : match.role;
    const score = match.score + (panel ? 0 : Math.min(1,w/h)*10);
    const prev = best[role];
    if (prev && (prev.score>score || (prev.score===score && prev.name<=match.name))) return;
    const icon = picture(bytes,panel?'panel':'import');
    if (icon) {
      icons[role]=icon;
      best[role]={score,name:match.name};
    }
  }
  for (const file of files) {
    total+=fs.statSync(file).size;
    if (total>64*mib) throw Error('单次导入不能超过 64 MB。');
    if (/\.vssx?$/i.test(file)) await importStencil(file,(name,input)=>accept(name,input,path.basename(file)));
    else if (/\.zip$/i.test(file)) {
      // 不将压缩包中的路径写入磁盘，不展开嵌套压缩包或打开压缩包中的模具。
      const zip = new AdmZip(file);
      for (const entry of zip.getEntries()) {
        const { size, method, flags } = entry.header;
        if (entry.isDirectory || size>4*mib || (flags&1) || ![0,8].includes(method)
          || !/\.(png|jpe?g)$/i.test(entry.name) || entry.name.startsWith('._')) continue;
        accept(entry.name,()=>{
          const bytes=entry.getCompressedData();
          return method===8 ? inflateRawSync(bytes,{maxOutputLength:4*mib}) : bytes;
        },path.basename(file));
      }
    } else if (/\.(png|jpe?g)$/i.test(file)) accept(path.basename(file),file);
  }
  const added=Object.keys(icons).length;
  if (!added) throw Error('没有识别出设备图标。请将图片命名为“交换机.png”“防火墙.jpg”等，或选用按设备命名的模具。');
  const prior = vendorId(baseId)===baseId && baseId!=='cisco' ? readLibrary(app,baseId) : undefined;
  const all = {...prior,...icons};
  const json=JSON.stringify(Object.fromEntries(Object.keys(all).sort().map(k=>[k,all[k].data])));
  if (Buffer.byteLength(json)>4*mib) throw Error('图标库超过 4 MB，请减少图片数量或分辨率。');
  const id=digest(json);
  const dir=directory(app);
  fs.mkdirSync(dir,{recursive:true});
  // 图稿只引用内容散列。同类设备替换时保留旧版本，历史 Word 导出仍可复现。
  fs.writeFileSync(path.join(dir,id+'.json'),json,'utf8');
  fs.writeFileSync(path.join(dir,'latest.txt'),id,'utf8');
  return {id,icons:all,added};
}
async function iconLibrary(app, dialog, request={}) {
  if (request.action==='import') {
    const extensions = ['jpg','jpeg','png','zip'];
    if (process.platform==='win32') extensions.push('vss','vssx');
    const choice=await dialog.showOpenDialog({title:'导入有使用权的设备图标',properties:['openFile','multiSelections'],
      filters:[{name:'设备图标与图标库',extensions}]});
    if (choice.canceled || !choice.filePaths.length) return;
    return importIcons(app,choice.filePaths,request.id==='auto' ? latestLibrary(app) : request.id);
  }
  const id=request.id==='latest' ? latestLibrary(app) : pinIconSource(app,request.id);
  const icons=readLibrary(app,id);
  if (icons) return { id,icons };
}
module.exports={iconLibrary,readLibrary,pinIconSource};
