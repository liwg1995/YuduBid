import { ResetIcon } from '@radix-ui/react-icons';
import { useState } from 'react';
import type { FactoryHistoryEntry, FactoryStage } from '../../shared/types/factory';
import { FactoryConditionHistory, FactoryConditionSummary } from './FactoryConditionDetails';
import { parallelGroupEnd, parallelGroupStart } from './factoryParallelStages';
import FactoryStageCanvas from './FactoryStageCanvas';
import { factoryRunSteps, type FactoryFlowRun } from './factoryRunFlow';

interface ReturnPath {
  key: string;
  from: FactoryStage;
  to: FactoryStage;
  fromIndex: number;
  toIndex: number;
  entry?: FactoryHistoryEntry;
}

function returnPaths(stages: FactoryStage[], run?: FactoryFlowRun): ReturnPath[] {
  const positions = new Map(stages.map((stage, index) => [stage.id, index]));

  function buildPath(fromId: string, toId: string, key: string, entry?: FactoryHistoryEntry) {
    const fromIndex = positions.get(fromId);
    const toIndex = positions.get(toId);
    if (fromIndex === undefined || toIndex === undefined || toIndex >= fromIndex) return [];
    return [{ key, from: stages[fromIndex], to: stages[toIndex], fromIndex, toIndex, entry }];
  }

  if (run) {
    return [...run.history].reverse().flatMap((entry) => entry.decision === 'return' && entry.target
      ? buildPath(entry.stage, entry.target, entry.id, entry)
      : []);
  }
  return stages.flatMap((stage) => (stage.returnTargets || []).flatMap((id) =>
    buildPath(stage.id, id, stage.id + ':' + id)));
}

function stepType(stage: FactoryStage) {
  if (stage.review) return '人工确认';
  if (stage.condition) return '条件步骤';
  return stage.optional ? '可选步骤' : '模型处理';
}

export default function FactoryFlowPreview({ stages, run, onOpenOutput }: {
  stages: FactoryStage[];
  run?: FactoryFlowRun;
  onOpenOutput?: (id: string) => void;
}) {
  const paths = returnPaths(stages, run);
  const results = run ? factoryRunSteps(stages, run) : undefined;
  const [selection, setSelection] = useState<string | null>(null);
  const [pathSelection, setPathSelection] = useState<string | null>();
  const path = pathSelection === undefined ? paths[0] : paths.find((item) => item.key === pathSelection);
  const currentIndex = results?.findIndex((step) => step.state === 'current') ?? -1;
  const defaultIndex = currentIndex === -1 ? Math.min(run?.cursor ?? 0, stages.length - 1) : currentIndex;
  const manualIndex = stages.findIndex((step) => step.id === selection);
  const selectedIndex = manualIndex === -1 ? defaultIndex : manualIndex;
  const active = stages[selectedIndex];
  const groupStart = parallelGroupStart(stages, selectedIndex);
  const groupEnd = parallelGroupEnd(stages, selectedIndex);
  const isParallel = groupEnd > groupStart + 1;
  const peers = isParallel ? stages.slice(groupStart, groupEnd).filter((stage) => stage.id !== active?.id) : [];
  const previous = groupStart > 0 ? stages.slice(parallelGroupStart(stages, groupStart - 1), groupStart) : [];
  const next = stages.slice(groupEnd, parallelGroupEnd(stages, groupEnd));
  const labelsOf = (steps: FactoryStage[]) => steps.map((stage) => stage.label).join('、');
  const result = results?.[selectedIndex];
  const outputId = result?.outputId;

  function togglePath(item: ReturnPath) {
    if (path?.key === item.key && (!run || selectedIndex === item.fromIndex)) {
      setPathSelection(null);
      return;
    }
    setPathSelection(item.key);
    setSelection(item.from.id);
  }

  if (!active) return null;

  return (
    <section className="factory-flow-preview" aria-label={run ? '运行流程图' : '流程预览'}>
      <div className="factory-preview-header factory-flow-heading">
        {!run && <h3>流程预览</h3>}
        <ul className="factory-flow-legend" aria-label="流程图例">
          <li><i aria-hidden="true" />顺序执行</li>
          {stages.some((stage) => stage.parallelWith) && <li className="factory-flow-legend-parallel"><i aria-hidden="true" />并行执行</li>}
          {paths.length > 0 && <li className="factory-flow-legend-return"><i aria-hidden="true" />退回重做</li>}
        </ul>
        {run && manualIndex !== -1 && run.cursor < stages.length && (
          <button type="button" onClick={() => setSelection(null)}>跟随当前步骤</button>
        )}
      </div>
      <div className="factory-flow-layout">
        <FactoryStageCanvas stages={stages} selectedId={active.id} onSelect={setSelection} run={run} returnPath={path} />

        <div className="factory-flow-inspector">
          <section aria-label="选中步骤">
            <div className="factory-preview-header">
              <h3>{active.label}</h3><small>{stepType(active)}{result && ' · ' + result.label}</small>
            </div>
            <p className="factory-prewrap">{active.review
              ? (active.criteria || '等待人工确认后继续。')
              : active.instruction}</p>
            {result?.entry?.conditionCheck && onOpenOutput
              ? <FactoryConditionHistory check={result.entry.conditionCheck} onOpenOutput={onOpenOutput} />
              : active.condition && <FactoryConditionSummary condition={active.condition} stages={stages} />}
            {result?.skipReason && !result.entry?.conditionCheck &&
              <p className="factory-step-condition">跳过原因 · {result.skipReason}</p>}
            {outputId && onOpenOutput && (
              <div><button type="button" onClick={() => onOpenOutput(outputId)}>
                {active.review ? '查看确认版本' : '查看本轮产物'}
              </button></div>
            )}
            <dl className="factory-flow-context">
              <dt>{previous.length > 1 ? '等待分支' : '前一步'}</dt><dd>{labelsOf(previous) || '任务及参考资料'}</dd>
              {isParallel && <><dt>同组分支</dt><dd>{labelsOf(peers)}</dd></>}
              <dt>{isParallel ? '全部处理后' : active.review ? '通过后' : '下一步'}</dt><dd>{labelsOf(next) || '流程完成'}</dd>
            </dl>
          </section>

          {paths.length > 0 && (
            <section aria-label={run ? '退回记录' : '返工路径'}>
              <h3>{run ? '退回记录' : '返工路径'}</h3>
              <ul className="factory-flow-paths">
                {paths.map((item) => (
                  <li key={item.key}>
                    <button type="button" aria-pressed={path?.key === item.key} onClick={() => togglePath(item)}>
                      <ResetIcon aria-hidden="true" />
                      <span>
                        <strong>{item.from.label}</strong>
                        <small>退回至 {item.to.label}</small>
                        {item.entry && <time dateTime={item.entry.at}>{new Date(item.entry.at).toLocaleString('zh-CN', { hour12: false })}</time>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {path?.entry
                ? path.entry.note && <p className="factory-flow-rework-note factory-prewrap">{path.entry.note}</p>
                : path && <p className="factory-flow-rework-note">从「{path.to.label}」继续，后续步骤重新执行。</p>}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
