import ExpansionNumberInput from './ExpansionNumberInput';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import { useId, useState, type ReactNode } from 'react';
import { AppSwitch } from '../../../shared/ui';
import type { ContentGenerationOptions } from '../types';
import FigureStyleFields from './FigureStyleFields';
import FigureOptions from './FigureOptions';
import { vectorDefaults } from '../../../shared/utils/figureDocument.mjs';
import { FigureDetail, VisioOptions, VisioKindPicker } from './VisioSettingsFields';
import './figureTools.css';

type Layout = 'modern' | 'classic' | 'dialog' | 'expansion';

function Field({
  layout,
  title,
  hint,
  children,
}: {
  layout: Layout;
  title: ReactNode;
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

const vectorModes = [['svg', '仅 SVG'], ['visio', '仅 Visio'], ['mixed', '混合使用']] as const;
const policies = [
  ['auto', '智能混合', '工程图用 Visio，要点和简单流程用 SVG。'],
  ['svg', 'SVG 优先', '优先用 SVG，专业工程图用 Visio。'],
  ['visio', 'Visio 优先', '优先用 Visio，要点和统计图用 SVG。'],
  ['chapter', '按章节指定', '指定小节用 Visio，其余小节用 SVG。'],
] as const;
type VectorMode = typeof vectorModes[number][0];
type Priority = typeof policies[number][0];

export default function FigureSettings({
  value, change, chapters = [], disabled = false, layout, imageModelAvailable, technicalDiagramAvailable, maxImages,
}: {
  value: ContentGenerationOptions;
  change: (patch: Partial<ContentGenerationOptions>) => void;
  disabled?: boolean;
  layout: Layout;
  imageModelAvailable: boolean;
  technicalDiagramAvailable: boolean;
  chapters?: Array<{id:string;title:string}>;
  maxImages?: number;
}) {
  const [query,setQuery] = useState('');
  const limitWarningId = useId();
  const sectionLimit = value.maxFiguresPerSection ?? 4;
  const expansion = layout === 'expansion';
  const quantity = value.imageQuantity ?? 100;
  const locked = disabled || quantity === 0;
  const everySection = quantity > 0 && !!value.illustrateEverySection;
  const group = expansion ? 'bid-figure-section modern-expand-setting-group' : 'bid-figure-section';

  // 沿用项目已有的开关与分配字段，旧版 only 还会排除非矢量策略。
  const visio = !!value.useVisioImages;
  const legacyOnly = visio && value.visio?.priority === 'only';
  const svg = !!value.useSvgImages && !legacyOnly;
  const enabled = svg || visio;
  const mode: VectorMode = visio ? (svg ? 'mixed' : 'visio') : 'svg';
  const priority = value.visio?.priority ?? 'auto';
  const [lastMode, setLastMode] = useState<VectorMode>('svg');
  function selectMode(next: VectorMode) {
    change({
      ...(next !== 'visio' ? { visioMode: 'auto' as const } : {}),
      ...(next !== 'svg' ? { svgMode: 'auto' as const } : {}),
      useSvgImages: next !== 'visio', useVisioImages: next !== 'svg',
      ...(priority === 'only' || (priority === 'chapter' && next !== 'mixed')
        ? { visio: { ...value.visio, priority: 'auto' } } : {}),
    });
  }
  function toggleVector(checked: boolean) {
    if (checked) selectMode(lastMode);
    else {
      setLastMode(mode);
      change({ useSvgImages: false, useVisioImages: false });
    }
  }
  const vector = vectorDefaults(value);
  function updateStyle(patch: Partial<ContentGenerationOptions>) {
    const { figureTheme, figureStyle, visio } = vectorDefaults({ ...vector, ...patch });
    change({ vectorAppearance: { figureTheme, figureStyle }, visio, svgMode: expansion && mode === 'svg' ? value.svgMode : 'auto' });
  }
  function updateDiagramStyle(patch: Partial<ContentGenerationOptions>) {
    // 旧项目共用主色。首次改动时保留矢量图原有风格，避免两组配置互相覆盖。
    change({ ...patch, vectorAppearance: value.vectorAppearance ?? {
      figureTheme: vector.figureTheme, figureStyle: vector.figureStyle,
    } });
  }

  const diagramStyle = <details className="svg-style-fold diagram-style-fold">
    <summary>{value.useMermaidImages && value.useHtmlImages ? 'Mermaid 和 HTML 风格' : value.useMermaidImages ? 'Mermaid 风格' : 'HTML 风格'}</summary>
    <fieldset disabled={locked}>
      <FigureStyleFields svg={false} mixed style={value.figureStyle} theme={value.figureTheme || 'software'}
        onTheme={figureTheme => updateDiagramStyle({figureTheme, figureStyle: {...value.figureStyle,color:undefined}})}
        onChange={figureStyle => updateDiagramStyle({figureStyle})}/>
    </fieldset>
  </details>;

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
      <div className="bid-figure-strategy">
          <Field layout={layout}
            title={<>矢量配图<span className="vector-format-note">支持 SVG、Visio 生图</span></>}
            hint={expansion ? "根据每节正文自动选图型，可在「配图管理」中单独调整。" : "根据每节正文自动选图型，可在「配图与版本」中单独调整。"}>
            <AppSwitch aria-label="启用矢量配图" checked={enabled} disabled={locked} onCheckedChange={toggleVector} />
          </Field>
          {enabled && <div className="bid-figure-children vector-settings">
            <div className="vector-modes" role="group" aria-label="矢量配图方式">
              {vectorModes.map(([key, label]) => (
                <button type="button" key={key} disabled={locked} aria-pressed={mode === key}
                  value={key} onClick={() => selectMode(key)}>{label}</button>
              ))}
            </div>
            {expansion && mode === 'svg' && (
              <Field layout={layout} title="图型" hint="按正文匹配，或统一指定图型。">
                <FigureOptions label="图型" value={value.svgMode || 'auto'} disabled={locked}
                  onChange={svgMode => change({ svgMode })} />
              </Field>
            )}
            {expansion && mode === 'visio' && (
              <Field layout={layout} title="图型" hint="可在扩写确认时逐节调整。">
                <VisioKindPicker value={value.visioMode} settings={vector.visio} disabled={locked}
                  onChange={visioMode => change({ visioMode })} />
              </Field>
            )}
            {legacyOnly && <small>此项目沿用旧版“仅用 Visio”，其他配图方式已暂停。重新选择模式可解除限制。</small>}
            {mode === 'mixed' && <div className="vector-policy">
              <label>分配策略
                <select aria-label="矢量配图分配策略" disabled={locked} value={priority}
                  onChange={event => change({ visio: { ...value.visio, priority: event.target.value as Priority } })}>
                  {policies.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <small>{policies.find(([key]) => key === priority)?.[2]}{priority !== 'chapter' && 'Visio 失败时改用 SVG。'}</small>
            </div>}
            {visio && priority === 'chapter' && <fieldset disabled={locked} className="vs-chapters">
              <legend>选择 Visio 章节（已选 {chapters.filter(c=>value.visioChapters?.[c.id]===c.title).length}）</legend>
              <small>在全篇配图比例内优先安排已选小节。已有图和概述不重复生成。</small>
              {chapters.length ? <>
                <input type="search" placeholder="搜索章节名称或编号" value={query} onChange={e=>setQuery(e.target.value)}/>
                <div>{chapters.filter(c=>(c.id+' '+c.title).includes(query.trim())).map(c=>
                  <label key={c.id}><input type="checkbox" checked={value.visioChapters?.[c.id]===c.title} onChange={e=>{
                    const visioChapters = {...value.visioChapters};
                    if (e.target.checked) visioChapters[c.id]=c.title;
                    else delete visioChapters[c.id];
                    change({visioChapters});
                  }}/>{c.id} {c.title}</label>)}</div>
              </> : <small>生成目录后可在正文生成配置中勾选小节。</small>}
            </fieldset>}
            <label className="vector-detail">配图详略
              <FigureDetail value={vector.visio} disabled={locked} onChange={next => change({visio: next})}/>
            </label>
            <details className="svg-style-fold vector-style-fold">
              <summary>矢量图风格<small>仅对新图生效</small></summary>
              <fieldset disabled={locked}>
                <FigureStyleFields svg={svg} vectorMode={mode}
                  style={vector.figureStyle} theme={vector.figureTheme}
                  onTheme={figureTheme => updateStyle({figureTheme, figureStyle: { ...vector.figureStyle, color: undefined }})}
                  onChange={figureStyle => updateStyle({figureStyle})}/>
                {visio && <div className="svg-style-fields">
                  <strong className="vector-style-title">Visio 节点</strong>
                  <VisioOptions value={vector.visio} disabled={locked} onChange={next => updateStyle({visio:next})}/>
                </div>}
              </fieldset>
            </details>
          </div>}
        </div>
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
      {strategy('useMermaidImages', expansion ? 'Mermaid 图' : '启用 Mermaid 图', '适合简单流程、层级和关系图。',
        !value.useHtmlImages && diagramStyle)}
      {strategy('useHtmlImages', expansion ? 'HTML 配图' : '启用 HTML 生图', '根据小节内容匹配甘特图、WBS、拓扑等图型。',
        <>{limit('maxHtmlImages', 'HTML 配图上限')}{diagramStyle}</>
      )}
      {strategy('useTechnicalDiagrams', expansion ? '技术图谱' : '启用技术图谱',
        technicalDiagramAvailable ? '用于架构、拓扑、数据流和复杂流程。' : '请先在技能管理启用 technical-diagram。',
        null, technicalDiagramAvailable
      )}
    </section>
    <section className={group} aria-label="全局设置">
      <h4>全局设置</h4>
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
