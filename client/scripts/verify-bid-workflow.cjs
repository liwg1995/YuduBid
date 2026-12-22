const assert = require('node:assert/strict');
const Zip = require('adm-zip');
const { listBusinessForms, extractBusinessForms } = require('../electron/services/businessFormExtraction.cjs');
const { bidderMaterials, materialWarning } = require('../src/shared/utils/bidderMaterials.mjs');
const { snapshotBidderMaterials, readBidderFacts, BIDDER_FACT_GROUP_ID, scopedAi } = require('../electron/services/bidScopeWorkflow.cjs');
const { runGlobalFactsTask } = require('../electron/services/globalFactsTask.cjs');

function checkFormNumbers() {
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const zip = new Zip();
  const title = text => '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>' + text + '</w:t></w:r></w:p>';
  const table = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>投标人</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const parts = [title('总则'), title('投标函'), table, title('未选章节'), title('承诺书'), title('五、授权委托书')];
  zip.addFile('word/document.xml', Buffer.from('<w:document xmlns:w="' + w + '"><w:body>' + parts.join('') + '<w:sectPr/></w:body></w:document>'));
  zip.addFile('word/styles.xml', Buffer.from('<w:styles xmlns:w="' + w + '"><w:style w:styleId="Heading1"><w:pPr><w:numPr><w:numId w:val="7"/></w:numPr></w:pPr></w:style></w:styles>'));
  zip.addFile('word/numbering.xml', Buffer.from('<w:numbering xmlns:w="' + w + '"><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="2"/></w:num></w:numbering>'));
  const input = zip.toBuffer();
  const ids = listBusinessForms(input).map(item => item.id);
  assert.deepEqual(ids, ['1', '4', '5']);
  const result = new Zip(extractBusinessForms(input, ids, true));
  const xml = result.readAsText('word/document.xml');
  const nums = result.readAsText('word/numbering.xml');
  assert.doesNotMatch(xml, /总则|未选章节/);
  assert.ok(xml.includes(table) && xml.includes('五、授权委托书'));
  assert.equal(xml.split('w:pStyle w:val="Heading1"').length, 4);
  assert.match(xml, /w:numId w:val="0"/);
  assert.match(xml, /w:numId w:val="8"/);
  assert.match(xml, /w:numId w:val="9"/);
  assert.match(nums, /startOverride w:val="2"/);
  assert.match(nums, /startOverride w:val="4"/);
  const unprotected = new Zip(extractBusinessForms(input, ids, false));
  assert.doesNotMatch(unprotected.readAsText('word/numbering.xml'), /startOverride/);
  assert.deepEqual(result.readFile('word/styles.xml'), zip.readFile('word/styles.xml'));

  // 标题样式仅通过样式名及 basedOn 关联，二级序号同时引用父级。
  const sub = text => title(text).replace('Heading1', '37');
  const outline = [title('须知'), title('商务标格式'), sub('通用说明'), sub('业绩表'), sub('报价表')];
  zip.updateFile('word/document.xml', Buffer.from('<w:document xmlns:w="' + w + '"><w:body>' + outline.join('') + '</w:body></w:document>'));
  zip.updateFile('word/styles.xml', Buffer.from(zip.readAsText('word/styles.xml').replace('</w:styles>',
    '<w:style w:styleId="37"><w:name w:val="标题 2"/><w:basedOn w:val="Heading1"/><w:pPr><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr></w:style></w:styles>')));
  zip.updateFile('word/numbering.xml', Buffer.from(zip.readAsText('word/numbering.xml').replace('</w:abstractNum>',
    '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum>')));
  const nested = zip.toBuffer();
  assert.deepEqual(listBusinessForms(nested).map(row => row.id), ['1', '3', '4']);
  const chapter = new Zip(extractBusinessForms(nested, ['3', '4']));
  assert.equal(chapter.readAsText('word/numbering.xml').split('startOverride w:val="2"').length, 3);
  assert.equal(chapter.readAsText('word/document.xml').split('w:numId w:val="8"').length, 3);
  assert.doesNotMatch(chapter.readAsText('word/document.xml'), /须知|通用说明/);
}

async function checkBidder() {
  const library = {
    profile: { companyName: '测试单位', businessScope: '设备维护', bankAccountNumber: '隐藏账号' },
    certificates: [{ certificateId: 'a', name: '服务认证', validTo: '2099-12-31' },
      { certificateId: 'b', name: '旧认证', validTo: '2000-01-01' }],
    employees: [{ employeeId: 'a', name: '张工', position: '项目经理', phone: '隐藏手机', idNumber: '隐藏证件' },
      { employeeId: 'b', name: '未选员工' }],
    projects: [{ projectId: 'a', projectName: '桥梁养护', introduction: '完成巡检' }],
  };
  const service = { load(id) { assert.equal(id, 'unit'); return library; } };
  const items = bidderMaterials('unit', library);
  const options = { bidGenerationScope: 'business', bidderCompanyId: 'unit', bidderMaterials: items };
  assert.throws(() => snapshotBidderMaterials(options, null, service), /已过期/);
  assert.equal(materialWarning(items[0], new Date(2099, 11, 31)), '');
  assert.equal(materialWarning(items[0], new Date(2100, 0, 1)), '已过期');
  assert.equal(materialWarning({ kind: 'certificate', validFrom: '2099-01-01' }), '未生效');
  assert.throws(() => snapshotBidderMaterials({ ...options, bidderCompanyId: 'other' }, null, service), /不一致/);
  const selected = items.filter(item => !item.key.endsWith('/b'));
  const saved = snapshotBidderMaterials({ ...options, bidderMaterials: selected }, null, service);
  library.projects[0].introduction = '库内修改';
  assert.throws(() => snapshotBidderMaterials(saved, null, service), /已变化/);
  assert.deepEqual(snapshotBidderMaterials(saved, saved, service), saved);
  const plan = { outlineData: { outline: [{ id: '1', title: '商务响应' }] }, contentGenerationOptions: saved };
  const sent = [];
  await runGlobalFactsTask({
    credentialLibraryService: service, updateTask: patch => patch, payload: {},
    workspaceStore: { loadTechnicalPlan: () => plan, readTenderMarkdownForGeneration: () => '需要设备维护',
      updateTechnicalPlan: patch => Object.assign(plan, patch) },
    aiService: { collectJsonResponse: async request => {
      sent.push(JSON.stringify(request.messages));
      return { groups: [{ id: 'a', title: '项目范围', content: '设备维护' }], patches: [] };
    } },
  });
  const facts = plan.globalFacts.find(group => group.id === BIDDER_FACT_GROUP_ID);
  scopedAi({ chat: request => sent.push(JSON.stringify(request.messages)) }, 'business', facts).chat({ messages: [] });
  assert.ok(sent.length >= 3);
  for (const text of sent) {
    for (const word of ['服务认证', '张工', '桥梁养护', '完成巡检', '经营范围', '2099-12-31']) assert.ok(text.includes(word), word);
    assert.doesNotMatch(text, /隐藏手机|隐藏账号|隐藏证件|旧认证|未选员工|库内修改/);
  }
  const technical = { ...saved, bidGenerationScope: 'technical' };
  assert.equal(readBidderFacts(technical, service), null);
  assert.deepEqual(snapshotBidderMaterials(technical, saved, service), { bidGenerationScope: 'technical' });
  assert.equal(scopedAi(service, 'technical', facts), service);
}

checkFormNumbers();
checkBidder().then(() => console.log('商务原表标题与跳号、资信快照、过期与跨企业拦截、正文引用及技术标隔离通过'))
  .catch(error => { console.error(error); process.exitCode = 1; });
