// 使用独立工作区、固定模型结果和实际 Electron 栅格化，不访问外部服务。
const { reviewed } = require('./figure-review-fixture.cjs');
const { app } = require('electron');
const path = require('node:path'),
  os = require('node:os'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '本地图稿回归-'));
app.setPath('userData', root);
const lib = (name) => require('../electron/services/' + name + '.cjs');
const { figureBlocks, replaceFigure, flowTable } = require('../src/shared/utils/figureDocument.mjs');
const F = lib('bidFigure');
const source = '业务应用发送到集成框架。集成框架调用推理服务。推理服务发送到数据管理。数据管理发送到业务应用。';
const actors = ['业务应用', '集成框架', '推理服务', '数据管理'];
const direction = '围绕' + actors.join('、') + '，绘制交互时序图，说明数据流向，每条线用表格逐条说明。';
const data = {
  title: '内部信息交互',
  items: ['业务请求', '任务编排', '特征数据', '回传结果', '新建任务', '订阅回调'].map((label, i) => ({
    label,
    detail: '业务标识与任务参数',
    from: actors[i % 4],
    to: actors[(i + 1) % 4],
  })),
};
const file = (fig) => lib('exportService').resolveAssetImagePath(fig.url);
const svg = (fig) => fs.readFileSync(file(fig).replace('.png', '.svg'), 'utf8');
async function checkOriginalEdits(dir) {
  const { Document, Packer, HeadingLevel, Paragraph, ImageRun } = require('docx');
  const { dialog } = require('electron');
  const { randomUUID } = require('node:crypto');
  const { replaceFigure, originalFigures, mapOriginalImages } = require('../src/shared/utils/figureDocument.mjs');
  const { pictures } = lib('bidFigureOrigin');
  const { readPlanExpansionPreview } = lib('planExpansionPreview');
  const { prepareExpansion } = lib('planExpansion');
  const file = path.join(root, '原稿插图.docx');
  const title = '技术路线图';
  const xml =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="700"><rect width="1240" height="700" fill="white"/><path d="M58 46v45" stroke="#2454a5"/><text x="83" y="81" font-size="36">' +
    title +
    '</text><path d="M20 320H980L1100 400L980 480H20Z" fill="#2454a5"/><text x="130" y="415" fill="white" font-size="32">数据准备</text></svg>';
  const base = path.join(dir, 'figure-' + randomUUID());
  const bytes = await F.rasterize(xml);
  fs.writeFileSync(base + '.svg', xml, 'utf8');
  fs.writeFileSync(base + '.png', bytes);
  const img = () =>
    new Paragraph({
      children: [
        new ImageRun({
          type: 'png',
          data: bytes,
          transformation: { width: 500, height: 282 },
          altText: { name: title, title, description: title },
        }),
      ],
    });
  const doc = await Packer.toBuffer(
    new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: '技术路线', heading: HeadingLevel.HEADING_1 }),
            img(),
            new Paragraph('保留中间段落'),
            img(),
            new Paragraph({ text: '其他小节', heading: HeadingLevel.HEADING_1 }),
            new Paragraph('保留原稿'),
          ],
        },
      ],
    }),
  );
  fs.writeFileSync(file, doc);
  const state = { originalPlanFile: { sourcePath: file } };
  const store = { loadTechnicalPlan: () => state, updateTechnicalPlan: (patch) => Object.assign(state, patch) };
  prepareExpansion(store);
  const [item, other] = state.outlineData.outline;
  const blocks = readPlanExpansionPreview(state, item.id).blocks;
  const [first, second] = pictures(blocks);
  assert.notEqual(first.imageKey, second.imageKey);
  const action = (p) =>
    F.figureAction(
      { app, store },
      { action: 'draft', nodeId: item.id, expected: '', originalKey: second.imageKey, ...p },
    );
  await assert.rejects(action({ nodeId: other.id }), /原稿图片/);
  const { draft } = await action({});
  assert.deepEqual(draft.legacyText, ['数据准备']);
  draft.legacyText[0] = '资料准备';
  await assert.rejects(action({ action: 'render', draft: { ...draft, legacyText: ['<script>'] } }), /文字/);
  const { figure } = await action({ action: 'render', draft });
  const saved = require('cheerio').load(svg(figure), { xmlMode: true });
  assert.equal(saved('text').last().text(), '资料准备');
  assert.equal(saved('text').first().attr('x'), '83', '保留旧版图题位置');
  assert.equal(saved('path').last().attr('d'), 'M20 320H980L1100 400L980 480H20Z', '保留原始箭头');
  item.content = replaceFigure('', undefined, figure, true, second.imageKey);
  const { content, replacements } = originalFigures(item.content);
  assert.equal(content, '');
  const shown = pictures(mapOriginalImages(blocks, replacements));
  assert.equal(shown[0].src, first.src);
  assert.equal(shown[1].src, figure.url);
  const reopened = await action({ expected: item.content, originalKey: undefined, url: figure.url });
  assert.deepEqual(reopened.draft.legacyText, ['资料准备']);
  const editedBytes = fs.readFileSync(lib('exportService').resolveAssetImagePath(figure.url));
  const check = (path) => {
    const source = lib('planExpansion').inspectOriginalDocx(path);
    const images = source.sections.flatMap((section) =>
      pictures(lib('planExpansionPreview').readOriginalBlocks(source, section)),
    );
    assert.equal(images.length, 2, '没有重复追加配图');
    assert.equal(images[0].src, first.src, '相同媒体的另一个引用不变');
    assert(images[1].src === 'data:image/png;base64,' + editedBytes.toString('base64'), '第二处为新图');
    assert(source.xml.includes('保留中间段落'));
  };
  const preserved = path.join(root, '保留原格式.docx');
  fs.writeFileSync(
    preserved,
    await lib('planExpansionRichExport').buildRichPreservedDocx(file, state.outlineData),
  );
  check(preserved);
  const reformatted = path.join(root, '重排版.docx');
  const prev = dialog.showSaveDialog;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: reformatted });
  try {
    await lib('exportService')
      .createExportService()
      .exportWord({
        documentScope: 'bid',
        exportMode: 'basic',
        workflowKind: 'existing-plan-expansion',
        originalTemplatePath: file,
        originalSourceMarker: state.outlineData.project_overview,
        outline: state.outlineData.outline,
      });
  } finally {
    dialog.showSaveDialog = prev;
  }
  check(reformatted);
  const { figure: visio } = await action({
    expected: item.content, format: 'vsdx', action: 'render',
    visioDraft: { type: 'flow', title: '技术路线图',
      rows: ['资料准备', '资料分析', '成果交付'].map(name => ({ items: [name] })) },
    visioStyle: { type: 'flow', size: 9 },
  });
  const swapped = replaceFigure(item.content, replacements[0], visio);
  const [slot] = originalFigures(swapped).replacements;
  assert.equal(slot.originalKey, second.imageKey);
  assert.equal(slot.url, visio.url);
  assert.throws(() => replaceFigure('', undefined, visio, false, 'bad'), /原稿图片位置/);
  item.content = swapped;
  const zip = new (require('adm-zip'))(
    await lib('planExpansionRichExport').buildRichPreservedDocx(file, state.outlineData),
  );
  const document = zip.readAsText('word/document.xml');
  assert.equal((document.match(/<w:drawing>/g) || []).length, 1);
  assert.equal((document.match(/<o:OLEObject\b/g) || []).length, 1);
  assert.equal(zip.getEntries().filter(row => row.entryName.endsWith('.vsdx')).length, 1);
  assert(document.includes('保留中间段落'));
  item.content = replaceFigure(swapped, slot, figure);
  assert.equal(originalFigures(item.content).replacements[0].url, figure.url);
  assert(fs.readFileSync(file).equals(doc), '源文件不变');
  const duplicate = path.join(dir, 'figure-' + randomUUID());
  fs.writeFileSync(duplicate + '.svg', xml, 'utf8');
  fs.writeFileSync(duplicate + '.png', bytes);
  assert((await action({ expected: item.content })).unavailable, '多个相同图稿时不任选其一');
  console.log('通过 原图文字编辑、同图多处引用、保存再打开、原格式与重排版原位导出');
}
async function main() {
  const db = lib('sqliteDatabase').createSqliteDatabase(app);
  const store = lib('technicalPlanStore').createTechnicalPlanStore({ app, db: db.db });
  const options = {
    useSvgImages: true,
    imageQuantity: 100,
    useAiImages: false,
    enableConsistencyAudit: false,
    figureStyle: { caption: 'both', numbering: 'chapter' },
  };
  const get = () => store.loadTechnicalPlan().outlineData.outline[0].content;
  store.importTenderMarkdown({ fileName: '标题.md', markdown: '业务交互' });
  store.updateTechnicalPlan({
    outlineData: { outline: [{ id: '1', title: '实施方案', content: '原文' }] },
    globalFacts: [{ id: 'x', title: '工期', content: '分期' }],
    globalFactsTask: {
      task_id: 'task',
      type: 'global-facts-generation',
      status: 'success',
      progress: 100,
      logs: [],
    },
    contentGenerationOptions: options,
  });
  const calls = [];
  const aiService = {
    chat: async () => source,
    collectJsonResponse: async (req) => {
      if (req.logTitle === '配图正文复核') return reviewed(data);
      if (req.logTitle === 'SVG 配图') {
        calls.push(req.messages);
        return data;
      }
      return req.normalizer ? req.normalizer({}) : {};
    },
  };
  for (const kind of ['auto', 'sequence']) {
    await lib('contentGenerationTask').runContentGenerationTask({
      app,
      workspaceStore: store,
      aiService,
      payload: {
        targetItemId: '1',
        regenerate: true,
        requirement: direction,
        generationOptions: { ...options, svgMode: kind },
      },
      updateTask: (partial) => ({
        task_id: 'task',
        type: 'content-generation',
        status: 'running',
        logs: [],
        ...partial,
      }),
    });
    assert(get().includes(flowTable(data.items)), get());
    assert.match(calls.at(-1)[0].content, /时序图/);
  }
  const text = get();
  const block = figureBlocks(text)[0];
  assert.equal(block.table, flowTable(data.items));
  const action = (params) =>
    F.figureAction({ app, store, aiService }, { nodeId: '1', expected: text, url: block.url, ...params });
  const parsed = await action({ action: 'draft' });
  const draft = parsed.draft;
  assert.equal(draft.items.length, 6);
  draft.title = '修改后图名';
  draft.items[0].label = '新操作';
  const before = fs.readdirSync(path.dirname(file(block)));
  const preview = await action({ action: 'preview', draft });
  assert.match(preview.preview, /^data:image\/svg\+xml/);
  assert.deepEqual(fs.readdirSync(path.dirname(file(block))), before);
  const { nativeImage } = require('electron');
  const pixels = [];
  for (const look of ['flat', 'technical', 'depth', 'academic']) {
    const preview = await action({ action: 'preview', style: { look, caption: 'both' } });
    assert.deepEqual(preview.draft.items, data.items);
    const svg = Buffer.from(preview.preview.split(',')[1], 'base64').toString('utf8');
    const bitmap = nativeImage
      .createFromBuffer(await F.rasterize(svg))
      .resize({ width: 480 })
      .toBitmap();
    for (const prior of pixels) {
      let changed = 0;
      for (let i = 0; i < bitmap.length; i += 4) {
        if ([0, 1, 2].some((c) => Math.abs(bitmap[i + c] - prior[i + c]) > 26)) changed++;
      }
      console.log('图稿风格对照', look, ((changed * 400) / bitmap.length).toFixed(1) + '%');
      assert(changed > (bitmap.length / 4) * 0.025, '相同图稿切换风格应有明显视觉差异 ' + look);
    }
    pixels.push(bitmap);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file(block))), before, '批量预览不产生文件');
  const edit = (await action({ action: 'render', draft })).figure;
  assert.notEqual(block.url, edit.url);
  assert(svg(edit).includes(draft.title) && svg(edit).includes('新操作'));
  const replaced = replaceFigure(text, block, edit);
  assert(replaced.includes('新操作') && !replaced.includes('业务请求'));
  assert.equal(get(), text);
  assert.equal(figureBlocks(replaced)[0].title, draft.title);
  const changedStore = {
    loadTechnicalPlan: () => ({ outlineData: { outline: [{ id: '1', title: '实施方案', content: replaced }] } }),
  };
  const versions = await F.figureAction(
    { app, store: changedStore },
    { nodeId: '1', action: 'draft', url: edit.url, expected: replaced },
  );
  assert.equal(versions.history.length, 1);
  assert.equal(versions.history[0].draft.items[0].label, '业务请求');
  const styled = (
    await action({
      action: 'restyle',
      style: { caption: 'word', numbering: 'chapter', look: 'academic', font: 'song', aspect: 'portrait' },
      theme: 'mono',
    })
  ).figure;
  assert.match(svg(styled), /SimSun/);
  assert(!svg(styled).includes(data.title));
  assert.equal(calls.length, 2, '本地编辑不调用模型');
  assert.equal(figureBlocks(replaceFigure(text, block, undefined, true)).length, 0);
  assert(!replaceFigure(text, block).includes('发送方'));
  await assert.rejects(action({ action: 'render', draft, expected: '之前的版本' }), /已变化/);
  await assert.rejects(action({ action: 'draft', url: edit.url }), /当前章节/);
  await assert.rejects(action({ action: 'render', draft: { ...draft, title: '<script>' } }));
  const issue = async (content) =>
    (await lib('bidFigureAudit').auditFigures([{ id: '1', title: '内容', content }])).issues
      .map((row) => row.reason)
      .join(' ');
  assert.doesNotMatch(await issue(replaced), /正文已变更|逐线表与图片|标题不一致/);
  assert.match(await issue(replaced.replace('新操作', '人工表')), /逐线表/);
  assert.match(await issue('变化' + replaced), /正文已变更/);
  assert.match(await issue(replaced.replace('*图：修改后图名', '*图：不相符')), /标题不一致/);
  console.log('通过 单节自动和手选、六条连线、本地预览编辑、图表同步、并发保护和导出前复核');
  for (const mode of ['basic', 'word-optimization']) {
    const result = await lib('exportService').buildDocxResult(
      {
        documentScope: 'bid',
        exportMode: mode,
        figureIndex: true,
        outline: [
          { id: '1', title: '第一章', content: replaced },
          { id: '2', title: '第二章', content: F.append(source, styled) },
        ],
      },
      { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } },
    );
    const xml = new (require('adm-zip'))(result.buffer).readAsText('word/document.xml');
    assert.deepEqual(result.warnings, []);
    assert.match(xml, /图 1-/);
    assert.match(xml, /图 2-/);
    assert(xml.includes('新操作') && xml.indexOf('新操作') < xml.indexOf('业务请求'));
    assert.equal((xml.match(/业务请求/g) || []).length, 1, '第二章保留原表，第一章仅保留新表');
  }
  const template = lib('bidTemplateFormat').cloneDefaultBidExportTemplate();
  template.image.max_width_percent = 45;
  const narrow = await lib('exportService').buildDocxResult({
    documentScope: 'bid',
    exportMode: 'custom-template',
    exportFormat: template,
    outline: [{ id: '1', title: '第一章', content: replaced }],
  });
  assert(narrow.warnings.some((line) => line.includes('最小字号')));
  await checkOriginalEdits(path.dirname(file(block)));
  const legacy = file(block).replace('.png', '.json');
  fs.unlinkSync(legacy);
  fs.writeFileSync(
    file(block).replace('.png', '.svg'),
    '<svg width="1240" height="700"><rect width="1240" height="700"/><path d="M50 50v25" stroke="#2454a5"/><text x="46" y="55">旧图标题</text><text x="26" y="310">节点数据</text></svg>',
    'utf8',
  );
  const old = await action({ action: 'restyle', title: '更新标题', style: { caption: 'both' } });
  assert.equal(require('cheerio').load(svg(old.figure), { xmlMode: true })('text').text(), '更新标题节点数据');
  console.log('通过 两种 Word 编号、旧版 SVG 本地换标题');
  db.close();

  const cards = {
    title: '系统概述',
    items: ['设计', '开发', '验收'].map((label) => ({ label, detail: '核对成果' })),
  };
  const drawn = await F.draw({
    app,
    title: '交互设计',
    kind: 'auto',
    content: source,
    direction: '围绕需求、设计、实施、验收，绘制卡片图',
    aiService: { collectJsonResponse: async () => cards },
  });
  assert.equal(drawn.kind, 'cards');
  await assert.rejects(
    F.compose(
      { ...data, items: [{ ...data.items[0], from: actors[1], to: actors[0] }, ...data.items.slice(1)] },
      'sequence',
      'engineering',
      source,
    ),
    /反/,
  );
  await assert.rejects(
    F.compose(
      {
        ...cards,
        items: cards.items.map((row, i) => ({ ...row, period: ['第7至9天', '第4至6天', '第1至3天'][i] })),
      },
      'gantt',
      'engineering',
      '设计第1至3天；开发第4至6天；验收第7至9天。',
    ),
    /不匹配/,
  );
  await assert.rejects(
    F.compose(
      { ...cards, items: cards.items.map((row, i) => ({ ...row, detail: i + 1 + '人' })) },
      'bars',
      'engineering',
      '设计1人次、开发2人次、验收3人次。',
    ),
    /未找到/,
  );
  const long = '段落'.repeat(5000) + '尾段核心条款';
  assert(require('../src/shared/prompts/bidFigure.cjs').extractSource(long, '核心条款').includes('尾段核心条款'));
  for (const kind of ['sequence', 'exchange', 'zones', 'disaster', 'integration']) {
    const sample = { ...data, items: [...data.items, ...data.items] };
    await F.rasterize(await F.compose(sample, kind, 'engineering', source, { size: 10, look: 'depth' }));
  }
  console.log('通过 图型选择、单位、工期与方向反例、长章节尾段、12 条消息');
}
app
  .whenReady()
  .then(main)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
