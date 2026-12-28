const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const Zip = require('adm-zip');
const { buildQualityReport, createQualityService } = require('../electron/services/bidQuality.cjs');
const { consistencyTrace } = require('../electron/services/bidConsistencyTrace.cjs');
const { coverageFingerprint } = require('../electron/services/scoringCoverage.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { repeatedParagraphs } = require('../src/shared/utils/expansionText.mjs');

const duplicate = '为保障项目验收工作的顺利开展，项目经理每周组织交付沟通会并跟踪相关人员整理会议记录及后续改进事项。';
const quote = '本项目总工期为180天。';
const first = { id: '1', title: '整体安排', content: quote + '\n' + duplicate };
const second = { id: '1.1', title: '实施进度', content: duplicate + '\n项目总工期为120天。\n负责人为【待填写】。\n![架构](yibiao-asset://images/not-found.png)' };
const base = {
  tenderFile: { contentHash: 'abc' }, selectedBidSectionId: 'scope1', bidSections: [{ id: 'scope1', title: '第一标段' }], techRequirements: '质保要求',
  outlineData: { project_name: '测试项目', outline: [{ ...first, children: [second, { id: '1.2', title: '运维服务' }] }] },
  globalFactsTask: { status: 'success' },
  globalFacts: [{ id: '1', title: '合同约定', content: '工期为180天。\n项目名称【待填写】' }],
  contentGenerationOptions: { bidderCompanyId: 'a', bidderMaterials: [
    { companyId: 'a', title: '测试证书', kind: 'certificate', validTo: '1990-01-01' },
    { companyId: 'b', title: '其他企业', kind: 'employee' },
  ] },
};
const row = { title: '交付', source: '要求于180天内交付', evidence: [{ id: first.id, title: '旧名称', quote }], label: '已找到响应', notes: [] };
const pending = { ...row, title: '服务承诺', label: '响应不足', source: '原件 <承诺> & ![图](https://invalid.test/logo.png)', notes: ['核对到场承诺'] };
const task = (rows, total = rows.length, state = base, version = 3) => ({
  status: 'success', content: JSON.stringify({ version, fingerprint: coverageFingerprint(state), total, rows }),
});
const tasks = { scoringCoverage: task([row, pending]), deviationReview: task([{ ...pending, label: '疑似偏离' }], 1, base, 2) };
const state = { ...base, bidAnalysisTasks: tasks };
const scan = overrides => buildQualityReport({ ...state, ...overrides });
const section = (report, category) => report.sections.find(item => item.category === category);
const issue = (report, title) => report.issues.find(item => item.title.includes(title));
const fakeAudit = async () => ({ issues: [{ nodeId: '1.1', index: 0, alt: '架构', reason: '本地图片缺失' }] });

async function verifyChecks() {
  const blank = await scan({
    outlineData:{outline:[{id:'1',title:'项目概述',chapterKey:'overview'},{id:'2',title:'验收标准'}]},
    contentGenerationOptions:{overviewOverrides:{overview:{skip:true},'2':{skip:true}}},
    contentGenerationSections:{},
  });
  assert.equal(section(blank, 'body').summary, '有正文 0 / 1');
  assert.deepEqual(blank.issues.filter(item=>item.title==='小节正文为空').map(item=>item.places[0].id),['2']);
  const report = await scan();
  assert.equal(report.sections.length, 6);
  assert.equal(report.sections.reduce((count, s) => count + s.count, 0), report.issues.length);
  assert.equal(section(report, 'scoring').matched, 1);
  assert.equal(section(report, 'scoring').total, 2);
  assert.equal(section(report, 'deviation').matched, 0);
  assert.equal(issue(report, '响应不足').places[0].title, first.title);
  assert.equal(issue(report, '疑似偏离').places[0].quote, quote);
  assert.equal(issue(report, '第 1 张图').places[0].imageIndex, 0);
  assert.equal(issue(report, '第 1 张图').detail, '本地图片缺失');
  assert.equal(issue(report, '小节正文为空').places[0].id, '1.2');
  assert.equal(issue(report, '待补齐').action, 'global-facts');
  assert.equal(issue(report, '已过期').action, 'settings');
  assert(issue(report, '企业不一致'));
  assert.equal(issue(report, '正文仍有待填项').places[0].id, '1.1');
  assert.deepEqual(issue(report, '工期存在').places.map(p => p.id), ['1', '1.1']);
  assert.equal(issue(report, '跨章节重复').places[1].quote, duplicate);
  assert.deepEqual([...repeatedParagraphs([first, second])], [['1', '1.1'], ['1.1', '1']]);
  assert.equal(issue(await scan({ contentGenerationSections: { 1: { status: 'error' } } }), '生成失败').places[0].id, '1');
  assert.equal(section(await buildQualityReport(state, async () => { throw Error('故障'); }), 'figures').summary, '检查未完成');

  for (const [expected, overrides] of [
    ['missing', { bidAnalysisTasks: {} }],
    ['partial', { bidAnalysisTasks: { scoringCoverage: task([pending], 2) } }],
    ['partial', { bidAnalysisTasks: { scoringCoverage: { ...task([pending]), status: 'running' } } }],
    ['partial', { bidAnalysisTasks: { scoringCoverage: { status: 'error' } } }],
    ['stale', { selectedBidSectionId: 'scope2' }],
    ['stale', { outlineData: { outline: [{ ...first, content: '已修改' }] } }],
    ['invalid', { bidAnalysisTasks: { scoringCoverage: task([]) } }],
    ['invalid', { bidAnalysisTasks: { scoringCoverage: task([{}]) } }],
  ]) {
    const result = await scan(overrides);
    const score = section(result, 'scoring');
    assert.equal(score.status, expected);
    assert.equal(score.matched, undefined);
    assert(!JSON.stringify(result).includes(pending.source));
  }
  const invalid = await scan({ bidAnalysisTasks: { scoringCoverage: task([{ ...row, evidence: [{ id: 'lost', quote }] }]) } });
  assert.equal(section(invalid, 'scoring').matched, 0);
  assert.equal(issue(invalid, '待核验').places.length, 0);
  const mermaid = await scan({ outlineData: { outline: [
    { id: 'flow', content: '```mermaid\nflowchart TD\n A --> B\n```\n![示意图](https://mermaid.ink/svg/test)' },
  ] } });
  assert.match(section(mermaid, 'figures').summary, /0 张本地图片 · Mermaid 2 张（仅计数）/);
  const clean = {
    outlineData: { outline: [{ ...first, content: quote + '\n工期不超过90天。\n试点工期为5天。\n工期为6个月。\n工期为90天至150天。' }] },
    globalFactsTask: { status: 'success' }, globalFacts: [{ title: '期限', content: '工期为180天。' }],
  };
  const ok = task([row], 1, clean);
  clean.bidAnalysisTasks = { scoringCoverage: ok, deviationReview: task([row], 1, clean, 2) };
  assert.deepEqual((await buildQualityReport(clean)).issues, []);

  const trace = consistencyTrace(clean, 1, 1, [{
    context: { item: { id: first.id } },
    conflicts: [{ fact_title: '项目期限', reason: '未修复的审计线索', evidence: quote }],
  }]);
  clean.contentGenerationTask = { stats: { content: { audit_trace: trace } } };
  clean.outlineData.outline[0].content += '\n\n![新配图](yibiao-asset://images/new.png)';
  const audited = await buildQualityReport(clean);
  assert.equal(issue(audited, '项目期限').places[0].quote, quote);
  assert(issue(audited, '部分审计'));
  clean.globalFacts[0].content = '工期为120天。';
  const stale = await buildQualityReport(clean);
  assert(issue(stale, '审计记录已过期'));
  assert(!JSON.stringify(stale).includes('未修复的审计线索'));
  clean.contentGenerationTask.stats.content = { audit_group_total: 1, audit_fix_failed: 1 };
  assert(issue(await buildQualityReport(clean), '缺少审计明细'));
}

async function verifyConsistency() {
  const a = [
    '项目名称为《智慧园区建设项目》。**项目经理**：张三。系统采用微服务架构。',
    '本项目总工期为30日。质保期为1年。响应时间为1.5秒。系统可用性为99.9%。',
    '并发用户数为600人。技术负责人为陈林。项目经理由张三担任。',
  ].join('\n');
  const b = [
    '项目名称：智慧园区改造项目。系统采用单体架构。系统采用分布式架构。',
    '| 岗位 | 姓名 |\n| --- | --- |\n| 项目经理 | 李四 |',
    '工期为30个日历天。质保期为12个月。响应时间为1500ms。可用率：99.8％。',
    '并发请求数为800次。平均响应时间为1秒。试点工期为7天。工期为5个工作日。',
    '项目经理负责审查。项目经理为【待填写】。项目经理为专职人员。数据库采用集中式架构。',
    '```mermaid\n项目经理：王某\n```\n<!--\n工期为99天。\n-->\n![工期为70天。](file.png)',
    '示例：项目名称：历史项目。\n工期为60至90天。项目工期不超过45天。',
  ].join('\n');
  const current = {
    tenderFile: { fileName: '采购要求.md' }, selectedBidSectionId: 'one',
    globalFacts: [{ title: '技术负责人', content: '刘明' }],
    outlineData: { outline: [{ id: '1', title: '总体设计', content: a, children: [{ id: '1.1', title: '交付', content: b }] }] },
  };
  let tender = '# 选段\n系统并发不少于500人。\n响应时间不超过2秒。\n项目名称：智慧园区建设项目。';
  const store = { loadTechnicalPlan: () => current, readTenderMarkdownForGeneration: () => tender };
  const inspect = () => createQualityService(() => store).inspect('检查');
  const findings = report => report.issues.filter(row => row.category === 'consistency');
  const report = await inspect();
  assert.deepEqual(findings(report).map(row => row.title).sort(),
    ['项目名称', '项目经理', '技术负责人', '应用架构', '可用性'].map(name => name + '存在不同表述').sort());
  const manager = issue(report, '项目经理存在');
  assert.deepEqual(manager.places.map(p => [p.id, p.value]), [['1', '张三'], ['1.1', '李四']]);
  assert.equal(manager.places[1].quote, '| 项目经理 | 李四 |');
  assert.equal(manager.places[1].position, '第 4 行（表格）');
  assert.equal(issue(report, '技术负责人存在').references[0].quote, '刘明');
  assert.equal(issue(report, '项目名称存在').references[0].title, '采购要求.md · 选段内第 4 行');
  for (const row of findings(report)) for (const p of row.places) assert((p.id === '1' ? a : b).includes(p.quote));
  tender = '并发用户数≥1,000人。响应时间不超过1秒。项目经理：赵六。';
  const stricter = await inspect();
  assert.equal(issue(stricter, '并发用户数存在').references[0].value, '≥1000人');
  assert.equal(issue(stricter, '响应时间存在').references[0].value, '≤1000毫秒');
  assert.equal(issue(stricter, '项目经理存在').references[0].quote, '项目经理：赵六');
  current.tenderFile.writing = { id: 'active' };
  store.readWritingBasis = () => ({ id: 'previous', entries: [{ text: '项目经理：王五' }] });
  const unavailable = await inspect();
  assert.equal(issue(unavailable, '招标依据待核对').level, 'pending');
  assert.doesNotMatch(JSON.stringify(unavailable), /王五|赵六/);
  delete current.tenderFile.writing;
  current.selectedBidSectionId = '';
  current.bidSections = [{ id: 'one' }, { id: 'two' }];
  assert.doesNotMatch(JSON.stringify(await inspect()), /赵六/);
  const scoped = async (a,b) => findings(await buildQualityReport({ outlineData:{ outline:[a,b] } }))
    .filter(issue=>issue.title.includes('工期存在不同表述'));
  const left = { id:'1', title:'第一标段 设备A 试运行阶段', content:'工期为30天。' };
  const right = { id:'2', title:'第一标段 设备A 试运行阶段', content:'工期为45天。' };
  assert.equal((await scoped(left,right)).length,1);
  for (const title of ['第二标段 设备A 试运行阶段','第一标段 设备B 试运行阶段','第一标段 设备A 施工阶段']) {
    assert.equal((await scoped(left,{...right,title})).length,0);
  }
}

const processA = '项目组每周收集用户反馈意见，梳理系统运行过程中发现的问题，建立整改清单并跟踪问题处理进度，向项目负责人提交书面报告。';
const processB = '实施团队每周采集客户反馈意见，整理系统运转过程中识别的问题，构建整改清单并追踪问题处置进度，向项目负责人报送书面报告。';
const vague = '我方承诺提供优质高效的技术支持服务，确保项目顺利实施。';
const slogan = '我公司将高度重视本项目，全力以赴，为项目建设保驾护航。';

async function verifyWriting() {
  const find = async (...contents) => {
    const outline = contents.map((content, i) => ({id:String(i+1), title:'项目服务', content}));
    const report = await buildQualityReport({outlineData:{outline}});
    return report.issues.filter(row=>row.writing);
  };
  const pair = await find(processA, processB);
  assert.equal(pair.length, 1);
  assert.equal(pair[0].writing.kind,'near');
  assert.equal(pair[0].level, 'review');
  assert.deepEqual(pair[0].places.map(p=>[p.id,p.quote]), [['1',processA],['2',processB]]);
  assert.deepEqual((await find(processA,processA)).map(p=>p.writing.kind),['duplicate']);
  assert.equal((await find(processA+'\n\n'+processB))[0].writing.kind,'near');
  const flagged = await find(vague+'\n\n'+slogan+'\n\n'+vague);
  assert.deepEqual(flagged.map(p=>p.writing.kind),['vague','boilerplate']);
  assert(flagged.every(row=>row.writing.suggestion && row.places[0].id==='1'));
  const long = '本服务覆盖在用设备和现场业务系统。'.repeat(20)+vague;
  assert((await find(long))[0].places[0].quote.includes(vague));
  for (const [left,right] of [['30天','60天'],['30天','30小时'],['每周','每月'],['可以','不得'],['不高于','不低于'],['15个工作日','15个自然日']]) {
    assert.deepEqual(await find(processA.replace('每周',left),processB.replace('每周',right)),[]);
  }
  for (const input of [
    '我方承诺在30分钟内响应，提供优质高效的服务。',
    '我方承诺在 30 个自然日内完成交付，确保项目顺利实施。',
    '我方将及时响应，安排值班人员登记工单，并向用户提交服务报告。',
    '项目经理确认人员分工及时间安排，保证各项工作有序推进。',
    '我方高度重视质量控制，将每周提交检查清单。',
    '招标原文：'+vague, '承诺函（固定格式）：'+slogan, '示例：'+slogan,
    '> '+vague, '## '+slogan, '`'+vague+'`', '~~~txt\n'+slogan+'\n~~~',
    '```mermaid\nflowchart TD\nA['+vague+']\n```',
    '|标题|\n|---|\n|'+vague+'|', '<!-- '+slogan+' -->', '![示例](local.png)', '![##'+slogan+'](local.png)',
  ]) assert.deepEqual(await find(input),[],input);
  const large = Array.from({length:275},(_,i)=>Array.from({length:30},(_,j)=>
    processA.replace('每周', '在第'+i+'阶段第'+j+'批')).join('\n\n'));
  large[0]+='\n\n'+processA;
  large[274]+='\n\n'+processB;
  const matches=await find(...large);
  assert.equal(matches.length,1);
  assert.deepEqual(matches[0].places.map(p=>p.id),['1','275']);
  console.log('通过近义重复、空泛承诺、套话、例外与数字条件保护，275 节共', large.join('').length, '字');
}

async function verifyEvidence() {
  const materials = [
    { kind: 'certificate', title: 'ISO 9001质量管理体系认证', companyId: 'a', detail: '编号：AB-85，有效期：长期' },
    { kind: 'certificate', title: '星舟运维资质', companyId: 'b', detail: '编号：跨企业保密编号' },
    { kind: 'certificate', title: '云端运维资质', companyId: 'a', validTo: '2001-10-01', detail: '过期资料' },
    { kind: 'project', title: '云帆档案平台项目', companyId: 'a', detail: '客户：青云公司，状态：实施中，开始日期：2025-12-11' },
    { kind: 'project', title: '星洲平台项目', companyId: 'a', detail: '客户：泽海公司，实施经验：合同金额150万元，未通过验收' },
    { kind: 'capability', title: '企业介绍', companyId: 'a', detail: '产品吞吐量为300次/秒。' },
  ];
  const source = 'ZX-600服务器内存64GB。\nZX-600服务器响应时间0.35秒。\n采购要求：产品并发用户数500人。\n系统QPS为300。\n不相关的保密文字。';
  const options = { bidGenerationScope: 'complete', bidderMaterials: materials, bidderCompanyId: 'a' };
  const inspect = async (content, settings = options, book = source) => {
    const tested = { contentGenerationOptions:settings, referenceKnowledgeDocumentIds:['book'],
      globalFacts:[{title:'企业信息',content:'我方已获得星舟运维资质。产品并发用户数500人。'}],
      outlineData:{outline:[{id:'1',title:'企业能力',content}]} };
    const inputs = JSON.stringify(tested);
    const report = await buildQualityReport(tested,undefined,{markdown:'我方已获得星舟运维资质。产品并发用户数500人。'},{
      readDocument:id=> { assert.equal(id,'book'); return {name:'检测报告.md',text:book}; },
    });
    assert.equal(JSON.stringify(tested),inputs);
    assert.doesNotMatch(JSON.stringify(report),/保密编号|过期资料|不相关的保密文字/);
    assert.equal(report.sections.reduce((n,s)=>n+s.count,0),report.issues.length);
    return report;
  };
  const found = await inspect('我方已通过ISO 9001质量管理体系认证。我方承建了云帆档案平台项目。我方提供的ZX-600服务器响应时间为350毫秒。产品吞吐量为300次/秒。');
  assert.equal(found.traced.length,4);
  assert.equal(found.traced[2].references[0].title,'检测报告.md · 第 2 行');
  assert.equal(found.traced[3].references[0].title,'企业介绍');
  for (const [line,status] of [
    ['我公司具备星舟运维资质。','missing'],['我司已取得云端运维资质。','missing'],
    ['我方持有ISO9001认证，证书编号AB-856。','conflict'],
    ['我方取得ISO90010认证。','missing'],['我方获得ISO9001认证，编号AB-85。','found'],
    ['我公司承建的云帆档案平台项目已通过验收。','missing'],
    ['我方实施了云帆档案平台项目，合同金额为50万元。','missing'],
    ['我方承建了星河档案平台项目。','missing'], ['我方完成了10个类似项目。','missing'],
    ['我方承建了星洲平台项目，合同金额为50万元。','missing'],
    ['我方承建了星洲平台项目，已通过验收。','conflict'],
    ['我方承建了星洲平台项目，客户为青云公司。','conflict'],
    ['我方承建了星洲平台项目二期。','missing'],
    ['我们已取得ISO9001和ISO27001认证。','missing'],
    ['产品支持1000并发用户。','missing'],['本系统QPS300。','found'],
    ['产品并发用户数500人。','missing'],['产品QPS为300。','found'],
    ['ZX-600服务器内存128 GB。','conflict'],['ZX-601服务器内存64 GB。','missing'],
    ['| ZX-600服务器 | 内存 | 64GB |','found'],
    ['ZX-600服务器响应时间0.35毫秒。','conflict'],
  ]) {
    const report = await inspect(line);
    const claims = [...report.issues,...report.traced].filter(i=>i.evidence);
    assert.deepEqual(claims.map(i=>i.evidence.status),[status],line);
    assert(line.includes(claims[0].places[0].quote));
  }
  assert.equal((await inspect('我方承建了云帆档案平台项目。',{...options,bidGenerationScope:'technical'})).traced.length,0);
  assert.equal((await inspect('产品并发用户数500人。',options,'产品并发用户数500人。产品并发用户数600人。')).traced.length,0);
  assert(issue(await inspect('产品并发用户数500人。',options,''),'参考资料不可用'));
  for (const line of ['投标人须具有ISO9001认证。','招标文件要求：产品并发用户数500人。','我方尚未通过ISO9001认证。',
    '> 我方完成了云帆档案平台项目。','~~~md\n我方提供的服务器内存64GB。\n~~~','<!-- 我方提供的服务器内存64GB。 -->',
    '投标人必须通过ISO9001认证。','我方承诺按时提交验收报告。','我公司计划取得星舟运维资质。','我方不具备该资质。']) {
    const report = await inspect(line);
    assert(![...report.issues,...report.traced].some(i=>i.evidence),line);
  }
  console.log('通过企业隔离、资质编号、案例金额与验收、参数换算、型号、资料失效和招标门槛隔离');
}

async function verifyExport(dir) {
  const original = path.join(dir, '招标原件.docx');
  fs.writeFileSync(original, '测试原件', 'utf8');
  const alias = path.join(dir, '同一文件.docx');
  fs.linkSync(original, alias);
  const copy = structuredClone(state);
  copy.outlineData.outline.push({ id:'2', title:'服务质量', content:[processA,processB,vague,slogan,'服务器内存128GB。服务器响应时间350毫秒。'].join('\n\n') });
  copy.referenceKnowledgeDocumentIds = ['test'];
  copy.bidAnalysisTasks = {
    scoringCoverage: task([row, pending], 2, copy),
    deviationReview: task([{ ...pending, label:'疑似偏离' }], 1, copy, 2),
  };
  let tender = '工期为150天。';
  const store = { loadTechnicalPlan: () => copy, getTenderSource: () => original, readTenderMarkdownForGeneration: () => tender };
  let memory = 64;
  store.readQualityDocument = () => ({ name:'产品手册.md', text:'服务器响应时间0.35秒。\n服务器内存'+memory+'GB。' });
  let onSave, alteredImage = false;
  const exporter = {
    async exportWord(payload, _, __, options) {
      const result = await buildDocxResult(payload, options);
      await options.beforeWrite(onSave?.() || path.join(dir, '报告.docx'));
      return new Zip(result.buffer).readAsText('word/document.xml');
    },
  };
  const service = createQualityService(() => store, exporter, () => alteredImage ? { issues: [] } : fakeAudit());
  const { fingerprint } = await service.inspect('demo');
  const save = () => service.save({ projectId: 'demo', fingerprint });
  const xml = await save();
  for (const term of ['资料出处索引','产品手册.md · 第 2 行','资料不一致','128GB','0.35秒']) assert(xml.includes(term),term);
  memory = 128;
  await assert.rejects(save(), /已变化/);
  memory = 64;
  assert(xml.includes('第一标段') && xml.includes('综合质量报告') && xml.includes('已过期') && xml.includes('疑似偏离'));
  assert(xml.includes('&lt;承诺&gt; &amp;') && !xml.includes('<w:drawing>'));
  assert(xml.includes('1.1 实施进度') && xml.includes(quote));
  for (const term of ['疑似近义重复','疑似空泛承诺','疑似模板化套话','修改建议',processA,processB]) assert(xml.includes(term),term);
  assert(xml.includes('招标依据 · 150天') && xml.includes('全局事实 · 180天') && xml.includes('正文 · 120天'));
  tender = '工期为200天。';
  await assert.rejects(save(), /已变化/);
  tender = '工期为150天。';
  await assert.rejects(service.save({ projectId: 'another', fingerprint }), /已变化/);
  onSave = () => alias;
  await assert.rejects(save(), /避免覆盖招标原件/);
  const manual = path.join(dir, '参考资料.docx');
  fs.writeFileSync(manual,'产品手册','utf8');
  store.qualityDocumentPaths = () => [manual];
  onSave = () => manual;
  await assert.rejects(save(), /参考资料/);
  assert.equal(fs.readFileSync(manual,'utf8'),'产品手册');
  onSave = () => { alteredImage = true; };
  await assert.rejects(save(), /已变化/);
  alteredImage = false;
  onSave = () => { copy.outlineData.outline[0].content += '新正文'; };
  await assert.rejects(save(), /已变化/);
  await assert.rejects(save(), /已变化/);
  assert.equal(fs.readFileSync(original, 'utf8'), '测试原件');
  const changed = createQualityService(() => store, exporter, () => {
    copy.selectedBidSectionId = '其他标段';
    return fakeAudit();
  });
  await assert.rejects(changed.inspect('demo'), /已变化/);
}

async function verifyGeneration(dir) {
  const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');
  const options = {
    useMermaidImages: false, useSvgImages: false, useHtmlImages: false,
    useAiImages: false, useTechnicalDiagrams: false, imageQuantity: 0,
    enableConsistencyAudit: true, contentConcurrency: 1, minimumWords: 0,
  };
  const content = '项目组安排两名工程师驻场。';
  for (const mode of ['failed', 'unresolved', 'fixed']) {
    let current = {
      outlineData: { project_name: '核查示例', outline: [{ id: '1', title: '人员安排', children: [] }] },
      globalFacts: [{ id: 'a', title: '人员投入', content: '驻场工程师三名' }],
      globalFactsTask: { status: 'success' }, contentGenerationOptions: options,
    };
    const store = {
      loadTechnicalPlan: () => current, updateTechnicalPlan: patch => (current = { ...current, ...patch }),
    };
    await runContentGenerationTask({
      app: { getPath: () => dir }, workspaceStore: store, payload: { generationOptions: options },
      updateTask: partial => ({ task_id: 'test', status: 'running', logs: [], ...partial }),
      aiService: {
        getImageModelAvailability: () => ({ available: false }), chat: async () => content,
        collectJsonResponse: async request => {
          let value = {};
          if (request.logTitle.startsWith('一致性审计-')) {
            if (mode === 'failed') throw Error('模拟审计中断');
            value = { conflicts: [{ section_id: '1', fact_title: '人员投入', reason: '驻场人数有差异', evidence: content }] };
          } else if (request.logTitle.startsWith('一致性修复-')) {
            value = { section_id: '1', patches: mode === 'fixed'
              ? [{ old_text: content, new_text: content.replace('两名', '三名') }] : [] };
          }
          return request.normalizer ? request.normalizer(value) : value;
        },
      },
    });
    const report = await buildQualityReport(current);
    assert.equal(current.contentGenerationTask.status, 'success');
    assert.equal(section(report, 'consistency').count, mode === 'fixed' ? 0 : 1);
    if (mode === 'unresolved') {
      assert.equal(issue(report, '人员投入').places[0].quote, content);
      assert.equal(issue(report, '人员投入').references[0].quote, '驻场工程师三名');
    }
    if (mode === 'failed') assert(issue(report, '部分审计'));
    if (mode === 'fixed') assert.match(current.outlineData.outline[0].content, /三名/);
  }
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '综合质量报告-'));
  try {
    await verifyChecks();
    await verifyConsistency();
    await verifyWriting();
    await verifyEvidence();
    await verifyExport(dir);
    await verifyGeneration(dir);
    console.log('综合质量报告六类核查、审计依据、过期隔离、Word 导出与原件保护通过');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
