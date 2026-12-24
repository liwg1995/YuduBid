const { reviewFigure, figureOutputLimit } = require('./figureReview.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { getGeneratedImagesDir } = require('../utils/paths.cjs');
const { visioFigureMessages, visioRepairMessages, visioChoices } = require('../../src/shared/prompts/visioFigure.cjs');
const { checkExchangeTable, drawingText, withConditions, checkNetwork, checkParameters, checkSteps, checkSchema } = require('./figureEvidence.cjs');
const { visioType } = require('../../src/shared/utils/visioCatalog.mjs');
const { rasterize, digest: sourceDigest } = require('./bidFigure.cjs');

const visioAsset = /^yibiao-asset:\/\/generated-images\/visio-[\da-f-]{36}\.png$/;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const { normalizeVisio, layoutVisio: layout, preview, VISIO_WIDTH_MM, VISIO_REVISION } = require('../../src/shared/utils/visioLayout.mjs');

const { figureBlocks } = require('../../src/shared/utils/figureDocument.mjs');
const { readLibrary, pinIconSource } = require('./visioIconLibrary.cjs');

function layoutVisio(draft, settings, legacy=false, revision=VISIO_REVISION, printMinPt=0) {
  const style = normalizeVisio(settings);
  const library = style.icons && style.iconSet!=='generic' ? readLibrary(require('electron').app, style.iconSet) : undefined;
  return layout(draft, style, legacy, library, revision, printMinPt);
}

async function drawVisio({ app, aiService, title, content, signal, settings, direction, draftOnly, profile, outline, chapterContent = content }) {
  signal?.throwIfAborted();
  const body = drawingText(content);
  const style = normalizeVisio(settings);
  const choices = visioChoices(title, body, style.type, profile?.candidates);
  function validateDraft(draft) {
    if (draft?.error) throw Error('正文缺少所选图型需要的信息，请更换图型或补充正文');
    if (!choices.some(item => item.type === draft?.type)) throw Error('模型未按所选 Visio 图型返回图稿');
    if (Buffer.byteLength(JSON.stringify(draft)) > 24000) throw Error('图稿结构过大');
    if (draft.type==='er' && !draft.tables) throw Error('ER 图需要表名、字段类型和主外键引用');
    if (draft.type==='dataflow' && (draft.vertices || draft.nodes?.some((n,i)=>i && n[0]!=='处理' && draft.nodes[i-1][0]!=='处理')))
      throw Error('数据流必须经过处理节点');
    const layout = layoutVisio(draft, style);
    if (draft.tiers) {
      const source = body.replace(/\s/g,'');
      if (draft.tiers.some(t=>t.items.some(name=>!source.includes(name.replace(/\s/g,'')))))
        throw Error('拓扑设备名称缺少正文依据');
    }
    if (draft.vertices || draft.type === 'moduleExchange' || draft.type === 'domainTopology') {
      const source = body.replace(/\s/g,'');
      const missing = (draft.vertices || draft.groups).filter(group => !source.includes(group.name.replace(/\s/g,'')));
      if (missing.length) throw Error('连线节点缺少正文依据，请逐字引用本节原名并同步更新连线：'
        + missing.map(group=>group.name).join('、'));
    }
    if (draft.type === 'network') checkNetwork(draft, body);
    if (draft.type === 'flow' && draft.rows && !draft.vertices)
      checkSteps(draft.rows.filter(row => row.items.length === 1).map(row => row.items[0]), body,
        draft.rows.every(row => row.items.length === 1) ? 7 : 0);
    if (draft.type === 'sequence') {
      const actors = body.normalize('NFKC').replace(/\s/g,'');
      if (draft.actors.some(name => !actors.includes(name.normalize('NFKC').replace(/\s/g,''))))
        throw Error('时序图中的参与方缺少正文依据，请保留原名。');
    }
    if (draft.type === 'er') checkSchema(draft.tables, body);
    checkExchangeTable(draft, body);
    checkParameters(draft, body, material);
    return layout;
  }
  const material = withConditions(body, outline);
  const messages = visioFigureMessages(title, material, choices, style, profile);
  if (direction) messages[1].content += '\n绘图偏好（仅影响表现方式）：' + String(direction).slice(0,1000);
  const canRegroup = style.type === 'auto' && !direction && choices.some(c => c.type === 'architecture');
  let request = messages;
  let issue;
  for (let pass = 0; pass < (canRegroup ? 4 : 3); pass++) {
    if (canRegroup && pass === 2) {
      request = require('../../src/shared/prompts/figureReview.cjs').groupedMessages(title,
        require('../../src/shared/prompts/bidFigure.cjs').extractSource(material,title), 'visio', issue);
    }
    let draft;
    try {
      draft = await aiService.collectJsonResponse({
        output_token_limit: figureOutputLimit(aiService),
        messages:request,
        temperature: 0.15, signal, logTitle: 'Visio 配图', bid_stream: true, fail_on_truncated_output: true,
        repairMessagesBuilder: failure => visioRepairMessages(request, failure),
        validator: validateDraft, failureMessage: 'Visio 图稿结构无效', max_retries: canRegroup ? (pass === 0 ? 1 : 0) : pass ? 1 : 2,
      });
    } catch (error) {
      if (!canRegroup || signal?.aborted || pass >= 2 || error.message !== 'Visio 图稿结构无效') throw error;
      console.warn('[visio] 自动图型结构校验失败，重新提取分组要点');
      pass = 1;
      continue;
    }
    signal?.throwIfAborted();
    validateDraft(draft);
    try {
      await reviewFigure(aiService, material, draft, signal);
      if (draftOnly) return {visioDraft:draft,visioStyle:style,visioSourceHash:sourceDigest(chapterContent)};
      return await saveVisio(app, draft, style, signal, sourceDigest(chapterContent), canRegroup ? outline : undefined);
    } catch (error) {
      if (!error.figureMismatch || pass >= (canRegroup ? 3 : 2)) throw error;
      if (pass === 2) {
        request = require('../../src/shared/prompts/figureReview.cjs').reviseGroups(request, draft, error.message);
        continue;
      }
      issue = error.message;
      request = visioRepairMessages(messages, {invalidContent:JSON.stringify(draft),issues:[error.message]});
      continue;
    }
  }
}

// 不显示图题时，标题不同的两个流程仍可能是完全相同的图。只对照当前目录实际引用的图。
function samePreview(items, dir, png) {
  for (const item of items || []) {
    for (const {url} of figureBlocks(item.content || '')) {
      if (!visioAsset.test(url)) continue;
      const file = path.join(dir, url.split('/').at(-1));
      try {
        const stat = fs.lstatSync(file, {throwIfNoEntry:false});
        if (stat?.isFile() && stat.size === png.length && fs.readFileSync(file).equals(png)) return true;
      } catch { /* 缺失或不可读的原图由导出前检查报告。 */ }
    }
    if (item.children?.length && samePreview(item.children,dir,png)) return true;
  }
  return false;
}

async function saveVisio(app, draft, style, signal, sourceHash, outline) {
  if (Buffer.byteLength(JSON.stringify(draft)) > 24000) throw Error('图稿结构过大');
  if (style.icons && style.iconSet==='auto') style = {...style, iconSet:pinIconSource(app,style.iconSet)};
  const layout = layoutVisio(draft,style);
  const png = await rasterize(preview(layout), signal);
  signal?.throwIfAborted();
  const name = 'visio-' + randomUUID();
  const dir = getGeneratedImagesDir(app);
  if (samePreview(outline,dir,png)) {
    console.warn('[visio] 自动配图与目录中已有的预览完全重复，重新取材');
    throw Object.assign(Error('该图与已有图重复。按本节特有的工作对象、输入输出或校验条件重新选型，不能只改图名或调整顺序。'), {figureMismatch:true});
  }
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, name);
  try {
    fs.writeFileSync(base + '.json', JSON.stringify({ version: VISIO_REVISION, draft, style, sourceHash, pngHash: digest(png) }), 'utf8');
    fs.writeFileSync(base + '.png', png);
  } catch (error) {
    for (const ext of ['.png', '.json']) fs.rmSync(base + ext, { force: true });
    throw error;
  }
  return { visioDraft:draft, visioStyle:style, visioSourceHash:sourceHash, title: layout.title, kind: visioType(draft.type).name, url: `yibiao-asset://generated-images/${name}.png` };
}

// 仅从受限的结构数据重建可编辑对象，不接受外部 VSDX、关系或模型输出的 XML。
function readSource(file, png) {
  const metadata = file.replace(/\.png$/, '.json');
  if (!fs.existsSync(metadata) || fs.statSync(metadata).size > 32768) throw Error('Visio 图稿缺失或损坏');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(metadata, 'utf8'));
  } catch {
    throw Error('Visio 图稿缺失或损坏');
  }
  if (![1, 2, 3, 4, 5, 6, 7, 8, VISIO_REVISION].includes(data?.version) || data.pngHash !== digest(png)) throw Error('Visio 图稿与预览不匹配');
  const style=normalizeVisio(data.version >= 2 ? data.style : undefined);
  if (data.version<4) style.showTitle=true;
  return { revision:data.version, sourceHash:data.sourceHash, legacy:data.version < 3, draft:data.draft, style };
}

function readVisio(file, png) {
  const {draft,style,legacy,revision,sourceHash} = readSource(file,png);
  const layout = layoutVisio(draft,style,legacy,revision);
  if (sourceHash) layout.sourceHash = sourceHash;
  return layout;
}

// 第 6 版和第 7 版只改变图标的水平位置。导出旧图时预览与嵌入对象必须来自同一份布局。
async function visioForWord(file, png, area) {
  const { draft, style, legacy, revision } = readSource(file, png);
  const original = layoutVisio(draft, style, legacy, revision);
  // 仅对导出副本按实际版心补偿字号。保持等比缩放，预览和可编辑对象共用重排结果。
  if (area?.width && area.height) {
    const scale = graph => Math.min(area.width / graph.width, area.height / graph.height) * 25.4 / 96;
    const minPt = Math.min(...original.nodes.filter(n => n.lines.length).map(n => n.pt));
    if (minPt * scale(original) < 8.95) {
      let target = Math.ceil(90 / scale(original)) / 10;
      try {
        while (target <= 12) {
          const layout = layoutVisio(draft, style, legacy, revision === 6 ? 7 : revision, target);
          if (target * scale(layout) >= 8.95) {
            return { layout, png:await rasterize(preview(layout)), reflow:true };
          }
          target = Math.max(target + .1, Math.ceil(90 / scale(layout)) / 10);
        }
      } catch (error) {
        console.warn('[visio:word] 版心内无法放大字号，保留原图及提示', error.message);
      }
    }
  }
  if (revision === 6 && style.icons) {
    try {
      const layout = layoutVisio(draft, style, false, 7);
      return { layout, png:await rasterize(preview(layout)) };
    } catch (error) {
      console.warn('[visio:word] 调整图标间距失败，沿用原图', error.message);
    }
  }
  return { layout:original, png };
}

async function editVisio({app, aiService, dialog, outline, fromOriginal}, input, item) {
  const {action,url} = input;
  let original;
  if (url) {
    if (!visioAsset.test(url) || !figureBlocks(item.content).some(block=>block.url===url))
      throw Error('只能操作当前章节中的 Visio 配图');
    const file = path.join(getGeneratedImagesDir(app),path.basename(url));
    original = readSource(file,fs.readFileSync(file));
  }
  const draft = input.visioDraft || original?.draft;
  const base = input.visioStyle || original?.style || {};
  const {font,size,look,color} = input.style || {};
  const style = normalizeVisio({ ...base, ...(input.theme && {theme:input.theme, color}),
    ...(font && {font}), ...(size && {size}), ...(look && {look:({depth:'solid',academic:'outline'})[look] || look}) });
  if (action==='draw') {
    const parts = input.source ?? [];
    if (!Array.isArray(parts) || parts.some(t=>typeof t!=='string' || !item.content?.includes(t)))
      throw Error('所选段落已变化，请重新选择。');
    const content = fromOriginal?.content || parts.join('\n\n').trim() || item.content || '';
    if (input.visioStyle?.type && input.visioStyle.type!=='auto' && !visioType(input.visioStyle.type))
      throw Error('Visio 图型无效，请重新选择。');
    const meter = require('./taskMeter.cjs').createTaskMeter();
    const { runWithAiRequestActivity } = require('../utils/aiRequestActivity.cjs');
    const figure = await runWithAiRequestActivity(meter,()=>drawVisio({
      app,aiService,chapterContent:fromOriginal ? item.description || content : item.content,outline:parts.length ? undefined : outline,
      draftOnly:input.draftOnly,title:fromOriginal?.title || item.title,content,direction:input.direction,
      settings: input.visioStyle ? style : {...style,type:original?.draft.type || style.type},
    }));
    return input.draftOnly ? {...figure,usage:meter.snapshot()} : {figure,usage:meter.snapshot()};
  }
  if (!draft || Buffer.byteLength(JSON.stringify(draft))>24000) throw Error('缺少有效的 Visio 图稿');
  const layout = layoutVisio(draft,style);
  if (action==='draft') return {visioDraft:draft,visioStyle:style,visioSourceHash:original?.sourceHash};
  if (action==='preview') return {preview:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(preview(layout))};
  if (action==='export') {
    const result = await dialog.showSaveDialog({title:'导出 Visio 图稿',
      defaultPath:layout.title.replace(/[\\/:*?"<>|]/g,'-')+'.vsdx', filters:[{name:'Visio',extensions:['vsdx']}]});
    if (result.canceled || !result.filePath) return {canceled:true};
    fs.writeFileSync(result.filePath,require('./visioPackage.cjs').buildVisio(layout));
    return {saved:true};
  }
  if (['render','restyle'].includes(action)) {
    // 先生成草稿再点击应用时，保留取材时的版本。仅修改样式不能刷新正文依据。
    const hash = input.visioSourceHash;
    const snapshot = action==='render' && typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash)
      ? hash : original?.sourceHash;
    return {figure:await saveVisio(app,draft,style,undefined,snapshot)};
  }
  throw Error('不支持的 Visio 操作');
}

module.exports = { editVisio, VISIO_WIDTH_MM, drawVisio, readVisio, visioForWord, visioAsset, layoutVisio };
