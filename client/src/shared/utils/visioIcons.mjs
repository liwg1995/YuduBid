// 24 × 24 的折线路径。在本地选取图元，预览和 VSDX 复用相同的相对坐标。
const rect = (l,t,r,b) => [[l,t],[r,t],[r,b],[l,b],[l,t]];
const oval = (x,y,a,b=a) => Array.from({length:33},(_,i)=>[
  x+a*Math.cos(i*Math.PI/16),y+b*Math.sin(i*Math.PI/16),
]);
const screen = [rect(2,3,22,17),[[12,17],[12,21]],[[7,21],[17,21]]];
const paths = {
  monitor: [...screen,[[5,12],[8,12],[11,7],[14,14],[16,10],[19,10]]],
  server: [rect(2,3,22,10),rect(2,14,22,21),[[5,6.5],[8,6.5]],[[5,17.5],[8,17.5]]],
  storage: [oval(12,5,9,3),[[3,5],[3,19]],[[21,5],[21,19]],
    ...[12,19].map(y=>oval(12,y,9,3).slice(0,17))],
  camera: [rect(2,6,22,20),oval(12,13,4),[[7,6],[9,3],[15,3],[17,6]]],
  gateway: [rect(2,13,22,21),[[5,17],[8,17]],[[12,13],[12,9]],
    [[5,6],[8,4],[12,3],[16,4],[19,6]],[[8,9],[12,7],[16,9]]],
  sensor: [oval(12,10,3),[[12,13],[12,21]],[[7,21],[17,21]],
    ...[-1,1].map(k=>[[12+k*6,3],[12+k*9,7],[12+k*9,13],[12+k*6,17]])],
  shield: [[[12,2],[21,6],[20,15],[17,19],[12,22],[7,19],[4,15],[3,6],[12,2]],[[8,12],[11,15],[16,9]]],
  audit: [rect(4,4,20,22),rect(9,2,15,6),[[8,11],[16,11]],[[8,16],[14,16]]],
  search: [oval(10,10,7),[[15,15],[22,22]]],
  cpu: [rect(5,5,19,19),rect(9,9,15,15),...[8,12,16].flatMap(x=>[
    [[x,1],[x,5]],[[x,19],[x,23]],[[1,x],[5,x]],[[19,x],[23,x]]])],
  workflow: [rect(8,2,16,8),rect(1,16,9,22),rect(15,16,23,22),[[12,8],[12,12]],[[5,16],[5,12],[19,12],[19,16]]],
  confirm: [rect(4,4,20,22),rect(9,2,15,6),[[7,13],[11,17],[17,10]]],
  deploy: [rect(2,16,22,22),[[12,13],[12,2]],[[6,8],[12,2],[18,8]],[[16,19],[19,19]]],
  folder: [[[2,20],[2,4],[9,4],[12,7],[22,7],[22,20],[2,20]],[[2,10],[22,10]]],
  interface: [rect(2,7,6,17),rect(18,7,22,17),[[6,10],[18,10]],[[6,14],[18,14]]],
  task: [rect(3,3,21,21),[[7,8],[17,8]],[[7,12],[17,12]],[[7,16],[13,16]]],
  app: [rect(2,2,10,10),rect(14,2,22,10),rect(2,14,10,22),rect(14,14,22,22)],
  alert: [[[12,2],[23,21],[1,21],[12,2]],[[12,9],[12,14]],[[12,16],[12,18]]],
  map: [[[2,5],[9,2],[15,5],[22,2],[22,19],[15,22],[9,19],[2,22],[2,5]],[[9,2],[9,19]],[[15,5],[15,22]]],
  person: [oval(12,7,5),[[3,22],[3,19],[5,16],[9,15],[15,15],[19,16],[21,19],[21,22]]],
};
const rules = [
  [/摄像|相机|视频采集/,'camera'],[/网关|路由器|交换机|接入点/,'gateway'],
  [/传感|感知|液位计|水位计|雨量计|电表|仪表/,'sensor'],
  [/安全|防火墙|认证|授权|脱敏|堡垒机|鉴权/,'shield'],
  [/数据库|数据层|数据底座|数据区|数据资源|存储|备份|时序库|向量库|知识库|主库|备库/,'storage'],
  [/服务器|集群|主机|容器|节点/,'server'],[/审计|日志|记录|验收|复核|复盘|报告/,'audit'],
  [/模型|推理|算法|控制器|引擎|算力/,'cpu'],[/检索|搜索|查询|踏勘/,'search'],
  [/地图|定位/,'map'],[/监控|看板|驾驶舱|终端|客户端|运维管理/,'monitor'],
  [/告警|预警|风险/,'alert'],[/编排|分派|调度|派单|流程|联调/,'workflow'],
  [/用户|人员|负责人|管理员/,'person'],[/应用|服务|门户|平台/,'app'],
];

export function iconFor(text) {
  return rules.find(([pattern])=>pattern.test(text))?.[1];
}
// 软件图按业务职责优先匹配，避免“流程编排引擎”和“推理数据管理”都被归为算力。
export function roleSymbol(name, type) {
  if (type === 'architecture') {
    if (/数据(?:管理|治理|仓库|存储|资源)$/.test(name)) return 'storage';
    if (/流程编排|业务流程|任务编排/.test(name)) return 'workflow';
    if (/(?:交互|服务|调用|数据)接口$/.test(name)) return 'interface';
    if (/(?:规范|标准)$/.test(name)) return 'audit';
    if (/(?:助手|用户|人员)$/.test(name)) return 'person';
  }
  if (type === 'flow' || type === 'bpmn') {
    if (/校验|验证|核验/.test(name)) return 'confirm';
    if (/挂接|关联|对接/.test(name)) return 'interface';
    if (/登记|注册|声明/.test(name)) return 'audit';
    if (/调用|分发/.test(name)) return 'workflow';
  }
}
// 未命中的普通节点用中性图元，不为未知设备猜测品牌或功能。
export function nodeSymbol(name, type) {
  const processNode = type === 'flow' || type === 'bpmn';
  if (!processNode && !['architecture','network','domainTopology','deployment'].includes(type)) return;
  if (/确认|核验|审批|评审|签认|检查/.test(name)) return 'confirm';
  if (/部署|配置|上线|安装|发布/.test(name)) return 'deploy';
  if (/移交|交付|归档|文档|资料/.test(name)) return 'folder';
  if (/检测|测试|巡检|核查/.test(name)) return 'search';
  return processNode ? 'task' : 'app';
}

export function iconPaths(key) {
  return paths[key].map(line=>line.map(([x,y])=>[x/24,y/24]));
}

// 先识别具体设备，再退回通用类别。只读节点已有名称，不向正文补充品牌或型号。
const equipment = [
  ['firewall', /防火墙|firewall|USG\d|Firepower|ASA\d|FortiGate|\bFG-?\d{2,}|\bSRX\d/i],
  ['vpn', /VPN/i],
  ['wirelessRouter', /无线路由|wireless[ _-]*router/i],
  ['accessPoint', /无线接入点|无线AP|接入点|access[ _-]*point|(?:^|[^a-z])AP(?:\d|\b|[甲乙丙丁])|AirEngine/i],
  ['core', /(?:核心|三层|汇聚)交换|(?:core|aggregation)[ _-]*switch|layer[ _-]*3[ _-]*switch|CloudEngine|(?:CE|S)[89]\d{3}/i],
  ['balancer', /负载均衡|load[ _-]*balanc|content switch|^SLB$/i],
  ['switch', /\b(?:EX|QFX)\d{4}|\bN9K|交换机|交换(?:[AB甲乙]|$)|switch|Catalyst|(?:S|CE|C)[235679]\d{3}|Nexus/i],
  ['router', /路由|router|(?:NE|AR|ISR|ASR)\d{2,}/i],
  ['gateway', /网关|gateway/i],
  ['database', /数据库|主库|备库|时序库|database|MySQL|PostgreSQL|Oracle|GaussDB/i],
  ['storage', /存储|磁盘阵列|storage|OceanStor|Dorado|^NAS$|^SAN$/i],
  ['files', /文件服|file[ _-]*server/i],
  ['web', /网站|(?:www|web)[ _-]*(?:服务|server)/i],
  ['server', /服务器|主机|集群|计算节点|应用节点|任务节点|(?:RH)?[125]288H|server|FusionServer|PowerEdge|UCS\b/i],
  ['camera', /摄像|相机|camera/i],
  ['laptop', /笔记本|laptop/i],
  ['pc', /终端|工作站|电脑|计算机|(?:^|[^a-z])pc\b|workstation/i],
  ['phone', /话机|电话|ip[ _-]*phone/i],
  ['printer', /打印机|printer/i],
  ['cloud', /互联网|公网|云平台|公有云|私有云|云端|cloud|internet/i],
];
export function deviceKey(name) {
  return equipment.find(([,pattern])=>pattern.test(name))?.[0];
}
export const vendorId = id => typeof id === 'string' && /^(?:cisco|[a-f0-9]{64})$/.test(id) ? id : 'generic';
// auto 使用当前可用图库。保存图稿时锁定本地版本，避免以后导出时更换设备图标。
export function iconSource(id) {
  return typeof id === 'string' && /^auto(?::(?:v2:)?(?:builtin|[a-f0-9]{64}))?$/.test(id) ? id : vendorId(id);
}

function manufacturer(text) {
  if (/思科|Cisco|Catalyst|Nexus|Firepower|\b(?:ISR|ASR|ASA)[ -]?\d/i.test(text)) return 'cisco';
  if (/华为|Huawei|USG\d|CloudEngine|AirEngine|OceanStor|FusionServer|GaussDB|\b(?:CE|S)[2356789]\d{3}|\b(?:AR|NE)\d{2,}/i.test(text)) return 'local';
  if (/华三|H3C|中兴|ZTE|锐捷|Ruijie|Juniper|Aruba|Fortinet/i.test(text)) return 'other';
}

// 仅以节点中的完整型号命中面板，不按图题猜测具体设备。兼容常见型号写法。
function modelIcon(name, library) {
  const text=name.normalize('NFKC').toUpperCase()
    .replace(/CATALYST\s*C?(?=\d)/g,'C').replace(/NEXUS\s*(?=\d)/g,'N9KC')
    .replace(/FORTIGATE\s*(?=\d)/g,'FG')
    .replace(/(?:HUAWEI|CISCO|JUNIPER|FORTINET|DELL|CLOUDENGINE|FUSIONSERVER|OCEANSTOR)/g,' ')
    .replace(/[-‐‑–_]/g,'').replace(/(?:POWEREDGE|AIRENGINE|DORADO|UCS|FG|ISR|ASR|ASA|SRX|NE8000)\s+/g,m=>m.trimEnd())
    .replace(/\s+(?=V[56]\b)/g,'');
  for (const part of text.match(/[A-Z0-9]+/g) || []) {
    if (library['model:'+part]) return library['model:'+part];
  }
}

// 保留旧图稿的来源规则。新图使用不带品牌标志的内置图标，可在空白用户目录使用。
export function automaticIcon(name, title, library, physical) {
  const source = manufacturer(name) || manufacturer(title);
  const model=modelIcon(name,library);
  if (model) return model;
  if (source!=='other' && source!=='cisco') {
    const local=deviceIcon(name,library,physical);
    if (local) return local;
  }
  const symbol=deviceIcon(name,library,physical,'builtin:');
  if (symbol || source==='local' || source==='other') return symbol;
  return deviceIcon(name,library,false,'cisco:');
}

export function automaticOutline(name) {
  return iconFor(name) || ({
    router:'gateway', switch:'gateway', core:'gateway', wirelessRouter:'gateway', accessPoint:'gateway', gateway:'gateway',
    firewall:'shield', vpn:'shield', database:'storage', storage:'storage', server:'server', files:'server',
    web:'server', pc:'monitor', laptop:'monitor', camera:'camera',
  })[deviceKey(name)];
}

export function deviceIcon(name, library, physical=false, prefix='') {
  if (!library) return;
  const key = deviceKey(name);
  if (physical) {
    const panel = key==='storage' ? library[prefix+'panelStorage'] : ['server','web','files'].includes(key) ? library[prefix+'panelServer'] : undefined;
    if (panel) return panel;
  }
  const fallback = { core:'switch', files:'server', web:'server', wirelessRouter:'router' }[key];
  return library[prefix+key] || (fallback ? library[prefix+fallback] : undefined);
}
