import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import type { Components } from 'react-markdown';
import type { Root } from 'mdast';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import remarkSafeHtmlTables from '../utils/remarkSafeHtmlTables';
import { mermaidAppearance, mermaidRenderCandidates } from '../utils/mermaidSource.mjs';
import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import useResolvedUiPalette from './useResolvedUiPalette';
import useNearViewport from './useNearViewport';

type MarkdownRendererProps = {
  components?: Components;
  allowRawHtml?: boolean;
  enableGfm?: boolean;
  enableMermaid?: boolean;
} & ({ children: string; parsedTree?: never } | { parsedTree: Root; children?: never });

function markdownUrlTransform(value: string) {
  return value.startsWith('yibiao-asset://') ? value : defaultUrlTransform(value);
}

function normalizeExternalUrl(value: string | undefined) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return /^www\./i.test(raw) ? `https://${raw}` : raw;
}

function isExternalHttpUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

function openExternal(url: string) {
  if (window.yibiao?.openExternal) {
    void window.yibiao.openExternal(url);
    return;
  }

  window.open(url, '_blank', 'noopener,noreferrer');
}

export function stripIllustrationMarkers(markdown: string) {
  return markdown.replace(/<!--\s*yibiao-illustration:[\w-]+\s*-->[ \t]*(?:\r?\n)?/gi, '');
}

const defaultMarkdownComponents: Components = {
  a({ node: _node, href, children, ...props }) {
    const externalUrl = normalizeExternalUrl(href);
    const isExternal = isExternalHttpUrl(externalUrl);

    return (
      <a
        {...props}
        href={isExternal ? externalUrl : href}
        rel={isExternal ? 'noreferrer' : props.rel}
        target={isExternal ? '_blank' : props.target}
        onClick={(event) => {
          if (!isExternal) return;
          event.preventDefault();
          event.stopPropagation();
          openExternal(externalUrl);
        }}
      >
        {children as ReactNode}
      </a>
    );
  },
};

let mermaidRenderQueue: Promise<unknown> = Promise.resolve();
// 只在当前窗口保留最近预览，切换阶段不用重新绘制。大图不进入缓存。
const previewCache = new Map<string, string>();
async function previewDiagram(code: string, dark: boolean) {
  const key = (dark ? 'dark:' : 'light:') + code;
  let url = previewCache.get(key);
  if (!url) url = await window.yibiao!.previewMermaid(code, dark);
  if (url.length <= 512_000) {
    previewCache.delete(key);
    previewCache.set(key, url);
    if (previewCache.size > 16) previewCache.delete(previewCache.keys().next().value!);
  }
  const image = new Image();
  image.alt = '文稿图表';
  image.src = url;
  await image.decode();
  return image;
}

function MermaidBlock({ code }: { code: string }) {
  const { ref, ready } = useNearViewport<HTMLElement>(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const palette = useResolvedUiPalette();
  const appearance = useMemo(() => mermaidAppearance(code), [code]);
  // 自定义配色的图稿固定使用白纸底色，只有随界面取色的图需要在切换时重绘。
  const diagramPalette = appearance.theme ?? palette;

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const container = containerRef.current;
    setStatus('loading');
    setErrorMessage('');
    container?.replaceChildren();

    const request = mermaidRenderQueue.then(async () => {
      if (cancelled || !container?.isConnected) return;
      const colorScheme = getComputedStyle(container).colorScheme;
      const dark = colorScheme === 'dark' || (colorScheme !== 'light' && document.documentElement.dataset.uiTheme === 'dark');
      if (window.yibiao?.previewMermaid) return previewDiagram(code, dark);

      // 纯浏览器预览和仍在运行的旧版桌面窗口没有绘图桥接。
      const candidates = mermaidRenderCandidates(code);
      if (!candidates.length) throw new Error('Mermaid 图代码为空');
      const { default: mermaid } = await import('mermaid');
      if (cancelled || !container.isConnected) return;
      mermaid.initialize({
        startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict',
        htmlLabels: false, flowchart: { htmlLabels: false },
        ...appearance,
      });
      for (const [index, source] of candidates.entries()) {
        const staging = container.appendChild(document.createElement('div'));
        try {
          return await mermaid.render(`markdown-mermaid-${crypto.randomUUID()}`, source, staging);
        } catch (error) {
          if (cancelled) return;
          if (index === candidates.length - 1) throw error;
        } finally {
          staging.remove();
        }
      }
    });
    mermaidRenderQueue = request.catch(() => undefined);
    request
      .then(result => {
        if (cancelled || !container || !result) return;
        if (result instanceof HTMLImageElement) container.replaceChildren(result);
        else container.innerHTML = result.svg;
        setStatus('success');
      })
      .catch((error) => {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(error instanceof Error ? error.message : 'Mermaid 图渲染失败');
      });
    return () => {
      cancelled = true;
      if (container) container.innerHTML = '';
    };
  }, [ready, code, appearance, diagramPalette]);

  return (
    <figure ref={ref} className={`mermaid-preview-card is-${status}`}>
      {status === 'loading' && <span>正在渲染 Mermaid 图...</span>}
      {status === 'error' && <div className="mermaid-preview-error"><strong>Mermaid 图渲染失败</strong><small>{errorMessage}</small><details><summary>查看 Mermaid 源码</summary><pre>{code}</pre></details></div>}
      <div ref={containerRef} className="mermaid-preview-canvas" aria-hidden={status !== 'success'}
        style={appearance.theme ? { backgroundColor:'#fff' } : undefined} />
    </figure>
  );
}

function mergeMarkdownComponents(components?: Components, enableMermaid = false): Components {
  const mermaidComponents: Components = enableMermaid ? {
    pre({ children, ...props }) {
      const child = Children.count(children) === 1 ? Children.only(children) : null;
      if (isValidElement(child)) {
        const childProps = child.props as { className?: string; children?: ReactNode };
        if (/\blanguage-mermaid\b/i.test(childProps.className || '')) {
          return <MermaidBlock code={String(childProps.children || '').replace(/\n$/, '')} />;
        }
      }
      return <pre {...props}>{children}</pre>;
    },
  } : {};
  return { ...defaultMarkdownComponents, ...mermaidComponents, ...(components || {}) };
}

function MarkdownRenderer({ children, components, allowRawHtml = false, enableGfm = true, enableMermaid = true, parsedTree }: MarkdownRendererProps) {
  const visibleMarkdown = parsedTree ? '' : stripIllustrationMarkers(children);
  const resolvedComponents = useMemo(() => mergeMarkdownComponents(components, enableMermaid), [components, enableMermaid]);

  return (
    <ReactMarkdown
      remarkPlugins={[
        ...(enableGfm ? [remarkGfm] : []),
        ...(parsedTree ? [() => () => parsedTree] : []),
        ...(!allowRawHtml ? [remarkSafeHtmlTables] : []),
      ]}
      rehypePlugins={allowRawHtml ? [rehypeRaw] : []}
      urlTransform={markdownUrlTransform}
      components={resolvedComponents}
    >
      {visibleMarkdown}
    </ReactMarkdown>
  );
}

export default memo(MarkdownRenderer);
