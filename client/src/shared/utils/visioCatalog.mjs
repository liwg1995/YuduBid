import { panoramas } from './visioPanorama.mjs';
// 图型样例同时用于设置预览、模型结构说明和离线回归。名称及坐标均由客户端控制。
const entry = (type, name, group, match, rule, title, fields) =>
  ({ type, name, group, match, rule, sample: { type, title, ...fields } });
export const visioTypes = [
  ...panoramas,
  entry('deployment', '部署架构图', '系统设计', /部署|容灾|运行环境|服务器集群/,
    '2～5 个部署区，每区 1～3 台主机或容器。提供主机名和部署服务，每项最多 8 字。', '园区平台部署架构', {
      zones: [
        { name: '接入区', hosts: [['网关 A', '负载均衡'], ['网关 B', '负载均衡']] },
        { name: '应用区', hosts: [['应用节点', '设备管理'], ['任务节点', '告警调度']] },
        { name: '数据区', hosts: [['数据库', '业务数据'], ['存储节点', '文件归档']] },
      ],
    }),
  entry('network', '网络拓扑图', '系统设计', /网络拓扑|交换机|网络架构|组网|网络分区/,
    '单核心网络以一个核心节点为中心，上联和下联各 1～4 个直接邻接设备，不跨级虚连。', '园区网络拓扑', {
      hub: '核心交换机', upstream: ['边界防火墙', '专线网关'], downstream: ['接入交换机', '无线接入点', '视频服务器'],
    }),
  entry('er', 'ER 图', '系统设计', /实体关系|数据模型|数据库设计|数据库表|主外键|ER图|CREATE TABLE|\bER(?:D)?\b/i,
    '数据库物理模型。2～6 张相连的表，每表 1～8 个字段，建议总计不超过 20 行。name 使用英文标识符，保留原文已有的英文名称。column 的 sqlType 为 SQL 类型，未说明用 TBD。key 取 PK、FK、UK、PK/FK、FK/UK 或 -。每表一个单字段主键。仅外键填写 references，格式为 table.column，指向同类型的主键或唯一键。唯一外键表示一对一，普通外键表示多对一。仅当明确给出外键可空性时填写 nullable 布尔值。不得虚构键或表。', '设备、告警与工单表关系', {
      tables: [
        {name:'device',columns:[
          {name:'device_id',sqlType:'BIGINT',key:'PK',references:''},
          {name:'serial_no',sqlType:'VARCHAR(32)',key:'UK',references:''},
          {name:'device_name',sqlType:'VARCHAR(64)',key:'-',references:''}]},
        {name:'alarm',columns:[
          {name:'alarm_id',sqlType:'BIGINT',key:'PK',references:''},
          {name:'device_id',sqlType:'BIGINT',key:'FK',references:'device.device_id'},
          {name:'raised_at',sqlType:'TIMESTAMP',key:'-',references:''}]},
        {name:'work_order',columns:[
          {name:'order_id',sqlType:'BIGINT',key:'PK',references:''},
          {name:'device_id',sqlType:'BIGINT',key:'FK',references:'device.device_id'},
          {name:'alarm_id',sqlType:'BIGINT',key:'FK',references:'alarm.alarm_id'},
          {name:'status',sqlType:'VARCHAR(16)',key:'-',references:''}]},
        {name:'work_log',columns:[
          {name:'log_id',sqlType:'BIGINT',key:'PK',references:''},
          {name:'order_id',sqlType:'BIGINT',key:'FK',references:'work_order.order_id'},
          {name:'logged_at',sqlType:'TIMESTAMP',key:'-',references:''}]},
      ],
    }),
  entry('dataflow', '数据流图', '系统设计', /数据流|数据交换|数据采集|数据传输|数据处理/,
    '按数据去向列出 2～5 个节点，类型为外部实体、处理或存储。每对相邻节点中至少有一端是处理，给出传输的数据名称。', '能耗数据采集与入库', {
      nodes: [['外部实体', '智能电表'], ['处理', '数据校验'], ['存储', '能耗库'], ['处理', '能耗统计']],
      data: ['原始读数', '合格数据', '历史读数'],
    }),
  entry('sequence', '时序图', '系统设计', /时序|调用链|接口交互|请求响应/,
    '2～4 位参与者。2～10 条消息依次给出发送方、接收方、消息名。允许自调用。返回消息增加第四项 return，用虚线表示。必须使用参与者原名。', '工单查询时序', {
      actors: ['客户端', '工单服务', '数据库'],
      messages: [['客户端', '工单服务', '查询工单'], ['工单服务', '数据库', '检索记录'],
        ['数据库', '工单服务', '返回列表','return'], ['工单服务', '客户端', '展示结果','return']],
    }),
  entry('architecture', '技术架构图', '系统设计', /架构|分层|组成|体系|系统设计/,
    '分 2～6 层，各 1～4 项。仅当两项保障贯穿各层时提供两个侧栏名，否则 bands 留空。', '智慧园区技术架构', {
      rows: [{ label: '应用层', items: ['运营驾驶舱', '能耗分析', '设备告警'] },
        { label: '平台层', items: ['数据中台', '消息总线', '设备管理'] },
        { label: '感知层', items: ['智能电表', '摄像头', '传感器'] }], bands: ['标准规范', '安全保障'],
    }),
  entry('bpmn', 'BPMN 业务流程图', '业务流程', /BPMN|条件分支|审核分支|排他网关/i,
    '使用基本 BPMN 符号。任务后按互斥条件分为两个分支，每个条件最多 5 字，结束事件自动生成。', '变更申请审批', {
      task: '评审变更申请', gateway: '是否通过', branches: [['通过', '执行变更'], ['驳回', '退回申请']],
    }),
  entry('swimlane', '泳道图', '业务流程', /泳道|跨部门|部门协同|协作流程|分工协作/,
    '2～4 个角色，3～7 个按时间排序的步骤，每步提供已有角色名与动作。', '故障处置协作流程', {
      lanes: ['服务台', '运维组', '项目经理'],
      steps: [['服务台', '登记故障'], ['运维组', '定位原因'], ['项目经理', '批准方案'], ['运维组', '执行修复'], ['服务台', '回访关闭']],
    }),
  entry('usecase', '用例图', '业务流程', /用例|功能权限|用户角色/,
    '一个系统，1～2 个参与者，每人 1～3 个用例。', '运维平台功能用例', {
      system: '运维平台', roles: [{ name: '报修人', actions: ['提交报修', '查看进度'] },
        { name: '工程师', actions: ['接收工单', '提交结果'] }],
    }),
  entry('flow', '流程图', '业务流程', /流程|步骤|流转|工序/,
    '自上而下 2～7 行，每行 1～4 个节点。相邻行至少一行是单节点，或等长时表示按列一一相连。', '告警处理流程', {
      rows: [['设备告警', '人工报障'], ['事件受理'], ['分析原因'], ['处置反馈']].map(items => ({ items })),
    }),
  entry('org', '组织架构图', '项目管理', /组织架构|组织结构|项目组织|项目团队|组织机构|人员配置/,
    '1 个上级，2～4 个直属小组，每组 0～3 个下属岗位。', '项目实施组织', {
      root: '项目负责人', teams: [{ name: '实施组', roles: ['部署工程师', '培训专员'] },
        { name: '研发组', roles: ['开发工程师'] }, { name: '质量组', roles: ['测试工程师', '质量专员'] }],
    }),
  entry('gantt', '甘特图', '项目管理', /甘特|进度计划|工期|进度安排|实施计划/,
    '2～8 个连续时间段，2～8 项任务。每项给出任务名、起止时间段编号，编号从 1 起、含首尾。必须有时间依据。可选 milestones 为单期里程碑任务名数组，dependencies 为依赖对数组，每对为前置、后续任务原名。', '上线进度计划', {
      periods: ['第1周', '第2周', '第3周', '第4周', '第5周'],
      tasks: [['需求确认', 1, 1], ['开发集成', 2, 3], ['联调测试', 3, 4], ['试运行', 5, 5]],
    }),
  entry('fishbone', '鱼骨图', '分析与原型', /鱼骨|根因|原因分析|成因分析/,
    '一个结果，2～6 个原因类别，每类 1～2 个原因。仅呈现正文明确的因果关系。', '接口延迟原因分析', {
      effect: '接口延迟', causes: [{ name: '网络', items: ['链路拥塞'] }, { name: '服务', items: ['线程不足'] },
        { name: '存储', items: ['慢查询'] }, { name: '配置', items: ['超时过短'] }],
    }),
  entry('venn', '韦恩图', '分析与原型', /韦恩|交集|共性与差异|异同/,
    '两个集合的名称、各自独有项和共有项。每组 1～2 项，每项最多 6 字。', '两类平台能力对比', {
      left: '监控平台', right: '工单平台', leftOnly: ['指标采集', '阈值预警'], common: ['事件管理', '消息通知'], rightOnly: ['派单', '回访'],
    }),
  entry('prototype', '原型图', '分析与原型', /原型|界面设计|页面设计|页面布局/,
    '静态列表页面线框。2～5 条导航，2～4 个列名，1～4 行数据与列对应。正文无样例时使用“—”占位。', '工单管理页面', {
      menu: ['工作台', '工单管理', '统计分析'], page: '工单管理', action: '新增工单', columns: ['标题', '状态', '处理人'],
      records: [['设备离线', '处理中', '运维组'], ['网络异常', '已完成', '网络组']],
    }),
  entry('mindmap', '思维导图', '分析与原型', /思维导图|要点|工作内容|建设内容|功能模块/,
    '中心主题，2～6 个分支，每个分支 1～3 个要点。', '交付保障要点', {
      root: '交付保障', branches: [{ name: '人员', items: ['岗位分工', '技能培训'] }, { name: '进度', items: ['里程碑', '例会'] },
        { name: '质量', items: ['测试', '复核'] }, { name: '服务', items: ['响应', '回访'] }],
    }),
];

// 专业图稿示例也可直接载入编辑器。正文生成时只提供字段约束，不提供示例中的业务数据。
export function visioExample(type,detail) {
  const sample = (visioType(type) || visioType('aiPanorama')).sample;
  if (!['professional','detailed'].includes(detail)) return sample;
  if (type==='gantt') return {...sample,milestones:['试运行'],dependencies:[['需求确认','开发集成'],['联调测试','试运行']]};
  if (type==='sequence') return {...sample,messages:[sample.messages[0],['工单服务','工单服务','核验访问权限'],...sample.messages.slice(1)]};
  if (type==='bpmn') return {type,title:'变更审核与并行交付',
    vertices:[{name:'开始',event:'start'},{name:'评审变更'},{name:'是否批准',gateway:'exclusive'},
      {name:'并行派发',gateway:'parallel'},{name:'部署软件'},{name:'交付资料'},
      {name:'合并回执',gateway:'parallel'},{name:'结束',event:'end'}],
    links:[['开始','评审变更','提交'],['评审变更','是否批准','评审'],['是否批准','结束','驳回'],
      ['是否批准','并行派发','批准'],['并行派发','部署软件','执行'],['并行派发','交付资料','执行'],
      ['部署软件','合并回执','回执'],['交付资料','合并回执','回执'],['合并回执','结束','归档']]};
  if (type==='flow') return {type,title:'变更评审与并行交付',vertices:[
    {name:'提交申请'},{name:'审核',gateway:'decision'},{name:'分派'},
    {name:'软件部署'},{name:'资料交付'},{name:'联合验收'}],
    links:[['提交申请','审核','提交'],['审核','提交申请','退回修改'],['审核','分派','通过'],
      ['分派','软件部署','部署任务'],['分派','资料交付','移交任务'],['软件部署','联合验收','部署完成'],['资料交付','联合验收','移交清单']]};
  if (type==='network' && detail==='professional') return {
    type,title:'园区双核心冗余拓扑',
    tiers:[['出口路由器甲','出口路由器乙'],['防火墙甲','防火墙乙'],['核心交换机甲','核心交换机乙'],
      ['汇聚交换机甲','汇聚交换机乙'],['无线接入点','办公终端','应用服务器','存储阵列']].map(items=>({items})),
    links:[['出口路由器甲','防火墙甲'],['出口路由器乙','防火墙乙'],['防火墙甲','防火墙乙','会话同步'],
      ['防火墙甲','核心交换机甲'],['防火墙乙','核心交换机乙'],['核心交换机甲','核心交换机乙','核心互联'],
      ['核心交换机甲','汇聚交换机甲'],['核心交换机甲','汇聚交换机乙'],['核心交换机乙','汇聚交换机乙'],['核心交换机乙','汇聚交换机甲'],
      ['汇聚交换机甲','汇聚交换机乙','汇聚互联'],['汇聚交换机甲','无线接入点'],['汇聚交换机甲','办公终端'],
      ['汇聚交换机乙','应用服务器'],['汇聚交换机乙','存储阵列']]};
  if (type==='dataflow') return {...sample,
    nodes:[...sample.nodes,['外部实体','运营人员']],data:[...sample.data,'能耗报表']};
  if (type==='architecture') return {...sample,rows:[sample.rows[0],
    {label:'服务层',items:['工单服务','告警服务','能源服务']},sample.rows[1],
    {label:'接入层',items:['协议适配','边缘网关','数据校验']},sample.rows[2]]};
  if (type==='deployment') return {...sample,zones:[...sample.zones,
    {name:'运维区',hosts:[['监控服务器','指标采集'],['备份存储','定期备份']]}]};
  if (type==='network') return {
    type,title:'园区双机接入与回传',vertices:[
      {name:'接入区',items:['主网关','备网关']},{name:'服务区',items:['负载均衡','业务集群']},
      {name:'数据区',items:['主库','备库']},{name:'管理区',items:['审计','告警']}],
    links:[['接入区','服务区','业务访问'],['服务区','数据区','读写'],['数据区','管理区','日志'],['服务区','管理区','指标'],['管理区','服务区','下发策略']]};
  return sample;
}

export function visioType(type) {
  return visioTypes.find(item => item.type === type);
}

// 先按正文结构评分，避免通用标题（例如“技术方案”）压过实际的业务关系。
const evidence = {
  network: [/双核心|冗余链路|双归属|双上联|交叉互联/,/核心交换|汇聚交换|接入交换|路由器/],
  deployment: [/机柜|上架|机架|物理部署/,/服务器|存储阵列|OceanStor/i],
  aiPanorama: [/大模型|模型服务|推理服务/,/向量检索|检索增强|RAG|向量库/i,/智能体|应用编排|智能问答|知识库/],
  fourByTwo: [/标准规范|标准体系/,/安全保障|安全体系/,/应用层/,/服务层|平台层/,/数据层/,/设施层|资源层/],
  techPanorama: [/应用层|展示层|接入层/,/服务层|中间件|网关/,/数据层|持久化|数据库/,/基础设施|资源层|计算层/],
  domainTopology: [/安全域|接入区|外网区|DMZ/i,/服务区|应用区|数据区|内网区/,/跨域|隔离|防火墙|访问控制/],
  moduleExchange: [/模块|子系统/,/传输|发送|推送|调用/,/回传|返回|反馈|交换/],
  moduleWorkflow: [/模块|子系统|引擎/,/交接|转交|分派|移交/,/工单|回执|输出/],
  governance: [/数据采集|数据接入|数据源/,/清洗|去重|校验|治理/,/数据标准|元数据|数据质量|共享开放|分类分级/],
  capabilityMap: [/能力域|业务能力/,/共享能力|支撑能力|公共能力/],
  scenarioPanorama: [/场景|业务办理/,/角色|人员|用户/,/反馈|业务协同|支撑环境/],
  deliveryRoute: [/阶段|启动|调研/,/实施|部署|建设/,/验收|交付/,/成果|计划书|报告|交付物/],
  gantt: [/第[一二三四五六七八九十\d]+[周月天]|\d+年\d+月/,/工期|阶段|验收|计划/],
  sequence: [/发起请求|调用接口|请求报文/,/返回结果|返回响应|响应报文/],
  er: [/主键|外键|foreign key/i,/一对多|多对多|一对一|1[:：]N/i],
};
export function rankVisio(title, body = '') {
  return visioTypes.map(item => {
    const patterns = evidence[item.type];
    const structure = patterns?.every(pattern => pattern.test(body)) ? patterns.length + 4 : 0;
    const direct = item.match.test(body);
    const heading = item.match.test(title);
    const specific = !['architecture','flow'].includes(item.type);
    const bonus = (heading || direct) && specific ? (item.panorama ? 1.5 : 1) : 0;
    const score = structure + (direct ? 4 : 0) + (heading ? 2 : 0) + bonus;
    return { item, score };
  }).filter(row => row.score).sort((a,b) => b.score-a.score);
}

export function matchVisio(title, body = '') {
  return rankVisio(title, body)[0]?.item;
}
