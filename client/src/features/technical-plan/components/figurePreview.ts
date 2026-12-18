const svgPrefix = 'data:image/svg+xml;base64,';

// 只在图片副本里放定位样式。保留 SVG 的原始字节和 <img> 隔离，不把图稿插入页面 DOM。
export function highlightFigure(src: string | undefined, index: number) {
  if (!src?.startsWith(svgPrefix) || !Number.isInteger(index) || index < 0) return src;
  const svg = atob(src.slice(svgPrefix.length));
  if (!svg.includes('data-edit-item=')) return src;
  const item = '[data-edit-item~="' + index + '"]';
  const style = `<style>
    g[data-edit-item]:not(${item}) > :not(rect[fill="#ffffff"],rect[fill="white"]),
    :is(text,polygon)[data-edit-item]:not(${item}) { opacity: .58 }
    g${item} :is(rect,ellipse), polygon${item} {
      stroke: #e16a10; stroke-width: 4; stroke-opacity: 1;
    }
    g${item} rect:is([fill="#ffffff"],[fill="white"],[fill="#edf3fa"]) { fill: #fff1cf }
    g${item} path[stroke], g${item} circle[stroke]:not([stroke="none"]) { stroke: #cf4b08 }
    g${item} path[stroke]:is([stroke-width="3"],[stroke-width="4"]) { stroke-width: 5.5 }
    g${item} path[transform][stroke]:not([fill="none"]) { fill: #cf4b08 }
    text${item} { fill: #803006; stroke: #ffe090; stroke-width: .34em; stroke-linejoin: round; paint-order: stroke }
    @media (prefers-reduced-motion: no-preference) {
      ${item} { animation: locate .3s ease-out }
      @keyframes locate { from { filter: drop-shadow(0 0 8px #f69636) } to { filter: none } }
    }
  </style>`;
  return svgPrefix + btoa(svg.replace(/<\/svg>\s*$/, style + '</svg>'));
}
