const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { analyze } = require('../electron/services/tenderRequirements.cjs');
const { confirmedBasis, chapterEvidence, impact } = require('../electron/services/tenderWritingBasis.cjs');
const { documentIndicators } = require('../electron/services/documentIndicators.cjs');
const { extractResponseTables, protectOriginals } = require('../electron/services/tenderResponseSource.cjs');
const { catalog, evidenceFor } = require('../electron/services/industryScheduleForms.cjs');
const { checkScoringCoverage, coverageFingerprint } = require('../electron/services/scoringCoverage.cjs');
const { checkDeviation } = require('../electron/services/bidDeviation.cjs');
const { createQualityService } = require('../electron/services/bidQuality.cjs');

async function verifyTables(root) {
  const { Document, Packer, Table, TableRow, TableCell, Paragraph } = require('docx');
  const rows = [
    ['序号', '技术要求', '投标响应'],
    ['1', '系统并发不少于500人', ''],
    ['2', '专用设备不得替代', ''],
  ];
  const bytes = await Packer.toBuffer(
    new Document({
      sections: [
        {
          children: [
            new Table({
              rows: rows.map(
                (values) =>
                  new TableRow({
                    children: values.map((text) => new TableCell({ children: [new Paragraph(text)] })),
                  }),
              ),
            }),
          ],
        },
      ],
    }),
  );
  const fileName = '技术应答表.docx';
  const source = path.join(root, fileName);
  fs.writeFileSync(source, bytes);
  const files = [
    {
      fileName,
      source,
      id: 'a',
      category: '技术要求',
      version: 2,
      sourceHash: createHash('sha256').update(bytes).digest('hex'),
      markdown:
        '# 第一标段\n## 技术应答表\n|序号|技术要求|投标响应|\n|---|---|---|\n|1|系统并发不少于500人||\n|2|专用设备不得替代||',
    },
    {
      fileName: '设备.md',
      id: 'b',
      category: '技术要求',
      version: 3,
      markdown:
        '# 第一标段\n## 硬件设备清单\n|设备名称|型号|数量|\n|---|---|---|\n|网关|X-17|44|\n# 第二标段\n内存：64GB',
    },
  ];
  const report = analyze(files, [], null, 'n1');
  const create = (decisions) => confirmedBasis(report, { revision: 'r', decisions }, 'v', '');
  const all = create([]);
  const full = await extractResponseTables({ basis: all, files });
  assert.equal(full.tables.length, 1);
  assert.match(full.tables[0].source, /技术应答表.docx v2 · DOCX/);
  const excluded = report.groups.find((g) => g.title.includes('专用设备'));
  const basis = create([{ id: excluded.id, choice: 'none' }]);
  const partial = await extractResponseTables({ basis, files });
  assert.equal(partial.tables[0].entries.length, 1);
  assert.match(partial.tables[0].notes[0], /技术应答表.docx v2 · 解析行/);
  assert.doesNotMatch(JSON.stringify(partial), /专用设备|64GB/);
  const { forms, claims } = await catalog({ basis, files, state: {}, chapters: [], signature: 'test' }, {});
  assert.deepEqual(claims, [], '没有方案正文时可读取招标附表，不应产生正文承诺');
  const hardware = forms.find(
    (f) => f.type === 'hardware' && f.id.startsWith('original-'),
  );
  assert.match(hardware.notes[0], /设备.md v3/);
  assert.match(JSON.stringify(hardware.seed), /X-17/);
  const refs = evidenceFor(hardware, {
    basis,
    state: {},
    chapters: [{ id: '1', title: '设备清单', content: '网关：型号 X-17，数量 44' }],
  });
  assert.match(refs.find((r) => r.text.includes('X-17')).label, /设备.md v3/);
  assert.deepEqual(
    impact({ outlineData: { outline: [{ id: '1', title: '专用设备' }] } }, all, basis).chapters.map((c) => c.count),
    [1],
  );
  const store = { protectedTenderPaths: () => [source] };
  assert.throws(() => protectOriginals(store, source), /避免覆盖/);
  fs.appendFileSync(source, '变更', 'utf8');
  await assert.rejects(extractResponseTables({ basis, files }), /原件已变化/);
}

async function verifyWriting(store, root) {
  const basis = store.readWritingBasis(),
    tender = store.readTenderMarkdownForGeneration();
  const state = {
    ...store.loadTechnicalPlan(),
    techRequirements: '【评分项名称】：安全方案\n【评分标准】：满足得4分\n【数据来源】：评分表',
  };
  const evidence = chapterEvidence(basis)({ title: '并发请求' });
  const delivery = { id: '1', title: '交付承诺', content: '交付期限：30日。' };
  const qualityStore = {
    loadTechnicalPlan: () => ({ ...state, outlineData: { outline: [delivery] } }),
    readWritingBasis: store.readWritingBasis,
    readTenderMarkdownForGeneration: () => { throw Error('已启用多文件，不能改用主文件'); },
  };
  const quality = createQualityService(() => qualityStore);
  const conflict = (await quality.inspect('test')).issues.find(row => row.title.startsWith('交付期限存在'));
  assert.deepEqual(conflict.references.map(r => r.value), ['45天']);
  assert.match(conflict.references[0].title, /补遗.md v1/);
  assert.match(conflict.references[0].quote, /交付期限由30日调整为45日/);
  assert.equal(conflict.places[0].value, '30天');
  delivery.content = '交付期限：45日。并发请求数为400次。';
  const limit = (await quality.inspect('test')).issues.find(row => row.title.startsWith('并发请求数存在'));
  assert.deepEqual(limit.references.map(r => r.value), ['≥500次']);
  assert.match(limit.references[0].title, /\.xlsx? v1 · 参数表 · A2:E2/);
  assert.match(limit.references[0].quote, /500/);
  delivery.content = '交付期限：45日。并发请求数为600次。';
  assert(!(await quality.inspect('test')).issues.some(row => row.category === 'consistency'));
  assert.match(evidence, /最低要求/);
  assert.doesNotMatch(evidence, /建议值|60日|30日|128GB/);
  const clauses = JSON.stringify(documentIndicators(state, tender).clauses);
  assert.match(clauses, /45日/);
  assert.match(clauses, /补遗.md/);
  assert.notEqual(
    coverageFingerprint(state),
    coverageFingerprint({ ...state, tenderFile: { ...state.tenderFile, writing: undefined } }),
  );
  const ai = {
    chat: async ({ messages }) => {
      assert.doesNotMatch(JSON.stringify(messages), /60日|30日|128GB/);
      return JSON.stringify({
        evidence: [],
        rules: [{ category: '工期', quote: '45日' }],
        checks: [{ index: 0, matches: [] }],
      });
    },
  };
  const scores = JSON.parse(await checkScoringCoverage(ai, state, undefined, { basis, tender }));
  assert.equal(scores.rows[0].source, '满足得4分');
  assert.match(scores.rows[0].notes.join(), /评分标准.md/);
  assert.match(scores.rows[0].notes.join(), /主文件.md/);
  const deviation = JSON.parse(await checkDeviation(ai, state, undefined, { basis, tender }));
  assert.match(deviation.rows[0].notes.join(), /补遗.md/);
  await verifyTables(root);
  const requests = [];
  await require('../electron/services/globalFactsTask.cjs').runGlobalFactsTask({
    workspaceStore: store,
    payload: {},
    updateTask: (patch) => ({ task_id: 'facts', type: 'global-facts-generation', ...patch }),
    aiService: {
      collectJsonResponse: async ({ messages }) => {
        requests.push(JSON.stringify(messages));
        return { groups: [{ id: 'delivery', title: '交付', content: '45日' }], patches: [] };
      },
    },
  });
  assert.equal(requests.length, state.workflowKind === 'technical-plan' ? 2 : 1);
  for (const request of requests) {
    assert.match(request, /补遗.md/);
    assert.match(request, /45日/);
    assert.doesNotMatch(request, /交付期限：30日|交付期限：60日|建议值|128GB/);
  }
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, '人工终稿');
  store.saveGlobalFacts([{ id: 'f1', title: '交付', content: '45日' }]);
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, '人工终稿');
  console.log('通过  写作依据、指标、评分及偏离来源、保留 Word 原表、过滤排除行、专项附表及保护原件');
}
module.exports = { verifyWriting };
