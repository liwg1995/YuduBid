import { memo, useEffect, useId, useRef } from 'react';
import type { FactorySopDraft, FactorySopNode } from '../../shared/types/factoryRequirements';
import { factorySopSequence, factorySopStageName as nodeName } from './factorySopOrder';

export function nodeTypeLabel(node: FactorySopNode) {
  if (node.type === 'approval') return '个人复核';
  if (node.type === 'script') return '脚本节点';
  if (node.type === 'sop') return '子流程';
  if (node.type === 'preview') return node.preview?.kind === 'development' ? '开发服务' : '静态预览';
  return '处理节点';
}

function connector(from: FactorySopNode, to: FactorySopNode) {
  const { x, y } = from.position;
  const { x: right, y: top } = to.position;
  if (right > x + 200 && right - x < 440 && Math.abs(y - top) < 84) {
    const mid = (x + 200 + right) / 2;
    return 'M' + (x + 200) + ' ' + (y + 38) + ' H' + mid + ' V' + (top + 38) + ' H' + right;
  }
  const sameRow = Math.abs(y - top) < 100;
  const start = y + (sameRow || top > y ? 76 : 0);
  const end = top + (sameRow || top < y ? 76 : 0);
  const mid = sameRow ? Math.max(y, top) + 100 : (start + end) / 2;
  return 'M' + (x + 100) + ' ' + start + ' V' + mid + ' H' + (right + 100) + ' V' + end;
}

type CanvasProps = {
  workflow: FactorySopDraft['workflow'];
  selected: string;
  busy: boolean;
  select: (id: string) => void;
  move: (id: string, position: FactorySopNode['position']) => void;
};

function EditorCanvas({ workflow, selected, busy, select, move }: CanvasProps) {
  const arrow = useId().replace(/:/g, '');
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; origin: FactorySopNode['position'] } | null>(null);
  const nodes = factorySopSequence({ workflow, roles: [] });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const siblings = (item: FactorySopNode) => item.parallelGroup
    ? nodes.filter(node => node.parallelGroup === item.parallelGroup) : [item];
  const width = Math.max(0, ...nodes.map(node => node.position.x + 240));
  const height = Math.max(0, ...nodes.map(node => node.position.y + 116));

  // Keep the selection visible after keyboard navigation or insertion. Do not pan during a drag.
  useEffect(() => {
    const pane = viewport.current;
    const button = pane?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!pane || !button || drag.current) return;
    const box = button.getBoundingClientRect(), view = pane.getBoundingClientRect();
    if (box.left < view.left || box.right > view.right) pane.scrollLeft += box.left - view.left - (pane.clientWidth - box.width) / 2;
    if (box.top < view.top || box.bottom > view.bottom) pane.scrollTop += box.top - view.top - (pane.clientHeight - box.height) / 2;
  }, [selected]);

  return <div className="factory-sop-viewport" aria-label="标准流程画布" ref={viewport}>
    <div className="factory-sop-canvas" style={{ width, height }}>
      <svg width={width} height={height} aria-hidden="true">
        <defs>
          <marker id={arrow} markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto">
            <path d="M0 0 L7 3.5 L0 7 Z" fill="currentColor" />
          </marker>
        </defs>
        {workflow.edges.map(edge => {
          const from = byId.get(edge.source), to = byId.get(edge.target);
          if (!from || !to || (from.parallelGroup && from.parallelGroup === to.parallelGroup)) return null;
          return siblings(from).flatMap(source => siblings(to).map(target => (
            <path key={source.id + '-' + target.id} d={connector(source, target)}
              data-active={source.id === selected || target.id === selected} markerEnd={'url(#' + arrow + ')'} />
          )));
        })}
        {nodes.map(node => {
          const target = node.rejectTo && byId.get(node.rejectTo);
          if (!target) return null;
          const { x, y } = node.position, end = target.position;
          // Route returns through the gutter so they never run through adjacent cards.
          const gutter = end.y - 18;
          const route = y === end.y ? '' : ' H14 V' + gutter;
          return <path className="is-return" key={node.id} data-active={node.id === selected}
            d={'M' + (x + 64) + ' ' + y + ' V' + (y - 18) + route + ' H' + (end.x + 64) + ' V' + end.y}
            markerEnd={'url(#' + arrow + ')'} />;
        })}
      </svg>
      {nodes.map((node, index) => {
        const output = node.artifactOutputs?.[0]?.path;
        const target = node.rejectTo && byId.get(node.rejectTo);
        const caption = (node.parallelGroup ? '并行 · ' : '') + (output || (target ? '退回至 ' + nodeName(target) : '通过后继续'));
        return <button key={node.id} className="factory-sop-node" title={nodeName(node) + ' · ' + caption}
          aria-label={'编辑节点 ' + nodeName(node)} aria-pressed={selected === node.id} disabled={busy} data-human={node.type === 'approval'}
          style={{ left: node.position.x, top: node.position.y }} onClick={() => select(node.id)}
          onPointerDown={event => {
            if (busy || event.button !== 0 || !event.isPrimary) return;
            select(node.id);
            drag.current = { id: node.id, x: event.clientX, y: event.clientY, origin: node.position };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const initial = drag.current;
            if (busy || !event.isPrimary || initial?.id !== node.id) return;
            const dx = event.clientX - initial.x, dy = event.clientY - initial.y;
            if (Math.abs(dx) + Math.abs(dy) < 3) return;
            move(node.id, { x: Math.max(24, Math.min(5600, initial.origin.x + dx)), y: Math.max(24, Math.min(5600, initial.origin.y + dy)) });
          }}
          onLostPointerCapture={() => { drag.current = null; }}>
          <small>{String(index + 1).padStart(2, '0')} · {nodeTypeLabel(node)}</small>
          <strong>{nodeName(node)}</strong>
          <span>{caption}</span>
        </button>;
      })}
    </div>
  </div>;
}
export default memo(EditorCanvas);
