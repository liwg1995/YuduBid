const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

// node scripts/update-app-icons.cjs <含 Window版、MacOS版 两个子目录的图标目录>
const names = ['main', 'qixiang', 'shouju', 'shouju-classic', 'shouju-aurora', 'shouju-dark'];
const assetsDir = path.resolve(__dirname, '../assets');

function pngFrame(data, offset, length, size) {
  const frame = data.subarray(offset, offset + length);
  if (frame.length !== length || frame.toString('hex', 0, 8) !== '89504e470d0a1a0a'
    || frame.readUInt32BE(16) !== size || frame.readUInt32BE(20) !== size) {
    throw new Error(`图标中缺少有效的 ${size}×${size} PNG 图层`);
  }
  return frame;
}

function icoPng(data, size) {
  if (data.readUInt32LE(0) !== 0x00010000) throw new Error('无效的 ICO 文件');
  for (let i = 0; i < data.readUInt16LE(4); i++) {
    const entry = 6 + 16 * i;
    if ((data[entry] || 256) === size) {
      return pngFrame(data, data.readUInt32LE(entry + 12), data.readUInt32LE(entry + 8), size);
    }
  }
  throw new Error(`ICO 缺少 ${size}×${size} 图层`);
}

const macSizes = { ic07: 128, ic08: 256, ic09: 512, ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
function icnsPng(data, type = 'ic08') {
  if (data.toString('ascii', 0, 4) !== 'icns' || data.readUInt32BE(4) !== data.length) throw new Error('无效的 ICNS 文件');
  for (let offset = 8; offset + 8 <= data.length;) {
    const length = data.readUInt32BE(offset + 4);
    if (length < 8 || offset + length > data.length) throw new Error('ICNS 图层长度异常');
    if (data.toString('ascii', offset, offset + 4) === type) return pngFrame(data, offset + 8, length - 8, macSizes[type]);
    offset += length;
  }
  throw new Error(`ICNS 缺少 ${type} 图层`);
}

function iconPixels(image) {
  const { width, height } = image;
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, width, height).data;
}

// 以半透明边界度量图案，忽略外发光，避免主题间因原始留白不同产生跳动。
function visibleBounds(image, pixels = iconPixels(image)) {
  const { width, height } = image;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (left >= right || top >= bottom) throw new Error('图标没有可见图案');
  return { width: right - left, height: bottom - top, centerX: (left + right) / 2, centerY: (top + bottom) / 2 };
}

// 原图底色的 alpha 值接近但未达到 255，macOS 会套上灰色底板并缩小图案。
// 只修正 ICNS 成品图层，保留圆角边缘的抗锯齿，不改变 Dock 或后续缩放的源图。
function icnsFrame(canvas) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
  for (let i = 3; i < pixels.data.length; i += 4) {
    if (pixels.data[i] >= 250) pixels.data[i] = 255;
  }
  const frame = createCanvas(width, height);
  frame.getContext('2d').putImageData(pixels, 0, 0);
  return frame.toBuffer('image/png');
}

// 这套图标略扁且圆角较大。最长边取 840，使 94 px 的 Dock 图标主体高约 76 px。
async function macFrames(icns, main) {
  const source = await loadImage(icnsPng(icns, 'ic10'));
  const box = visibleBounds(source);
  const scale = 840 / Math.max(box.width, box.height);
  const frames = new Map();
  let dock;
  let canvas = createCanvas(1024, 1024);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 512 - box.centerX * scale, 512 - box.centerY * scale,
    source.width * scale, source.height * scale);
  // 逐级减半，避免直接大比例缩小造成弧线和半透明边缘的锯齿。
  if (main) frames.set(1024, icnsFrame(canvas));
  for (const size of [512, 256, 128, 64, 32]) {
    const next = createCanvas(size, size);
    const target = next.getContext('2d');
    target.imageSmoothingQuality = 'medium';
    target.drawImage(canvas, 0, 0, size, size);
    canvas = next;
    if (main) frames.set(size, icnsFrame(canvas));
    if (size === 256) dock = canvas.toBuffer('image/png');
    if (!main && size === 256) break;
  }
  return { dock, frames };
}

function buildIcns(frames) {
  function chunk(type, body) {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(8 + body.length, 4);
    return Buffer.concat([header, body]);
  }
  const layers = Object.entries(macSizes).map(([type, size]) => chunk(type, frames.get(size)));
  const index = chunk('TOC ', Buffer.concat(layers.map(layer => layer.subarray(0, 8))));
  return chunk('icns', Buffer.concat([index, ...layers]));
}

async function importIcons(root) {
  if (!root) throw new Error('请提供图标目录，内含 Window版 和 MacOS版');
  const files = new Map();
  // 界面使用原始图层。仅系统图标留出 Dock 边距，全部校验完成后再写入。
  for (const [index, name] of names.entries()) {
    const stem = `YuduBid-${String(index + 1).padStart(2, '0')}-${name}`;
    const ico = fs.readFileSync(path.join(root, 'Window版', `${stem}.ico`));
    const icns = fs.readFileSync(path.join(root, 'MacOS版', `${stem}.icns`));
    files.set(`icons/mac/${name}.png`, icnsPng(icns));
    const { dock, frames } = await macFrames(icns, name === 'main');
    files.set(`dock/${name}.png`, dock);
    if (name === 'main') {
      files.set('icon.ico', ico);
      files.set('yibiao_256.ico', ico);
      files.set('icon.icns', buildIcns(frames));
      for (const size of [16, 24, 32, 48, 64, 128, 256]) files.set(`icon_${size}.png`, icoPng(ico, size));
      files.set('../../docs/images/yudubid-icon.png', icoPng(ico, 256));
    } else {
      files.set(`icons/win/${name}.ico`, ico);
      files.set(`icons/win/${name}.png`, icoPng(ico, 256));
    }
  }
  for (const [file, data] of files) {
    const target = path.resolve(assetsDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  console.log(`已导入 Windows 和 macOS 各 ${names.length} 款图标。`);
}

if (require.main === module) importIcons(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { names, icoPng, icnsPng, macSizes, iconPixels, visibleBounds };
