import { panoramaFigures } from './panoramaFigures.mjs';
// 选择器、手动图稿、模型字段及主进程校验共用同一套字段定义。示例仅在手动新建时使用。
const text = (key, label, max = 12, optional = false) => ({ key, label, max, optional });
const choice = (key, label, choices) => ({ key, label, choices, max: 12 });
const target = (label) => ({ ...text('target', label, 12, true), reference: true });
const endpoints = (from, to) => [text('from', from, 16), text('to', to, 16)];
const dfdTypes = ['处理', '外部实体', '数据存储'];
const messages = [
  ...endpoints('发送方', '接收方'),
  text('label', '消息名称'),
  text('detail', '消息内容', 20, true),
];
const request = [
  ['用户端', '订单服务', '提交订单', '商品与数量'],
  ['订单服务', '库存服务', '锁定库存', '商品编号'],
  ['库存服务', '订单服务', '返回结果', '锁定状态'],
  ['订单服务', '用户端', '确认受理', '订单编号'],
];
const decision = [text('detail', '判断条件', 12, true), target('条件不成立时转到')];
const systemFigures = {
  functional: {
    name: '功能组成图',
    hint: '模块与子功能',
    aliases: '功能框图 模块结构图 功能分解图 功能结构图',
    match: /功能组成|功能框图|模块结构图|功能分解图|功能结构图|功能模块划分/,
    subject: '系统名称',
    sampleSubject: '订单管理系统',
    fields: [text('label', '功能模块'), text('detail', '子功能（用顿号分隔）', 24)],
    rows: [
      ['订单管理', '订单录入、订单查询'],
      ['库存管理', '库存锁定、库存释放'],
      ['配送管理', '出库登记、物流跟踪'],
    ],
  },
  er: {
    name: '实体关系图',
    hint: '实体、属性与基数',
    aliases: 'ER 图 E-R 图 ERD 数据库表 实体联系图',
    match: /实体关系|实体联系图|数据库表关系|(?:^|[^a-z])E[- ]?R(?:D|\s*(?:图|模型|关系))/i,
    fields: [
      text('label', '实体名称'),
      text('detail', '属性（用顿号分隔）', 28),
      target('关联实体'),
      choice('relation', '本实体到关联实体的基数', ['1:N', 'N:1', '1:1', 'M:N']),
      text('verb', '关系名称', 10, true),
    ],
    rows: [
      ['客户', '客户编号、姓名', '订单', '1:N', '提交'],
      ['订单', '订单编号、下单时间', '商品', 'M:N', '包含'],
      ['商品', '商品编号、名称'],
    ],
  },
  umlClass: {
    name: 'UML 类图',
    hint: '属性、方法与类关系',
    aliases: '类图 class diagram 对象模型 继承 聚合 组合',
    match: /UML\s*类图|对象类图|类关系图|(?<!分)类图(?![表像形例片])|class\s+diagram/i,
    fields: [
      text('label', '类名'),
      text('detail', '属性', 28, true),
      text('method', '方法', 28, true),
      target('目标类'),
      choice('relation', '关系类型', ['关联', '继承', '聚合', '组合', '依赖']),
    ],
    rows: [
      ['会员', '- 会员等级', '+ 获取优惠()', '客户', '继承'],
      ['客户', '- 客户编号', '+ 提交订单()', '订单', '关联'],
      ['订单', '- 订单号', '+ 计算金额()'],
    ],
  },
  deployment: {
    name: '部署图',
    hint: '运行节点与部署单元',
    aliases: '软件部署图 UML 部署图 主机 容器 云资源 deployment',
    match:
      /软件部署|应用部署|系统部署|物理部署|运行环境部署|(?<!网络|集群|分区|机柜|集群式)部署图|deployment\s+diagram/i,
    fields: [
      text('label', '部署节点'),
      text('detail', '部署服务或制品', 24),
      text('owner', '运行环境或网络区域', 12, true),
      target('连接节点'),
      text('verb', '通信协议', 10, true),
    ],
    rows: [
      ['接入服务器', '访问网关', '接入区', '应用服务器', 'HTTPS'],
      ['应用服务器', '订单服务', '应用区', '数据库服务器', 'SQL'],
      ['数据库服务器', '订单数据库', '数据区'],
    ],
  },
  context: {
    name: '上下文图',
    hint: '系统边界与外部交互',
    aliases: '系统边界图 系统上下文图 环境图 context',
    match: /上下文图|系统边界图|系统上下文|context\s+diagram/i,
    subject: '边界内的系统',
    sampleSubject: '订单管理系统',
    fields: [
      text('label', '外部参与方'),
      choice('role', '参与方类型', ['外部系统', '用户']),
      choice('direction', '相对本系统的方向', ['输入', '输出', '双向']),
      text('detail', '交互内容', 16),
    ],
    rows: [
      ['客户', '用户', '输入', '提交订单'],
      ['支付平台', '外部系统', '双向', '支付与回执'],
      ['仓储系统', '外部系统', '输出', '下发出库单'],
    ],
  },
  dfd: {
    name: 'DFD 数据流图',
    hint: '来源、加工与存储',
    aliases: '数据流程图 加工 数据字典 数据存储 data flow diagram',
    match: /DFD|数据流程图|(?<!多向|双向)数据流图|data\s+flow\s+diagram/i,
    directed: true,
    fields: [
      ...endpoints('来源', '去向'),
      choice('fromType', '来源类型', dfdTypes),
      choice('toType', '去向类型', dfdTypes),
      text('label', '数据流名称'),
      text('detail', '数据内容', 20, true),
    ],
    rows: [
      ['客户', '校验订单', '外部实体', '处理', '订单信息', '客户及商品明细'],
      ['校验订单', '订单库', '处理', '数据存储', '有效订单', '订单记录'],
      ['校验订单', '仓库', '处理', '外部实体', '出库指令', '商品清单'],
    ],
  },
  bpmn: {
    name: 'BPMN 业务流程图',
    hint: '角色、任务与网关',
    aliases: '审批流程 业务流程图 流程建模',
    match: /BPMN|业务流程建模|业务审批流程图/i,
    fields: [text('label', '任务名称'), text('owner', '执行角色'), ...decision],
    note: '任务按顺序执行。填写判断条件后，成立时进入下一项，不成立时转到指定任务或结束。',
    rows: [
      ['提交申请', '申请人'],
      ['核验材料', '审核员', '材料齐全', '提交申请'],
      ['确认受理', '审核员'],
      ['归档', '档案员'],
    ],
  },
  activity: {
    name: '活动图',
    hint: '操作、判定与分支',
    aliases: 'UML 活动图 系统逻辑 activity',
    match: /活动图|activity\s+diagram/i,
    fields: [text('label', '操作名称'), ...decision],
    note: '操作按顺序执行。填写判断条件后，成立时进入下一项，不成立时转到指定操作或结束。',
    rows: [['读取请求'], ['校验参数', '参数有效', '读取请求'], ['写入记录'], ['返回结果']],
  },
  umlSequence: {
    name: 'UML 时序图',
    hint: '调用顺序与返回',
    aliases: '顺序图 序列图 消息调用 生命线 sequence diagram',
    match: /UML\s*时序图|顺序图|序列图|sequence\s+diagram/i,
    directed: true,
    fields: [...messages, choice('relation', '消息类型', ['调用', '返回', '异步'])],
    rows: request.map((r, i) => [...r, i < 2 ? '调用' : '返回']),
  },
  state: {
    name: '状态图',
    hint: '状态与触发事件',
    aliases: '状态机图 状态迁移 状态流转 UML state machine',
    match: /状态机|状态图|状态流转|状态迁移|状态转换图|state\s+machine/i,
    fields: [
      ...endpoints('原状态', '目标状态'),
      text('label', '触发事件'),
      text('detail', '附加条件', 16, true),
    ],
    rows: [
      ['待支付', '已支付', '支付成功'],
      ['已支付', '已发货', '发货'],
      ['已发货', '已完成', '确认收货'],
      ['待支付', '已取消', '取消订单'],
    ],
  },
  collaboration: {
    name: '协作图',
    hint: '对象连接与消息编号',
    aliases: '通信图 协同图 UML communication collaboration',
    match: /协作图|通信图|协同图|communication\s+diagram/i,
    directed: true,
    fields: messages,
    rows: [
      request[0],
      request[1],
      ['订单服务', '消息服务', '发送通知', '订单编号'],
      ['消息服务', '用户端', '推送结果', '下单状态'],
    ],
  },
  useCase: {
    name: '用例图',
    hint: '角色与系统功能',
    aliases: 'UML 用例图 参与者 用户角色 use case',
    match: /用例图|用例模型|角色与用例|use\s*case\s+diagram/i,
    subject: '系统边界名称',
    sampleSubject: '订单管理系统',
    fields: [text('owner', '参与角色'), text('label', '可使用的功能')],
    rows: [
      ['客户', '提交订单'],
      ['客户', '查询进度'],
      ['仓管员', '登记出库'],
      ['仓管员', '查询进度'],
    ],
  },
};
export const softwareFigures = { ...panoramaFigures, ...systemFigures };
export const systemKinds = Object.keys(systemFigures);
export const panoramaKinds = Object.keys(panoramaFigures);
export const softwareKinds = Object.keys(softwareFigures);
// 逐线表与绘图共用起点、终点及消息编号，只有这些图型能提供完整的连线数据。
export const directedKinds = [
  'sequence',
  'exchange',
  'integration',
  'zones',
  'disaster',
  ...softwareKinds.filter((k) => softwareFigures[k].directed),
];
export const isSoftwareKind = (kind) => Object.hasOwn(softwareFigures, kind);
export const softwareMode = (value) => softwareKinds.find((k) => softwareFigures[k].match.test(value || ''));
export const maxSoftwareItems = (kind) =>
  softwareFigures[kind]?.max ??
  (kind === 'umlSequence' ? 12 : ['state', 'collaboration', 'dfd', 'useCase'].includes(kind) ? 8 : 6);
// 编辑器和主进程校验共用数量范围，切换图型时不截断原有条目。
export function figureItemLimits(kind) {
  if (isSoftwareKind(kind)) return { min: softwareFigures[kind].min ?? 2, max: maxSoftwareItems(kind) };
  if (directedKinds.includes(kind)) return { min: 2, max: 12 };
  if (
    [
      'cards',
      'roadmap',
      'matrix',
      'hierarchy',
      'timeline',
      'diagram',
      'flow',
      'dataflow',
      'architecture',
    ].includes(kind)
  )
    return { min: 2, max: 10 };
  if (kind === 'mesh') return { min: 2, max: 6 };
  return { min: 3, max: kind === 'branch' ? 9 : 5 };
}
export const listParts = (value) =>
  (value || '')
    .split(/[、，,]/u)
    .map((s) => s.trim())
    .filter(Boolean);
export function softwareTemplate(kind) {
  const { fields, rows, sampleSubject, sampleBands, moduleFields, modules } = softwareFigures[kind];
  const entries = (fields, rows) =>
    rows.map((values) => ({
      detail: '',
      ...Object.fromEntries(fields.map(({ key, choices }, i) => [key, values[i] || choices?.[0] || ''])),
    }));
  return {
    subject: sampleSubject,
    items: entries(fields, rows),
    ...(modules && { modules: entries(moduleFields, modules) }),
    ...(sampleBands && { bands: { ...sampleBands } }),
  };
}
