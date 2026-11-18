import type { FactoryStage } from '../../shared/types/factory';

export function parallelGroupStart(stages: FactoryStage[], index: number) {
  while (index > 0 && stages[index]?.parallelWith === stages[index - 1].id) index -= 1;
  return index;
}

export function parallelGroupEnd(stages: FactoryStage[], index: number) {
  if (index < 0 || index >= stages.length) return stages.length;
  let end = index + 1;
  while (stages[end]?.parallelWith === stages[end - 1].id) end += 1;
  return end;
}
