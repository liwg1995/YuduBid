import { memo, useMemo } from 'react';
import type { PlanExpansionPreviewBlock } from '../../../shared/types/contracts/technicalPlan';
function ExpansionOriginalPreview({ blocks }: { blocks: PlanExpansionPreviewBlock[] }) {
  const compactBlocks = useMemo(() => blocks.map(block => {
    if (block.type !== 'paragraph') return block;
    const parts: typeof block.parts = [];
    for (const part of block.parts) {
      const previous = parts.at(-1);
      if (part.type === 'text' && previous?.type === 'text'
        && Boolean(part.bold) === Boolean(previous.bold) && Boolean(part.italic) === Boolean(previous.italic)) {
        previous.text += part.text;
      } else parts.push({ ...part });
    }
    return { ...block, parts };
  }), [blocks]);
  return <div className="expansion-original-preview">{compactBlocks.map((block, index) => block.type === 'table'
    ? <div className="expansion-original-table" key={index}><table><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.cells.map((cell, cellIndex) => <td key={cellIndex} colSpan={cell.colSpan} rowSpan={cell.rowSpan}><ExpansionOriginalPreview blocks={cell.blocks}/></td>)}</tr>)}</tbody></table></div>
    : <p key={index}>{block.parts.map((part, partIndex) => part.type === 'image' ? <img key={partIndex} src={part.src} alt={part.alt} loading="lazy"/> : <span key={partIndex} style={{fontWeight:part.bold?'bold':undefined,fontStyle:part.italic?'italic':undefined}}>{part.text}</span>)}</p>)}</div>;
}

export default memo(ExpansionOriginalPreview);
