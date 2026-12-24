const { balanceLastLine } = require('./figureTextLines.cjs');
// 只将经过字段校验的内容交给绘图函数。内部编号用于布局，不把正文当作 SVG 或坐标。
const {
  softwareFigures,
  figureItemLimits,
  listParts,
} = require('../../src/shared/utils/softwareFigures.mjs');
const { palette, formatCanvas, previewLayers } = require('./bidFigureStudio.cjs');
const unique = (values) => [...new Set(values)];
const endpoints = (items) => unique(items.flatMap((i) => [i.from, i.to]));
const num = (i) => String(i + 1).padStart(2, '0');
function validateSoftware(raw, kind, clean) {
  const def = softwareFigures[kind],
    { min, max } = figureItemLimits(kind);
  if (!Array.isArray(raw.items) || raw.items.length < min || raw.items.length > max)
    throw Error(`${def.name}需要 ${min === max ? min : min + ' 至 ' + max} 项`);
  function readFields(fields, input, location) {
    const item = {};
    for (const { key, label, choices, optional, max, count } of fields) {
      const value = input?.[key];
      if (optional && !value) {
        item[key] = '';
        continue;
      }
      if (choices) {
        if (!value && !input?.target && ['er', 'umlClass'].includes(kind)) {
          item[key] = choices[0];
          continue;
        }
        if (!choices.includes(value)) throw Error(`${location}的${label}请选择${choices.join('、')}`);
        item[key] = value;
      } else {
        try {
          item[key] = clean(value, max);
        } catch {
          throw Error(`请检查${location}的${label}，最多 ${max} 字。`);
        }
        if (count) {
          const parts = listParts(item[key]);
          if (!parts.length || parts.length > count || parts.some((s) => [...s].length > 12))
            throw Error(`${location}的${label}请用顿号分隔，最多 ${count} 项，每项 1 至 12 字。`);
          item[key] = parts.join('、');
        }
      }
    }
    return item;
  }
  const items = raw.items.map((input, i) => ({
    detail: '',
    ...readFields(def.fields, input, `第 ${i + 1} 项`),
  }));
  const extra = {};
  if (def.bands) extra.bands = readFields(def.bands, raw.bands, '图稿');
  if (def.moduleFields) {
    if (!Array.isArray(raw.modules) || raw.modules.length < 2 || raw.modules.length > 6)
      throw Error('请填写 2 至 6 个模块或安全域。');
    extra.modules = raw.modules.map((input, i) => {
      const row = readFields(def.moduleFields, input, `第 ${i + 1} 个分组`);
      if (kind === 'moduleExchange') {
        const steps = listParts(row.detail),
          verbs = listParts(row.verb);
        if (
          !steps.length ||
          steps.length > 6 ||
          steps.some((step) => {
            const nodes = step.split(/[+＋]/u);
            return nodes.length > 2 || nodes.some((s) => !s.trim() || [...s.trim()].length > 12);
          })
        )
          throw Error(`「${row.label}」需要 1 至 6 步，每步最多两个并行节点，每个节点 1 至 12 字。`);
        if (row.verb && (verbs.length !== steps.length - 1 || verbs.some((s) => [...s].length > 10)))
          throw Error(
            `「${row.label}」有 ${steps.length} 步，需填写 ${steps.length - 1} 项传递内容，每项最多 10 字，也可全部留空。`,
          );
        if (row.feedback && steps.length === 1) throw Error('至少两个步骤才能添加返回首步的反馈。');
      }
      return row;
    });
    const names = new Set(extra.modules.map((r) => r.label));
    if (names.size !== extra.modules.length) throw Error('模块或安全域的名称不能重复。');
    if (endpoints(items).some((name) => !names.has(name)))
      throw Error('连线两端请选择已列出的模块或安全域。');
    if (endpoints(items).length !== names.size) throw Error('请为每个模块或安全域至少设置一条跨组连线。');
  }
  const labels = new Set(items.map((r) => r.label));
  if (!def.directed && kind !== 'state' && kind !== 'useCase' && labels.size !== items.length)
    throw Error('图中名称不能重复。');
  if (kind === 'useCase' && unique(items.map((r) => r.owner + '\n' + r.label)).length !== items.length)
    throw Error('同一角色与用例的关联重复。');
  if (def.directed || kind === 'state') {
    if (endpoints(items).length > 6) throw Error('请将涉及的对象或状态控制在 6 个以内。');
    if (items.some((r) => r.from === r.to)) throw Error('连线的起点和终点须不同。');
  }
  if (kind === 'dfd') {
    const roles = new Map();
    for (const row of items) {
      if (![row.fromType, row.toType].includes('处理'))
        throw Error('数据流须经过处理，不能直接连接两个外部实体或数据存储。');
      for (const key of ['from', 'to']) {
        const type = row[key + 'Type'];
        if (roles.has(row[key]) && roles.get(row[key]) !== type)
          throw Error(`请统一「${row[key]}」的数据流节点类型。`);
        roles.set(row[key], type);
      }
    }
  }
  for (const [i, r] of items.entries()) {
    if (r.target && (!labels.has(r.target) || r.target === r.label))
      throw Error(`请为「${r.label}」选择图中的其他节点。`);
    if (kind === 'bpmn' || kind === 'activity') {
      if (!r.detail) r.target = '';
      if (r.detail && (r.target || '') === (items[i + 1]?.label || ''))
        throw Error('请为条件成立和不成立选择不同的去向。');
    }
    if (r.verb && !r.target) r.verb = '';
  }
  if (['er', 'umlClass'].includes(kind) && !items.some((r) => r.target))
    throw Error('请至少指定一条有依据的关系。');
  if (kind === 'umlClass') {
    for (const start of items) {
      const seen = new Set();
      let node = start;
      while (node?.target && node.relation === '继承') {
        if (seen.has(node)) throw Error('类之间不能循环继承。');
        seen.add(node);
        node = items.find((r) => r.label === node.target);
      }
    }
  }
  return { items, ...extra, ...(def.subject && { subject: clean(raw.subject || '本系统', 16) }) };
}

function drawSoftware(kind, items, title, subject, theme, style, preview, printRows = false) {
  const colors = palette(theme, style);
  const primary = colors[0],
    accent =
      theme === 'mono' ? '#535353' : style.color ? colors[1] : theme === 'engineering' ? '#23538c' : '#147b73';
  const ink = '#172e49',
    pale = '#edf3fa',
    tint = '#edf7f5',
    border = '#94aac4',
    paper = '#ffffff';
  const size = Math.ceil((style.size * 1240) / 390);
  const out = [];
  const { draw, each, related } = previewLayers(out, items, preview);
  const path = (d, c = primary, w = 3, fill = 'none', dash = '') =>
    out.push(
      `<path d="${d}" fill="${fill}" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="' + dash + '"' : ''}/>`,
    );
  const box = (x, y, w, h, fill = paper, r = 8, stroke = 'none', sw = 2) =>
    out.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
    );
  const dot = (x, y, r, fill, stroke = 'none', width = 3) =>
    out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`);
  const length = (s, fs = size) =>
    Array.from(s).reduce((n, ch) => n + (/[a-z\d .:()-]/.test(ch) ? 0.63 : 1) * fs, 0);
  function txt(x, y, s, w, c = ink, bold = false, fs = size) {
    if (!s) return;
    const fit = length(s, fs) > w ? ` textLength="${w}" lengthAdjust="spacingAndGlyphs"` : '';
    out.push(
      `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${fs}" font-weight="${bold ? 'bold' : 'normal'}" fill="${c}"${fit}>${s}</text>`,
    );
  }
  function lines(s, w, fs = size) {
    const rows = [];
    let row = '';
    for (const ch of s) {
      if (row && length(row + ch, fs) > w) {
        rows.push(row);
        row = '';
      }
      row += ch;
    }
    if (row) rows.push(row);
    return balanceLastLine(rows, line => length(line, fs) <= w);
  }
  function block(x, y, s, w, c = ink, bold = false, fs = size) {
    const rows = lines(s, w, fs);
    if (rows.length > 2) return txt(x, y, s, w, c, bold, fs);
    rows.forEach((str, i) => txt(x, y + (i - (rows.length - 1) / 2) * (fs + 10), str, w, c, bold, fs));
  }
  function actor(x, y) {
    dot(x, y - 39, 17, paper, primary, 5);
    path(`M${x} ${y - 22}v40m-34 -27h68M${x - 26} ${y + 48}l26 -30 26 30`, primary, 5);
  }
  function arrowhead(x, y, angle = 0, color = primary, type = 'solid') {
    const shape =
      type === 'hollow'
        ? 'M0 0L-27 -14V14Z'
        : type === 'diamond' || type === 'filled'
          ? 'M0 0L-17 -10 -34 0 -17 10Z'
          : type === 'open'
            ? 'M-17 -10L0 0 -17 10'
            : 'M0 0L-18 -8V8Z';
    const fill = type === 'open' ? 'none' : ['hollow', 'diamond'].includes(type) ? paper : color;
    out.push(
      `<path transform="translate(${x} ${y}) rotate(${angle})" d="${shape}" stroke="${color}" stroke-width="3" fill="${fill}" stroke-linejoin="round"/>`,
    );
  }
  function arrow(x, y, x2, y2, color = primary, type = 'solid', dash = '') {
    path(`M${x} ${y}L${x2} ${y2}`, color, 3, 'none', dash);
    arrowhead(x2, y2, (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI, color, type);
  }
  const n = items.length;
  function functions() {
    const span = 1160 / n;
    const lists = items.map((item) => item.detail.split(/[、,，；;]/).filter(Boolean));
    const slots = Math.max(...lists.map((a) => a.length));
    if (slots > 5 || lists.some((list) => !list.length))
      throw Error('每个模块需有 1 至 5 个子功能，请合并相近项。');
    box(356, 0, 528, 82, primary, 14);
    txt(620, 41, subject, 492, 'white', true);
    const center = (i) => 40 + span * (i + 0.5);
    path(`M620 82V124M${center(0)} 124H${center(n - 1)}`, border, 4);
    each(items, (row, i) => {
      const x = center(i),
        left = x - span / 2 + 8,
        w = span - 16,
        color = i % 2 ? accent : primary;
      path(`M${x} 124V166`, border, 4);
      box(left, 166, w, 100, color);
      block(x, 216, row.label, w - 16, 'white', true);
      lists[i].forEach((s, j) => {
        const y = 288 + j * 94;
        path(`M${left + 15} ${j ? y - 57 : y - 22}V${y + 37}h17`, color, 3);
        dot(left + 15, y + 37, 4, color);
        box(left + 32, y, w - 32, 74, i % 2 ? tint : pale, 7);
        txt(left + 16 + w / 2, y + 37, s, w - 46, ink);
      });
    });
    return 266 + slots * 94;
  }
  function systemContext() {
    const rows = Math.ceil(n / 2),
      step = Math.max(210, 540 / rows);
    const h = step * rows;
    box(421, 0, 398, h, pale, 20, border);
    path(`M441 26H799M441 ${h - 26}H799`, border, 2, 'none', '8 8');
    box(442, 40, 356, h - 80, primary, 15);
    block(620, h / 2, subject, 322, 'white', true);
    each(items, ({ label, detail, role, direction }, i) => {
      const left = i % 2 === 0,
        x = left ? 134 : 1106,
        y = (Math.floor(i / 2) + 0.5) * step;
      if (role === '用户') {
        actor(x, y - 28);
        txt(x, y + 57, label, 240, ink, true);
      } else {
        box(x - 110, y - 51, 220, 102, tint, 9, accent, 3);
        block(x, y, label, 202, ink, true);
      }
      const a = left ? 249 : 991,
        b = left ? 441 : 799;
      path(`M${a} ${y}H${b}`, accent);
      if (direction !== '输出') arrowhead(b, y, left ? 0 : 180, accent);
      if (direction !== '输入') arrowhead(a, y, left ? 180 : 0, accent);
      block((a + b) / 2, y - 51, detail, 176, ink, false, Math.min(size, 30));
    });
    return h;
  }
  function useCases() {
    const roles = unique(items.map((i) => i.owner)),
      cases = unique(items.map((i) => i.label));
    const h = Math.max(500, roles.length * 175, cases.length * 124);
    const row = (list, name) => 83 + ((list.indexOf(name) + 0.5) * h) / list.length;
    box(496, 0, 697, h + 85, 'none', 6, primary, 3);
    txt(845, 41, subject, 640, primary, true);
    path('M496 82H1193', border, 2);
    each(items, (r) => path(`M185 ${row(roles, r.owner) - 29}L606 ${row(cases, r.label)}`, border, 3));
    each(roles, (name) => {
      const y = row(roles, name);
      actor(145, y - 20);
      txt(145, y + 58, name, 245, ink, true);
    }, (name) => related(name, ['owner']));
    each(cases, (name) => {
      const y = row(cases, name);
      out.push(
        `<ellipse cx="845" cy="${y}" rx="240" ry="46" stroke="${accent}" stroke-width="3" fill="${tint}"/>`,
      );
      txt(845, y, name, 414, ink, true);
    }, (name) => related(name, ['label']));
    return h + 85;
  }
  function sequence() {
    const actors = endpoints(items);
    const pitch = 1160 / actors.length,
      cx = (name) => 40 + (actors.indexOf(name) + 0.5) * pitch;
    const hh = 106,
      step = Math.max(119, 2 * size + 64),
      end = hh + step * n + 25;
    each(actors, (name, i) => {
      const x = cx(name);
      path(`M${x} ${hh}V${end}`, border, 3, 'none', '10 8');
      box(x - pitch / 2 + 6, 0, pitch - 12, hh, i % 2 ? accent : primary, 6);
      block(x, hh / 2, name, pitch - 24, 'white', true);
    }, (name) => related(name));
    each(items, (r, i) => {
      const a = cx(r.from),
        b = cx(r.to),
        sign = Math.sign(b - a),
        cy = hh + (i + 0.6) * step;
      const reply = r.relation === '返回',
        color = reply ? accent : primary;
      const msg = `${num(i)}  ${r.label}`;
      const w = Math.min(950, Math.max(length(msg), length(r.detail)) + 32);
      const x = Math.max(24 + w / 2, Math.min(1216 - w / 2, (a + b) / 2));
      const y = cy - size / 2 - 20;
      box(x - w / 2, y - size * 0.68, w, size + 10, paper, 4);
      txt(x, y, msg, w - 18, color, true);
      arrow(
        a + sign * 10,
        cy,
        b - sign * 10,
        cy,
        color,
        r.relation === '调用' ? 'solid' : 'open',
        reply ? '11 7' : '',
      );
      for (const px of [a, b]) box(px - 10, cy - 17, 20, 35, px === a ? paper : pale, 1, color, 3);
      if (r.detail) {
        const dy = cy + size / 2 + 19;
        box(x - w / 2, dy - size * 0.66, w, size + 10, paper, 4);
        txt(x, dy, r.detail, w - 18, ink);
      }
    });
    return end;
  }
  // 每位业务角色一条纵向泳道。退回、跳转走任务区外侧，避免穿过任务正文。
  function bpmn() {
    const owners = unique(items.map((r) => r.owner));
    const left = 48,
      lane = 1020 / owners.length,
      taskWidth = Math.min(lane - 20, 366);
    const cx = (r) => left + (owners.indexOf(r.owner) + 0.5) * lane;
    let y = 224;
    const yy = items.map((r) => {
      const at = y;
      y += r.detail ? 268 : 174;
      return at;
    });
    const end = y - 50,
      bottom = end + 48,
      last = cx(items[n - 1]);
    owners.forEach((owner, i) => {
      const x = left + lane * i;
      box(x, 0, lane, bottom, i % 2 ? '#f3f8fa' : '#f5f8fd', 0, border, 1);
      draw(related(owner, ['owner']), () => {
        box(x + 2, 0, lane - 4, 86, i % 2 ? accent : primary, 2);
        txt(x + lane / 2, 43, owner, lane - 22, 'white', true);
      });
    });
    const start = cx(items[0]);
    dot(start, 124, 19, paper, accent, 4);
    arrow(start, 143, start, yy[0] - 49, accent);
    let branch = 0;
    each(items, (r, i) => {
      const x = cx(r),
        at = yy[i],
        next = items[i + 1] ? cx(items[i + 1]) : last;
      const edgeY = items[i + 1] ? yy[i + 1] - 50 : end - 26;
      const gateway = at + 111;
      const from = r.detail ? gateway + 28 : at + 49,
        turn = from + (edgeY - from) * 0.5;
      path(`M${x} ${from}V${turn}H${next}V${edgeY}`, primary);
      arrowhead(next, edgeY, 90);
      if (r.detail) {
        arrow(x, at + 49, x, gateway - 28);
        path(`M${x} ${gateway - 28}l28 28 -28 28 -28 -28Z`, accent, 3, paper);
        path(`M${x - 9} ${gateway - 9}l18 18m0 -18l-18 18`, accent, 4);
        const to = items.findIndex((item) => item.label === r.target),
          dest = to < 0 ? end : yy[to] - 68;
        const right = 1104 + branch++ * 20,
          destX = to < 0 ? last + 25 : cx(items[to]);
        path(`M${x + 28} ${gateway}H${right}V${dest}H${destX}`, accent, 3);
        arrowhead(destX, dest, 180, accent);
        txt(x + 42, gateway + 32, '是', 42, primary, true, 29);
        txt(x + 67, gateway - 24, '否', 42, accent, true, 29);
      }
    });
    each(items, (r, i) => {
      const x = cx(r),
        at = yy[i];
      box(x - taskWidth / 2, at - 48, taskWidth, 96, paper, 17, primary, 3);
      txt(x, at - (r.detail ? 22 : 0), r.label, taskWidth - 25, ink, true);
      if (r.detail) txt(x, at + 21, r.detail + '？', taskWidth - 20, accent, false, Math.min(29, size));
    });
    dot(last, end, 24, paper, primary, 7);
    return bottom;
  }
  function graph() {
    if (printRows && kind === 'deployment') {
      // 分散的部署节点横排会压缩整幅图。按部署单元分行，保留环境和所有关联目标。
      let y = 0;
      const pitch = size + 9;
      each(items, (r, i) => {
        const left = lines(r.label, 290);
        const owner = lines(r.owner || '', 290);
        const detail = lines(r.detail, r.target ? 466 : 785);
        const target = lines(r.target || '', 250);
        const verb = r.target ? lines(r.verb || '', 250) : [];
        const h = Math.max(3, left.length + owner.length, detail.length, target.length + verb.length) * pitch + 42;
        const col = i % 2 ? accent : primary;
        const mid = y + h / 2;
        function column(x, w, header, body, color) {
          let cy = mid - (header.length + body.length - 1) * pitch / 2;
          for (const line of header) { txt(x, cy, line, w, color, true); cy += pitch; }
          for (const line of body) { txt(x, cy, line, w, ink); cy += pitch; }
        }
        box(38, y, 850 + (r.target ? 0 : 314), h, i % 2 ? tint : pale, 8, col);
        column(206, 290, left, owner, col);
        box(380, y+10, r.target ? 496 : 810, h-20, paper);
        column(r.target ? 628 : 785, r.target ? 466 : 785, [], detail, col);
        if (r.target) {
          path('M888 '+mid+'h44', col, 3);
          box(932, y, 270, h, paper, 8, col);
          column(1067, 250, target, verb, col);
        }
        y += h + 22;
      });
      return y - 22;
    }
    if (printRows && kind === 'collaboration') {
      // 密集协作图按原消息顺序逐行显示，重复端点，避免将多条回路挤在同一对节点之间。
      const pitch = size + 9;
      function wrap(text, max) {
        const rows = lines(text, max);
        if (rows.length !== 2) return rows;
        const chars = Array.from(text);
        let best = Infinity;
        for (let cut = 1; cut < chars.length; cut++) {
          const a = chars.slice(0, cut).join(''), b = chars.slice(cut).join('');
          const aw = length(a), bw = length(b);
          if (aw > max || bw > max) continue;
          const word = /[a-z0-9-]$/i.test(a) && /^[a-z0-9-]/i.test(b);
          const score = Math.abs(aw - bw) + (word ? max : 0);
          if (score < best) {
            best = score;
            rows[0] = a;
            rows[1] = b;
          }
        }
        return rows;
      }
      let y = 0;
      for (const [i, item] of items.entries()) {
        const label = wrap(num(i) + '  ' + item.label, 536);
        const detail = wrap(item.detail, 536);
        const from = wrap(item.from, 258), to = wrap(item.to, 258);
        const center = (label.length + detail.length) * pitch + 26;
        const h = Math.max(center, Math.max(from.length, to.length) * pitch + 30);
        const mid = y + h / 2;
        const axis = mid + (label.length - detail.length) * pitch / 2;
        for (const [x, rows, fill, color] of [[181, from, pale, primary], [1059, to, tint, accent]]) {
          const bh = rows.length * pitch + 24;
          box(x - 144, mid - bh / 2, 288, bh, fill, 8, color, 3);
          rows.forEach((line, j) => txt(x, mid + (j - (rows.length - 1) / 2) * pitch, line, 258, ink, true));
        }
        arrow(337, axis, 903, axis, primary, 'open');
        label.forEach((line, j) => txt(620, axis - 12 - (label.length - j - .5) * pitch, line, 536, primary, true));
        detail.forEach((line, j) => txt(620, axis + 12 + (j + .5) * pitch, line, 536));
        y += h;
        if (i < items.length - 1) {
          path('M37 ' + (y + 13) + 'h1166', border, 1);
          y += 26;
        }
      }
      return y;
    }

    const dagre = require('dagre');
    const nodes = new Map(),
      edges = [];
    const start = Symbol(),
      end = Symbol();
    const node = (id, shape, width, height, data = {}) => nodes.set(id, { shape, width, height, ...data });
    const messages = ['dfd', 'state', 'collaboration'].includes(kind);
    function edge(a, b, label = '', note = '', tip = 'solid', dash = '', item) {
      const width = label ? Math.max(64, Math.min(350, Math.max(length(label), length(note)) + 24)) : 0;
      if (!messages) item = nodes.get(a)?.i;
      edges.push({ a, b, label, note, tip, dash, item, width, height: label ? (note ? 2 * size + 29 : size + 20) : 0 });
    }
    const marker = (id) => node(id, id === start ? 'initial' : 'final', 46, 46);
    if (['er', 'umlClass', 'deployment'].includes(kind)) {
      items.forEach((r, i) => {
        const width = kind === 'deployment' ? 304 : 292;
        const parts = (s) => (s || '').split(/[、；;]/).filter(Boolean);
        const props = parts(r.detail),
          methods = parts(r.method);
        if (props.length > 6 || methods.length > 5) throw Error('单个节点最多展示 6 项属性和 5 个方法。');
        const h =
          kind === 'deployment'
            ? 246
            : 80 +
              (Math.max(1, props.length) + (r.method !== undefined ? Math.max(1, methods.length) : 0)) *
                (size + 16) +
              (kind === 'umlClass' ? 38 : 20);
        node(r.label, kind, width, h, { i, r, props, methods });
        if (!r.target) return;
        if (kind === 'er') edge(r.label, r.target, r.verb || r.relation, r.verb ? r.relation : '', 'er');
        if (kind === 'umlClass')
          edge(
            r.label,
            r.target,
            r.relation,
            '',
            { 继承: 'hollow', 关联: 'none', 组合: 'filled', 聚合: 'diamond', 依赖: 'open' }[r.relation],
            r.relation === '依赖' ? '10 7' : '',
          );
        if (kind === 'deployment') edge(r.label, r.target, r.verb, '', 'none');
      });
    } else if (kind === 'activity') {
      marker(start);
      marker(end);
      edge(start, items[0].label);
      items.forEach((r, i) => {
        node(r.label, 'action', 332, 94, { i });
        const next = items[i + 1]?.label || end;
        if (r.detail) {
          const gate = Symbol();
          node(gate, 'decision', 362, 146, { i, label: r.detail });
          edge(r.label, gate);
          edge(gate, next, '是');
          edge(gate, r.target || end, '否');
        } else edge(r.label, next);
      });
    } else {
      const roles = new Map();
      items.forEach((r) => {
        roles.set(r.from, r.fromType);
        roles.set(r.to, r.toType);
      });
      const actors = endpoints(items);
      let process = 0,
        store = 0;
      actors.forEach((actor, i) => {
        const shape = kind === 'dfd' ? roles.get(actor) : kind;
        if (shape === '处理') node(actor, shape, 198, 198, { i: ++process });
        else if (shape === '数据存储') node(actor, shape, 336, 106, { i: ++store });
        else node(actor, shape, Math.max(210, Math.min(360, length(actor) + 45)), 108, { i });
      });
      if (kind === 'state') {
        marker(start);
        edge(start, items[0].from);
        const done = actors.filter((a) => !items.some((r) => r.from === a));
        if (done.length) {
          marker(end);
          done.forEach((a) => edge(a, end));
        }
      }
      items.forEach((r, i) =>
        edge(
          r.from,
          r.to,
          (kind === 'collaboration' ? `${i + 1}. ` : '') + r.label,
          r.detail,
          kind === 'state' ? 'solid' : 'open',
          '',
          i,
        ),
      );
    }
    const flow = kind === 'activity' || kind === 'state';
    const ids = new Map([...nodes.keys()].map((key, i) => [key, 'node' + i]));
    function arrange(dir) {
      const g = new dagre.graphlib.Graph({ multigraph: true });
      g.setGraph({
        rankdir: dir,
        ranksep: flow ? 58 : dir === 'LR' ? 66 : 86,
        nodesep: 56,
        edgesep: 38,
        marginx: 12,
        marginy: 14,
      });
      for (const [id, data] of nodes) g.setNode(ids.get(id), { ...data, id });
      edges.forEach((e, i) => g.setEdge(ids.get(e.a), ids.get(e.b), { ...e, labelpos: 'c' }, String(i)));
      dagre.layout(g);
      const { width, height } = g.graph();
      const limit = style.aspect === 'wide' ? 620 : style.aspect === 'classic' ? 860 : 1370;
      const scale = Math.min(1160 / width, limit / height, 1.35);
      const ratio = width / height;
      // 少量实体并排展示，长链沿纵向排，避免只使用纸面中央的一个窄列。
      const packed = Math.min(1, (width * scale) / 1010);
      const score =
        scale *
        Math.pow(packed, flow || style.aspect === 'portrait' ? 0.3 : 1.25) *
        (1 - 0.08 * Math.abs(Math.log(ratio / (style.aspect === 'portrait' ? 0.75 : 1.55))));
      return { g, width, height, scale, score };
    }
    const { g, width, height, scale } = [arrange('LR'), arrange('TB')].sort((a, b) => b.score - a.score)[0];
    out.push(`<g data-layout-scale="${scale}" transform="translate(${(1240 - width * scale) / 2} 0) scale(${scale})">`);
    // Dagre 的端点默认落在矩形边缘，圆、判断菱形的箭头需改到实际轮廓。
    function endpoint(id, point) {
      const { x, y, width: w, height: h, shape } = g.node(ids.get(id)),
        dx = point.x - x,
        dy = point.y - y;
      const ratio =
        shape === 'decision'
          ? Math.abs((2 * dx) / w) + Math.abs((2 * dy) / h)
          : ['initial', 'final', '处理'].includes(shape)
            ? Math.hypot((2 * dx) / w, (2 * dy) / h)
            : 1;
      return { x: x + dx / ratio, y: y + dy / ratio };
    }
    const labels = [];
    each(g.edges(), (ref) => {
      const e = g.edge(ref),
        p = e.points;
      const last = p.length - 1;
      p[0] = endpoint(e.a, p[0]);
      p[last] = endpoint(e.b, p[last]);
      const color = e.label === '否' ? accent : primary;
      path('M' + p.map((pt) => `${pt.x} ${pt.y}`).join('L'), color, 3, 'none', e.dash);
      const angle = (pt, prev) => (Math.atan2(pt.y - prev.y, pt.x - prev.x) * 180) / Math.PI;
      if (e.tip === 'er') {
        const relation = g.node(ref.v).r.relation.split(':');
        [0, last].forEach((index, j) => {
          const pt = p[index],
            deg = angle(pt, p[index ? last - 1 : 1]);
          const d = relation[j] === '1' ? 'M-14 -11V11' : 'M0 -13L-20 0 0 13';
          out.push(
            `<path transform="translate(${pt.x} ${pt.y}) rotate(${deg})" fill="none" stroke="${color}" stroke-width="3" d="${d}"/>`,
          );
        });
      } else if (e.tip !== 'none') arrowhead(p[last].x, p[last].y, angle(p[last], p[last - 1]), color, e.tip);
      if (e.label) labels.push(e);
    }, (ref) => g.edge(ref).item);
    each(labels, (e) => {
      box(e.x - e.width / 2, e.y - e.height / 2, e.width, e.height, paper, 8);
      txt(e.x, e.y - (e.note ? (size + 9) / 2 : 0), e.label, e.width - 14, primary, true);
      if (e.note) txt(e.x, e.y + (size + 9) / 2, e.note, e.width - 14, ink);
    }, (e) => e.item);
    each(g.nodes(), (key) => {
      const { id, x, y, width: w, height: h, shape, r, props, methods, i, label } = g.node(key);
      const l = x - w / 2,
        t = y - h / 2,
        col = i % 2 ? accent : primary;
      switch (shape) {
        case 'initial':
          dot(x, y, 22, ink);
          break;
        case 'final':
          dot(x, y, 22, paper, ink, 4);
          dot(x, y, 14, ink);
          break;
        case 'action':
          box(l, t, w, h, i % 2 ? tint : pale, 36, col, 3);
          txt(x, y, id, w - 32, ink, true);
          break;
        case 'decision':
          path(`M${x} ${t}L${l + w} ${y} ${x} ${t + h} ${l} ${y}Z`, accent, 3, tint);
          txt(x, y, label, w * 0.64, ink, true);
          break;
        case '处理':
          dot(x, y, w / 2, pale, primary, 4);
          txt(x, y - 48, String(i) + '.0', 94, primary, true);
          path(`M${x - 68} ${y - 24}h136`, border, 2);
          block(x, y + 23, id, 161, ink, true);
          break;
        case '数据存储':
          box(l, t, w, h, tint, 0);
          path(`M${l + w} ${t}H${l}v${h}h${w}M${l + 71} ${t}v${h}`, accent, 4);
          txt(l + 36, y, 'D' + i, 59, accent, true);
          block(x + 36, y, id, w - 93, ink, true);
          break;
        case '外部实体':
          box(l, t, w, h, paper, 0, primary, 4);
          block(x, y, id, w - 24, ink, true);
          break;
        case 'state':
          box(l, t, w, h, i % 2 ? tint : pale, 27, col, 4);
          block(x, y, id, w - 27, ink, true);
          break;
        case 'collaboration':
          box(l, t, w, h, pale, 2, primary, 3);
          txt(x, y - 6, id, w - 28, ink, true);
          {
            const len = Math.min(length(id), w - 26);
            path(`M${x - len / 2} ${y + size * 0.56}h${len}`, ink, 2);
          }
          break;
        case 'deployment': {
          const right = l + w - 24;
          path(`M${l} ${t + 24}l24 -24h${w - 24}v${h - 24}l-24 24H${l}Z`, col, 3, i % 2 ? tint : pale);
          path(`M${l} ${t + 24}H${right}l24 -24M${right} ${t + 24}V${t + h}`, col, 3);
          txt(x - 12, t + 60, r.label, w - 56, col, true);
          if (r.owner) txt(x - 12, t + 118, r.owner, w - 60, ink);
          const sy = t + (r.owner ? 154 : 100);
          box(l + 19, sy, w - 62, t + h - sy - 14, paper, 4, col);
          txt(x - 12, (sy + t + h - 14) / 2, r.detail, w - 80);
          break;
        }
        case 'umlClass':
        case 'er': {
          const er = shape === 'er';
          box(l, t, w, h, paper, er ? 9 : 0, col, 3);
          box(l, t, w, 74, col, er ? 8 : 0);
          txt(x, t + 37, id, w - 25, 'white', true);
          let cy = t + 83 + (size + 16) / 2;
          for (const s of props) {
            if (er) dot(l + 19, cy, 5, col);
            txt(x + (er ? 8 : 0), cy, s, w - 47);
            cy += size + 16;
          }
          if (!er) {
            if (!props.length) cy += size + 16;
            path(`M${l} ${cy - (size + 16) / 2 + 10}h${w}`, col, 2);
            for (const s of methods) {
              txt(x, cy + 20, s, w - 28, col);
              cy += size + 16;
            }
          }
          break;
        }
      }
    }, (key) => {
      const { id, i } = g.node(key);
      return messages ? related(id) : i;
    });
    out.push('</g>');
    return Math.ceil(height * scale);
  }
  const h = (
    { functional: functions, bpmn, context: systemContext, useCase: useCases, umlSequence: sequence }[kind] ||
    graph
  )();
  const top = ['inside', 'both'].includes(style.caption) ? 125 : 42;
  const height = Math.max(435, Math.ceil(h + top + 48));
  const offset = top + (height - h - top - 48) / 2;
  return formatCanvas(`<g transform="translate(0 ${offset})">${out.join('')}</g>`, title, theme, style, {
    height,
    kind,
  });
}
module.exports = { validateSoftware, drawSoftware };
