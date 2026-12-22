const { listParts } = require('../../src/shared/utils/softwareFigures.mjs');

// 模块内部按行分步，可分叉、汇合或返回首步。安全域则用汇流线表示域内设备。
function panel(p, module, width, network) {
  const { pitch, primary, accent, ink, pale, border, paper, box, path, arrow, icon, text, heightFor } = p;
  const steps = listParts(module.detail).map((s) => (network ? [s] : s.split(/[+＋]/u).map((t) => t.trim())));
  const transfers = listParts(module.verb);
  const header = heightFor([module.label], width - 92) + 32;
  const left = module.feedback || network ? 52 : 18;
  const body = width - left - 18;
  const heights = steps.map((row) => heightFor(row, (body + 14) / row.length - (network ? 82 : 34)) + 18);
  const gap = network ? 16 : transfers.length ? pitch + 14 : 34;
  const foot = module.feedback ? pitch + 38 : 0;
  const height = header + heights.reduce((sum, n) => sum + n, 0) + gap * (steps.length - 1) + foot + 44;
  function paint(x, y, h) {
    box(x, y, width, h, paper, primary, 15, 3);
    box(x + 3, y + 3, width - 6, header - 3, pale, 'none', 12);
    icon(network ? '网络' : module.label, x + 38, y + header / 2, primary, 42);
    text(x + width / 2 + 23, y + header / 2, module.label, width - 92, primary, true, 2);
    const stepGap = gap + Math.min(30, (h - height) / Math.max(1, steps.length - 1));
    let top = y + header + 22 + (h - height - (stepGap - gap) * (steps.length - 1)) / 2;
    const center = x + left + body / 2;
    let previous, start;
    steps.forEach((row, j) => {
      const block = heights[j],
        w = (body + 14) / row.length - 14;
      const centers = row.map((_, i) => x + left + w / 2 + i * (w + 14));
      const mid = top + block / 2,
        junction = top - stepGap / 2;
      if (!j) start = mid;
      if (network) {
        if (j) path(`M${x + 26} ${previous.mid}V${mid}`, accent);
        path(`M${x + 26} ${mid}H${x + left}`, accent);
        box(x + 20, mid - 6, 12, 12, accent);
      } else if (j) {
        const old = previous.centers;
        // 并行两步各自延续，单步与并行之间使用直角分叉。
        if (old.length === centers.length) {
          centers.forEach((cx) => arrow(`M${cx} ${previous.bottom}V${top - 2}`, cx, top - 2, 90));
        } else {
          old.forEach((cx) => path(`M${cx} ${previous.bottom}V${junction}H${center}`));
          centers.forEach((cx) => arrow(`M${center} ${junction}H${cx}V${top - 2}`, cx, top - 2, 90));
        }
        if (transfers[j - 1]) {
          const label = transfers[j - 1];
          const lx = center + body / 4;
          // 传递说明留在单线右侧。分叉时在两支之间给说明保留白底。
          const parallel = centers.length > 1 || old.length > 1;
          const at = parallel ? center : lx;
          const space = body / 2 - 22;
          if (parallel) box(at - space / 2, junction - pitch / 2, space, pitch, paper, 'none', 0);
          text(at, junction, label, space - 4, accent);
        }
      }
      row.forEach((name, i) => {
        const cx = centers[i];
        box(cx - w / 2, top, w, block, network ? pale : paper, network ? border : primary, 6);
        if (network) icon(name, cx - w / 2 + 30, mid, primary, 32);
        text(cx + (network ? 18 : 0), mid, name, w - (network ? 68 : 20), ink, true, 2);
      });
      previous = { centers, bottom: top + block, mid };
      top += block + stepGap;
    });
    if (module.feedback) {
      const base = previous.bottom + pitch + 17;
      const exit = previous.centers.at(-1);
      arrow(
        `M${exit} ${previous.bottom}V${base}H${x + 24}V${start}H${x + left - 2}`,
        x + left - 2,
        start,
        0,
        accent,
        true,
      );
      text(center + body / 4, base - pitch / 2, module.feedback, body / 2 - 16, accent, true);
    }
  }
  return { height, paint };
}

// 连接只落在分组外框。同行走中央通道，邻行走行间通道，跨过中间行的路径绕外沿。
function drawModuleMap(p, { modules, items }, kind) {
  const { width, pitch, primary, accent, paper, draw, related, arrow, path, text, box, heightFor } = p;
  const cells = modules.map((module, i) => ({ module, i, row: Math.floor(i / 2), col: i % 2 }));
  if (cells.length % 2) cells.at(-1).single = true;
  const links = items.map((item, i) => {
    const from = cells.find((c) => c.module.label === item.from);
    const to = cells.find((c) => c.module.label === item.to);
    const [a, b] = from.row < to.row ? [from, to] : [to, from];
    const dashed = item.relation === '虚线';
    return {
      i,
      a,
      b,
      from,
      to,
      dashed,
      color: dashed ? accent : primary,
      name: String(i + 1).padStart(2, '0') + ' ' + item.label,
    };
  });
  // 跨两行的链路从对侧外沿绕行，把标签留在中央空白区域。
  const skip = links.filter((e) => e.b.row - e.a.row > 1);
  const rails = [0, 1].map((col) => skip.filter((e) => e.a.col !== col));
  const [outer, rightMargin] = rails.map((list) => (list.length ? 22 + 16 * list.length : 0));
  const corridor = 222;
  const w = (width - corridor - outer - rightMargin) / 2;
  const cx = outer + w + corridor / 2;
  const span = corridor - 22;
  const cross = links.filter(
    (e) => e.a.row < e.b.row && (e.a.col !== e.b.col || e.b.single || skip.includes(e)),
  );
  // 上下两端各自分配端口，留出直连标签的宽度，避免后画的折线穿过文字。
  const entersLeft = (e) => (e.b.single ? (skip.includes(e) ? !!e.a.col : !e.a.col) : !!e.b.col);
  for (const c of cells) {
    c.out = cross.filter((e) => e.a === c);
    c.in = cross.filter((e) => e.b === c).reverse();
    // 同一列下沿出线与下一行上沿进线不能落在同一个横坐标。
    const offset = c.single || !c.row ? 0 : cells[c.i - 2].out.length;
    for (const e of c.in) {
      e.entry = offset + c.in.filter((link) => entersLeft(link) === entersLeft(e)).indexOf(e);
    }
  }
  const rows = Array.from({ length: Math.ceil(cells.length / 2) }, (_, r) => {
    const pair = cells.filter((c) => c.row === r);
    const within = links.filter((e) => e.a.row === r && e.b.row === r);
    const across = links.filter((e) => e.a.row === r && e.b.row > r);
    const sides = pair
      .map((c) => {
        const group = across.filter((e) => e.a === c && !cross.includes(e));
        const reserve = (c.out.length + (group[0]?.b.in.length || 0)) * 17;
        return { group, inset: 24 + (c.col ? reserve : 0), available: w - 48 - reserve };
      })
      .filter((side) => side.group.length);
    const diagonal = across.filter((e) => cross.includes(e));
    const hop = skip.filter((e) => e.b.row === r + 1);
    return { pair, within, sides, diagonal, hop };
  });
  let y = 0;
  for (const row of rows) {
    const { pair, within, sides, diagonal, hop } = row;
    for (const c of pair) {
      c.x = c.single ? cx - w / 2 : outer + c.col * (w + corridor);
      c.y = y;
      c.panel = panel(p, c.module, w, kind === 'domainTopology');
    }
    const step =
      heightFor(
        within.map((e) => e.name),
        span,
      ) + 48;
    const h = Math.max(...pair.map((c) => c.panel.height), within.length * step + 40);
    pair.forEach((c) => {
      c.bottom = y + h;
      draw([...related(c.module.label), items.length + c.i], () => c.panel.paint(c.x, y, h));
    });
    within.forEach((e, i) =>
      draw(e.i, () => {
        const right = e.from.col === 0;
        const mid = y + h / 2 + (i - (within.length - 1) / 2) * step;
        const begin = right ? pair[0].x + w + 2 : pair[1].x - 2;
        const end = right ? pair[1].x - 4 : pair[0].x + w + 4;
        const at = mid + step / 2 - 18;
        arrow(`M${begin} ${at}H${end}`, end, at, right ? 0 : 180, e.color, e.dashed, 4);
        text(cx, mid - 12, e.name, span, e.color, true, 2);
      }),
    );
    y += h;
    // 先为每条跨行通路分配独立的边界端点，并记录稍后连接的下端。
    const sideDepth = Math.max(
      0,
      ...sides.map(({ group, available }) =>
        group.length > 2
          ? group.length * (pitch + 22) + 34
          : heightFor(
              group.map((e) => e.name),
              available / group.length - 14,
            ) + 68,
      ),
    );
    const channel =
      heightFor(
        diagonal.map((e) => e.name),
        span,
      ) + 32;
    row.gap = Math.max(38, sideDepth + diagonal.length * channel + hop.length * 24 + 18);
    row.sideDepth = sideDepth;
    row.channel = channel;
    if (row !== rows.at(-1)) y += row.gap;
  }

  function connect(e, points) {
    if (e.from !== e.a) points.reverse();
    const [x, y] = points.at(-1),
      [u, v] = points.at(-2);
    arrow(
      'M' + points.map((pt) => pt.join(' ')).join('L'),
      x,
      y,
      (Math.atan2(y - v, x - u) * 180) / Math.PI,
      e.color,
      e.dashed,
    );
  }
  for (const { pair, sides, diagonal, sideDepth, channel } of rows) {
    const bottom = pair[0].bottom;
    sides.forEach(({ group, inset, available }) =>
      group.forEach((e, i) =>
        draw(e.i, () => {
          const x = e.a.x + inset,
            top = e.b.y;
          if (group.length <= 2) {
            const cell = available / group.length;
            const port = x + (i + 0.5) * cell,
              mid = bottom + sideDepth / 2;
            connect(e, [
              [port, bottom + 3],
              [port, top - 3],
            ]);
            const labelH = heightFor([e.name], cell - 14) + 4;
            box(port - cell / 2 + 3, mid - labelH / 2, cell - 6, labelH, paper, 'none', 4);
            text(port, mid, e.name, cell - 14, e.color, true, 2);
          } else {
            const at = bottom + (i + 1) * (pitch + 22);
            const x1 = x + (group.length - 1 - i) * 12,
              x2 = x + available - i * 12;
            connect(e, [
              [x1, bottom + 3],
              [x1, at],
              [x2, at],
              [x2, top - 3],
            ]);
            text(x + available / 2, at - pitch / 2 - 6, e.name, available - 24 * group.length, e.color, true);
          }
        }),
      ),
    );
    diagonal.forEach((e, i) =>
      draw(e.i, () => {
        const at = bottom + sideDepth + channel * (i + 1) - 8;
        const bypass = skip.includes(e);
        const toCenter = e.b.single && !bypass;
        const port = (c, index, left) => c.x + (left ? 16 + index * 17 : w - 16 - index * 17);
        const x1 = port(e.a, e.a.out.indexOf(e), toCenter ? !e.a.col : e.a.col);
        const x2 = port(e.b, e.entry, entersLeft(e));
        const points = [
          [x1, bottom + 3],
          [x1, at],
        ];
        const labelX = toCenter ? (x1 + x2) / 2 : cx;
        if (bypass) {
          const offset = 12 + rails[1 - e.a.col].indexOf(e) * 16;
          const rail = e.a.col ? offset : width - offset;
          const next = rows[e.b.row - 1];
          const turn = e.b.y - 20 - next.hop.indexOf(e) * 24;
          points.push([rail, at], [rail, turn], [x2, turn]);
        } else points.push([x2, at]);
        points.push([x2, e.b.y - 3]);
        connect(e, points);
        text(labelX, at - channel / 2, e.name, span, e.color, true, 2);
      }),
    );
  }
  return y;
}
module.exports = { drawModuleMap };
