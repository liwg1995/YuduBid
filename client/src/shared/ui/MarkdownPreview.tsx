import { memo, startTransition, useEffect, useMemo, useState } from 'react';
import type { Components } from 'react-markdown';
import MarkdownRenderer from './MarkdownRenderer';
import LargeMarkdownPreview from './LargeMarkdownPreview';
import useNearViewport from './useNearViewport';

const batchSize = 1800;
// 双栏预览会同时进入视口，首批只排少量内容，避免两个冷启动的解析任务挤在一起。
const firstBatchSize = 240;

// 只在围栏外的空行之后、顶格标题、普通段落或独立表格之前分批。跨段引用和 HTML 块保持整篇解析。
function previewBatches(text: string) {
  if (text.length < batchSize || (text.length < batchSize * 2 && !text.includes('\n|'))) return [text];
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
    } else if (/^ {0,3}<table\b.*<\/table>[ \t]*\r?$/i.test(line)) {
      // Word 导入的完整单行表格不会跨批；保持表格和相邻说明在一起。
    } else if (/`{3}|~{3}|\]\s*:|<(?!br[ \t]*\/?>)[/!?a-z]/i.test(line)) {
      // 图表源码里的标签和表内换行不会跨段。嵌套围栏、链接定义等仍交给完整解析器。
      return [text];
    } else if (blank && /^(?:#{1,6}[ \t]|[a-zA-Z\u3400-\u9fff]|\|.*\|)/.test(line)) {
      // 多张短表字数虽少，单元格排版比等长段落更耗时。表格内部没有空行，不会被拆开。
      const size = start === 0 ? firstBatchSize : line.startsWith('|') ? batchSize / 2 : batchSize;
      if (offset - start >= size) {
        parts.push(text.slice(start, offset));
        start = offset;
      }
    }
    blank = /^[ \t]*\r?$/.test(line);
    offset += line.length + 1;
  }
  parts.push(text.slice(start));
  return parts;
}

function needsWorker(text: string) {
  if (text.length >= 12000) return /[\n|<]/.test(text);
  // 大单表与连续列表需要整段解析，行数密集时也交给后台解析器。
  if (text.length < 800) return false;
  const row = /^(?:[ \t]{0,3}(?:[-+*]|\d{1,9}[.)])[ \t]|[^\r\n|]*\|)/gm;
  let count = 0;
  while (row.test(text)) if (++count >= 96) return true;
  return false;
}

const PreviewPart = memo(function PreviewPart({ text, components }: { text: string; components?: Components }) {
  return needsWorker(text)
    ? <LargeMarkdownPreview text={text} components={components} />
    : <MarkdownRenderer components={components}>{text}</MarkdownRenderer>;
});

/** 只用于阅读预览。先让操作区响应，长稿接近可见区域时再逐帧排版，切页自动取消。 */
function MarkdownPreview({ children, components }: { children: string; components?: Components }) {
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

  if (ready && parts.length === 1) return <PreviewPart text={parts[0]} components={components} />;
  return <>
    {ready && parts.slice(0, count).map((part, index) => (
      <div key={index} className="yb-markdown-batch">
        <PreviewPart text={part} components={components} />
      </div>
    ))}
    {(!ready || count < parts.length) && <span ref={ref} aria-busy="true">正在排版预览…</span>}
  </>;
}

export default memo(MarkdownPreview);
