const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { specialRequirements, indexStars } = require('../electron/services/rejectionSpecialRequirements.cjs');
const { starLimitGap } = require('../electron/services/rejectionEvidence.cjs');
const { requirementRisk, isLegacyExtractionNote } = require('../src/shared/utils/rejectionRisk.mjs');
const { __test__: { rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');

async function main() {
  const nested = ['## 技术要求','### 核心交换机','#### 性能要求','1）**★**带宽不低于100Gbps。',
    '### 接入交换机','#### 性能要求','1）**★**带宽不低于100Gbps。','## 商务要求','★质保期三年。'].join('\n');
  const technical = [...indexStars(nested,'technical').values()].flat();
  assert.equal(technical.length,2);
  assert.match(technical[0].source,/核心交换机/);
  assert.match(technical[1].source,/接入交换机/);
  assert.equal(specialRequirements(nested,'',[]).length,3);
  assert.equal(indexStars('## 技术要求\n### 交换机\n★支持路由。','technical').size,1);
  assert.equal(indexStars('## 技术要求\n### 资格要求\n★须提交授权。','technical').size,0);
  assert.equal(starLimitGap('★响应时间≤10秒',[{quotes:['响应时间1*5秒']}]),undefined);
  const numbered = ['## 技术要求','1、交换机','★支持路由。','2、路由器','★支持路由。','3、商务要求','★须提交报价。'].join('\n');
  assert.deepEqual([...indexStars(numbered,'technical').values()].flat().map(r=>r.source),
    ['★ 条款 · 技术要求 · 1、交换机','★ 条款 · 技术要求 · 2、路由器']);
  const table = '|1|★|接口数量|光口不少于4个。|';
  const html = '<tr><td>★</td><td>须支持双机热备</td></tr>';
  const tenderContent = [
    '★代表实质性要求。', '|说明|★表示必须响应|', '普通项目。', '★吞吐量不低于100Mbps。',
    '★延迟不超过20ms。', '★质保不少于3年。', '★须附检验报告。', '★须提供原厂授权。',
    '1、设备甲', table, table, '2、设备乙', table, '<table>' + html + '</table>',
  ].join('\n');
  const rows = specialRequirements(tenderContent, '原文未提及', []);
  const notice = '原文未提及（全文未出现“无效投标”“否决投标”等相关表述）';
  const placeholder = { id:'basis_test', status:'unclear', kind:'mandatory', requirementSource:'招标文件未找到相关内容，请手动查验', requirement:notice };
  assert(isLegacyExtractionNote(placeholder));
  assert(!isLegacyExtractionNote({...placeholder, requirement:notice+'但须提交承诺函。'}));
  assert(!isLegacyExtractionNote({...placeholder, id:'custom_test'}));
  assert.equal(specialRequirements(tenderContent,'- '+notice+'\n- 原文未提及（全文未出现“废标”等相关表述）',[]).length,8);
  assert.equal(rows.length, 8, '只找实际星标项，同一设备重复项去重，跨设备独立');
  assert(rows.some(row => row.quote === html));
  assert.equal(rows.filter(row => row.quote === table).length, 2);
  const bidContent = '投标正文。\n'.repeat(5300) + '\n实际吞吐量为80Mbps。\n延迟为25ms。\n质保3年。\n见检验报告扫描件。\n不支持双机热备。';
  const quotes = ['实际吞吐量为80Mbps。', '延迟为25ms。', '质保3年。', '见检验报告扫描件。', '错误的授权引用。', '', '', '不支持双机热备。'];
  const verdict = item => ({
    requirementId: item.id, complianceMatrix: [{
      requirement: item.quote, response: item.quote === html ? '不支持双机热备' : '已应答',
      evidence: item.records[0].code,
      status: item.quote === html ? 'partial' : item.quote.includes('报告') ? 'unclear' : 'met',
    }],
  });
  const snapshots = [];
  const result = await runRejectionItemCheck({ async collectJsonResponse({ messages, logTitle }) {
    const prompt = messages[0].content;
    assert.notEqual(logTitle, '建立招标要求清单');
    if (logTitle === '同类要求合并定稿') {
      assert.match(prompt, /负偏离/);
      return { verdicts: JSON.parse(prompt.split('【逐项材料】')[1]).map(verdict) };
    }
    const items = JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if (!Array.isArray(items)) {
      const [record] = JSON.parse(prompt.split('【全文证据】')[1]);
      return verdict({ ...items, records:[{code:record.quotes[0]}] });
    }
    if (!prompt.includes('实际吞吐量为80Mbps。')) return { emptyIds: items.map(item => item.id) };
    return { evidence: items.map(item => {
      const text = quotes[Number(item.id.slice(1)) - 1];
      return { id: item.id, quotes: text ? [text] : [] };
    }) };
  } }, { mode:'special', invalidBidAndRejectionItems:'原文未提及', tenderContent, bidContent },
    () => {}, state => snapshots.push(state));
  const matrix = result.complianceMatrix;
  assert.deepEqual(matrix.map(row => row.status), ['partial','partial','met','unclear','unclear','missing','missing','partial']);
  assert.equal(result.findings.length, 5);
  assert.equal(snapshots.at(-1).findings.length, 5);
  assert.equal(new Set(result.findings.map(f => f.id)).size, 5);
  assert(result.findings.every(f => f.type === 'rejectionItem' && f.severity === 'high'));
  assert(matrix[0].response.includes('80Mbps') && matrix[0].response.includes('100Mbps'));
  assert.equal(requirementRisk(matrix[3]).rejectionRisk, false);
  assert.equal(requirementRisk(matrix[4]).rejectionRisk, false, '引用重取失败不能算无响应');
  assert(!starLimitGap('★延迟不超过20ms。', [{ quotes:['延迟为18ms。'] }]));
  assert(!starLimitGap('★速率不低于100Mbps。', [{ quotes:['速率为1Gbps。'] }]));
  assert(!starLimitGap('★延迟不超过20ms。', [{ quotes:['延迟为21ms。', '延迟为20ms。'] }]));
  const sheets = rejectionSheets({ checkOptions:{mode:'special'}, rejectionCheckResult:result });
  const risks = sheets.find(s => s.name === '废标项');
  assert.equal(risks.rows.length, 6);
  assert.equal(sheets[0].rows[1][2], 5);
  assert(risks.rows.slice(1).every(row => row[1] === '废标项' && row[2] === '高'));
  console.log('通过：★表格提取、设备区分、未响应、指标上下限、负偏离、跨段应答、待核验、检查点与 Excel 去重。');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
