import { useId } from 'react';
import { figureThemeColors } from '../../../shared/utils/figureDocument.mjs';
import './figureStudio.css';
import type { FigureStyle, FigureTheme } from '../../../shared/types/figure';
export function PaletteOptions() {
  return (
    <>
      <option value="software">软件 · 蓝</option>
      <option value="engineering">工程 · 青</option>
      <option value="service">服务 · 紫</option>
      <option value="business">商务 · 藏蓝</option>
      <option value="official">政务 · 红</option>
      <option value="mono">黑白打印</option>
    </>
  );
}
const looks = [
  ['flat', '简约扁平', '纯色标题和圆角色块'],
  ['technical', '专业工程', '工程网格和直角描边'],
  ['depth', '科技立体', '渐变色块和立体投影'],
  ['academic', '学术规范', '白底细线和深色标题'],
] as const;

type Props = {
  style?: FigureStyle;
  embedded?: boolean;
  legacy?: boolean;
  svg?: boolean;
  vectorMode?: 'svg' | 'mixed' | 'visio';
  mixed?: boolean;
  onChange: (value: FigureStyle) => void;
  theme?: FigureTheme;
  onTheme?: (v: FigureTheme) => void;
};
export default function FigureStyleFields({ style = {}, onChange, theme, onTheme, embedded, legacy, svg = true, mixed, vectorMode }: Props) {
  const colorId = useId();
  const withVisio = vectorMode === 'visio' || vectorMode === 'mixed';
  const color = theme === 'mono' ? figureThemeColors.mono : style.color || figureThemeColors[theme || 'software'];
  const field = (label: string, key: keyof FigureStyle, choices: Record<string, string>) => (
    <label className="svg-style-field">
      {label}
      <select
        aria-label={label}
        disabled={key === 'numbering' && !mixed && style.caption === 'inside'}
        title={key === 'numbering' ? '用于 Word 导出的图外题注' : undefined}
        value={style[key] ?? Object.keys(choices)[0]}
        onChange={(e) => onChange({ ...style, [key]: key === 'size' ? Number(e.target.value) : e.target.value })}
      >
        {Object.entries(choices).map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="svg-style-fields">
      {(svg || withVisio) && <div role="group" className="svg-look-options" aria-label="风格">
        {looks.map(([value, label, description]) => (
          <button
            type="button"
            key={value}
            data-look={value}
            title={description}
            aria-pressed={(style.look || 'flat') === value}
            onClick={() => onChange({ ...style, look: value })}
          >
            <span aria-hidden="true" style={{ color }} />
            {label}
          </button>
        ))}
      </div>}
      {onTheme && (
        <label className="svg-style-field">
          配色
          <select aria-label="编辑配色" value={theme} onChange={(e) => onTheme(e.target.value as FigureTheme)}>
            <PaletteOptions />
          </select>
        </label>
      )}
      {field('字体', 'font', { yahei: '微软雅黑', song: '宋体', hei: '黑体', deng: '等线' })}
      {!legacy && field('目标字号', 'size', { 9: '9 磅', 10: '10 磅', 11: '11 磅', 12: '12 磅' })}
      {svg && !embedded &&
        field(withVisio ? 'SVG 比例' : '画布比例', 'aspect', { auto: '自动', wide: '16∶9', classic: '4∶3', portrait: '纵向 3∶4' })}
      {withVisio && <label className="svg-style-field">图内标题
        <select aria-label="图内标题" value={['inside','both'].includes(style.caption || '') ? 'show' : 'hide'}
          onChange={e=>onChange({ ...style, caption:e.target.value === 'show' ? 'both' : 'outside' })}>
          <option value="hide">隐藏</option><option value="show">显示</option>
        </select>
      </label>}
      {svg && !embedded && !withVisio &&
        field('图题位置', 'caption', {
          outside: '图外',
          inside: '图内',
          word: '仅 Word 题注',
          both: '图内和图外',
        })}
      {!embedded && (svg || mixed) && field('Word 编号', 'numbering', { continuous: '全文连续', chapter: '按章节' })}
      <div className="svg-style-field svg-custom-color">
        <label htmlFor={colorId}>自定义主色</label>
        <div className="svg-color">
          <input
            type="color"
            aria-label="自定义主色"
            id={colorId}
            title={color.toUpperCase()}
            value={color}
            disabled={theme === 'mono'}
            onChange={(e) => onChange({ ...style, color: e.target.value })}
          />
          <button
            type="button"
            className="secondary-action"
            disabled={!style.color || theme === 'mono'}
            onClick={() => onChange({ ...style, color: undefined })}
          >
            还原
          </button>
        </div>
      </div>
      <small className="svg-style-note">
        {withVisio ? '图内标题与 Word 题注分开设置，Visio 图宽适应正文。' : mixed
          ? (svg ? '风格、画布比例和图题位置仅用于 SVG。' : '保留原图内容和版式，Word 编号在导出时生成。')
          : embedded
          ? '保留原稿图片的尺寸和 Word 题注。'
          : style.caption === 'inside'
            ? '图题已放在图内，Word 不另行编号。'
            : style.caption === 'word'
              ? '图题和编号仅在导出 Word 时显示。'
              : '图外题注在正文中显示，编号在导出 Word 时生成。'}
        {theme === 'mono' && '黑白打印使用灰度配色。'}
      </small>
    </div>
  );
}
