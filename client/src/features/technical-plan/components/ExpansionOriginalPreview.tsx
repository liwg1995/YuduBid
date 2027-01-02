import { memo, useMemo, useState } from 'react';
import BidImageViewer, { type FigurePreview } from '../../../shared/ui/BidImageViewer';
import type { PlanExpansionPreviewBlock } from '../../../shared/types/contracts/technicalPlan';

function OriginalImage({ src, title }: FigurePreview) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="expansion-original-image" title="放大查看" onClick={() => setOpen(true)}>
      <img src={src} alt={title} loading="lazy" />
    </button>
    {open && <BidImageViewer src={src} title={title} onClose={() => setOpen(false)} />}
  </>;
}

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
    : <p key={index}>{block.parts.map((part, partIndex) => part.type === 'image' ? <OriginalImage key={partIndex} src={part.src} title={part.alt || "原稿图片"} /> : <span key={partIndex} style={{fontWeight:part.bold?'bold':undefined,fontStyle:part.italic?'italic':undefined}}>{part.text}</span>)}</p>)}</div>;
}

export default memo(ExpansionOriginalPreview);
