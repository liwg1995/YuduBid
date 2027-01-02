// node scripts/verify-svg-viewport.cjs，使用临时项目和固定图稿，验证真实 Chromium 栅格化及 Word 嵌图。
const root = require('./bid-test-directory.cjs')(__filename, '配图尺寸-');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { app, nativeImage } = require('electron');
const AdmZip = require('adm-zip');
const { load } = require('cheerio');
const figures = require('../electron/services/bidFigure.cjs');
const { formatCanvas, normalizeStyle } = require('../electron/services/bidFigureStudio.cjs');
const { buildDocxResult, resolveAssetImagePath } = require('../electron/services/exportService.cjs');
app.setPath('userData', root);

const body = [
  '<g transform="translate(243 166) scale(1.2)">',
  '<rect x="50" y="50" width="240" height="120" fill="#184674"/>',
  '<text x="80" y="119" fill="white" font-size="24">核对交付材料</text>',
  '<path d="M290 110H490" fill="none" stroke="#13414a" stroke-width="6"/>',
  '<path d="M-22 -14L14 0L-22 14Z" fill="#13414a" transform="translate(490 110) rotate(12)"/>',
  '</g>',
  '<line x1="204" y1="490" x2="246" y2="490" stroke="#d06920" stroke-width="9"/>',
  '<text x="268" y="500" font-size="24">图例 · 核对完成</text>',
].join('');
const canvas = (style = {}, extra = '', legacy = false) =>
  formatCanvas(body + extra, '验收关系', 'software', normalizeStyle(style), { height:700, legacy });
const decode = async svg => nativeImage.createFromBuffer(await figures.rasterize(svg));
function bounds(svg) {
  const first = load(svg, { xmlMode:true })('svg').first();
  return { width:Number(first.attr('width')), height:Number(first.attr('height')), viewBox:first.attr('viewBox') };
}
function ink(image) {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  let left = width, top = height, right = 0, bottom = 0, count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (bitmap[i] > 248 && bitmap[i+1] > 248 && bitmap[i+2] > 248) continue;
      left = Math.min(x, left);
      top = Math.min(y, top);
      right = Math.max(x, right);
      bottom = Math.max(y, bottom);
      count++;
    }
  }
  return { width:right-left+1, height:bottom-top+1, count, margin:Math.min(left, top, width-right-1, height-bottom-1) };
}

async function verify() {
  const original = ink(await decode(canvas({}, '', true)));
  const fitted = await decode(canvas());
  const cropped = ink(fitted);
  assert(fitted.getSize().width < 1700 && fitted.getSize().height < 900, JSON.stringify(fitted.getSize()));
  assert(cropped.margin >= 46, '两倍栅格图四边都应保留约 24 个画布单位的安全区');
  assert.equal(cropped.width, original.width);
  assert.equal(cropped.height, original.height);
  assert(Math.abs(cropped.count / original.count - 1) < .001, '裁剪前后图元、箭头和图例的着色面积不变');
  for (const svg of [
    canvas({aspect:'wide'}), canvas({aspect:'portrait'}), canvas({aspect:'classic'}),
    canvas({look:'technical'}), canvas({look:'depth'}), canvas({}, '', true),
    canvas({}, '<svg x="600" width="100" height="80"><circle cx="50" cy="50" r="20"/></svg>'),
    canvas({}, '<rect x="75%" y="90" width="30" height="30"/>'),
    canvas({}, '<path d="M50 250H500" marker-end="url(#arrow)"/>'),
  ]) {
    const { width, height } = bounds(svg);
    assert.deepEqual((await decode(svg)).getSize(), {width:2*width, height:2*height}, '固定比例或复杂图保留原尺寸');
  }
  console.log('通过 文字、图例、描边及旋转箭头等比保留，固定比例、旧图与复杂图回退原画布');

  const data = { title:'材料验收', items:['材料提交', '记录核对', '签字确认'].map(label => ({label, detail:'检查验收记录'})) };
  const figure = await figures.draw({
    app, aiService:{collectJsonResponse:async () => data}, title:data.title, kind:'iso', content:'验收',
  });
  const item = { id:'1', title:'验收', content:figures.append('验收', figure) };
  const store = { loadTechnicalPlan:() => ({ outlineData:{ outline:[item] } }) };
  const action = action => figures.figureAction({ app, store }, {
    nodeId:item.id, expected:item.content, action, url:figure.url, draft:figure.draft,
  });
  const preview = await action('preview');
  const markup = Buffer.from(preview.preview.split(',')[1], 'base64').toString('utf8');
  assert.match(markup, /data-edit-item/);
  const previewSize = bounds(markup);
  assert(previewSize.width < 1240 && previewSize.height < 610, JSON.stringify(previewSize));
  for (const output of [figure, (await action('render')).figure]) {
    const file = resolveAssetImagePath(output.url);
    const saved = fs.readFileSync(file.replace(/\.png$/, '.svg'), 'utf8');
    assert.doesNotMatch(saved, /data-edit-item/);
    assert.deepEqual(bounds(saved), previewSize);
    const { metrics } = figures.metadata(file);
    assert.equal(metrics.width, previewSize.width);
    assert.equal(metrics.height, previewSize.height);
    assert.deepEqual(nativeImage.createFromPath(file).getSize(), { width:metrics.width*2, height:metrics.height*2 });
  }
  const result = await buildDocxResult({ documentScope:'bid', exportMode:'basic', outline:[item] });
  const zip = new AdmZip(result.buffer);
  const xml = load(zip.readAsText('word/document.xml'), { xmlMode:true });
  const extent = xml('wp\\:extent').first();
  const ratio = Number(extent.attr('cx')) / Number(extent.attr('cy'));
  assert(Math.abs(ratio / (previewSize.width / previewSize.height) - 1) < .005, 'Word 中图片等比缩放');
  for (const rect of xml('a\\:srcRect').toArray()) {
    for (const edge of ['l', 't', 'r', 'b']) assert.equal(Number(xml(rect).attr(edge) || 0), 0, 'Word 不再二次裁剪');
  }
  console.log('通过 本地生成、编辑预览、保存图稿、PNG、字号统计和 Word 图片比例一致', previewSize);
}

app.whenReady().then(verify).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
