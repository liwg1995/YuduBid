import ExpansionNumberInput from './ExpansionNumberInput';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import { useId, type ReactNode } from 'react';
import { AppSwitch } from '../../../shared/ui';
import type { ContentGenerationOptions } from '../types';
import FigureStyleFields, { PaletteOptions } from './FigureStyleFields';
import FigureOptions from './FigureOptions';
import './figureTools.css';

type Layout = 'modern' | 'classic' | 'dialog' | 'expansion';

function Field({
  layout,
  title,
  hint,
  children,
}: {
  layout: Layout;
  title: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  const text = (
    <>
      <strong>{title}</strong>
      <small>{hint}</small>
    </>
  );
  if (layout === 'modern') {
    return (
      <div className="modern-generation-field bid-figure-field">
        <div>{text}</div>
        {children}
      </div>
    );
  }
  const row =
    layout === 'classic' ? 'generation-settings-row' : layout === 'dialog' ? 'content-generation-config-row' : '';
  return (
    <label className={`${row} bid-figure-field`}>
      <span>{text}</span>
      {children}
    </label>
  );
}

type Strategy = 'useSvgImages' | 'useAiImages' | 'useMermaidImages' | 'useHtmlImages' | 'useTechnicalDiagrams';

export default function FigureSettings({
  value, change, disabled = false, layout, imageModelAvailable, technicalDiagramAvailable, maxImages,
}: {
  value: ContentGenerationOptions;
  change: (patch: Partial<ContentGenerationOptions>) => void;
  disabled?: boolean;
  layout: Layout;
  imageModelAvailable: boolean;
  technicalDiagramAvailable: boolean;
  maxImages?: number;
}) {
  const limitWarningId = useId();
  const sectionLimit = value.maxFiguresPerSection ?? 4;
  const expansion = layout === 'expansion';
  const quantity = value.imageQuantity ?? 100;
  const locked = disabled || quantity === 0;
  const everySection = quantity > 0 && !!value.illustrateEverySection;
  const group = expansion ? 'bid-figure-section modern-expand-setting-group' : 'bid-figure-section';

  function strategy(key: Strategy, title: string, hint: string, children?: ReactNode, available = true) {
    const checked = available && !!value[key];
    return (
      <div className="bid-figure-strategy" key={key}>
        <Field layout={layout} title={title} hint={hint}>
          <AppSwitch aria-label={title} disabled={locked || !available} checked={checked}
            onCheckedChange={enabled => change({ [key]: enabled })} />
        </Field>
        {checked && children && <div className="bid-figure-children">{children}</div>}
      </div>
    );
  }

  function limit(key: 'maxAiImages' | 'maxHtmlImages', title: string) {
    if (expansion && maxImages === undefined) {
      return <Field layout={layout} title={title} hint="设为 0 时不生成此类图片。实际张数还受小节数量、配图比例和每节上限影响。">
        <ExpansionNumberInput label={title} min={0} value={value[key] ?? 1} disabled={locked}
          onChange={count => change({ [key]: count })} />
      </Field>;
    }
    const max = expansion ? Math.min(30, maxImages ?? 30) : key === 'maxHtmlImages' ? 30 : maxImages;
    return (
      <Field layout={layout} title={title} hint="本次最多生成的张数，设为 0 时不生成此类图片。">
        <BufferedNumberInput aria-label={title} type="number" min="0" step="1" max={max}
          value={value[key] ?? 0} disabled={locked}
          onChange={event => change({ [key]: Math.max(0, Math.min(max ?? Infinity, Math.round(Number(event.target.value) || 0))) })} />
      </Field>
    );
  }

  return <>
    <section className={group} aria-label="配图策略">
      <h4>配图策略</h4>
      {strategy('useSvgImages', '启用本地 SVG 绘图', '使用文本模型提取要点，在本地绘图，无需图片模型。',
        <>
          <Field layout={layout} title="图型" hint="按标题和正文匹配，或为新图统一指定图型。">
            <FigureOptions label="图型" value={value.svgMode || 'auto'} disabled={locked}
              onChange={svgMode => change({ svgMode })} />
          </Field>
        </>
      )}
      {strategy('useAiImages', expansion ? 'AI 生图' : '启用 AI 生图',
        imageModelAvailable ? '使用已配置的图片模型生成插图，可能产生费用。' : '请先在设置中配置可用的图片模型。',
        <>
          {limit('maxAiImages', expansion ? 'AI 图最大数量' : 'AI 配图上限')}
          {!expansion && <Field layout={layout} title="AI 配图风格" hint="自动模式由生成流程选择。">
            <select aria-label="AI 配图风格" value={value.aiImageStyle || 'auto'} disabled={locked}
              onChange={event => change({ aiImageStyle: event.target.value as ContentGenerationOptions['aiImageStyle'] })}>
                  <option value="auto">自动选择</option>
                  <option value="engineering_diagram">工程示意图</option>
                  <option value="realistic_photo">写实摄影</option>
                  <option value="product_shot">设备特写</option>
                  <option value="architectural_render">建筑场地效果图</option>
                  <option value="3d_render">三维模型</option>
                  <option value="isometric_illustration">轴测插画</option>
                  <option value="cutaway_illustration">剖视插画</option>
                  <option value="exploded_view">爆炸分解图</option>
                  <option value="line_drawing">技术线稿</option>
                  <option value="flat_illustration">扁平插画</option>
            </select>
          </Field>}
        </>, imageModelAvailable
      )}
      {strategy('useMermaidImages', expansion ? 'Mermaid 图' : '启用 Mermaid 图', '适合简单流程、层级和关系图。')}
      {strategy('useHtmlImages', expansion ? 'HTML 配图' : '启用 HTML 生图', '根据小节内容匹配甘特图、WBS、拓扑等图型。',
        limit('maxHtmlImages', 'HTML 配图上限')
      )}
      {strategy('useTechnicalDiagrams', expansion ? '技术图谱' : '启用技术图谱',
        technicalDiagramAvailable ? '用于架构、拓扑、数据流和复杂流程。' : '请先在技能管理启用 technical-diagram。',
        null, technicalDiagramAvailable
      )}
    </section>
    <section className={group} aria-label="全局设置">
      <h4>全局设置</h4>
      {(value.useSvgImages || value.useMermaidImages || value.useHtmlImages) && (
        <>
          <Field layout={layout} title="行业预设" hint="同步新 SVG、Mermaid 和 HTML 配图的主色与字体。">
            <select
              aria-label="行业预设"
              disabled={locked}
              value={value.figureTheme || 'software'}
              onChange={(e) =>
                change({
                  figureTheme: e.target.value as ContentGenerationOptions['figureTheme'],
                  figureStyle:{...value.figureStyle,color:undefined},
                })
              }
            >
              <PaletteOptions/>
            </select>
          </Field>
          <details className="svg-style-fold">
            <summary>字体、版式与图题</summary>
            <fieldset disabled={locked}>
              <FigureStyleFields svg={!!value.useSvgImages} mixed={!!(value.useMermaidImages || value.useHtmlImages)} style={value.figureStyle} theme={value.figureTheme} onChange={figureStyle=>change({figureStyle})}/>
              <small>已生成的图可在“批量配图”中选择“本地换样式”。</small>
            </fieldset>
          </details>
        </>
      )}
      <Field layout={layout} title="配图比例" hint={everySection ? '已按每节配图。关闭“每小节至少配一张图”后可调整比例。' : quantity === 0 ? '已暂停新增配图，调高比例可恢复原有选项。' : '设为 0% 时，所有小节都不再新增配图。'}>
        <div className="bid-figure-range">
          <span>{everySection ? 100 : quantity}%</span>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={everySection ? 100 : quantity}
            disabled={disabled || everySection}
            aria-label="配图比例"
            aria-valuetext={`${everySection ? 100 : quantity}%`}
            onChange={(e) => change({ imageQuantity: Number(e.target.value), illustrateEverySection: false })}
          />
        </div>
      </Field>
      <Field layout={layout} title="文末附插图清单" hint="使用优化排版或已启用图题的模板导出时生效。">
        <AppSwitch
          aria-label="文末附插图清单"
          disabled={disabled}
          checked={!!value.figureIndex}
          onCheckedChange={(figureIndex) => change({ figureIndex })}
        />
      </Field>
      <Field layout={layout} title="每小节至少配一张图" hint="所有已启用的方式共同覆盖每节，仍受数量上限、内容匹配和生成结果限制。">
        <AppSwitch aria-label="每小节至少配一张图" checked={everySection} disabled={locked}
          onCheckedChange={illustrateEverySection => change({ illustrateEverySection })} />
      </Field>
      {expansion && <Field layout={layout} title="每节配图上限" hint={<>
        已有配图计入上限，优先保留已有图片。
        {sectionLimit > 4 && <span id={limitWarningId} className="bid-figure-limit-warning" role="status">
          单节配图过多可能影响正文质量，并增加 Token 消耗。建议每节最多 4 张。
        </span>}
      </>}>
        <ExpansionNumberInput label="每节配图上限" min={1} describedBy={sectionLimit > 4 ? limitWarningId : undefined}
          disabled={locked} value={sectionLimit} onChange={maxFiguresPerSection => change({maxFiguresPerSection})} />
      </Field>}
    </section>
  </>;
}
