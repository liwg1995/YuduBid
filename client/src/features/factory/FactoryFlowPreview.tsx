import { ArrowDownIcon, PersonIcon, ResetIcon } from '@radix-ui/react-icons';
import { useEffect, useRef, useState } from 'react';
import type { FactoryStage } from '../../shared/types/factory';
import { conditionDescription } from './factoryStageConditions';

interface ReturnPath {
  key: string;
  from: FactoryStage;
  to: FactoryStage;
  fromIndex: number;
  toIndex: number;
}

function returnPaths(stages: FactoryStage[]): ReturnPath[] {
  const positions = new Map(stages.map((stage, index) => [stage.id, index]));
  return stages.flatMap((from, fromIndex) => (from.returnTargets || []).flatMap((id) => {
    const toIndex = positions.get(id);
    if (toIndex === undefined || toIndex >= fromIndex) return [];
    return [{ key: from.id + ':' + id, from, to: stages[toIndex], fromIndex, toIndex }];
  }));
}

function stepType(stage: FactoryStage) {
  if (stage.review) return '人工确认';
  if (stage.condition) return '条件步骤';
  return stage.optional ? '可选步骤' : '模型处理';
}

function returnMarker(path: ReturnPath | undefined, index: number) {
  if (!path || index < path.toIndex || index > path.fromIndex) return undefined;
  if (index === path.fromIndex) return 'source';
  if (index === path.toIndex) return 'target';
  return 'between';
}

export default function FactoryFlowPreview({ stages }: { stages: FactoryStage[] }) {
  const paths = returnPaths(stages);
  const [selected, setSelected] = useState(stages[0]?.id);
  const [shownPath, setShownPath] = useState<string | null>(paths[0]?.key || null);
  const list = useRef<HTMLOListElement>(null);
  const path = paths.find((item) => item.key === shownPath);
  const selectedIndex = stages.findIndex((step) => step.id === selected);
  const active = stages[selectedIndex];

  useEffect(() => {
    const chart = list.current;
    if (!chart) return;
    const revealSelected = () => {
      const row = chart.querySelectorAll('li')[selectedIndex];
      if (!row) return;
      const bounds = chart.getBoundingClientRect();
      const target = row.getBoundingClientRect();
      if (target.top < bounds.top) chart.scrollTop += target.top - bounds.top;
      else if (target.bottom > bounds.bottom) chart.scrollTop += target.bottom - bounds.bottom;
    };
    revealSelected();
    const observer = new ResizeObserver(revealSelected);
    observer.observe(chart);
    return () => observer.disconnect();
  }, [selectedIndex]);

  function togglePath(item: ReturnPath) {
    const visible = shownPath === item.key;
    setShownPath(visible ? null : item.key);
    if (!visible) setSelected(item.from.id);
  }

  if (!active) return null;

  return (
    <section className="factory-flow-preview" aria-label="流程预览">
      <div className="factory-preview-header factory-flow-heading">
        <h3>流程预览</h3>
        <ul className="factory-flow-legend" aria-label="流程图例">
          <li><i aria-hidden="true" />顺序执行</li>
          <li><i aria-hidden="true" />退回重做</li>
        </ul>
      </div>
      <div className="factory-flow-layout">
        <ol ref={list} className="factory-flow-chart" aria-label="流程执行顺序" tabIndex={0}>
          {stages.map((stage, index) => {
            const marker = returnMarker(path, index);
            return (
              <li key={stage.id} data-return={marker}>
                <span className="factory-flow-index" aria-hidden="true">
                  <span>{index + 1}</span>
                  {index < stages.length - 1 && <ArrowDownIcon />}
                </span>
                <button type="button" className="factory-flow-node" aria-pressed={stage.id === selected}
                  data-review={stage.review || undefined} onClick={() => setSelected(stage.id)}>
                  <span>{stage.label}</span>
                  <small>{stage.review && <PersonIcon aria-hidden="true" />}{stepType(stage)}</small>
                </button>
                <span className="factory-flow-return-arc" aria-hidden="true" />
              </li>
            );
          })}
        </ol>

        <div className="factory-flow-inspector">
          <section aria-label="选中步骤">
            <div className="factory-preview-header">
              <h3>{active.label}</h3><small>{stepType(active)}</small>
            </div>
            <p className="factory-prewrap">{active.review
              ? (active.criteria || '等待人工确认后继续。')
              : active.instruction}</p>
            {active.condition && <p className="factory-step-condition">执行条件 · {conditionDescription(active.condition, stages)}</p>}
            <dl className="factory-flow-context">
              <dt>前一步</dt><dd>{stages[selectedIndex - 1]?.label || '任务及参考资料'}</dd>
              <dt>{active.review ? '通过后' : '下一步'}</dt><dd>{stages[selectedIndex + 1]?.label || '流程完成'}</dd>
            </dl>
          </section>

          {paths.length > 0 && (
            <section aria-label="返工路径">
              <h3>返工路径</h3>
              <ul className="factory-flow-paths">
                {paths.map((item) => (
                  <li key={item.key}>
                    <button type="button" aria-pressed={shownPath === item.key} onClick={() => togglePath(item)}>
                      <ResetIcon aria-hidden="true" />
                      <span><strong>{item.from.label}</strong><small>退回至 {item.to.label}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
              {path && <p className="factory-flow-rework-note">从「{path.to.label}」继续，后续步骤重新执行。</p>}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
