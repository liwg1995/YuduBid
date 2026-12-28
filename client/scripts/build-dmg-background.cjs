'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { Arch } = require('electron-builder');
const { createKitten } = require('../installer-assets/orbit/ui/kitten.js');

const WIDTH = 720;
const HEIGHT = 424;
const CHIP = { arm64: 'Apple 芯片', x64: 'Intel 芯片' };

// Finder 按背景图的 1× 像素尺寸设置窗口。图标及文件名全部由系统绘制。
function sky(c) {
  const base = c.createLinearGradient(100, 0, 480, HEIGHT);
  base.addColorStop(0, '#05152b');
  base.addColorStop(0.5, '#0b1c3e');
  base.addColorStop(1, '#0d1235');
  c.fillStyle = base;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  c.save();
  c.scale(WIDTH / 740, HEIGHT / 450);
  const pi = Math.PI,
    tau = 2 * pi;
  // 固定星点位置，普通屏与 Retina 切换时不会跳动。
  glow(303, 0, 380, '#1039679c');
  glow(96, 228, 258, '#00579c70');
  glow(740, 268, 342, '#53289f63');
  let seed = 941;
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  function glow(x, y, sz, color) {
    const g = c.createRadialGradient(x, y, 0, x, y, sz);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + '00');
    c.fillStyle = g;
    c.fillRect(x - sz, y - sz, sz * 2, sz * 2);
  }
  function spark(x, y, r, clr) {
    c.save();
    c.translate(x, y);
    glow(0, 0, r * 3.6, clr + '6a');
    c.fillStyle = '#f2ffff';
    c.beginPath();
    c.moveTo(0, -r);
    c.quadraticCurveTo(0.12 * r, -0.12 * r, 0.83 * r, 0);
    c.quadraticCurveTo(0.12 * r, 0.12 * r, 0, r);
    c.quadraticCurveTo(-0.12 * r, 0.12 * r, -0.83 * r, 0);
    c.quadraticCurveTo(-0.12 * r, -0.12 * r, 0, -r);
    c.fill();
    c.restore();
  }
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 330; i++) {
    const x = rand() * 740,
      y = rand() * 440;
    const a = rand(),
      b = rand();
    if (Math.abs(x - 370) < 170 && (y < 140 || y > 331)) continue;
    c.globalAlpha = 0.18 + 0.67 * a * a;
    c.fillStyle = ['#97ceff', '#f7f9ff', '#bcb3ff'][i % 3];
    c.beginPath();
    c.arc(x, y, 0.2 + 0.89 * b * b * b, 0, tau);
    c.fill();
  }
  c.globalAlpha = 1;
  function arc(cx, cy, w, h, ang, strength, start, end) {
    c.save();
    c.translate(cx, cy);
    c.rotate(ang);
    const g = c.createLinearGradient(-w, 0, w, 0);
    ['#64dfff77', '#8ddaff0a', '#ae98ff99'].forEach((s, k) => g.addColorStop(k / 2, s));
    c.lineWidth = 0.85;
    c.globalAlpha = strength;
    c.strokeStyle = g;
    c.beginPath();
    c.ellipse(0, 0, w, h, 0, start, end);
    c.stroke();
    c.restore();
  }
  arc(370, 227, 327, 80, -0.225, 0.67, 0, tau);
  arc(370, 219, 300, 75, 0.215, 0.37, 0, tau);
  arc(370, 227, 342, 83, -0.225, 0.2, 2.1, 5.88);
  function streak(x, y, w, angle, color) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    let g = c.createLinearGradient(-w, 0, 0, 0);
    g.addColorStop(0, color + '00');
    g.addColorStop(1, color + 'ce');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(-w, 0);
    c.lineTo(0, -0.72);
    c.lineTo(0, 0.72);
    c.fill();
    glow(0, 0, 9, color + '93');
    c.fillStyle = '#f3fcff';
    c.beginPath();
    c.arc(0, 0, 1.45, 0, tau);
    c.fill();
    c.restore();
  }
  streak(107, 87, 82, -0.42, '#5ecaff');
  streak(651, 335, 77, -0.51, '#b18cff');
  const G = c.createLinearGradient(0, 0, 740, 0);
  for (const [u, col] of [
    [0, '#21caff'],
    [0.19, '#107ec9'],
    [0.47, '#1b51a3'],
    [0.68, '#384dd9'],
    [0.88, '#886aff'],
    [1, '#b78cff'],
  ])
    G.addColorStop(u, col);
  const wave = (t, i) => {
    c.beginPath();
    if (!i) {
      c.moveTo(-28, 235 + 160 * t);
      c.bezierCurveTo(104, 410 - 166 * t, 244, 287 + 34 * t, 354, 326 + 21 * t);
      c.bezierCurveTo(515, 383 - 71 * t, 630, 233 + 80 * t, 775, 206 + 183 * t);
    } else {
      c.moveTo(-18, 314 + 113 * t);
      c.bezierCurveTo(117, 184 + 107 * t, 240, 367 + 51 * t, 417, 277 + 54 * t);
      c.bezierCurveTo(615, 181 + 74 * t, 685, 383 + 4 * t, 752, 322 - 97 * t);
    }
  };
  c.strokeStyle = G;
  c.lineWidth = 0.85;
  for (let j = 0; j < 2; j++) {
    for (let n = 0; n < 106; n++) {
      const t = n / 105;
      c.globalAlpha = (0.027 + Math.pow(1 - t, 4) * 0.044) * (j ? 0.35 : 0.95);
      wave(t, j);
      c.stroke();
    }
    c.globalAlpha = j ? 0.19 : 0.59;
    c.lineWidth = 1.15;
    wave(0, j);
    c.stroke();
    c.globalAlpha = j ? 0.11 : 0.25;
    c.lineWidth = 0.7;
    wave(0.045, j);
    c.stroke();
  }
  c.globalAlpha = 1;
  glow(2, 312, 130, '#00bcfb30');
  glow(724, 278, 138, '#8541ff37');
  [
    [67, 166, 4.4],
    [171, 49, 3.3],
    [598, 70, 5.6],
    [658, 155, 3.5],
    [62, 315, 5.2],
    [286, 155, 3.4],
    [538, 338, 3.2],
    [701, 271, 4.3],
    [329, 396, 2.7],
    [447, 184, 3.8],
  ].forEach(([x, y, r], i) => spark(x, y, r, i % 3 === 1 ? '#c8a6ff' : '#6beaff'));
  for (let i = 0; i < 16; i++) {
    const x = 303 + rand() * 43,
      y = 225 - rand() * 21;
    c.globalAlpha = rand() * 0.8;
    c.fillStyle = '#98faff';
    c.fillRect(x, y, 1.6, 1.6);
  }
  c.restore();
}

// Finder 在自定义图片上用黑字显示文件名，深色模式也是如此。
// 文件名由系统负责本地化与扩展名显示，这里只在图标下面铺一层浅色底。
function labelBackgrounds(c, { contents, iconSize }) {
  c.save();
  for (const { type, x, y } of contents) {
    const center = y + iconSize / 2 + 18;
    const width = type === 'file' ? 188 : 142;
    const tint = type === 'file' ? '#bdeaff' : '#dadbff';
    const g = c.createLinearGradient(0, center - 15, 0, center + 15);
    g.addColorStop(0, '#ffffffed');
    g.addColorStop(1, tint + 'e0');
    c.fillStyle = g;
    c.shadowColor = tint + '30';
    c.shadowBlur = 10;
    c.beginPath();
    c.roundRect(x - width / 2, center - 15, width, 30, 9);
    c.fill();
  }
  c.restore();
}

function lettering(c, product, chip, version) {
  c.save();
  c.textAlign = 'center';
  c.fillStyle = '#f7fbff';
  c.font = '600 30px "Hiragino Sans GB", Arial, sans-serif';
  c.strokeStyle = c.fillStyle;
  c.lineJoin = 'round';
  c.lineWidth = 0.42;
  c.letterSpacing = '1px';
  c.strokeText(product, WIDTH / 2, 80);
  c.fillText(product, WIDTH / 2, 80);
  c.letterSpacing = '0px';
  c.font = '500 13.5px Arial, "Hiragino Sans GB", sans-serif';
  const platform = 'macOS · ' + chip;
  const release = '版本 ' + version;
  const w1 = c.measureText(platform).width;
  const w2 = c.measureText(release).width;
  const pivot = (WIDTH + w1 - w2) / 2;
  c.textAlign = 'left';
  c.fillStyle = '#83e4ff';
  c.fillText(platform, pivot - 19 - w1, 115);
  c.save();
  c.translate(pivot - 39 - w1, 102);
  c.scale(0.66, 0.66);
  c.fill(
    new Path2D(
      'M17.1.8a5.3 5.3 0 0 1-4.9 5.45 5.2 5.2 0 0 1 1.3-3.64A5.9 5.9 0 0 1 17.1.8ZM20.86 8.29a4.77 4.77 0 0 0-2.32 4.02 4.8 4.8 0 0 0 2.94 4.41 12.4 12.4 0 0 1-1.56 3.23c-1.04 1.54-2.14 3.1-3.87 3.12-1.6.04-2.13-1-3.99-1-1.89 0-2.48.96-4.03 1.04-1.62.06-2.92-1.75-3.94-3.28C2 16.72.4 11 3.11 7.91 4.27 6.59 6 5.86 7.68 5.93c1.6.06 3.24 1.12 4.31 1.12 1.02 0 2.86-1.32 4.86-1.15a5.35 5.35 0 0 1 4.01 2.39Z',
    ),
  );
  c.restore();
  c.fillStyle = '#bbd9ff65';
  c.fillRect(pivot, 104, 1, 12);
  c.fillStyle = '#ffda8e';
  c.fillText(release, pivot + 39, 115);
  c.save();
  c.translate(pivot + 19, 102);
  c.scale(0.79, 0.79);
  c.strokeStyle = c.fillStyle;
  c.lineWidth = 1.5;
  c.stroke(new Path2D('M2.7 3H10l8 7.8-6.9 6.9L3 9.9Z'));
  c.beginPath();
  c.arc(6.8, 6.9, 1.2, 0, Math.PI * 2);
  c.fill();
  c.restore();
  c.textAlign = 'center';
  c.fillStyle = '#ebf6ff';
  c.font = '16px "Hiragino Sans GB", sans-serif';
  // Finder 首次打开时可能把标题栏和路径栏都计入窗口高度。
  const baseline = HEIGHT - 82;
  c.fillText('将左侧图标拖入右侧文件夹', WIDTH / 2, baseline);
  for (const direction of [-1, 1]) {
    const x = WIDTH / 2 + direction * 133;
    const line = c.createLinearGradient(x, 0, x + direction * 76, 0);
    line.addColorStop(0, '#75b4ed9c');
    line.addColorStop(1, '#75b4ed00');
    c.fillStyle = line;
    c.fillRect(x, baseline - 6, direction * 76, 1);
  }
  c.restore();
}

function arrow(c) {
  c.save();
  c.translate(WIDTH / 2, 225);
  const jet = c.createLinearGradient(-91, 0, 84, 0);
  jet.addColorStop(0, '#27cdff00');
  jet.addColorStop(0.4, '#66e5ff');
  jet.addColorStop(1, '#acfaff');
  c.shadowBlur = 14;
  c.shadowColor = '#44ceffbd';
  c.strokeStyle = jet;
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = 3.7;
  c.stroke(new Path2D('M-91 0H84 M70 -13L84 0L70 13'));
  const kitten = createCanvas(348, 384);
  createKitten(kitten, Path2D)(106, 0, 0.8);
  c.shadowColor = '#35d2fd55';
  c.drawImage(kitten, -47, -81, 90, 99.31);
  c.restore();
}

function renderBackground(product, version, arch, scale, layout) {
  if (!CHIP[arch]) throw new Error('缺少 DMG 目标架构：' + arch);
  const image = createCanvas(WIDTH * scale, HEIGHT * scale);
  const c = image.getContext('2d');
  c.scale(scale, scale);
  sky(c);
  labelBackgrounds(c, layout);
  lettering(c, product, CHIP[arch], version);
  arrow(c);
  return image.toBuffer('image/png');
}

async function prepareDmg({ arch, outDir, packager }, target) {
  const cpu = Arch[arch];
  const { productName, version } = packager.appInfo;
  const base = path.join(outDir, 'orbit-dmg', cpu);
  await fs.mkdir(base, { recursive: true });
  // dmg-builder 会用 tiffutil 将同目录中的两档 PNG 合为一张多分辨率 TIFF。
  for (const scale of [1, 2]) {
    const name = scale === 1 ? 'background.png' : 'background@2x.png';
    await fs.writeFile(path.join(base, name), renderBackground(productName, version, cpu, scale, target.options));
  }
  target.options.background = path.join(base, 'background.png');
  console.log('DMG 星轨背景', productName, version, cpu);
}

module.exports = { prepareDmg };
