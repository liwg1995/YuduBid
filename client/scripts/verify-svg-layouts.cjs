const { app } = require('electron');
const assert = require('node:assert/strict'),
  os = require('node:os'),
  path = require('node:path'),
  fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '图形验收-'));
app.setPath('userData', dir);
const {
  softwareFigures,
  softwareKinds,
  softwareTemplate,
  isSoftwareKind,
  softwareMode,
} = require('../src/shared/utils/softwareFigures.mjs');
function softwareCase(kind, n) {
  const payload = { title: softwareFigures[kind].name, ...softwareTemplate(kind) };
  const rows = payload.items;
  while (rows.length < n) {
    const i = rows.length + 1;
    const r = { ...rows[0], label: '交付验收环节' + i };
    if (kind === 'er' || kind === 'umlClass' || kind === 'deployment') r.target = rows[1].label;
    if (kind === 'state') {
      r.from = '已完成';
      r.to = '已归档';
    }
    if (kind === 'dfd') {
      r.from = '终端' + i;
      r.to = '校验订单';
    }
    if (kind === 'bpmn') r.owner = '复核员';
    rows.push(r);
  }
  rows.length = n;
  const content = rows
    .map((r) => (r.from ? r.from + '发送到' + r.to + '。' + r.label + '。' + r.detail : r.label + '。' + r.detail))
    .join('。');
  return { payload, content };
}
async function checkSoftware(figures) {
  const { instructions } = require('../electron/services/bidFigureStudio.cjs');
  const { autoLayout, layouts } = require('../electron/services/bidFigureLayouts.cjs');
  const { figureMessages } = require('../src/shared/prompts/bidFigure.cjs');
  assert.equal(softwareKinds.length, 12);
  for (const kind of softwareKinds) {
    const { name, fields } = softwareFigures[kind];
    assert.equal(softwareMode(name), kind);
    assert.equal(autoLayout(name), kind);
    assert.equal(instructions('绘制' + name).kind, kind);
    const prompt = figureMessages(name, name, layouts[kind], '', kind)[0].content;
    for (const field of fields) assert(prompt.includes('"' + field.key + '"'), name + ' 缺少 ' + field.key);
    const data = { title: name, ...softwareTemplate(kind) };
    const svg = await figures.compose(data, kind, 'software', '', { caption: 'both' });
    fs.writeFileSync(path.join(dir, kind + '.svg'), svg, 'utf8');
    fs.writeFileSync(path.join(dir, kind + '.png'), await figures.rasterize(svg));
    const bad = structuredClone(data);
    bad.items[0].label = '<script>';
    await assert.rejects(figures.compose(bad, kind));
  }
  for (const [title, kind] of [
    ['系统边界图', 'context'],
    ['顺序图', 'umlSequence'],
    ['ER 图', 'er'],
    ['状态机图', 'state'],
    ['多向数据流图', 'exchange'],
    ['分区网络部署图', 'zones'],
    ['集群部署图', 'cluster'],
    ['交互时序图', 'sequence'],
    ['业务流程图', 'flow'],
  ])
    assert.equal(autoLayout(title), kind, title);
  // 节点名称与环境名称使用不同行。12 磅时也要留出中文字形的实际行高。
  for (const aspect of ['portrait', 'wide', 'classic']) {
    const deployment = softwareCase('deployment', 6).payload;
    const svg = await figures.compose(deployment, 'deployment', 'engineering', '', {
      aspect,
      size: 12,
      look: 'technical',
    });
    assert((await figures.rasterize(svg)).length > 5000);
  }
  for (const kind of ['dfd', 'umlSequence', 'collaboration']) {
    const { payload, content } = softwareCase(kind, 3);
    const image = await figures.draw({
      app,
      aiService: { collectJsonResponse: async () => payload },
      title: payload.title,
      content,
      kind: 'auto',
      direction: '绘制' + payload.title + '，逐线说明表',
      paired: true,
    });
    assert.equal(image.kind, kind);
    assert.equal(image.flows.length, 3);
    assert.equal(image.flows[0].from, payload.items[0].from);
  }
  const invalid = (kind, patch) => {
    const data = softwareCase(kind, 3).payload;
    Object.assign(data.items[0], patch);
    return figures.compose(data, kind);
  };
  await assert.rejects(invalid('er', { target: '无效实体' }), /其他节点/);
  await assert.rejects(invalid('bpmn', { target: '核验材料', detail: '存在输入' }), /不同的去向/);
  await assert.rejects(invalid('dfd', { fromType: '数据存储', toType: '外部实体' }), /经过处理/);
  await assert.rejects(invalid('umlSequence', { relation: '随意调用' }), /消息类型/);
  await assert.rejects(invalid('state', { from: '已支付' }), /须不同/);
  const loop = softwareCase('umlClass', 3).payload;
  Object.assign(loop.items[1], { relation: '继承', target: '会员' });
  await assert.rejects(figures.compose(loop, 'umlClass'), /循环继承/);
  console.log('通过 软件与系统图型匹配、模型字段、手动图稿与关系反例');
}

app
  .whenReady()
  .then(async () => {
    const { layouts } = require('../electron/services/bidFigureLayouts.cjs');
    const figures = require('../electron/services/bidFigure.cjs');
    await checkSoftware(figures);
    const outline = [];
    const kinds = [...Object.keys(layouts), 'info', 'diagram'];
    const errors = [];
    for (const kind of kinds) {
      for (const n of [3, 4, 5]) {
        let payload = {
          title: (layouts[kind] || kind).split('，')[0],
          items: Array.from({ length: n }, (_, i) => ({
            label: '功能模块名称甲' + i,
            detail: '核对项目交付材料和实施记录并完成项目验收',
            period: '第' + (i + 1) + '至' + (i + 2) + '天',
          })),
        };
        let content = '';
        payload.items.forEach((row, i) => {
          row.from = row.owner = '交互参与方' + i;
          row.to = '交互参与方' + ((i + 1) % n);
          row.parent = i ? payload.items[Math.floor((i - 1) / 2)].label : '';
          row.links = [payload.items[(i + 1) % n].label];
          if (['bars', 'trend', 'share'].includes(kind)) row.detail = (i ? 15 : 100 - 15 * (n - 1)) + '%';
          content +=
            row.label +
            '：' +
            row.detail +
            '。' +
            row.label +
            row.period +
            '。' +
            row.label +
            '连接' +
            row.links[0] +
            '。' +
            row.from +
            '发送到' +
            row.to +
            '。';
        });
        if (isSoftwareKind(kind)) ({ payload, content } = softwareCase(kind, n));
        try {
          const svg = await figures.compose(payload, kind, 'engineering', content);
          if (n === 5) {
            const preview = await figures.compose(payload, kind, 'engineering', content, {}, true);
            const $ = require('cheerio').load(preview, { xmlMode: true });
            assert(!svg.includes('data-edit-item'), kind + ' 成品中没有定位标记');
            for (const [i, row] of payload.items.entries()) {
              const groups = $('[data-edit-item~="' + i + '"]');
              assert(groups.length && groups.text().includes(row.label), kind + ' 定位编辑项 ' + i);
              if (kind === 'collaboration') {
                assert(groups.find('path').length >= 2);
                for (const key of ['from', 'to', 'detail']) assert(groups.text().includes(row[key]));
              }
            }
            for (const look of ['technical', 'depth', 'academic']) {
              const styled = await figures.compose(payload, kind, 'engineering', content, { look });
              assert.equal((styled.match(/<text[ >]/g) || []).length, (svg.match(/<text[ >]/g) || []).length);
              assert((await figures.rasterize(styled)).length > 5000, kind + ' / ' + look);
            }
            const fig = await figures.draw({
              app,
              aiService: { collectJsonResponse: async () => payload },
              title: payload.title,
              content,
              kind,
            });
            const saved = { id: kind, title: payload.title, content: figures.append(content, fig) };
            const store = { loadTechnicalPlan: () => ({ outlineData: { outline: [saved] } }) };
            const entry = { nodeId: kind, expected: saved.content, url: fig.url };
            const { draft } = await figures.figureAction({ app, store }, { ...entry, action: 'draft' });
            assert.equal(draft.kind, kind, '打开图稿时沿用原图型');
            assert.deepEqual(draft.items, fig.draft.items, '沿用真实节点与连线');
            const proof = await figures.figureAction({ app, store }, { ...entry, action: 'preview', draft });
            assert.equal(proof.draft.kind, kind);
            assert.deepEqual(proof.draft.items, fig.draft.items);
            if (isSoftwareKind(kind)) {
              const changed = structuredClone(draft);
              changed.items[0].label = '复核输入';
              for (const item of changed.items)
                if (item.target === draft.items[0].label) item.target = changed.items[0].label;
              const { figure } = await figures.figureAction(
                { app, store },
                { ...entry, action: 'render', draft: changed },
              );
              saved.content = figures.append(content, figure);
              const reopened = await figures.figureAction(
                { app, store },
                { ...entry, expected: saved.content, url: figure.url, action: 'draft' },
              );
              assert.deepEqual(reopened.draft, changed);
              assert.deepEqual(reopened.history[0].draft, draft);
            }
            outline.push(saved);
          } else assert((await figures.rasterize(svg)).length > 5000);
          if (kind === 'gantt')
            await assert.rejects(figures.compose(payload, kind, 'engineering', '没有日期'), /区间/);
        } catch (error) {
          errors.push([kind, n, error.message]);
          console.error(kind, n, error.message);
        }
      }
      if (!errors.some((row) => row[0] === kind)) console.log(kind, '通过');
    }
    assert.deepEqual(errors, []);
    const doc = await require('../electron/services/exportService.cjs').buildDocxResult({
      outline,
      documentScope: 'bid',
      exportMode: 'basic',
    });
    assert.deepEqual(doc.warnings, []);
    const xml = new (require('adm-zip'))(doc.buffer).readAsText('word/document.xml');
    assert.equal((xml.match(/<w:drawing>/g) || []).length, kinds.length);
    console.log(kinds.length + ' 种图型均已嵌入 Word', dir);
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
