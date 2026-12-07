import { memo, useId } from 'react';
import type { FactorySopDraft } from '../../shared/types/factoryRequirements';
import { factorySopSequence } from './factorySopOrder';
import { factoryDisplayName } from './factoryDisplayName';

/** Read-only standard-flow canvas, using the editor's node and connector styles. */
function FactorySopDiagram({ draft }: { draft: FactorySopDraft }) {
  const arrow = 'sop-preview-' + useId().replace(/:/g, '');
  const sequence = factorySopSequence(draft);
  const nodes = [...sequence, ...draft.workflow.nodes.filter(node => !sequence.some(item => item.id === node.id))]
    .map((node, index) => ({ ...node, position: { x: 40 + (index % 3) * 250, y: 32 + Math.floor(index / 3) * 140 } }));
  const width = 780, height = 48 + Math.ceil(nodes.length / 3) * 140;
  return <div className="factory-sop-viewport factory-sop-readonly" aria-label="流程阶段图" tabIndex={0}>
    <div className="factory-sop-canvas" style={{ width, height }}>
      <svg width={width} height={height} aria-hidden="true"><defs><marker id={arrow} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="currentColor" /></marker></defs>
        {draft.workflow.edges.map(edge => {
          const from = nodes.find(node => node.id === edge.source), to = nodes.find(node => node.id === edge.target);
          if (!from || !to) return null;
          const x = from.position.x + 200, y = from.position.y + 38, tx = to.position.x, ty = to.position.y + 38;
          return <path key={edge.id} d={ty === y ? `M${x} ${y} H${tx}` : `M${from.position.x + 100} ${from.position.y + 76} V${(from.position.y + 76 + to.position.y) / 2} H${to.position.x + 100} V${to.position.y}`} markerEnd={`url(#${arrow})`} />;
        })}
        {nodes.filter(node => node.rejectTo).map(node => {
          const to = nodes.find(item => item.id === node.rejectTo);
          return to ? <path className="is-return" key={'return-' + node.id} d={`M${node.position.x} ${node.position.y + 50} H16 V${to.position.y + 50} H${to.position.x}`} markerEnd={`url(#${arrow})`} /> : null;
        })}
      </svg>
      {nodes.map((node, index) => <div key={node.id} className="factory-sop-node factory-sop-preview-node" style={{ left: node.position.x, top: node.position.y }} data-human={node.type === 'approval'}>
        <small>{String(index + 1).padStart(2, '0')} · {node.type === 'approval' ? '个人复核' : node.type === 'script' ? '脚本节点' : node.type === 'sop' ? '子流程' : node.type === 'preview' ? '预览节点' : '处理节点'}</small>
        <strong title={node.name}>{factoryDisplayName(node.id === 'accept' ? '交付复核' : node.name)}</strong>
        <span title={node.artifactOutputs?.map(item => item.path).join('、')}>{(node.parallelGroup ? '并行 · ' : '') + (node.artifactOutputs?.map(item => item.path).join('、') || '通过后继续，退回后返工')}</span>
      </div>)}
    </div>
  </div>;
}
export default memo(FactorySopDiagram);
