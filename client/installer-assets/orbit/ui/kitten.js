'use strict';

// 宽高为 116 × 128 的虚拟画布，脚掌落在 (58, 104)，按 3 倍像素绘制。
function createKitten(canvas, Path2D = globalThis.Path2D) {
  const c = canvas.getContext('2d'),
    tau = 2 * Math.PI;
  const sin = Math.sin,
    cos = Math.cos,
    clamp = (v) => Math.max(0, Math.min(1, v));
  const smooth = (v) => {
    v = clamp(v);
    return v * v * (3 - 2 * v);
  };
  const mix = (a, b, k) => a + (b - a) * k;
  const white = '#f7fcff',
    ice = '#bce8ff',
    blue = '#79beef',
    ink = '#10275e';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  function dot(x, y, r, h, fill, angle = 0) {
    c.beginPath();
    c.ellipse(x, y, r, h, angle, 0, tau);
    c.fillStyle = fill;
    c.fill();
  }
  const paths = new Map();
  function path(d, fill, stroke, w) {
    let p = paths.get(d);
    if (!p) {
      p = new Path2D(d);
      paths.set(d, p);
    }
    if (fill) {
      c.fillStyle = fill;
      c.fill(p);
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = w;
      c.stroke(p);
    }
  }
  function line(x, y, u, v, r, s, color, w) {
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(u, v, r, s);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke();
  }
  function ramp(y, z, a, b) {
    const gradient = c.createLinearGradient(0, y, 0, z);
    gradient.addColorStop(0, a);
    gradient.addColorStop(1, b);
    return gradient;
  }
  function glint(x, y, r, color, theta = 0) {
    if (r < 0.02) return;
    c.save();
    c.translate(x, y);
    c.rotate(theta);
    c.scale(r, r);
    path('M0 -1 Q.1 -.11 .87 0 Q.1 .11 0 1 Q-.1 .11 -.87 0 Q-.1 -.11 0 -1', color);
    c.restore();
  }
  function heart(x, y, k, angle) {
    if (k <= 0) return;
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    c.rotate(angle);
    c.shadowColor = '#ff6bacb0';
    c.shadowBlur = 15;
    path(
      'M0 8 C-4 5 -11 0 -8 -5 Q-5 -10 0 -5 Q5 -10 8 -5 C11 0 4 5 0 8Z',
      ramp(-7, 8, '#ffb3d5', '#ff548e'),
      '#ffdcf2',
      0.9
    );
    c.shadowBlur = 0;
    dot(-5, -4, 1.4, 0.85, '#fff5fd', -0.65);
    c.restore();
  }
  function tail(x, y, t, pose) {
    const wiggle = sin(t) * 4;
    const tipX = x - 28 + wiggle + pose * 7,
      tipY = y - 17 + 4 * sin(t - 0.6) - pose * 4;
    const curve = new Path2D();
    curve.moveTo(x, y);
    curve.bezierCurveTo(x - 19, y + 1 + wiggle, x - 13, y - 16 + wiggle, tipX, tipY);
    c.lineWidth = 7;
    c.strokeStyle = ice;
    c.stroke(curve);
    c.lineWidth = 4;
    c.strokeStyle = white;
    c.stroke(curve);
    line(tipX, tipY, tipX - 7, tipY - 1, tipX - 7 + pose * 5, tipY - 5 - 2 * cos(t), blue, 6.6);
    dot(tipX - 6 + pose * 4, tipY - 5 - 2 * cos(t), 2, 1.6, ice);
  }
  function leg(x, y, phase, front, far, fold, air) {
    let u = ((phase % 1) + 1) % 1,
      back = far ? '#85b8e2' : ice,
      foot = far ? '#aedbfa' : white;
    const reach = u < 0.36 ? 7.2 - 40 * u : -7.2 * cos((Math.PI * (u - 0.36)) / 0.64);
    const lift = u < 0.36 ? 0 : Math.pow(sin((Math.PI * (u - 0.36)) / 0.64), 1.3);
    const px = x + reach * (1 - fold) + (front ? -5 : 5) * fold,
      py = -3.1 - lift * 7.6 * (1 - fold) - air * 1.8 - fold * 4;
    const kneeX = mix(x, px, 0.45) + (front ? -1 : 1) * (4 + lift * 2);
    line(x, y, kneeX, (y + py) * 0.5 - 1.4, px, py, back, 6.6);
    dot(px + 1.3, py, 4.8, 3.1, foot, (front ? 1 : -1) * lift * 0.25);
  }
  function paw(x, y, k) {
    c.save();
    c.translate(x, y);
    c.rotate(-0.36 - k * 0.3);
    dot(0, 0, 5.5, 6.1, white);
    dot(0, 1.2, 2.5, 1.95, '#f799af');
    for (let i = -1; i <= 1; i++) dot(i * 2.4, -2.45 + Math.abs(i) * 0.65, 0.84, 1.04, '#ff9ead');
    c.restore();
  }
  function head(x, y, tilt, side, joy, shut) {
    c.save();
    c.translate(x, y);
    c.rotate(tilt);
    const ear = ramp(-19, -6, '#c2e4ff', white);
    for (const sign of [-1, 1]) {
      c.save();
      c.scale(sign, 1);
      c.rotate(0.09 * joy * sign);
      path('M3 -10 Q11 -20 14 -18 Q17 -17 15 -3Z', ear, '#ebfaff', 1.2);
      path('M7 -10 Q12 -16 13 -15 Q14 -14 13 -7Z', '#ffabc5');
      c.restore();
    }
    const face = ramp(-13, 13, '#ecfaff', '#c7e9ff');
    path('M-16 -3 Q-14 -13 -2 -13 Q14 -14 16 -3 Q21 9 8 12 Q0 14 -9 12 Q-21 9 -16 -3Z', face, '#f6fcff', 1);
    path('M-14 1 Q-9 -4 -5 -2 Q0 -1 2 -7 Q6 -1 9 -2 Q16 -3 17 4 Q15 13 1 13 Q-14 13 -15 6Z', white);
    path('M-4 -12Q-3 -5 -1 -12M1 -12Q2 -7 4 -12', '#8fcefa');
    c.translate(side * 4, 0);
    for (const s of [-1, 1]) {
      const x = s * (6.75 - 0.7 * side);
      dot(x + s * 2.3, 5.3, 3.2, 1.65, joy > 0.2 ? '#ff97ad' : '#ffc1ce', s * -0.08);
      if (shut > 0.68) {
        line(x - 2.7, 2.15, x, 0.2 - joy * 2.9, x + 2.7, 2.15, ink, 1.65);
      } else {
        c.save();
        c.translate(x, 1.2);
        c.scale(1, 1 - shut);
        dot(0, 0, 2.05, 2.8, ink);
        dot(0.32, 1.45, 1.15, 0.84, '#336fc8');
        dot(0.55, -1, 0.88, 0.96, '#fff');
        c.restore();
      }
      const base = x + s * 5;
      if (s === -1 || side < 0.6) {
        line(base, 4, base + s * 4, 3, base + s * 7, 2, '#a0d9f5', 0.8);
        line(base, 6, base + s * 4, 6.5, base + s * 6.5, 7.5, '#a0d9f5', 0.8);
      }
    }
    path('M-1.5 3Q0 2.3 1.5 3L0 4.8Z', '#e77791');
    if (joy > 0.35) path('M-2 6Q0 11 2 6L0 5Z', '#ff91a9');
    path('M-3 5.4Q-1.7 7.8 0 4.5Q1.7 7.8 3 5.4', null, '#523047', 1);
    c.restore();
  }
  function scarf(x, y, p) {
    c.save();
    c.translate(x, y);
    path('M-9 -4Q-2 0 9 -4L8 1Q4 4 -1 6L-10 0Z', ramp(-4, 6, '#28e8f2', '#047cda'));
    glint(2 + 4 * p, 3, 3.6, '#ffe17a');
    c.restore();
  }
  function body(u, dance) {
    const leap = clamp(dance / 440),
      s = smooth((leap - 0.18) / 0.74);
    const bounce = Math.sin(tau * 2 * u - 0.72),
      jump = sin(leap * Math.PI);
    const cuddle = smooth((dance - 435) / 290) * (1 - smooth((dance - 1510) / 360));
    const rub = (0.5 - 0.5 * cos(((dance - 460) / 570) * tau)) * cuddle;
    const bob = 1.8 * bounce * (1 - s) + sin((dance - 440) * 0.022) * 1.5 * cuddle;
    const compress = Math.exp(-(((dance - 472) / 59) ** 2));
    const happy = clamp(cuddle * 1.8),
      wave = tau * u;
    const hx = mix(-12, -2, s),
      hy = mix(-15, -12, s) - bob;
    const sx = mix(9, 0, s),
      sy = mix(-17, -24, s) - bob;
    c.save();
    c.scale(1 + compress * 0.1, 1 - compress * 0.16);
    tail(hx - 1, hy + 2, wave * 0.52, s);
    if (s < 0.85) {
      leg(hx, hy, u + 0.5, false, true, s, jump);
      leg(sx, sy, u, true, true, s, jump);
    }
    const shade = ramp(hy - 14, -5, white, '#a1daf9');
    dot(-2, -16 - bob, 18 - 4 * s, 10 + 3 * s, shade, -0.06);
    dot(hx, hy, 9.5, 9.1, shade);
    if (s > 0.5) {
      dot(-8, -7.1, 7.3, 6.6, ice);
      dot(8, -7.1, 7.3, 6.6, ice);
      dot(0, -14, 10, 11, white);
    }
    if (s < 0.55) {
      leg(hx, hy, u, false, false, s, jump);
      leg(sx, sy, u + 0.5, true, false, s, jump);
      c.save();
      c.translate(sx - 1, sy - 6);
      c.rotate(0.12 * sin(wave));
      path('M0 0Q-9 3 -21 -4L-17 -1L-21 2Q-12 6 0 4Z', '#15c5ee');
      c.restore();
    } else {
      line(5, -17, 7, -10, 5, -4, '#e7f8ff', 7.5);
      dot(5, -3, 5, 3.1, white);
      if (cuddle < 0.05) {
        line(-6, -17, -7, -11, -5, -4, ice, 7.5);
        dot(-5, -3, 5, 3.1, white);
      }
    }
    scarf(sx, sy - 2, 1 - s);
    const tilt = (1 - s) * (0.04 + sin(wave * 2) * 0.045) - 0.35 * cuddle - 0.1 * rub + 0.09 * s * sin(dance * 0.008);
    const cx = mix(15, 0, s) - 3 * rub,
      cy = mix(-28, -35, s) - bob * 0.755 + 2 * rub;
    const blink = clamp(1 - Math.abs(((u + 0.7) % 4) - 2) / 0.115);
    head(cx, cy, tilt, 1 - s, happy, Math.max(blink * (1 - s), happy));
    if (cuddle > 0.045) {
      const px = mix(-5, -16, cuddle) + rub * 2.5,
        py = -4 - 22 * cuddle - 3.5 * rub;
      line(-6, -14, px - 3, -9 - 6 * cuddle, px, py, '#b5e1fc', 8.7);
      paw(px, py, rub);
    }
    c.restore();
    const h = clamp((dance - 720) / 1190);
    heart(
      19 + 6 * sin(h * 3),
      -43 - 40 * h,
      smooth(h * 5) * (1 - smooth((h - 0.59) / 0.41)) * (1 + 0.11 * sin(h * 16)),
      0.22 - 0.35 * h
    );
    if (dance > 700 && dance < 1750) {
      glint(-28, -44 + 3 * sin(h * 6), 4.3 * Math.max(0, sin(h * 4)), '#ffdd7b', 0.09);
      glint(35, -38, 3.5 * Math.max(0, sin(h * 6 - 0.6)), '#a5fbff', -0.1);
    }
  }
  return function draw(elapsed, dance, progress, still = false) {
    const t = still ? 0 : elapsed;
    const u = t * 0.00194 + dance * 0.00104;
    const leap = clamp(dance / 440),
      exit = smooth((dance - 1790) / 415);
    c.resetTransform();
    c.clearRect(0, 0, 348, 384);
    c.setTransform(3, 0, 0, 3, 174, 312);
    c.save();
    c.globalAlpha = (1 - exit) * (1 - 0.75 * sin(leap * Math.PI));
    dot(0, 0, 18, 2.2, '#69f4ff99');
    if (dance === 0 && !still) {
      for (let i = 0; i < 3; i++) {
        const a = (u * 1.2 + i / 3) % 1;
        if (progress > 0.1) {
          c.globalAlpha = (1 - a) * 0.87;
          glint(-28 - 24 * a, -3 - 11 * a, 2.4 * (1 - a), i === 0 ? '#fff5af' : '#9feeff', a);
        }
      }
    }
    c.restore();
    c.save();
    c.globalAlpha = 1 - exit;
    c.translate(0, -sin(leap * Math.PI) * 17 - 10 * exit);
    const size = 1 + 0.105 * smooth(leap) - 0.55 * exit;
    c.translate(0, -20 * exit);
    c.scale(size, size);
    body(u, dance);
    c.restore();
    if (dance > 1770) {
      const a = clamp((dance - 1770) / 580);
      c.globalAlpha = sin(a * Math.PI);
      for (let i = 0; i < 9; i++) {
        const theta = (i * tau) / 9,
          dist = 8 + 32 * a;
        glint(
          cos(theta) * dist,
          -25 + sin(theta) * dist - 14 * a,
          (i % 2 ? 2.3 : 4) * sin(Math.PI * a),
          ['#68f6ff', '#fff1b3', '#f6fbff'][i % 3],
          a * 1.1
        );
      }
      c.globalAlpha = 1;
    }
  };
}

// macOS 打包时复用同一套画法，截取小猫在箭头上奔跑的一帧。
if (typeof module !== 'undefined' && module.exports) module.exports = { createKitten };
