import { useState } from 'react';
import type { Components } from 'react-markdown';
import BidImageViewer from './BidImageViewer';
import './bidVisuals.css';

/** 仅用于标书阅读区。保留 MarkdownRenderer 的图片地址处理和长表格的分批渲染。 */
export const bidDocumentComponents: Components = {
  table({ node: _node, ...props }) {
    return <div className="bid-document-table"><table {...props} /></div>;
  },
  img: function BidDocumentImage({ node: _node, src, alt, ...props }) {
    const [open, setOpen] = useState(false);
    if (typeof src !== 'string' || !src) return <span>{alt || '图片不可用'}</span>;
    const title = alt || '正文图片';
    return <>
      <img {...props} src={src} alt={title} className="markdown-clickable-image" role="button" tabIndex={0}
        title={`放大查看 · ${title}`}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }} />
      {open && <BidImageViewer title={title} src={src} onClose={() => setOpen(false)} />}
    </>;
  }
};
