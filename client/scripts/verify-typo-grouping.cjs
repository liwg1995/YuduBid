const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const AdmZip = require('adm-zip');
const { groupTypoFindings, restoreTypoLocations } = require('../src/shared/utils/typoGrouping.mjs');
const { __test__: { normalizeTypoCheckFindings, runTypoCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets, createXlsx } } = require('../electron/services/checkResultExportService.cjs');
(async () => {
  const content = '# 文件：甲文件.md\n# 第一章\n这里是J事术语，随后介绍J事知识。\n# 文件：乙文件.md\n# 第二章\n本节讨论J事训练。';
  const candidates = [
    { wrongText: 'J', correctText: '军', originalExcerpt: '这里是J事术语', reason: '用词错误' },
    { wrongText: 'J事术语', correctText: '军事术语', originalExcerpt: '这里是J事术语', reason: '同一处长短报告' },
    { wrongText: 'J', correctText: '军', originalExcerpt: '介绍J事知识', reason: '另一处' },
    { wrongText: 'J', correctText: '军', originalExcerpt: '本节讨论J事训练', reason: '另一个文件' },
  ];
  const findings = normalizeTypoCheckFindings({ findings: candidates }, content);
  assert.equal(findings.length, 4);
  const stats = groupTypoFindings(findings);
  assert.equal(stats.groupCount, 1);
  assert.equal(stats.locatedCount, 3, '同一行的不同位置、不同文件都逐处统计');
  assert.equal(stats.detailCount, 3);
  assert.equal(stats.groups[0].occurrences[0].ids.length, 2, '同一处长短报告合为一次');
  assert.equal(stats.groups[0].occurrences[2].sourceFile, '乙文件.md');
  const ignored = findings.filter((item) => !stats.groups[0].occurrences[0].ids.includes(item.id));
  assert.equal(groupTypoFindings(ignored).locatedCount, 2, '忽略此处一并移除重复报告，保留其他位置');
  const otherCorrection = { ...findings[0], id: 'conflict', correctText: '技' };
  const conflict = groupTypoFindings([...findings, otherCorrection]);
  assert.equal(conflict.groupCount, 2);
  assert.equal(conflict.locatedCount, 3);
  assert.equal(conflict.conflictCount, 1, '同一位置的不同建议保留并提示冲突');
  const ambiguous = normalizeTypoCheckFindings({ findings: [{ wrongText: 'J', correctText: '军', originalExcerpt: 'J事术语' }] }, 'J事术语；J事术语');
  assert.equal(ambiguous.length, 1);
  assert.equal(groupTypoFindings(ambiguous).locatedCount, 0);
  assert.equal(groupTypoFindings(ambiguous).unlocatedCount, 1, '重复上下文不能当作已定位两处');
  const restored = restoreTypoLocations(findings.map(({ startOffset, sourceFile, ...rest }) => rest), content);
  assert.equal(groupTypoFindings(restored).locatedCount, 3, '可唯一核实的旧结果能够恢复位置');
  // More than a screenshot: preserve every independently verified candidate.
  const manyText = Array.from({ length: 47 }, (_, i) => `章节${i}：第${i}项的J事内容。`).join('\n');
  const many = normalizeTypoCheckFindings({ findings: Array.from({ length: 47 }, (_, i) => ({ wrongText: 'J', correctText: '军', originalExcerpt: `章节${i}：第${i}项的J事内容。` })) }, manyText);
  assert.equal(groupTypoFindings(many).locatedCount, 47);
  const long = '正文。\n'.repeat(35000) + '\n最后一章的J事术语。';
  const split = await runTypoCheck({ collectJsonResponse: async ({ messages }) => ({ findings: messages[0].content.includes('最后一章') ? [{ wrongText: 'J', correctText: '军', originalExcerpt: '最后一章的J事术语。' }] : [] }) }, { bidContent: long, fileName: '长文件.md' }, () => {});
  assert.equal(split[0].startOffset, long.indexOf('J事术语'));
  const sheets = rejectionSheets({ bidDocument: { content, fileName: '合并文件.md' }, typoCheckResult: { status: 'success', findings } });
  const summary = sheets.find((item) => item.name === '错别字汇总');
  const detail = sheets.find((item) => item.name === '错别字明细');
  const overview = sheets.find((item) => item.name === '检查概览').rows.find((row) => row[0] === '错别字');
  assert.deepEqual(overview.slice(2), [3, 1, 0, 0]);
  assert.equal(summary.rows.length, 2);
  assert.equal(detail.rows.length, 4);
  assert.equal(detail.rows[1][0], summary.rows[1][0]);
  assert.equal(detail.rows[1][9], 2);
  const zip = new AdmZip(createXlsx(sheets));
  const detailXml = zip.readAsText(`xl/worksheets/sheet${sheets.indexOf(detail) + 1}.xml`);
  assert(detailXml.includes('autoFilter'));
  assert(detailXml.includes('state="frozen"'));
  assert(zip.readAsText('xl/styles.xml').includes('wrapText="1"'));
  assert.equal((detailXml.match(/<row /g) || []).length, 4);
  const artifact = path.join(os.tmpdir(), '标书错别字归组验证.xlsx');
  fs.writeFileSync(artifact, createXlsx(sheets));
  console.log('通过：47处完整统计、同处长短报告合并、同一行多处、跨文件/跨段定位、未知定位、建议冲突、删除重算、Excel双表/计数/冻结/筛选/换行。验证文件：' + artifact);
})().catch((error) => { console.error(error); process.exitCode = 1; });
