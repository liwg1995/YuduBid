// 坐标、图标和路径全部在本地生成。只接收 validateSoftware 返回的字段。
const { listParts } = require('../../src/shared/utils/softwareFigures.mjs');
const { palette, formatCanvas, previewLayers } = require('./bidFigureStudio.cjs');
const { drawModuleMap } = require('./bidModuleMap.cjs');

const glyphs = [
  [
    /协同|协作|团队/,
    'M9 9a4 4 0 1 0 6 0a4 4 0 1 0 -6 0M5 21a7 6 0 0 1 14 0ZM5 6a3 3 0 0 0 0 6m14 -6a3 3 0 0 1 0 6M2 19q0 -4 3 -4m17 4q0 -4 -3 -4',
  ],
  [/决策|展现|监控|统计/, 'M2 3h20v14H2ZM12 17v4m-5 0h10M6 12l4 -4 3 3 5 -5'],
  [/运维|技术人员/, 'M15 3a6 6 0 0 0 -6 8L2 18l4 4 7 -7a6 6 0 0 0 8 -7l-4 4 -5 -5 4 -4Z'],
  [/计算|算力/, 'M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6 -3v3M9 19v3m6 -3v3M2 9h3m-3 6h3m14 -6h3m-3 6h3'],
  [/问答|助手|对话|咨询/, 'M3 3h18v14H10l-5 5v-5H3ZM7 10h1m3 0h1m3 0h1'],
  [/采集|接收|入库/, 'M12 2v12m-5 -5 5 5 5 -5M3 14v7h18v-7'],
  [/清洗|筛选|转换/, 'M2 4h20l-8 9v6l-4 2v-8Z'],
  [/评测|校对|验收/, 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M7 12l4 4 6 -8'],
  [/导图|流程|编排/, 'M10 3h4v4h-4ZM4 17h4v4H4ZM16 17h4v4h-4ZM12 7v5M6 17v-5h12v5'],
  [/注册|标注/, 'M3 3h10l9 9 -10 10L3 13ZM7 8h1'],
  [
    /数据|存储|知识|资源|语料/,
    'M3 6a9 4 0 1 0 18 0a9 4 0 1 0 -18 0M3 6v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0',
  ],
  [/角色|人员|用户|客户/, 'M7 7a5 5 0 1 0 10 0a5 5 0 1 0 -10 0M3 22a9 7 0 0 1 18 0Z'],
  [/智算|模型|训练|推理/, 'M12 2L2 7v10l10 5 10 -5V7ZM2 7l10 5 10 -5M12 12v10'],
  [/网络|集成|服务|编排|接入/, 'M9 2h6v6H9ZM2 16h6v6H2ZM16 16h6v6h-6ZM12 8v4M5 16v-4h14v4'],
  [/安全|权限|审|保障|质/, 'M12 2L3 6v5q0 7 9 11q9 -4 9 -11V6ZM8 12l3 3 5 -6'],
  [/应用|终端|门户|展示|场景/, 'M2 3h20v14H2ZM12 17v4m-5 0h10M3 14h18'],
  [/交付|文|写作|任务|计划|档案|办理/, 'M5 2h10l5 5v15H5ZM14 2v6h6M9 12h7m-7 5h5'],
  [/平台|系统|框架|架构|基础/, 'M12 2L2 7l10 5 10 -5ZM2 12l10 5 10 -5M2 17l10 5 10 -5'],
];
const gridIcon = 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z';
const paper = '#ffffff',
  ink = '#152e4a',
  pale = '#edf3fa',
  border = '#b8cbe0';
const width = 1184;
const serial = (i) => String(i + 1).padStart(2, '0');

function createPen(items, theme, style, preview) {
  const out = [];
  const { draw, each, related } = previewLayers(out, items, preview);
  const [primary, dark] = palette(theme, style);
  const accent = style.color || theme === 'mono' ? dark : theme === 'engineering' ? '#2454a5' : '#10776f';
  const size = Math.ceil((style.size * 1240) / 390);
  const pitch = Math.ceil(size * 1.38);
  const box = (x, y, w, h, fill = paper, stroke = 'none', radius = 9, sw = 2) =>
    out.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
    );
  const path = (d, color = primary, weight = 3, dashed = false, fill = 'none') =>
    out.push(
      `<path d="${d}" stroke="${color}" stroke-width="${weight}" stroke-linejoin="round" stroke-linecap="round" fill="${fill}"${dashed ? ' stroke-dasharray="10 9"' : ''}/>`,
    );
  const arrow = (d, x, y, angle, color = primary, dashed = false, weight = 3) => {
    path(d, color, weight, dashed);
    out.push(
      `<path transform="translate(${x} ${y}) rotate(${angle})" d="M0 0L-13 -7V7Z" fill="${color}" stroke="${color}" stroke-width="2"/>`,
    );
  };
  function icon(word, x, y, color = primary, dim = 36) {
    const d = glyphs.find(([pattern]) => pattern.test(word))?.[1] || gridIcon;
    if (style.look === 'academic' && color === paper) color = primary;
    out.push(
      `<path transform="translate(${x - dim / 2} ${y - dim / 2}) scale(${dim / 24})" d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }
  // 先分行，最后再按格宽约束字距。保留完整名称，不用省略号代替原文。
  const length = (str) => [...str].reduce((n, c) => n + (/[a-z0-9 .:()-]/.test(c) ? 0.66 : 1) * size, 0);
  function lines(str, w, max = 2) {
    if (!str) return [];
    if (max === 1 || length(str) <= w * 1.08) return [str];
    const number = str.match(/^(\d{2}) (.+)$/);
    if (number && length(number[2]) <= w * 1.08) return number.slice(1);
    const chars = [...str];
    const count = Math.min(max, Math.ceil(length(str) / w));
    const parts = [];
    for (let i = count; i > 0; i--)
      parts.push(
        chars
          .splice(0, Math.ceil(chars.length / i))
          .join('')
          .trim(),
      );
    return parts.filter(Boolean);
  }
  function text(x, y, str, w, fill = ink, bold = false, max = 1) {
    const rows = lines(str, w, max);
    rows.forEach((s, i) => {
      const fit = length(s) > w ? ` textLength="${w}" lengthAdjust="spacingAndGlyphs"` : '';
      out.push(
        `<text x="${x}" y="${y + (i - (rows.length - 1) / 2) * pitch}" text-anchor="middle" dominant-baseline="central" font-size="${size}" font-weight="${bold ? 'bold' : 'normal'}" fill="${fill}"${fit}>${s}</text>`,
      );
    });
  }
  const heightFor = (names, w) => Math.max(1, ...names.map((s) => lines(s, w).length)) * pitch;
  function band(y, label, content, color = primary) {
    const names = listParts(content);
    if (!names.length) return y;
    const cell = (width - 196) / names.length;
    const hasIcons = names.every((name) => length(name) + 66 <= cell);
    const h = heightFor(names, cell - 20) + 26;
    box(0, y, width, h, pale, border, 12);
    box(0, y, 196, h, color, 'none', 12);
    text(98, y + h / 2, label, 176, paper, true);
    names.forEach((name, i) => {
      const left = 196 + i * cell;
      if (i) path(`M${left} ${y + 14}v${h - 28}`, border, 2);
      const cx = left + cell / 2,
        cy = y + h / 2;
      if (hasIcons) icon(name, cx - length(name) / 2 - 6, cy, color, 33);
      text(cx + (hasIcons ? 22 : 0), cy, name, cell - (hasIcons ? 66 : 20), dark, true, 2);
    });
    return y + h + 16;
  }
  return {
    out,
    draw,
    each,
    related,
    primary,
    dark,
    accent,
    size,
    pitch,
    box,
    path,
    arrow,
    icon,
    lines,
    text,
    heightFor,
    band,
    ink,
    pale,
    border,
    paper,
    width,
  };
}

function scenario(p, { items, bands }) {
  const { primary, dark, accent, box, band, arrow, icon, text, pitch, each, heightFor } = p;
  let y = band(0, '业务场景', bands.scenes);
  y = band(y, '使用角色', bands.roles);
  const gap = 34,
    w = (width + gap) / items.length - gap;
  const header =
    heightFor(
      items.map((r) => r.label),
      w - 24,
    ) + 76;
  const sub = items.some((r) => r.owner)
    ? heightFor(
        items.map((r) => r.owner),
        w - 24,
      ) + 14
    : 0;
  const lists = items.map((r) => listParts(r.detail));
  const body = Math.max(...lists.map((names) => names.length * (heightFor(names, w - 66) + 24)));
  const h = header + sub + body + 22;
  each(items, (row, i) => {
    const x = i * (w + gap),
      cx = x + w / 2;
    const color = i % 2 ? dark : primary;
    box(x, y, w, h, paper, border, 15);
    box(x, y, w, header, color, 'none', 13);
    icon(row.label, cx - 25, y + 35, paper, 40);
    text(cx + 25, y + 35, serial(i), 46, paper, true);
    text(cx, y + (header + 58) / 2, row.label, w - 24, paper, true, 2);
    if (row.owner) text(cx, y + header + sub / 2 + 3, row.owner, w - 24, color, true, 2);
    const names = lists[i],
      cell = body / names.length;
    names.forEach((name, j) => {
      const yy = y + header + sub + 10 + cell * j;
      box(x + 10, yy + 5, w - 20, cell - 10, pale, 'none', 7);
      icon(name, x + 34, yy + cell / 2, color, 27);
      text(cx + 17, yy + cell / 2, name, w - 66, ink, false, 2);
    });
    if (i) arrow(`M${x - gap + 3} ${y + h / 2}h${gap - 7}`, x - 4, y + h / 2, 0, primary, false, 5);
  });
  y += h;
  if (bands.feedback) {
    const cy = y + pitch + 24;
    arrow(`M${width - w / 2} ${y}V${cy}H${w / 2}V${y + 3}`, w / 2, y + 3, -90, accent, false, 5);
    const fw = Math.min(width - w - 42, 820);
    box((width - fw) / 2, cy - pitch - 4, fw, pitch * 2 + 8, '#e5f5f2', accent, pitch);
    text(width / 2, cy, bands.feedback, fw - 36, accent, true, 2);
    y = cy + pitch + 6;
  }
  return bands.support ? band(y + 22, '支撑环境', bands.support) - 16 : y;
}

// 从上到下排层。四横两纵用贯通的双侧栏，技术架构标注职责，智能架构独立列出共用能力。
function architecture(p, { items, bands = {} }, kind) {
  const { primary, dark, accent, pitch, each, box, text, icon, path, heightFor, arrow } = p;
  const side = kind === 'fourByTwo',
    ai = kind === 'aiPanorama';
  const common = listParts(bands.support);
  const gap = ai ? 34 : 18,
    x = side ? 110 : 0;
  const w = width - 2 * x - (common.length ? 246 : 0);
  const cap = side ? 187 : 246;
  const rows = items.map((row) => {
    const labels = listParts(row.detail);
    const columns = Math.min(labels.length, ai ? 3 : 4);
    const cell = (w - cap - 18) / columns;
    const block = heightFor(labels, cell - 28) + 28;
    const titleH = heightFor([row.label], cap - 24);
    const subH = row.owner ? heightFor([row.owner], cap - 24) + 12 : 0;
    return {
      labels,
      columns,
      cell,
      block,
      titleH,
      subH,
      h: Math.max(titleH + subH + 32, block * Math.ceil(labels.length / columns) + 22),
    };
  });
  const minH = Math.max(
    side ? Math.max(...[bands.left, bands.right].map((s) => [...s].length)) * pitch + 56 : 0,
    common.length ? (common.length + 1) * (pitch * 2 + 24) : 0,
  );
  const base = rows.reduce((sum, r) => sum + r.h + gap, -gap);
  const extent = Math.max(minH, base, 440);
  let y = 0;
  each(items, (row, i) => {
    const { labels, columns, block, cell } = rows[i];
    const h = rows[i].h + (extent - base) / items.length;
    const color = i % 2 ? dark : primary,
      cy = y + h / 2;
    if (kind === 'techPanorama') path(`M${x} ${y + h - 4}l16 13h${w - 32}l16 -13`, border, 1, false, border);
    box(x, y, w, h, i % 2 ? '#f5f8fc' : pale, border);
    box(x, y, cap, h, color, 'none', 9);
    text(x + cap / 2, cy - rows[i].subH / 2, row.label, cap - 24, paper, true, 2);
    if (row.owner) text(x + cap / 2, cy + rows[i].titleH / 2 + 6, row.owner, cap - 24, paper, false, 2);
    const top = cy - (Math.ceil(labels.length / columns) * block) / 2;
    labels.forEach((label, j) => {
      const left = x + cap + 9 + (j % columns) * cell;
      const yy = top + Math.floor(j / columns) * block;
      box(left + 6, yy + 5, cell - 12, block - 10, paper, border, 7);
      text(left + cell / 2, yy + block / 2, label, cell - 28, ink, true, 2);
    });
    if (ai && i) arrow(`M${w / 2} ${y - 2}V${y - gap + 3}`, w / 2, y - gap + 3, -90, accent, false, 4);
    y += h + gap;
  });
  if (side)
    [bands.left, bands.right].forEach((name, i) => {
      const left = i ? width - 92 : 0;
      box(left, 0, 92, extent, '#e8f5f3', accent, 10);
      [...name].forEach((c, j) =>
        text(left + 46, extent / 2 + (j - ([...name].length - 1) / 2) * pitch, c, 70, accent, true),
      );
    });
  if (common.length) {
    box(w + 34, 0, 212, extent, '#e8f5f3', accent);
    icon('保障', w + 140, 42, accent, 46);
    text(w + 140, 75 + pitch / 2, '全程保障', 196, accent, true);
    const top = 84 + pitch,
      h = (extent - top) / common.length;
    common.forEach((s, i) => {
      const y = top + i * h;
      path(`M${w + 56} ${y}h168`, border, 2);
      text(w + 140, y + h / 2, s, 186, ink, false, 2);
    });
  }
  return extent;
}

function workflow(p, { items }) {
  const { primary, dark, accent, text, pitch, each, box, arrow, path, draw, related } = p;
  const owners = [...new Set(items.map((r) => r.owner))];
  // 执行方多时逐行标明模块，避免九列泳道把步骤压缩到两三个字宽。
  const compact = owners.length > 4;
  const columns = compact ? ['执行模块', '协同步骤'] : owners;
  const cell = 872 / columns.length,
    h = 2 * pitch + 22,
    gap = 50;
  const full = (h + gap) * (items.length + 1) - gap;
  [...columns, '交付物'].forEach((name, i) => {
    const last = i === columns.length;
    const x = i * cell,
      w = last ? width - x : cell;
    box(x + 3, 0, w - 6, full, last ? '#e8f5f3' : i % 2 ? '#f6f9fd' : pale);
    draw(compact || last ? [] : related(name, ['owner']), () => {
      box(x + 3, 0, w - 6, h, last ? accent : dark);
      text(x + w / 2, h / 2, name, w - 28, paper, true, 2);
    });
  });
  const center = (row) => ((compact ? 1 : owners.indexOf(row.owner)) + 0.5) * cell;
  each(items, (row, i) => {
    const y = (h + gap) * (i + 1),
      cx = center(row),
      cy = y + h / 2;
    const w = Math.min(cell - 24, 460);
    if (compact) text(cell / 2, cy, row.owner, cell - 28, dark, true, 2);
    path(`M${cx + w / 2} ${cy}H880`, accent, 2, true);
    box(cx - w / 2, y, w, h, paper, primary, 9, 3);
    text(cx, cy, row.label, w - 16, primary, true, 2);
    text(1028, cy, row.detail, 280, ink, false, 2);
    if (i) {
      const prev = center(items[i - 1]);
      arrow(`M${prev} ${y - gap}v${gap / 2}H${cx}V${y - 3}`, cx, y - 3, 90);
    }
  });
  return full;
}

function governance(p, { items, bands }) {
  const { primary, dark, accent, box, pitch, band, path, text, each, heightFor } = p;
  const cell = width / items.length;
  const header =
    heightFor(
      items.map((r) => r.label),
      cell - 55,
    ) + 42;
  const lists = items.map((r) => listParts(r.detail));
  const rowH = heightFor(lists.flat(), cell - 39) + 28;
  const size = Math.max(...lists.map((list) => list.length));
  const y = header + 24 + rowH * size;
  const control = items.some((row) => row.owner) ? 2 * pitch + 54 : 0;
  each(items, (row, i) => {
    const x = cell * i,
      cx = x + cell / 2,
      color = i % 2 ? dark : primary;
    path(
      `M${x} 0h${cell - 26}l20 ${header / 2}l-20 ${header / 2}H${x}l20 -${header / 2}Z`,
      color,
      1,
      false,
      color,
    );
    text(cx - 3, header / 2, row.label, cell - 55, paper, true, 2);
    const dh = (size * rowH) / lists[i].length;
    lists[i].forEach((name, j) => {
      const yy = header + 24 + j * dh;
      box(x + 9, yy, cell - 18, dh - 10, pale, border);
      text(cx, yy + dh / 2 - 5, name, cell - 39, ink, false, 2);
    });
    if (row.owner) {
      path(`M${cx} ${y - 10}v40`, accent, 3, true);
      box(x + 8, y + 26, cell - 16, control - 26, '#e8f5f3', accent);
      text(cx, y + 13 + control / 2, row.owner, cell - 36, accent, true, 2);
    }
  });
  return bands.support ? band(y + control + 26, '治理保障', bands.support) - 16 : y + control;
}

function capabilityMap(p, { items, bands }) {
  const { primary, dark, accent, box, text, each, pitch, band, heightFor } = p;
  let y = 0;
  if (bands.goal) {
    box(0, y, width, pitch + 36, dark);
    text(width / 2, (pitch + 36) / 2, bands.goal, width - 40, paper, true);
    y += pitch + 56;
  }
  const columns = [3, 5, 6].includes(items.length) ? 3 : 2;
  const w = (width + 18) / columns - 18;
  const lists = items.map((r) => listParts(r.detail));
  const header =
    heightFor(
      items.map((r) => r.label),
      w - 36,
    ) + 24;
  const cell = (w - 24) / 2;
  const rowH = heightFor(lists.flat(), cell - 28) + 28;
  const group = Math.ceil(Math.max(...lists.map((r) => r.length)) / 2) * rowH + header + 24;
  each(items, (row, i) => {
    const line = Math.floor(i / columns);
    const count = Math.min(columns, items.length - line * columns);
    const x = ((i % columns) + (columns - count) / 2) * (w + 18);
    const top = y + line * (group + 18);
    const color = i % 2 ? accent : primary;
    box(x, top, w, group, paper, border, 12);
    box(x, top, w, header, i % 2 ? '#e8f5f3' : pale);
    text(x + w / 2, top + header / 2, row.label, w - 36, color, true, 2);
    const block = (group - header - 24) / Math.ceil(lists[i].length / 2);
    lists[i].forEach((name, j, list) => {
      const left = x + 12 + (j % 2) * cell;
      const pos = top + header + 12 + Math.floor(j / 2) * block;
      const span = j === list.length - 1 && j % 2 === 0 ? 2 * cell : cell;
      box(left + 5, pos + 5, span - 10, block - 10, paper, border, 6);
      text(left + span / 2, pos + block / 2, name, span - 28, ink, false, 2);
    });
  });
  y += Math.ceil(items.length / columns) * (group + 18);
  return bands.support ? band(y, '共享能力', bands.support, accent) - 16 : y - 18;
}

function delivery(p, { items }) {
  const { primary, dark, accent, pitch, box, text, arrow, each, heightFor, icon } = p;
  const h = 2 * pitch + 32;
  let y = pitch + 52,
    last;
  box(0, 0, width, y - 22, dark);
  for (const [cx, label] of [
    [174, '实施阶段'],
    [601, '重点任务'],
    [1015, '交付成果'],
  ])
    text(cx, (y - 22) / 2, label, 240, paper, true);
  each(items, (row, i) => {
    const names = listParts(row.detail);
    const cell = 530 / Math.min(2, names.length);
    const bh = heightFor(names, cell - 28) + 22;
    const block = Math.max(h, bh * Math.ceil(names.length / 2) + 14);
    const cy = y + block / 2;
    if (i) arrow(`M40 ${last + 32}V${cy - 34}`, 40, cy - 34, 90);
    last = cy;
    box(8, cy - 32, 64, 64, primary, 'none', 32);
    text(40, cy, serial(i), 52, paper, true);
    text(200, cy, row.label, 230, dark, true, 2);
    box(335, y, 530, block, pale);
    names.forEach((s, j) => {
      const left = j === names.length - 1 && !(j % 2) ? 600 : 335 + ((j % 2) + 0.5) * cell;
      text(
        left,
        cy + (Math.floor(j / 2) - (Math.ceil(names.length / 2) - 1) / 2) * bh,
        s,
        cell - 28,
        ink,
        false,
        2,
      );
    });
    arrow(`M865 ${cy}h36`, 901, cy, 0, accent);
    icon('交付', 933, cy, accent, 40);
    text(1068, cy, row.owner, 213, accent, true, 2);
    y += block + 18;
  });
  return y - 18;
}

function drawPanorama(kind, data, theme, style, preview) {
  const p = createPen(data.items, theme, style, preview);
  const render = {
    moduleExchange: drawModuleMap,
    domainTopology: drawModuleMap,
    scenarioPanorama: scenario,
    fourByTwo: architecture,
    techPanorama: architecture,
    aiPanorama: architecture,
    moduleWorkflow: workflow,
    governance,
    capabilityMap,
    deliveryRoute: delivery,
  }[kind];
  const bodyHeight = render(p, data, kind);
  const y = ['inside', 'both'].includes(style.caption) ? 114 : 32;
  const height = Math.ceil(bodyHeight + y + 34);
  return formatCanvas(`<g transform="translate(28 ${y})">${p.out.join('')}</g>`, data.title, theme, style, {
    height,
    kind,
  });
}
module.exports = { drawPanorama };
