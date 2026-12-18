// 坐标与图元只在本地确定。图中文字在 bidFigure.validate 中统一清洗。
const advanced = {
  branch:
    '条件分支流程图。第一项 label 为判断问题，后续每项 label 为分支条件，detail 为对应处理动作。至少两个分支。',
  exchange: '多向数据流图。用 from、to 表示原文发送与接收系统，label 为数据项，detail 为数据内容。双向各列一条。',
  integration: '系统集成关系图。用 from、to 表示调用与被调用系统，label 为接口，detail 为集成方式。',
  zones: '分区网络部署图。用 from、to 表示源和目标安全域，label 为设备或链路，detail 为边界管控措施。',
  disaster: '容灾双中心架构图。用 from、to 表示主备站点，label 为服务或同步链路，detail 为复制或切换措施。',
  hierarchy: '多级组织架构图。每项 parent 为上级 label，唯一根节点的 parent 为空，按层级列出部门和职责。',
  matrix: '矩阵关系图。label 为行名称，links 为本行对应列的名称列表，全图共 2 至 6 列，detail 概括该行职责。',
  roadmap: '技术路线图。按时间提取阶段名称、技术实施任务与里程碑成果。',
};
const { softwareMode, isSoftwareKind, directedKinds } = require('../../src/shared/utils/softwareFigures.mjs');
const directed = new Set(directedKinds);
const { figureThemeColors: themes } = require('../../src/shared/utils/figureDocument.mjs');
const fonts = {
  yahei: 'Microsoft YaHei,PingFang SC,sans-serif',
  song: 'SimSun,Songti SC,serif',
  hei: 'SimHei,Heiti SC,sans-serif',
  deng: 'DengXian,PingFang SC,sans-serif',
};
const pick = (v, choices) => (choices.includes(v) ? v : choices[0]);
function normalizeStyle(input = {}) {
  const s = input || {};
  return {
    font: pick(s.font, Object.keys(fonts)),
    size: pick(s.size, [9, 10, 11, 12]),
    look: pick(s.look, ['flat', 'technical', 'depth', 'academic']),
    aspect: pick(s.aspect, ['auto', 'wide', 'classic', 'portrait']),
    caption: pick(s.caption, ['outside', 'inside', 'word', 'both']),
    numbering: pick(s.numbering, ['continuous', 'chapter']),
    ...(typeof s.color === 'string' && /^#[a-f\d]{6}$/i.test(s.color) && { color: s.color }),
  };
}
function palette(theme, style) {
  if (theme === 'mono') return ['#242424', '#484848', '#333333', '#545454', '#424242', '#222222'];
  const base = style.color || (Object.hasOwn(themes, theme) ? themes[theme] : themes.software);
  const rgb = base.match(/[a-f\d]{2}/gi).map((h) => parseInt(h, 16));
  // 白字背景保持足够深，其他层次使用同一色相。
  const factor = Math.min(1, 115 / (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114));
  return [1, 0.74, 0.9, 0.58, 0.82, 0.66].map(
    (k) =>
      '#' +
      rgb
        .map((v) =>
          Math.round(v * k * factor)
            .toString(16)
            .padStart(2, '0'),
        )
        .join(''),
  );
}
// 外观放在画布层，正文图元保留原始几何与颜色。旧图再次换样式时只读取内容组，
// 不叠加上一次的网格、渐变、阴影，也不把旧 SVG 的 CSS 带进来。
function artwork(body, look, primary, width, height, kind) {
  if (look === 'flat') return { body, backdrop: '' };
  const { load } = require('cheerio');
  const $ = load('<g>' + body + '</g>', { xmlMode: true });
  const rules = [],
    defs = [];
  let backdrop = '';
  const ink = '#242424';
  const mix = (hex, target, ratio) =>
    '#' +
    hex
      .slice(1)
      .match(/../g)
      .map((h) =>
        Math.round(parseInt(h, 16) * (1 - ratio) + target * ratio)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  const coloredPaper = (strength) => mix(primary, 255, 1 - strength);
  const gradients = new Map();
  function gradient(hex, light) {
    if (gradients.has(hex)) return gradients.get(hex);
    const key = 'ybTone' + gradients.size;
    const a = light ? '#ffffff' : mix(hex, 255, 0.14);
    const b = light ? coloredPaper(0.15) : mix(hex, 0, 0.34);
    defs.push(
      `<linearGradient id="${key}" x2="0%" y2="100%"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`,
    );
    rules.push(`.${key}{fill:url(#${key})}`);
    gradients.set(hex, key);
    return key;
  }
  if (look === 'technical') {
    defs.push(
      `<pattern id="ybGrid" patternUnits="userSpaceOnUse" width="32" height="32"><path d="M0 32V0H32" fill="none" stroke="${coloredPaper(0.23)}" stroke-width="1.75"/></pattern>`,
    );
    backdrop = `<rect width="100%" height="100%" fill="${coloredPaper(0.045)}"/><rect width="100%" height="100%" fill="url(#ybGrid)"/><rect x="12" y="12" width="${width - 24}" height="${height - 24}" fill="none" stroke="${coloredPaper(0.45)}" stroke-width="2"/>`;
    rules.push(`.ybPanel{rx:0;ry:0;stroke:${primary};stroke-width:2.5px}.ybPaper{fill:${coloredPaper(0.14)}}`);
  } else if (look === 'depth') {
    defs.push(
      `<filter id="ybLift" x="-30%" y="-40%" width="160%" height="200%" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="6" stdDeviation="0.5" flood-color="${primary}" flood-opacity=".45"/><feDropShadow dx="1" dy="7" stdDeviation="6" flood-color="${primary}" flood-opacity=".22"/></filter>`,
    );
    backdrop = `<rect width="100%" height="100%" fill="${coloredPaper(0.085)}"/>`;
    rules.push(
      '.ybRaised{filter:url(#ybLift)}.ybPanel{stroke:white;stroke-opacity:.55;stroke-width:1.5px;rx:14px;ry:14px}',
    );
  } else if (look === 'academic') {
    rules.push(
      `.ybPanel{fill:white;rx:0;ry:0;stroke:${ink};stroke-width:1.7px}.ybHeading{fill:${coloredPaper(0.065)};stroke:${primary}}.ybInk{fill:${ink}}`,
    );
    rules.push('.ybMeasure{fill-opacity:.65;rx:0;ry:0} .ybAxis{stroke-dasharray:8 6;stroke:#acacac}');
    if (kind === 'trend' || kind === 'bars') $('path[stroke="#dbe5f2"]').addClass('ybAxis');
    backdrop = `<path d="M32 15H${width - 32}M32 ${height - 15}H${width - 32}" stroke="${ink}" stroke-width="2"/>`;
  }
  // 柱高、占比色块及小标记具有数据含义，保留其几何、对比度和系列颜色。
  const panels = [];
  $('rect,circle,ellipse,polygon,path').each((_, node) => {
    const el = $(node);
    const raw = el.attr('fill');
    const fill = raw === 'white' || raw === '#fff' ? '#ffffff' : raw || '';
    if (!/^#[a-f0-9]{6}$/i.test(fill)) return;
    const light = fill
      .slice(1)
      .match(/../g)
      .every((h) => parseInt(h, 16) > 175);
    const w = Number(el.attr('width')),
      h = Number(el.attr('height'));
    const bar = (kind === 'bars' || kind === 'gantt') && !light && node.name === 'rect';
    if (bar && look === 'academic') el.addClass('ybMeasure');
    if (node.name === 'rect' && w >= 55 && h >= 32 && !bar) {
      el.addClass('ybPanel');
      if (light && look === 'technical') el.addClass('ybPaper');
      if (look === 'academic' && !light) {
        const x = Number(el.attr('x')),
          y = Number(el.attr('y'));
        panels.push({ x, y, w, h });
        el.addClass('ybHeading');
      }
      if (look === 'depth' && h >= 55) el.addClass('ybRaised');
    }
    if (look === 'depth' && (fill !== '#ffffff' || el.hasClass('ybPanel'))) el.addClass(gradient(fill, light));
  });
  if (panels.length) {
    $('text').each((_, node) => {
      const el = $(node);
      if (!/^(white|#fff|#ffffff)$/i.test(el.attr('fill'))) return;
      const x = Number(el.attr('x')),
        y = Number(el.attr('y'));
      if (panels.some((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)) el.addClass('ybInk');
    });
  }
  return {
    body: $('g').first().html(),
    backdrop: '<defs>' + defs.join('') + '<style>' + rules.join('') + '</style></defs>' + backdrop,
  };
}
function formatCanvas(body, title, theme, style, bounds) {
  const [primary] = palette(theme, style);
  const top = ['inside', 'both'].includes(style.caption);
  const h = bounds.height,
    w = 1240;
  const ratio = { wide: 16 / 9, classic: 4 / 3, portrait: 3 / 4 }[style.aspect];
  const width = ratio ? Math.max(w, Math.round(h * ratio)) : w;
  const height = ratio ? Math.max(h, Math.round(w / ratio)) : h;
  const fill = theme === 'mono' ? '#171717' : '#182b46';
  const head = top
    ? bounds.header ||
      '<path d="M50 38v47" stroke="' +
      primary +
      '" stroke-width="9"/><text x="76" y="75" font-size="' +
      (title.length > 30 ? 32 : 36) +
      '" font-weight="bold" fill="' +
      fill +
      '">' +
      title +
      '</text>'
    : '';
  const styled = artwork(body, style.look, primary, width, height, bounds.kind);
  let content = head + styled.body;
  if (theme === 'mono')
    content = content.replace(/#[a-f0-9]{6}/gi, (hex) => {
      const [a, b, c] = hex
        .slice(1)
        .match(/../g)
        .map((x) => parseInt(x, 16));
      return (
        '#' +
        Math.round(0.299 * a + 0.587 * b + 0.114 * c)
          .toString(16)
          .padStart(2, '0')
          .repeat(3)
      );
    });
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" font-family="' +
    fonts[style.font] +
    '" data-primary="' +
    primary +
    '">' +
    `<rect width="${width}" height="${height}" fill="white"/>` +
    styled.backdrop +
    '<g transform="translate(' +
    (width - w) / 2 +
    ' ' +
    (height - h) / 2 +
    ')">' +
    content +
    '</g></svg>'
  );
}
function instructions(direction, options = {}) {
  direction = (direction || '').replace(/^针对原图「[^」]*」重绘。/, '');
  const intent = require('../../src/shared/utils/expansionDirections.mjs').directionDetails(direction);
  const names = [
    ['branch', /条件分支|判断流程/],
    ['exchange', /多向数据流|双向数据流/],
    ['integration', /系统集成关系/],
    ['disaster', /容灾双中心|双中心容灾|两地三中心/],
    ['zones', /分区网络部署|安全域部署/],
    ['hierarchy', /多级组织/],
    ['matrix', /矩阵关系|关系矩阵|追踪矩阵/],
    ['roadmap', /技术路线图/],
    ['sequence', /时序图|序列图/],
    ['swimlane', /泳道图/],
    ['architecture', /系统架构图/],
    ['gantt', /甘特图/],
    ['flow', /流程图/],
    ['dataflow', /数据流(向)?图/],
    ['cards', /卡片图/],
    ['mesh', /多节点.*拓扑/],
    ['network', /星[形型].*拓扑/],
    ['org', /组织架构图/],
    ['mindmap', /思维导图/],
    ['cycle', /闭环图/],
    ['fishbone', /鱼骨图/],
    ['bars', /柱状图/],
    ['trend', /折线图/],
    ['share', /占比环图/],
    ['timeline', /时间轴图/],
    ['rack', /机柜图/],
    ['pyramid', /金字塔图/],
    ['ring', /环形图/],
    ['funnel', /漏斗图/],
    ['wbs', /工作分解图/],
    ['exploded', /分层拆解图/],
    ['cluster', /集群部署图/],
    ['iso', /等轴测架构图/],
    ['modules', /组件标注图/],
    ['diagram', /技术分层图/],
    ['info', /信息图/],
  ];
  const explicit = softwareMode(intent.figureDirection) || names.find(([, re]) => re.test(intent.figureDirection))?.[0];
  const paired = options.paired ?? intent.flowTable;
  const kind = options.kind && options.kind !== 'auto' ? options.kind : explicit;
  if (paired && isSoftwareKind(kind) && !directed.has(kind)) throw Error('逐线说明表需要包含发送方和接收方，请选择 DFD 数据流图、时序图或协作图。');
  return {
    kind: paired && !directed.has(kind) ? 'sequence' : kind,
    paired,
    participants: options.participants || intent.participants,
  };
}
function checkEvidence(kind, items, source) {
  const src = source.normalize('NFKC').replace(/\s/g, '');
  const warnings = [];
  if (directed.has(kind)) {
    const actors = [...new Set(items.flatMap((row) => [row.from, row.to]))];
    if (
      actors.length < 2 ||
      actors.length > 6 ||
      actors.some((name) => !src.includes(name.normalize('NFKC').replace(/\s/g, '')))
    )
      throw Error('请从正文逐字提取 2 至 6 个参与方');
    const path = (a, b) =>
      [
        '→',
        '->',
        '向',
        '发送到',
        '发送至',
        '调用',
        '上报至',
        '传输至',
        '转发至',
        '推送至',
        '返回给',
        '同步至',
        '接入',
        '请求',
      ].some((v) => src.includes((a + v + b).normalize('NFKC').replace(/\s/g, '')));
    for (const [i, row] of items.entries()) {
      if (row.from === row.to) throw Error('交互双方需为不同参与方');
      if (!path(row.from, row.to)) {
        if (path(row.to, row.from)) throw Error('第 ' + (i + 1) + ' 条连线方向与原文相反');
        warnings.push('连线 ' + (i + 1) + ' 的方向需要核对');
      }
    }
  }
  if (kind === 'gantt') {
    const phrases = src.split(/[。；;，,\n]/);
    for (const row of items) {
      const period = row.period.normalize('NFKC').replace(/\s/g, '');
      const label = row.label.normalize('NFKC').replace(/\s/g, '');
      const exact = phrases.filter((t) => t.includes(label));
      if (
        exact.some((t) => t.match(/\d+(?:天|周|月)?(?:至|到|[-~—])第?\d+(?:天|周|月)/)) &&
        !exact.some((t) => t.includes(period))
      )
        throw Error('甘特图阶段与原文工期不匹配，请核对“' + row.label + '”');
      if (!exact.some((t) => t.includes(period))) warnings.push(row.label + ' 的工期对应关系需要核对');
    }
  }
  return warnings;
}

// 顺序图采用独立消息行。拓扑关系按端点分栏，回路走不同的行，折线不会穿过消息文字。
// 每个预览图元按原始图稿行号定位。共享端点关联多行，同名消息仍独立。
// 正式绘图按原顺序直接输出，不保存这些分组和编辑状态。
function previewLayers(output, items, preview) {
  function draw(index, paint) {
    const keys = Array.isArray(index) ? index : [index];
    if (!preview || !keys.length || !keys.every(Number.isInteger)) return paint();
    output.push('<g data-edit-item="' + keys.join(' ') + '">');
    paint();
    output.push('</g>');
  }
  function each(rows, paint, identify) {
    if (!preview) return rows.forEach(paint);
    rows.forEach((row, i) => draw(identify ? identify(row, i) : i, () => paint(row, i)));
  }
  const related = (name, fields = ['from', 'to']) =>
    items.flatMap((row, i) => fields.some((field) => row[field] === name) ? [i] : []);
  return { draw, each, related };
}
function adaptive(kind, items, title, theme, style, preview) {
  const canvas = [],
    colors = palette(theme, style),
    ink = theme === 'mono' ? '#202020' : '#172e49';
  const { each, draw, related } = previewLayers(canvas, items, preview);
  const n = items.length,
    primary = colors[0],
    pale = theme === 'mono' ? '#efefef' : '#edf3f8';
  // 小规模图保留各自的原生几何特征，超出横向空间后切换纵向。
  if (n >= 3 && n <= 5 && style.aspect !== 'portrait' && ['timeline', 'architecture'].includes(kind)) return;
  const size = Math.ceil((style.size * 1240) / (style.aspect === 'portrait' ? 348 : 390)),
    leading = size + 8;
  const head = ['both', 'inside'].includes(style.caption);
  let y = head ? 130 : 48;
  const identifier = (i) => String(i + 1).padStart(2, '0');
  const rect = (x, y, w, h, c = primary, r = 10) =>
    canvas.push(
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '" fill="' + c + '"/>',
    );
  const path = (d, c = primary, width = 4) =>
    canvas.push(
      '<path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="' + width + '" stroke-linejoin="round"/>',
    );
  const arrow = (x, to, y, c = primary) => {
    const sign = Math.sign(to - x);
    path(
      'M' + x + ' ' + y + 'H' + to + 'm' + -sign * 15 + ' -10l' + sign * 15 + ' 10l' + -sign * 15 + ' 10',
      c,
      4,
    );
  };
  function lines(s, width, fs = size) {
    let str = '',
      used = 0;
    const rows = [];
    for (const ch of s) {
      const gap = (/[a-z0-9 .-]/.test(ch) ? 0.65 : 1) * fs;
      if (used + gap > width && str) {
        rows.push(str);
        str = '';
        used = 0;
      }
      str += ch;
      used += gap;
    }
    return rows.concat(str);
  }
  function label(x, cy, s, width, c = ink, bold = false, fs = size) {
    const rows = lines(s, width, fs);
    rows.forEach((row, i) =>
      canvas.push(
        '<text font-size="' +
          fs +
          '" font-weight="' +
          (bold ? 'bold' : 'normal') +
          '" text-anchor="middle" fill="' +
          c +
          '" x="' +
          x +
          '" y="' +
          (cy + fs * 0.34 + (i - (rows.length - 1) / 2) * (fs + 8)) +
          '">' +
          row +
          '</text>',
      ),
    );
  }
  function tile(x, y, w, h, c, text, bold = true) {
    rect(x, y, w, h, c);
    label(x + w / 2, y + h / 2, text, w - 24, c === pale ? ink : 'white', bold);
  }
  const height = (s, w) => lines(s, w - 24).length * leading + 22;
  if (kind === 'integration' || kind === 'exchange') {
    // 逐行显示两个端点，复用同色、同侧的参与方标识，来回传递时反转箭头。
    const actors = [...new Set(items.flatMap((row) => [row.from, row.to]))];
    each(items, (row, i) => {
      const reversed = actors.indexOf(row.from) > actors.indexOf(row.to);
      const a = reversed ? row.to : row.from,
        b = reversed ? row.from : row.to;
      const h = Math.max(126, height(a, 310), height(b, 310), height(row.detail, 484) + 80);
      const c = colors[actors.indexOf(row.from)];
      if (kind === 'integration') {
        tile(42, y, 310, h, pale, a);
        tile(888, y, 310, h, pale, b);
        rect(42, y, 9, h, colors[actors.indexOf(a)], 3);
        rect(1189, y, 9, h, colors[actors.indexOf(b)], 3);
        arrow(reversed ? 886 : 352, reversed ? 352 : 886, y + 84, c);
        rect(415, y + 6, 410, 62, c);
        label(620, y + 37, identifier(i) + ' ' + row.label, 396, 'white', true, Math.min(size, 33));
        label(620, y + 85 + (h - 85) / 2, row.detail, 506, ink, false, Math.min(30, size));
      } else {
        tile(42, y, 310, h, colors[actors.indexOf(a)], a);
        tile(888, y, 310, h, colors[actors.indexOf(b)], b);
        const lineY = y + 64;
        arrow(reversed ? 878 : 362, reversed ? 362 : 878, lineY, c);
        label(620, y + 28, identifier(i) + ' ' + row.label, 512, c, true);
        label(620, (lineY + y + h) / 2, row.detail, 510);
      }
      y += h + 22;
    });
  } else if (directed.has(kind)) {
    const actors = [...new Set(items.flatMap((item) => [item.from, item.to]))];
    const step = 1150 / actors.length;
    const coord = (actor) => 45 + (actors.indexOf(actor) + 0.5) * step;
    const hh = Math.max(86, ...actors.map((a) => height(a, step - 10)));
    const pitch = n > 9 ? Math.max(98, leading + 58) : kind === 'sequence' ? 112 : 122;
    if (kind === 'disaster') {
      // 主备站点用独立机房图元，明确同步方向。箭头仅来自给定消息。
      for (const [i, actor] of actors.entries()) {
        const x = coord(actor);
        for (let j = 0; j < 3; j++) {
          rect(x - 53, y + 29 * j, 106, 24, colors[i], 4);
          rect(x - 42, y + 8 + 29 * j, 12, 8, 'white', 2);
        }
      }
      y += 103;
    }
    const rowTop = y + hh;
    for (const [i, a] of actors.entries()) {
      const x = coord(a);
      if (kind !== 'sequence')
        rect(x - step / 2 + 5, rowTop - 12, step - 10, n * pitch + 22, i % 2 ? '#f5f8fb' : pale, 0);
      if (kind === 'zones' && i)
        canvas.push(
          '<path d="M' +
            (x - step / 2) +
            ' ' +
            y +
            'v' +
            (hh + n * pitch) +
            '" stroke="' +
            primary +
            '" stroke-dasharray="9 7" stroke-width="2"/>',
        );
      draw(related(a), () => tile(x - step / 2 + 5, y, step - 10, hh, colors[i], a));
      path('M' + x + ' ' + rowTop + 'v' + pitch * n, '#a1b3c6', 2);
    }
    y = rowTop;
    each(items, (row, i) => {
      const a = coord(row.from),
        b = coord(row.to),
        c = colors[actors.indexOf(row.from)];
      const msg = identifier(i) + '  ' + row.label;
      const text = msg + '    ' + row.detail;
      const w = Math.min(1110, Array.from(text).length * size + 30);
      const x = Math.max(w / 2 + 48, Math.min(1192 - w / 2, (a + b) / 2));
      rect(x - w / 2, y + 10, w, leading + 8, 'white', 6);
      const measured = lines(text, 1110);
      if (measured.length > 1) {
        // 大字号下分列显示，同时保留整个消息的首尾。
        label(253, y + 15 + leading / 2, msg, 390, c, true, 29);
        label(823, y + 15 + leading / 2, row.detail, 700, ink, false, Math.min(size, 34));
      } else label(x, y + 15 + leading / 2, text, 1110, c, true);
      rect(a - 6, y + pitch - 40, 12, 12, c, 6);
      arrow(a, b, y + pitch - 34, c);
      y += pitch;
    });
  } else if (kind === 'matrix') {
    const cols = [...new Set(items.flatMap((row) => row.links))];
    if (cols.length < 2 || cols.length > 6) throw Error('矩阵需要 2 至 6 个不同列名');
    const w = 852 / cols.length;
    const hh = Math.max(92, ...cols.map((s) => height(s, w - 4)));
    tile(46, y, 290, hh, primary, '对应关系');
    cols.forEach((s, i) => tile(343 + w * i, y, w - 4, hh, colors[i], s));
    y += hh + 6;
    each(items, (row) => {
      const h = Math.max(84, height(row.label, 290));
      tile(46, y, 290, h, pale, row.label);
      cols.forEach((s, i) => {
        const x = 343 + w * i;
        rect(x, y, w - 4, h, pale, 4);
        if (row.links.includes(s)) path('M' + (x + w / 2 - 17) + ' ' + (y + h / 2) + 'l12 12l22 -26', primary, 7);
      });
      y += h + 5;
    });
  } else if (kind === 'hierarchy') {
    const visited = new Set(),
      roots = items.filter((r) => !r.parent);
    if (roots.length !== 1) throw Error('组织架构需有且只有一个无上级的根部门');
    function visit(row, level, parentY) {
      if (visited.has(row) || level > 5) throw Error('请核对上级部门，最多支持六层且不能循环');
      visited.add(row);
      const x = 48 + level * 58;
      const h = Math.max(88, height(row.label, 390), height(row.detail, 1130 - x - 390));
      const mid = y + h / 2;
      draw(items.indexOf(row), () => {
        if (level) path('M' + (x - 31) + ' ' + parentY + 'V' + mid + 'H' + x, primary, 3);
        tile(x, y, 390, h, colors[level], row.label);
        tile(x + 398, y, 1192 - x - 398, h, pale, row.detail, false);
      });
      y += h + 21;
      items.filter((r) => r.parent === row.label).forEach((c) => visit(c, level + 1, mid + h / 2));
    }
    visit(roots[0], 0);
    if (visited.size !== n) throw Error('上级部门不存在或包含循环关系');
  } else if (kind === 'branch') {
    const first = items[0],
      h = Math.max(124, height(first.label, 714) + 26);
    draw(0, () => {
      path('M206 ' + (y + h / 2) + 'L300 ' + y + 'H940L1034 ' + (y + h / 2) + 'L940 ' + (y + h) + 'H300Z', primary);
      label(620, y + h / 2, first.label, 610, primary, true);
    });
    y += h;
    path('M620 ' + y + 'v30H74v32');
    y += 60;
    each(items.slice(1), (row, i) => {
      const rh = Math.max(103, height(row.label, 338), height(row.detail, 652));
      path('M74 ' + y + 'V' + (y + (i === n - 2 ? rh / 2 : rh + 20)) + 'M74 ' + (y + rh / 2) + 'H128');
      tile(126, y, 338, rh, colors[i], row.label);
      arrow(465, 536, y + rh / 2);
      tile(545, y, 647, rh, pale, row.detail, false);
      y += rh + 20;
    }, (_, i) => i + 1);
  } else if (
    kind === 'roadmap' ||
    kind === 'timeline' ||
    kind === 'flow' ||
    kind === 'dataflow' ||
    kind === 'cards' ||
    kind === 'diagram' ||
    kind === 'architecture'
  ) {
    const flow = ['flow', 'dataflow'].includes(kind);
    if ((flow || kind === 'cards') && n <= 4 && style.aspect !== 'portrait') {
      const w = 1160 / n,
        gap = flow ? 44 : 16;
      const h = Math.max(118, ...items.map((row) => height(row.label, w - gap)));
      const dh = Math.max(190, ...items.map((row) => height(row.detail, w - 18)));
      y += 72;
      each(items, (row, i) => {
        const x = 40 + w * i;
        const col = colors[i % colors.length];
        rect(x + w / 2 - 34, y - 74, 68, 53, pale, 26);
        label(x + w / 2, y - 48, identifier(i), 72, col, true);
        if (kind === 'dataflow') {
          rect(x + gap / 2, y, w - gap, h, col, 42);
          label(x + w / 2, y + h / 2, row.label, w - gap - 24, 'white', true);
        } else tile(x + gap / 2, y, w - gap, h, col, row.label);
        if (flow && i < n - 1) arrow(x + w - gap / 2 + 4, x + w + gap / 2 - 4, y + h / 2);
        tile(x + 9, y + h + 18, w - 18, dh, pale, row.detail, false);
      });
      y += h + dh + 80;
    } else {
      each(items, (row, i) => {
        const h = Math.max(102, height(row.label, 354), height(row.detail, 658));
        const mid = y + h / 2,
          col = colors[i % colors.length];
        if (kind === 'roadmap' || kind === 'timeline' || flow) {
          if (i < n - 1) path('M85 ' + mid + 'v' + (h / 2 + 30), primary, 4);
          if (i) path('M85 ' + (y - 12) + 'V' + (mid - 36) + (flow ? 'm-10 -14l10 14l10 -14' : ''), primary, 4);
        }
        rect(48, mid - 36, 74, 72, col, kind === 'roadmap' ? 12 : 36);
        label(85, mid, identifier(i), 74, 'white', true);
        if (kind === 'dataflow') {
          rect(151, y, 354, h, col, 42);
          label(328, mid, row.label, 330, 'white', true);
        } else tile(151, y, 354, h, col, row.label);
        tile(514, y, 678, h, pale, row.detail, false);
        y += h + 18;
      });
    }
  } else return;
  return formatCanvas(canvas.join(''), title, theme, style, { height: Math.ceil(y) + 44 });
}
// 旧版只有 SVG 和 PNG。仅复制本地模板允许的图元与几何属性，不接收或执行前端提交的标记。
function legacyImage(file, theme, style, edited, title, preview = false) {
  const fs = require('node:fs'),
    { load } = require('cheerio');
  if (!fs.existsSync(file)) throw Error('缺少 SVG 源文件，请重新绘制此图。');
  const $ = load(fs.readFileSync(file, 'utf8'), { xmlMode: true });
  const root = $('svg').first();
  const group = root.children('g').first();
  const updated =
    group.length && group.attr('transform')?.startsWith('translate(') && !root.children('text').length;
  const base = updated ? group : root;
  const bar = base.children('path').first(),
    heading = base.children('text').first();
  if ((!updated && !heading.length) || !root.length) throw Error('旧版 SVG 缺少标题，请重新绘制此图。');
  // 两代本地模板的标题坐标不同。重新打开保存过的旧图时也要能识别标题。
  const hasTitle = !updated || ['76,75', '83,81'].includes([heading.attr('x'), heading.attr('y')].join(','));
  const old = hasTitle ? bar.attr('stroke') : root.attr('data-primary');
  const originalTitle = hasTitle ? heading.text() : '';
  if (!updated) root.children('rect').first().remove();
  const tags = new Set('svg g defs path polyline polygon rect line circle ellipse text tspan'.split(' '));
  const attrs = new Set(
    'x y x1 y1 x2 y2 cx cy d r rx ry width height points transform viewBox fill fill-opacity stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linejoin opacity font-size font-weight text-anchor textLength lengthAdjust dominant-baseline'.split(
      ' ',
    ),
  );
  const [color] = palette(theme, style);
  root.find('*').each((_, node) => {
    if (!tags.has(node.name)) {
      $(node).remove();
      return;
    }
    for (const [key, val] of Object.entries(node.attribs)) {
      if (key === 'font-family' && val === 'sans-serif' && style.font === 'yahei') continue;
      if (!attrs.has(key) || /url\s*\(|[<>{};\\]|:/i.test(val)) $(node).removeAttr(key);
      else if ((val === old || Object.values(themes).includes(val)) && ['fill', 'stroke'].includes(key))
        $(node).attr(key, color);
    }
  });
  let header;
  if (hasTitle) {
    if (title && title === originalTitle && heading.attr('x') === '83' && heading.attr('y') === '81') {
      header = $.xml(bar) + $.xml(heading);
    }
    heading.remove();
    bar.remove();
  }
  // 旧模板中每个 text 已有独立坐标。只替换文字，保留图元、顺序和折行。
  const labels = base
    .find('text')
    .toArray()
    .filter((node) => !$(node).children().length && $(node).text().trim());
  if (edited !== undefined && (!Array.isArray(edited) || edited.length !== labels.length))
    throw Error('原图文字已变化，请重新打开图稿。');
  const legacyText = labels.map((node, i) => {
    const el = $(node),
      before = el.text();
    if (preview) el.attr('data-edit-item', String(i));
    if (!edited || edited[i] === before) return before;
    const value = edited[i];
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > Math.max(before.length, 64) ||
      /[<>\x00-\x1f]/.test(value)
    )
      throw Error('请检查第 ' + (i + 1) + ' 处文字。');
    const width = (s) => Array.from(s).reduce((n, c) => n + (/[\u0000-\u007f]/.test(c) ? 0.6 : 1), 0);
    const size = Number(el.attr('font-size')) || 16;
    const max = Number(el.attr('textLength')) || Math.ceil(width(before) * size);
    if (width(value) * size > max) {
      el.attr({ textLength: String(max), lengthAdjust: 'spacingAndGlyphs' });
    }
    el.text(value);
    return value;
  });
  return { originalTitle, hasTitle, legacyText, header, primary: old, body: base.html() || '' };
}
module.exports = {
  legacyImage,
  advanced,
  directed,
  normalizeStyle,
  palette,
  formatCanvas,
  adaptive,
  previewLayers,
  checkEvidence,
  instructions,
  themes,
  fonts,
};
