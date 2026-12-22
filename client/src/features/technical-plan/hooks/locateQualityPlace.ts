import type { QualityPlace } from '../../../shared/types/contracts/bidQuality';

// 在渲染出的可读文本中定位，允许加粗、换行及表格拆分文本节点，不改动 Markdown。
function evidenceRange(root: Element, quote: string) {
  const compact = (text: string) => text.replace(/[\s*\x60_|]/g, '');
  const key = compact(quote);
  if (!key) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; start: number; end: number }[] = [];
  let text = '';
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('button,svg,style,script')) continue;
    const start = text.length;
    text += compact(node.textContent || '');
    if (start < text.length) nodes.push({ node, start, end: text.length });
  }
  const index = text.indexOf(key);
  if (index === -1 || text.indexOf(key, index + 1) !== -1) return;
  function position(offset: number) {
    const part = nodes.find(item => item.end > offset)!;
    const content = part.node.textContent || '';
    let cursor = part.start;
    for (let i = 0; i < content.length; i++) {
      if (compact(content[i]) && cursor++ === offset) return { node: part.node, i };
    }
    return { node: part.node, i: 0 };
  }
  const first = position(index);
  const last = position(index + key.length - 1);
  const range = new Range();
  range.setStart(first.node, first.i);
  range.setEnd(last.node, last.i + 1);
  return range;
}

export function locateQualityPlace(reader: HTMLDivElement, place: QualityPlace, onMiss: () => void) {
  const root = reader.querySelector('.modern-content-document') || reader;
  const image = place.imageIndex === undefined ? undefined
    : root.querySelectorAll<HTMLImageElement>('img[src^="yibiao-asset://"]')[place.imageIndex];
  const range = place.quote ? evidenceRange(root, place.quote) : undefined;
  if (range) CSS.highlights.set('bid-quality', new Highlight(range));
  image?.classList.add('quality-image');
  const center = () => {
    const rect = (image || range)?.getBoundingClientRect();
    if (rect) {
      reader.scrollTop += rect.top - reader.getBoundingClientRect().top - Math.max(12, (reader.clientHeight - rect.height) / 2);
      reader.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else reader.scrollTop = 0;
  };
  const frame = requestAnimationFrame(() => {
    center();
    if (!image && !range && (place.quote || place.imageIndex !== undefined)) onMiss();
  });
  if (image && !image.complete) image.addEventListener('load', center, { once: true });
  return () => {
    cancelAnimationFrame(frame);
    if (range) CSS.highlights.delete('bid-quality');
    image?.removeEventListener('load', center);
    image?.classList.remove('quality-image');
  };
}
