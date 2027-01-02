import { useId, type ReactNode } from 'react';
import * as Switch from '@radix-ui/react-switch';
import { AppDialog } from '../../../shared/ui';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import type { FeasibilityContentGenerationOptions as Options } from '../types';

interface Props {
  open: boolean;
  pending: string;
  error: string;
  targetCount: number;
  total: number;
  startLabel: string;
  imageModelStatus: 'untested' | 'available' | 'unavailable';
  diagramAvailable: boolean;
  options: Options;
  onChange: (value: Options) => void;
  onClose: () => void;
  onSave: () => void;
  onStart: () => void;
}

function Option({ title, description, checked, disabled, onChange, children }: {
  title: string; description: string; checked: boolean; disabled?: boolean;
  onChange: (checked: boolean) => void; children?: ReactNode;
}) {
  const id = useId();
  return <div className="fr-option">
    <div>
      <label htmlFor={id}>{title}</label>
      <small id={id + '-help'}>{description}</small>
      {children}
    </div>
    <Switch.Root id={id} aria-describedby={id + '-help'} className="fr-switch"
      checked={checked} disabled={disabled} onCheckedChange={onChange}>
      <Switch.Thumb />
    </Switch.Root>
  </div>;
}

export default function ReportGenerationDialog({
  open, pending, error, targetCount, total, startLabel, imageModelStatus, diagramAvailable,
  options, onChange, onClose, onSave, onStart,
}: Props) {
  const set = (value: Partial<Options>) => onChange({ ...options, ...value });
  const available = imageModelStatus === 'available';
  return <AppDialog open={open} onOpenChange={value => { if (!value) onClose(); }}
    title="正文生成与配图" cardClassName="fr-config-dialog" preventClose={Boolean(pending)}
    description={targetCount ? `本次处理 ${targetCount} / ${total} 个小节，保留其他已写内容。自动绘图将根据小节内容选图。`
      : '全部小节已有正文。保存后，设置将在下次生成或重写时生效。'}
    actions={<>
      <button type="button" className="secondary-action" onClick={onClose} disabled={Boolean(pending)}>取消</button>
      <button type="button" className={targetCount ? 'secondary-action' : 'primary-action'} disabled={Boolean(pending)} onClick={onSave}>
        {pending === '保存生成配置' ? '正在保存…' : '保存配置'}
      </button>
      {targetCount > 0 && <button type="button" className="primary-action" disabled={Boolean(pending)} onClick={onStart}>
        {pending === '启动正文生成' ? '正在启动…' : startLabel}
      </button>}
    </>}>
    <fieldset className="fr-config-body" disabled={Boolean(pending)}>
      <legend className="sr-only">自动配图及审校</legend>
      {error && <div className="feasibility-operation-error" role="alert">{error}</div>}
      <h3>可编辑图稿</h3>
      <Option title="SVG 矢量图" checked={Boolean(options.useSvgImages)} onChange={useSvgImages => set({useSvgImages})}
        description="适合实施路线、组织结构和方案对比。可修改节点并导出 SVG 或 PNG。" />
      <Option title="Visio 图" checked={Boolean(options.useVisioImages)} onChange={useVisioImages => set({useVisioImages})}
        description="适合系统架构、业务流程与网络拓扑。可导出 .vsdx 文件。" />
      {(options.useSvgImages || options.useVisioImages) && <p className="fr-option-help">
        自动绘图使用文本模型，每种最多 6 张。同时开启时，每节择一绘制。
      </p>}
      <h3>其他配图</h3>
      <Option title="Mermaid 流程图" description="适合流程、层级和时间线。预览与导出在本地渲染。"
        checked={options.useMermaidImages} onChange={useMermaidImages => set({useMermaidImages})} />
      <Option title="技术图谱" description={diagramAvailable ? '适合模块关系和数据流。' : '请在「设置 → 技能管理」中启用技术图谱。'}
        checked={options.useTechnicalDiagrams} disabled={!diagramAvailable} onChange={useTechnicalDiagrams => set({useTechnicalDiagrams})} />
      <Option title="AI 生图" description={available ? '调用已配置的图片模型生成效果图，可能产生费用。'
        : imageModelStatus === 'untested' ? '请在设置中测试图片模型。' : '图片模型不可用，请在设置中检查连接。'}
        checked={options.useAiImages} disabled={!available}
        onChange={useAiImages => set({useAiImages, maxAiImages: options.maxAiImages || 1})}>
        {options.useAiImages && <label className="fr-image-limit">全篇最多
          <BufferedNumberInput type="number" min={1} max={total} aria-label="全文 AI 图片最大数量" value={options.maxAiImages}
            onChange={event => set({maxAiImages: Math.max(1, Math.min(total, Math.round(Number(event.target.value) || 1)))})} />张
        </label>}
      </Option>
      <h3>正文质量</h3>
      <Option title="生成后自动审校" checked={options.autoReview} onChange={autoReview => set({autoReview})}
        description="逐节润色并核对事实与数字。审校失败时保留原文。" />
    </fieldset>
  </AppDialog>;
}
