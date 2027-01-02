// 仅在隔离的 SVG 渲染窗口内、字体加载完毕后运行。依赖 Chromium 的排版结果，
// 不从 path 指令或文字长度推测节点、箭头、图例的边界。
function fitFigureViewport() {
  const svg = document.querySelector('body > svg[data-auto-fit="true"]');
  if (!svg) return;
  const box = svg.viewBox.baseVal;
  const paper = svg.firstElementChild;
  const group = svg.lastElementChild;
  const frame = svg.getBoundingClientRect();
  if (box.x || box.y || box.width !== frame.width || box.height !== frame.height ||
      paper?.localName !== 'rect' || paper.getAttribute('fill') !== 'white' ||
      paper.width.baseVal.value !== box.width || paper.height.baseVal.value !== box.height ||
      group?.localName !== 'g' || !group.querySelector('text')) return;
  // 白底与图稿之间仅允许本地学术风格的配色。嵌套画布、外部图元、滤镜、遮罩等沿用原尺寸。
  if (svg.children.length !== 2 && !(svg.children.length === 3 && svg.children[1].localName === 'defs'
    && svg.children[1].children.length === 1 && svg.children[1].firstElementChild.localName === 'style')) return;
  const geometry = new Set(['g', 'path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'text', 'tspan']);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of group.querySelectorAll('*')) {
    if (!geometry.has(node.localName) || [...node.attributes].some(a => a.value.includes('%'))) return;
    const style = getComputedStyle(node);
    if (style.filter !== 'none' || style.clipPath !== 'none' || style.maskImage !== 'none' ||
        style.markerStart !== 'none' || style.markerMid !== 'none' || style.markerEnd !== 'none') return;
    if (node.localName === 'g' || node.localName === 'tspan') continue;
    const r = node.getBoundingClientRect();
    // getBoundingClientRect 不包含描边。按实际变换和斜接上限向外预留，水平或竖直单线也不能丢。
    let stroke = 0;
    if (style.stroke !== 'none') {
      const matrix = node.getScreenCTM();
      // 部分 Chromium 版本仍返回 SVGMatrix，没有 DOMMatrix.is2D 字段。
      if (!matrix || matrix.is2D === false) return;
      const scale = Math.max(Math.hypot(matrix.a, matrix.c), Math.hypot(matrix.b, matrix.d));
      const join = style.strokeLinejoin === 'miter' ? Number(style.strokeMiterlimit) : 1;
      stroke = parseFloat(style.strokeWidth) * Math.max(join, 1.5) * scale / 2;
    }
    left = Math.min(left, r.left - frame.left - stroke);
    top = Math.min(top, r.top - frame.top - stroke);
    right = Math.max(right, r.right - frame.left + stroke);
    bottom = Math.max(bottom, r.bottom - frame.top + stroke);
  }
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return;
  const margin = 24;
  const x = Math.max(0, Math.floor(left - margin));
  const y = Math.max(0, Math.floor(top - margin));
  const width = Math.min(frame.width, Math.ceil(right + margin)) - x;
  const height = Math.min(frame.height, Math.ceil(bottom + margin)) - y;
  if (width <= 0 || height <= 0 || width * height > frame.width * frame.height * .96) return;
  // 只移动视口，图元坐标、字体和比例不变。原有白底仍然覆盖整个新画布。
  svg.setAttribute('viewBox', [x, y, width, height].join(' '));
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.removeAttribute('data-auto-fit');
  return new XMLSerializer().serializeToString(svg);
}

module.exports = { fitFigureViewport };
