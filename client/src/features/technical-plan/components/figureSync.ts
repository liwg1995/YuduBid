import type { FigureBlock } from '../../../shared/utils/figureDocument.mjs';
import { flowTable } from '../../../shared/utils/figureDocument.mjs';
import type { RenderedFigure } from '../../../shared/types/figure';
import type { useAppDialog } from '../../../shared/ui';

type Confirm = ReturnType<typeof useAppDialog>['confirm'];

export function isLocalFigure(url: string) {
  return /^yibiao-asset:\/\/generated-images\/figure-[0-9a-f-]{36}\.png$/.test(url);
}

// 无法证明原表来自本版图稿时按人工表处理。只有用户确认后才允许覆盖。
export async function allowReplacement(
  confirm: Confirm,
  block: FigureBlock | undefined,
  next: RenderedFigure,
  originalTable?: string,
) {
  if (!block?.table) return true;
  const replacement = next.paired && next.flows ? flowTable(next.flows) : '';
  if (replacement && (originalTable === block.table || block.table === replacement)) return true;
  return confirm({
    cardClassName: 'svg-table-confirm',
    title: replacement ? '核对逐线说明表' : '确认移除原有逐线表？',
    description:
      '原表可能经过人工修改。\n' +
      block.table +
      (replacement ? '\n\n新表\n' + replacement : '\n所选图型没有配套的连线数据。'),
    confirmLabel: replacement ? '同步替换图表' : '移除表并换图',
    cancelLabel: '取消替换',
    danger: true,
  });
}
