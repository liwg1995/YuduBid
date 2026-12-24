const { reviewed } = require('./figure-review-fixture.cjs');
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
  systemKinds,
  panoramaKinds,
  figureItemLimits,
  softwareTemplate,
  isSoftwareKind,
  softwareMode,
} = require('../src/shared/utils/softwareFigures.mjs');
function softwareCase(kind, n) {
  const payload = { title: softwareFigures[kind].name, ...softwareTemplate(kind) };
  const rows = payload.items;
  if (panoramaKinds.includes(kind)) {
    const { min, max } = figureItemLimits(kind);
    const count = n === 5 ? rows.length : Math.min(max, Math.max(n, min));
    while (rows.length < count) rows.push({ ...rows[0], label: '业务模块' + rows.length });
    rows.length = count;
    if (payload.modules)
      payload.modules = payload.modules.filter((m) =>
        rows.some((r) => r.from === m.label || r.to === m.label),
      );
  } else {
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
  }
  const content = rows
    .map((r) =>
      r.from ? r.from + '发送到' + r.to + '。' + r.label + '。' + r.detail : r.label + '。' + r.detail,
    )
    .join('。');
  return { payload, content };
}
function denseMap(count) {
  const modules = Array.from({ length: count }, (_, i) => ({
    label: '业务处理模块' + (i + 1),
    detail: i ? '准备材料、复核资料' : '接收业务申请、核对材料+校验身份、结果登记',
    ...(i === 0 && { verb: '分派任务、合并结果', feedback: '退回处理' }),
  }));
  const routes = [
    [0, 1],
    [1, 0],
    [0, 2],
    [2, 0],
    [1, 2],
    [0, 3],
    [1, 3],
    [3, 1],
    [2, 3],
    [0, 4],
    [4, 1],
    [2, 4],
    [4, 3],
    [5, 0],
    [1, 5],
    [4, 5],
  ];
  const items = routes
    .filter(([a, b]) => a < count && b < count)
    .slice(-12)
    .map(([a, b], i) => ({
      from: modules[a].label,
      to: modules[b].label,
      label: '传递审核信息' + (i + 1),
      relation: i % 2 ? '虚线' : '实线',
    }));
  return { title: '多模块协同处理', modules, items };
}

async function checkDenseMaps(figures) {
  for (const count of [2, 3, 4, 5, 6]) {
    const data = denseMap(count);
    const svg = await figures.compose(data, 'moduleExchange', 'software', '', { size: 12 }, true);
    const $ = require('cheerio').load(svg, { xmlMode: true });
    const ports = new Set();
    for (const [i, row] of data.items.entries()) {
      const g = $('g[data-edit-item="' + i + '"]');
      const path = g.find('path').first().attr('d');
      assert(g.text().replace(/\s/g, '').includes(row.label), '保留跨模块连线说明');
      assert(path && g.find('path[transform]').length === 1, '每条连线都有方向');
      if (path.includes('L')) {
        const vertices = path.slice(1).split('L');
        for (const point of [vertices[0], vertices.at(-1)]) {
          assert(!ports.has(point), '跨行连线端点重合 ' + point);
          ports.add(point);
        }
      }
    }
    assert((await figures.rasterize(svg)).length > 5000);
  }
  const kind = 'moduleWorkflow';
  const workflow = softwareCase(kind, 9).payload;
  workflow.items.forEach((item, i) => (item.owner = '不同的执行模块' + i));
  const svg = await figures.compose(workflow, kind, 'software', '', { size: 12 });
  assert(svg.includes('执行模块') && svg.includes('协同步骤'));
  for (const item of workflow.items) assert(svg.includes(item.owner));
  assert((await figures.rasterize(svg)).length > 5000);
}

async function checkSoftware(figures) {
  const { instructions } = require('../electron/services/bidFigureStudio.cjs');
  const { autoLayout, layouts } = require('../electron/services/bidFigureLayouts.cjs');
  const { figureMessages } = require('../src/shared/prompts/bidFigure.cjs');
  assert.equal(systemKinds.length, 12);
  assert.equal(panoramaKinds.length, 10);
  assert.equal(softwareKinds.length, 22);
  assert(require('../package.json').build.files.includes('src/shared/utils/panoramaFigures.mjs'));
  for (const kind of softwareKinds) {
    const { name, fields } = softwareFigures[kind];
    assert.equal(softwareMode(name), kind);
    assert.equal(autoLayout(name), kind);
    assert.equal(instructions('绘制' + name).kind, kind);
    const prompt = figureMessages(name, name, layouts[kind], '', kind)[0].content;
    const def = softwareFigures[kind];
    for (const field of [...fields, ...(def.moduleFields || []), ...(def.bands || [])])
      assert(prompt.includes('"' + field.key + '"'), name + ' 缺少 ' + field.key);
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
    ['四横二纵总体架构', 'fourByTwo'],
    ['各模块之间的信息交互', 'moduleExchange'],
    ['四大模块之间的信息交互设计', 'moduleExchange'],
    ['多个子系统间的数据交换', 'moduleExchange'],
    ['模块间交互', 'moduleExchange'],
    ['整体使用场景（典型业务流转）', 'scenarioPanorama'],
    ['大模型应用架构', 'aiPanorama'],
    ['网络拓扑', 'mesh'],
    ['业务能力地图', 'capabilityMap'],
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
  for (const kind of ['dfd', 'umlSequence', 'collaboration', 'moduleExchange', 'domainTopology']) {
    const { payload, content } = softwareCase(kind, 3);
    const image = await figures.draw({
      app,
      aiService: { collectJsonResponse: async req => req.logTitle === '配图正文复核' ? reviewed(payload) : payload },
      title: payload.title,
      content,
      kind: 'auto',
      direction: '绘制' + payload.title + '，逐线说明表',
      paired: true,
    });
    assert.equal(image.kind, kind);
    assert.equal(image.flows.length, 3);
    assert.equal(image.flows[0].from, payload.items[0].from);
    assert(figures.append(content, image).includes('| 01 | ' + payload.items[0].from));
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
  assert.equal(instructions('不要绘制网络拓扑图，改用综合业务场景全景图').kind, 'scenarioPanorama');
  await checkDenseMaps(figures);
  const badPanorama = (kind, modify) => {
    const data = softwareCase(kind, 5).payload;
    modify(data);
    return figures.compose(data, kind);
  };
  await assert.rejects(
    badPanorama('moduleExchange', (data) => data.modules.pop()),
    /连线两端/,
  );
  await assert.rejects(
    badPanorama('moduleExchange', (data) => (data.modules[0].detail = '甲+乙+丙')),
    /并行/,
  );
  await assert.rejects(
    badPanorama('moduleExchange', (data) => (data.modules[0].verb = '多余说明')),
    /传递内容/,
  );
  await assert.rejects(
    badPanorama('domainTopology', (data) => (data.modules[0].label = data.modules[1].label)),
    /名称不能重复/,
  );
  await assert.rejects(
    badPanorama('domainTopology', (data) => (data.items[0].relation = '任意路径')),
    /线型/,
  );
  await assert.rejects(
    badPanorama('fourByTwo', (data) => data.items.pop()),
    /需要 4 项/,
  );
  await assert.rejects(
    badPanorama('scenarioPanorama', (data) => (data.bands.roles = '<script>')),
    /使用角色/,
  );
  await assert.rejects(
    badPanorama('deliveryRoute', (data) => (data.items[0].detail = '甲、乙、丙、丁、戊')),
    /重点任务/,
  );
  const empty = await badPanorama('scenarioPanorama', (data) => delete data.bands);
  assert(!/使用角色|支撑环境|业务场景<|反馈与持续优化/.test(empty), '模型未给出的栏位不填入示例');
  for (const kind of panoramaKinds) {
    const data = softwareCase(kind, 5).payload;
    const preview = await figures.compose(data, kind, 'software', '', {}, true);
    const $ = require('cheerio').load(preview, { xmlMode: true });
    for (const [i, module] of (data.modules || []).entries()) {
      const g = $('[data-edit-item~="' + (i + data.items.length) + '"]');
      assert(g.text().includes(module.label), '定位分组 ' + module.label);
      for (const name of module.detail.split(/[、+]/)) assert(g.text().includes(name), name);
    }
    if (data.modules) assert(preview.includes('stroke-dasharray') && preview.includes('01 '));
    for (const str of Object.values(data.bands || {}))
      for (const s of str.split('、')) assert($('svg').text().includes(s), s);
    for (const aspect of ['wide', 'classic', 'portrait']) {
      const svg = await figures.compose(data, kind, 'mono', '', { aspect, size: 12, caption: 'both' });
      assert(!/undefined|NaN|Infinity|<image|href=|foreignObject|data-edit-item/.test(svg));
      assert((await figures.rasterize(svg)).length > 5000, kind + ' / ' + aspect);
    }
  }
  console.log('通过 架构与场景、跨组连线、输入限制与三种比例');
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
      for (const n of kind === 'mesh' ? [2, 3, 4, 5, 6] : [3, 4, 5]) {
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
              aiService: { collectJsonResponse: async req => req.logTitle === '配图正文复核' ? reviewed(payload) : payload },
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
    if (process.env.SVG_SAMPLE_DIR) {
      fs.mkdirSync(process.env.SVG_SAMPLE_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SVG_SAMPLE_DIR, 'catalog.docx'), doc.buffer);
    }
    console.log(kinds.length + ' 种图型均已嵌入 Word', dir);
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
