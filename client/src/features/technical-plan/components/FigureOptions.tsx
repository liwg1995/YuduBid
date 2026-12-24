import FigureKindPicker from './FigureKindPicker';
import {
  BarChartIcon,
  CalendarIcon,
  DashboardIcon,
  LayersIcon,
  MixIcon,
  Component1Icon,
  CodeIcon,
  ViewGridIcon,
} from '@radix-ui/react-icons';
import type { ContentGenerationOptions } from '../types';
import {
  softwareFigures,
  softwareKinds,
  panoramaKinds,
  systemKinds,
  isSoftwareKind,
  type SoftwareKind,
} from '../../../shared/utils/softwareFigures.mjs';
import FigureSample from './FigureSample';

type Mode = NonNullable<ContentGenerationOptions['svgMode']>;
export type DiagramKind = Exclude<Mode, 'auto'>;

const categories = [
  {
    title: '流程与交互',
    Icon: MixIcon,
    kinds: ['flow', 'branch', 'cycle', 'dataflow', 'exchange', 'sequence'],
  },
  { title: '软件与系统', Icon: CodeIcon, kinds: systemKinds },
  {
    title: '架构与组件',
    Icon: LayersIcon,
    kinds: ['architecture', 'diagram', 'integration', 'iso', 'modules', 'exploded'],
  },
  {
    title: '网络与部署',
    Icon: Component1Icon,
    kinds: ['network', 'mesh', 'zones', 'cluster', 'rack', 'disaster'],
  },
  { title: '组织与计划', Icon: CalendarIcon, kinds: ['org', 'hierarchy', 'swimlane', 'wbs', 'roadmap', 'gantt'] },
  { title: '数据与分析', Icon: BarChartIcon, kinds: ['bars', 'trend', 'share', 'funnel', 'fishbone', 'matrix'] },
  { title: '信息与展示', Icon: DashboardIcon, kinds: ['info', 'cards', 'mindmap', 'pyramid', 'ring', 'timeline'] },
  { title: '架构与场景', Icon: ViewGridIcon, kinds: panoramaKinds },
] as const satisfies ReadonlyArray<{ title: string; Icon: typeof MixIcon; kinds: readonly DiagramKind[] }>;

export const figureNames: Record<Mode, string> = {
  ...(Object.fromEntries(softwareKinds.map((k) => [k, softwareFigures[k].name])) as Record<SoftwareKind, string>),
  auto: '自动匹配',
  flow: '业务流程图',
  branch: '条件分支流程图',
  cycle: '闭环流程图',
  dataflow: '数据流向图',
  exchange: '多向数据流图',
  sequence: '交互时序图',
  architecture: '系统架构图',
  diagram: '技术分层图',
  integration: '系统集成关系图',
  iso: '等轴测架构图',
  modules: '等轴测组件标注图',
  exploded: '分层拆解图',
  network: '星形网络拓扑图',
  mesh: '多节点网络拓扑图',
  zones: '分区网络部署图',
  cluster: '等轴测集群部署图',
  rack: '机柜设备示意图',
  disaster: '容灾双中心架构图',
  org: '组织架构图',
  hierarchy: '多级组织架构图',
  swimlane: '跨部门泳道图',
  wbs: '工作分解图（WBS）',
  roadmap: '技术路线图',
  gantt: '甘特图',
  bars: '柱状对比图',
  trend: '趋势折线图',
  share: '占比环图',
  funnel: '筛选漏斗图',
  fishbone: '原因分析鱼骨图',
  matrix: '矩阵关系图',
  info: '信息图',
  cards: '要点卡片图',
  mindmap: '主题思维导图',
  pyramid: '分级金字塔',
  ring: '环形要点图',
  timeline: '时间轴',
};
const requirements: Record<DiagramKind, string> = {
  ...(Object.fromEntries(softwareKinds.map(k => [k, softwareFigures[k].hint])) as Record<SoftwareKind,string>),
  flow: '步骤与执行顺序',
  branch: '判断条件与分支路径',
  cycle: '执行、反馈与改进',
  dataflow: '数据来源与去向',
  exchange: '多方数据交换',
  sequence: '请求与响应顺序',
  architecture: '系统组成与层次',
  diagram: '各层职责与能力',
  integration: '系统接口与调用关系',
  iso: '多层架构立体视图',
  modules: '组件位置与功能',
  exploded: '分层结构与装配关系',
  network: '中心节点与接入端',
  mesh: '节点互联与链路',
  zones: '网络分区与访问路径',
  cluster: '集群资源与节点分布',
  rack: '机柜内设备布局',
  disaster: '主备中心与数据同步',
  org: '部门与汇报关系',
  hierarchy: '多级单位隶属关系',
  swimlane: '跨部门协作与交接',
  wbs: '任务层级与分工',
  roadmap: '技术阶段与里程碑',
  gantt: '任务起止与进度安排',
  bars: '各项数值对比',
  trend: '指标随时间的变化',
  share: '各项占比合计 100%',
  funnel: '逐级筛选与转化',
  fishbone: '问题成因分类',
  matrix: '两组要素的对应关系',
  info: '关键数据与说明',
  cards: '并列要点与说明',
  mindmap: '主题与分支要点',
  pyramid: '层级与优先顺序',
  ring: '围绕核心的要素',
  timeline: '时间节点与事件',
};

type Props = {
  label: string;
  value: string;
  onChange: (value: Mode) => void;
  disabled?: boolean;
  manual?: boolean;
  triggerText?: string;
  confirmCurrent?: boolean;
};

export default function FigureOptions({ label, value, onChange, disabled, manual, triggerText, confirmCurrent }: Props) {
  const mode = Object.prototype.hasOwnProperty.call(figureNames, value) ? value as Mode : 'auto';
  return <FigureKindPicker<DiagramKind>
    label={label} value={mode} disabled={disabled} manual={manual} triggerText={triggerText}
    format="SVG" autoTitle={figureNames.auto} autoHint="按标题与正文匹配"
    categories={categories} name={kind => figureNames[kind]} hint={kind => requirements[kind]}
    aliases={kind => isSoftwareKind(kind) ? softwareFigures[kind].aliases : ''}
    sample={kind => <FigureSample kind={kind} />}
    onChange={kind => { if (confirmCurrent || kind !== value) onChange(kind); }}
  />;
}
