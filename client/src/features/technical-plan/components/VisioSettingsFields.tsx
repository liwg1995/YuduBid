import { AppSwitch } from '../../../shared/ui';
import { LayersIcon, Component1Icon, CodeIcon, MixIcon, CalendarIcon, BarChartIcon } from '@radix-ui/react-icons';
import FigureKindPicker from './FigureKindPicker';
import { visioTypes, visioType, type DeviceIcons, type VisioSettings, type VisioType } from '../../../shared/utils/visioCatalog.mjs';
import { normalizeVisio, visioSample } from '../../../shared/utils/visioLayout.mjs';
import { figureThemeColors } from '../../../shared/utils/figureDocument.mjs';
import { PaletteOptions } from './FigureStyleFields';
import './visioSettings.css';

const categories = [
  { group: '综合架构', title: '综合架构图', Icon: LayersIcon },
  { group: '协同与交付', title: '协同与交付', Icon: Component1Icon },
  { group: '系统设计', title: '系统设计图', Icon: CodeIcon },
  { group: '业务流程', title: '业务流程图', Icon: MixIcon },
  { group: '项目管理', title: '项目管理图', Icon: CalendarIcon },
  { group: '分析与原型', title: '分析与原型', Icon: BarChartIcon },
].map(({ group, title, Icon }) => ({
  title, Icon, kinds: visioTypes.filter(item => item.group === group).map(item => item.type),
}));
const hints: Partial<Record<VisioType,string>> = {
  architecture: '系统分层与技术组件', flow: '分支、汇聚与先后顺序', deployment: '主机与部署服务',
  network: '多层上联、双核心与冗余链路', dataflow: '实体、处理与存储', er: '英文表名、字段类型与主外键',
  sequence: '请求与响应顺序', org: '团队与直属岗位', mindmap: '主题、分支与要点',
  swimlane: '角色与步骤交接', usecase: '参与者与系统功能', gantt: '任务与时间跨度',
  fishbone: '结果与成因', venn: '共性与差异', bpmn: '任务和互斥分支', prototype: '列表页面线框',
};


const dataUrl = (...args:Parameters<typeof visioSample>) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(visioSample(...args));

type Props = {
  value?: VisioSettings;
  onChange: (settings: VisioSettings) => void;
  disabled: boolean;
};

export function FigureDetail({value, disabled, onChange}: Props) {
  return <select aria-label="配图详略" disabled={disabled} value={value?.detail || 'auto'}
    onChange={event => onChange({ ...value, detail: event.target.value as VisioSettings['detail'] })}>
    <option value="auto">随正文调整</option><option value="simple">精简</option>
    <option value="standard">标准</option><option value="detailed">详细</option><option value="professional">专业</option>
  </select>;
}

export function VisioOptions({value, disabled, onChange, showTitleControl}: Props & {showTitleControl?: boolean}) {
  const style = normalizeVisio(value);
  const patch = (next: VisioSettings) => onChange({ ...style, ...next });
  return (
    <div className="visio-options">
      <label title="保留边框、文字和连线，设备图片保留原色">
        无填充
        <AppSwitch aria-label="Visio 无填充" checked={style.noFill} disabled={disabled}
          onCheckedChange={noFill=>patch({noFill})}/>
      </label>
      <label title="按名称匹配设备和流程图标。普通节点可用通用符号，判断网关及空间不足的节点优先保留文字。">
        节点图标
        <AppSwitch aria-label="Visio 节点图标" checked={style.icons} disabled={disabled}
          onCheckedChange={icons=>patch({icons})}/>
      </label>
      {showTitleControl && <label title="仅控制图内标题，不影响 Word 图题">
        显示图内标题
        <AppSwitch aria-label="Visio 显示图内标题" checked={style.showTitle} disabled={disabled}
          onCheckedChange={showTitle=>patch({showTitle})}/>
      </label>}
    </div>
  );
}

export function VisioKindPicker({label='Visio 图型',value='auto',settings,library,disabled,triggerText,onChange}:{
  label?:string; value?:VisioSettings['type']; settings?:VisioSettings; library?:DeviceIcons;
  disabled?:boolean; triggerText?:string; onChange:(type:VisioType|'auto')=>void;
}) {
  const style = normalizeVisio(settings);
  return <FigureKindPicker<VisioType> label={label} triggerText={triggerText} format="Visio" value={value} disabled={disabled}
            autoTitle="智能生成" autoHint="智能生成" categories={categories}
            name={kind => visioType(kind)!.name}
            hint={kind => visioType(kind)?.hint || hints[kind] || ''}
            aliases={kind => visioType(kind)?.aliases || ''}
            sample={(kind,view) => <img className="visio-kind-sample" alt=""
              src={dataUrl({ ...style, type:kind },library,view)}/>}
            onChange={onChange}/>;
}

export default function VisioSettingsFields({ value, onChange, disabled, recommendation, library }: Props & { recommendation?: string; library?: DeviceIcons }) {
  const style = normalizeVisio(value);
  const color = style.color || figureThemeColors[style.theme];
  const patch = (next: VisioSettings) => onChange({ ...style, ...next });
  return <fieldset className="visio-settings" aria-label="Visio 图型与样式" disabled={disabled}>
    <div className="visio-panel">
      <div className="svg-style-fields">
        <div className="svg-style-field">
          <span>Visio 图型</span>
          <VisioKindPicker value={style.type} settings={style} library={library} disabled={disabled} onChange={type=>patch({type})}/>
        </div>
        <label className="svg-style-field">图稿详略
          <FigureDetail value={style} disabled={disabled} onChange={onChange} />
        </label>
        <label className="svg-style-field">风格
          <select aria-label="Visio 风格" value={style.look} onChange={e => patch({ look: e.target.value as VisioSettings['look'] })}>
            <option value="flat">简约圆角</option>
            <option value="technical">工程直角</option>
            <option value="outline">白底线框</option>
            <option value="solid">深浅色块</option>
          </select>
        </label>
        <label className="svg-style-field">配色
          <select aria-label="Visio 配色" disabled={style.noFill} value={style.theme} onChange={e => patch({ theme: e.target.value as VisioSettings['theme'], color: undefined })}>
            <PaletteOptions />
          </select>
        </label>
        <div className="svg-style-field">
          <span>自定义主色</span>
          <div className="svg-color">
            <input type="color" value={color} aria-label="Visio 自定义主色" title={color.toUpperCase()}
              disabled={style.noFill || style.theme === 'mono'} onChange={e => patch({ color: e.target.value })}/>
            <button className="secondary-action" type="button" disabled={style.noFill || !style.color}
              onClick={() => patch({ color: undefined })}>还原</button>
          </div>
        </div>
        <label className="svg-style-field">字体
          <select aria-label="Visio 字体" value={style.font} onChange={e => patch({ font: e.target.value as VisioSettings['font'] })}>
            <option value="yahei">微软雅黑</option><option value="song">宋体</option>
            <option value="hei">黑体</option><option value="deng">等线</option>
          </select>
        </label>
        <label className="svg-style-field">节点字号
          <select aria-label="Visio 字号" value={style.size} onChange={e => patch({ size: Number(e.target.value) })}>
            {[9,10,11,12].map(n => <option value={n} key={n}>{n} 磅</option>)}
          </select>
        </label>
        <VisioOptions value={style} disabled={disabled} onChange={onChange} showTitleControl />
        {recommendation && <small className="svg-style-note">{recommendation}</small>}
      </div>
    </div>
  </fieldset>;
}
