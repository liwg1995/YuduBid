import { PersonIcon, GearIcon, MinusIcon, PlusIcon, ResetIcon } from '@radix-ui/react-icons';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FactoryStage } from '../../shared/types/factory';
import { parallelGroupEnd, parallelGroupStart } from './factoryParallelStages';
import { moveFactoryStages } from './factoryStageOrder';
import { factoryRunSteps, type FactoryFlowRun } from './factoryRunFlow';

interface CanvasNode {
  stage: FactoryStage;
  x: number;
  y: number;
}

function layout(stages: FactoryStage[]) {
  const groups: FactoryStage[][] = [];
  for (let index = 0; index < stages.length;) {
    const end = parallelGroupEnd(stages, index);
    groups.push(stages.slice(index, end));
    index = end;
  }
  const width = Math.max(560, ...groups.map((group) => group.length * 248 + 80));
  const nodes = groups.flatMap((group, row) => group.map((stage, column) => ({
    stage, x: (width - group.length * 248 + 28) / 2 + column * 248, y: 40 + row * 132,
  })));
  const byId = new Map(nodes.map((node) => [node.stage.id, node]));
  const edges = groups.slice(1).flatMap((group, row) => groups[row].flatMap((before) =>
    group.map((after) => ({ from: byId.get(before.id)!, to: byId.get(after.id)! }))));
  return { nodes, edges, width, height: groups.length * 132 + 40 };
}

export default function FactoryStageCanvas({ stages, selectedId, onSelect, run, returnPath, onMove, onConnect, disabled = false, resetKey = 0, invalidStageIds = [] }: {
  stages: FactoryStage[];
  selectedId?: string;
  onSelect: (id: string) => void;
  run?: FactoryFlowRun;
  disabled?: boolean;
  resetKey?: number;
  invalidStageIds?: string[];
  onMove?: (index: number, boundary: number) => void;
  onConnect?: (sourceId: string, targetId: string, relation: 'after' | 'parallel') => void;
  returnPath?: { from: FactoryStage; to: FactoryStage };
}) {
  const graph = useMemo(() => layout(stages), [stages]);
  const results = run ? factoryRunSteps(stages, run) : undefined;
  const [connecting, setConnecting] = useState(false);
  const [connectionSource, setConnectionSource] = useState<string>();
  const [relation, setRelation] = useState<'after' | 'parallel'>('after');
  const [drop, setDrop] = useState<{ id: string; boundary: number; error?: string }>();
  const dragged = useRef<number | undefined>(undefined);
  const [scale, setScale] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const marker = useId().replaceAll(':', '');
  useEffect(() => {
    setConnecting(false);
    setConnectionSource(undefined);
    setDrop(undefined);
    dragged.current = undefined;
  }, [resetKey]);

  const source = graph.nodes.find((node) => node.stage.id === returnPath?.from.id);
  const target = graph.nodes.find((node) => node.stage.id === returnPath?.to.id);

  useEffect(() => {
    const view = viewport.current;
    const selected = graph.nodes.find((node) => node.stage.id === selectedId);
    if (!view || !selected) return;
    const reveal = () => {
      if (!view.clientWidth || !view.clientHeight) return;
      const left = selected.x * scale;
      const top = selected.y * scale;
      if (left < view.scrollLeft) view.scrollLeft = left - 16;
      if (left + 220 * scale > view.scrollLeft + view.clientWidth) view.scrollLeft = left + 220 * scale - view.clientWidth + 16;
      if (top < view.scrollTop) view.scrollTop = top - 16;
      if (top + 88 * scale > view.scrollTop + view.clientHeight) view.scrollTop = top + 88 * scale - view.clientHeight + 16;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(view);
    return () => observer.disconnect();
  }, [graph, selectedId, scale]);

  return (
    <section className="factory-stage-canvas" aria-label="节点流程画布" onKeyDown={(event) => {
      if (event.key === 'Escape') { setConnecting(false); setConnectionSource(undefined); setDrop(undefined); dragged.current = undefined; }
    }}>
      <div className="factory-canvas-tools">
        <span>流程画布</span>
        {onConnect && <div role="group" aria-label="连线编辑">
          <button type="button" disabled={disabled} aria-pressed={connecting} onClick={() => { setConnecting(!connecting); setConnectionSource(undefined); }}>连接节点</button>
          {connecting && <select aria-label="连接关系" disabled={disabled} value={relation} onChange={(event) => setRelation(event.target.value as 'after' | 'parallel')}>
            <option value="after">串行后续</option><option value="parallel">并行分支</option>
          </select>}
        </div>}
        <div role="group" aria-label="画布缩放">
          <button type="button" aria-label="缩小画布" disabled={scale <= .5} onClick={() => setScale((value) => Math.max(.5, value - .1))}><MinusIcon /></button>
          <span aria-live="polite">{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="放大画布" disabled={scale >= 1.5} onClick={() => setScale((value) => Math.min(1.5, value + .1))}><PlusIcon /></button>
          <button type="button" aria-label="重置缩放" onClick={() => setScale(1)}><ResetIcon /></button>
          <button type="button" onClick={() => setScale(Math.max(.5, Math.min(1, (viewport.current?.clientWidth || graph.width) / graph.width)))}>适应宽度</button>
        </div>
      </div>
      <div ref={viewport} className="factory-canvas-viewport" tabIndex={0} aria-label="流程节点，点击查看属性">
        <div style={{ width: graph.width * scale, height: graph.height * scale }}>
          <div className="factory-canvas-world" style={{ width: graph.width, height: graph.height, transform: 'scale(' + scale + ')' }}>
            <svg width={graph.width} height={graph.height} className="factory-canvas-edges" aria-hidden="true">
              <defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8" fill="none" stroke="currentColor" /></marker></defs>
              {graph.edges.map(({ from, to }) => {
                const mid = (from.y + 88 + to.y) / 2;
                return <path key={from.stage.id + ':' + to.stage.id} d={'M' + (from.x + 110) + ' ' + (from.y + 88) + ' V' + mid + ' H' + (to.x + 110) + ' V' + (to.y - 3)} markerEnd={'url(#' + marker + ')'} />;
              })}
              {source && target && <path className="factory-canvas-return" d={'M' + (source.x + 220) + ' ' + (source.y + 44) + ' H' + (graph.width - 20) + ' V' + (target.y + 44) + ' H' + (target.x + 224)} markerEnd={'url(#' + marker + ')'} />}
            </svg>
            {graph.nodes.map(({ stage, x, y }, index) => {
              const result = results?.[index];
              return (
                <button type="button" key={stage.id} className="factory-canvas-node"
                  data-review={stage.review || undefined} data-invalid={invalidStageIds.includes(stage.id) || undefined} data-state={result?.state}
                  disabled={disabled} draggable={Boolean(onMove && stage.optional && !connecting && !disabled)}
                  data-connect-source={connectionSource === stage.id || undefined}
                  data-drop={drop?.id === stage.id ? (drop.error ? 'invalid' : 'target') : undefined}
                  aria-pressed={selectedId === stage.id} onClick={() => {
                    if (!connecting || !onConnect) { onSelect(stage.id); return; }
                    if (!connectionSource) setConnectionSource(stage.id);
                    else { onConnect(connectionSource, stage.id, relation); setConnectionSource(undefined); }
                  }}
                  onDragStart={(event) => {
                    dragged.current = index;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', stage.label);
                  }}
                  onDragOver={(event) => {
                    if (!onMove || dragged.current === undefined || disabled) return;
                    event.preventDefault();
                    const bounds = event.currentTarget.getBoundingClientRect();
                    const boundary = event.clientY < bounds.top + bounds.height / 2
                      ? parallelGroupStart(stages, index) : parallelGroupEnd(stages, index);
                    const result = moveFactoryStages(stages, dragged.current, boundary);
                    const error = result && 'error' in result ? result.error : undefined;
                    event.dataTransfer.dropEffect = result && !error ? 'move' : 'none';
                    setDrop({ id: stage.id, boundary, error });
                  }}
                  onDrop={(event) => {
                    if (!onMove || dragged.current === undefined || disabled) return;
                    event.preventDefault();
                    const bounds = event.currentTarget.getBoundingClientRect();
                    const boundary = event.clientY < bounds.top + bounds.height / 2
                      ? parallelGroupStart(stages, index) : parallelGroupEnd(stages, index);
                    onMove(dragged.current, boundary);
                    dragged.current = undefined;
                    setDrop(undefined);
                  }}
                  onDragEnd={() => { dragged.current = undefined; setDrop(undefined); }}
                  style={{ left: x, top: y }}>
                  <span className="factory-canvas-node-icon">{stage.review ? <PersonIcon /> : <GearIcon />}</span>
                  <span><strong>{stage.label || '未命名步骤'}</strong>
                    <small>{result?.label || (stage.review ? '人工确认' : stage.condition ? '条件执行' : '模型处理')}</small></span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <p className="factory-field-hint" role="status">{drop?.error || (connecting
        ? (connectionSource ? '请选择目标节点，Esc 取消连线。' : '先选择起点，再选择要连接的可选步骤。')
        : onMove ? '拖动可选节点调整顺序，并行组整体移动；点击节点编辑属性。' : '点击节点查看属性。并行分支横向排列，全部处理后汇合。')}</p>
    </section>
  );
}
