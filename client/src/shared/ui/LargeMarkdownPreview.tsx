import { memo, startTransition, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import type { Root } from 'mdast';
import MarkdownRenderer, { stripIllustrationMarkers } from './MarkdownRenderer';

function useBatchCount(length: number, initial: number, step: number) {
  const [count, setCount] = useState(initial);
  useEffect(() => {
    if (count >= length) return;
    const frame = requestAnimationFrame(() => startTransition(() => setCount(n => n + step)));
    return () => cancelAnimationFrame(frame);
  }, [count, length, step]);
  return count;
}

// 单表分帧挂载行，仍是同一个 table。列宽、合并单元格和有序列表序号交给浏览器。
function useVisibleRows(children: ReactNode) {
  const length = Array.isArray(children) ? children.length : 0;
  const count = useBatchCount(length, 32, 48);
  return {
    'aria-busy': count < length || undefined,
    children: Array.isArray(children) && count < length ? children.slice(0, count) : children,
  };
}

const progressiveRows: Components = {
  tbody: function TableBody({ node: _node, children, ...props }) { return <tbody {...props} {...useVisibleRows(children)} />; },
  ul: function BulletList({ node: _node, children, ...props }) { return <ul {...props} {...useVisibleRows(children)} />; },
  ol: function OrderedList({ node: _node, children, ...props }) { return <ol {...props} {...useVisibleRows(children)} />; },
};

function ParsedBlocks({ blocks, components }: { blocks: Root[]; components: Components }) {
  const count = useBatchCount(blocks.length, 1, 1);
  if (blocks.length === 1) return <MarkdownRenderer parsedTree={blocks[0]} components={components} />;
  return <>
    {blocks.slice(0, count).map((tree, index) => (
      <div key={index} className="yb-markdown-batch">
        <MarkdownRenderer parsedTree={tree} components={components} />
      </div>
    ))}
    {count < blocks.length && <span aria-busy="true">正在排版预览…</span>}
  </>;
}

function LargeMarkdownPreview({ text, components }: { text: string; components?: Components }) {
  const renderers = useMemo(() => components ? { ...components, ...progressiveRows } : progressiveRows, [components]);
  const [parsed, setParsed] = useState<{ source: string; blocks?: Root[] }>();
  useEffect(() => {
    let worker: Worker;
    function fallback() {
      // 本地资源不可用时仍走安全的正文渲染链路。
      console.warn('[markdown-preview] 后台排版不可用，已改用常规预览');
      setParsed({ source: text });
      worker?.terminate();
    }
    try {
      worker = new Worker(new URL('./markdownPreview.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Root[]>) => {
        startTransition(() => setParsed({ source: text, blocks: data }));
        worker.terminate();
      };
      worker.onerror = fallback;
      worker.onmessageerror = fallback;
      worker.postMessage(stripIllustrationMarkers(text));
    } catch {
      fallback();
    }
    return () => worker?.terminate();
  }, [text]);
  if (parsed?.source !== text) return <span aria-busy="true">正在排版预览…</span>;
  return parsed.blocks
    ? <ParsedBlocks blocks={parsed.blocks} components={renderers} />
    : <MarkdownRenderer components={renderers}>{text}</MarkdownRenderer>;
}

export default memo(LargeMarkdownPreview);
