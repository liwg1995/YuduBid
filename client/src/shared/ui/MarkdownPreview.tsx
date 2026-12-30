import { Fragment, memo, startTransition, useEffect, useMemo, useState } from 'react';
import MarkdownRenderer from './MarkdownRenderer';
import useNearViewport from './useNearViewport';

const batchSize = 1800;
// 双栏预览会同时进入视口，首批只排少量内容，避免两个冷启动的解析任务挤在一起。
const firstBatchSize = 240;

// 只在围栏外的空行之后、顶格标题或普通段落之前分批。跨段引用和 HTML 保持整篇解析。
function previewBatches(text: string) {
  if (text.length < batchSize * 2 || /<[/!?a-z]|\]\s*:/i.test(text)) return [text];
  const parts: string[] = [];
  let fence = '';
  let blank = false;
  let offset = 0;
  let start = 0;
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
    } else if (marker) {
      if (marker[1][0] === '`' && marker[2].includes('`')) return [text];
      fence = marker[1];
    } else if (/`{3}|~{3}/.test(line)) {
      // 列表、引用等嵌套结构中的围栏交给完整的 Markdown 解析器。
      return [text];
    } else if (blank && offset - start >= (start === 0 ? firstBatchSize : batchSize) && /^(?:#{1,6}[ \t]|[a-zA-Z\u3400-\u9fff])/.test(line)) {
      parts.push(text.slice(start, offset));
      start = offset;
    }
    blank = /^[ \t]*\r?$/.test(line);
    offset += line.length + 1;
  }
  parts.push(text.slice(start));
  return parts;
}

/** 只用于阅读预览。先让操作区响应，长稿接近可见区域时再逐帧排版，切页自动取消。 */
function MarkdownPreview({ children }: { children: string }) {
  const parts = useMemo(() => previewBatches(children), [children]);
  const { ref, ready } = useNearViewport<HTMLSpanElement>(children.length >= batchSize * 2);
  const [progress, setProgress] = useState({ parts, count: 1 });
  let { count } = progress;
  if (parts !== progress.parts) {
    // 局部编辑复用未变的段落。整篇替换时本帧只解析第一个变化的批次。
    count = Math.min(count, parts.length);
    let changed = false;
    for (let i = 0; i < count; i++) {
      if (parts[i] === progress.parts[i]) continue;
      if (changed) { count = i; break; }
      changed = true;
    }
    setProgress({ parts, count });
  }
  useEffect(() => {
    if (!ready || count >= parts.length) return;
    const frame = requestAnimationFrame(() => startTransition(() => {
      setProgress(current => current.parts === parts ? { parts, count: count + 1 } : current);
    }));
    return () => cancelAnimationFrame(frame);
  }, [ready, count, parts]);

  return <>
    {ready && parts.slice(0, count).map((part, index) => (
      <Fragment key={index}>
        {index > 0 && '\n'}
        <MarkdownRenderer allowRawHtml={false}>{part}</MarkdownRenderer>
      </Fragment>
    ))}
    {(!ready || count < parts.length) && <span ref={ref} aria-busy="true">正在排版预览…</span>}
  </>;
}

export default memo(MarkdownPreview);
