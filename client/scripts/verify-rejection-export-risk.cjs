const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const { requirementRisk } = require('../src/shared/utils/rejectionRisk.mjs');
const { rejectionSheets, createXlsx } = require('../electron/services/checkResultExportService.cjs').__test__;
const item = (id, kind, status, requirement) => ({ id, kind, status, requirement, response: '未提供符合要求的材料。'.repeat(20), evidence: '投标文件全文', requirementSource: '招标文件第3章' });
const result = { complianceMatrix: [item('normal-format', 'format', 'missing', '格式备注'), item('star-format', 'format', 'partial', '★ 必须保留承诺'), item('mandatory', 'mandatory', 'missing', '履约期限'), item('star', 'mandatory', 'missing', '★ 安全要求'), item('manual', 'mandatory', 'unclear', '★ 签章核验')], scoringMatrix: [{ id: 'star-score', status: 'missing', scoringItem: '★ 必须提供安全认证', scoringRule: '安全认证要求' }, { id: 'score', status: 'missing', scoringItem: '一般评分项' }], qualificationChecks: [item('qualification', undefined, 'partial', '营业执照')], findings: [{ severity: 'high', title: '强制要求未响应', requirement: '安全要求', bidEvidence: '未提供', riskReason: '存在废标风险' }] };
assert(!requirementRisk(result.complianceMatrix[0]).rejectionRisk, '普通格式差异不自动升级废标风险');
assert(!requirementRisk(result.complianceMatrix[4]).rejectionRisk, '待核验不能当作不符');
assert(!requirementRisk({ kind: 'format', status: 'missing', requirement: '普通条款', response: '★' }).star, '不从投标问题描述推断星号');
for (const requirement of ['一、投标人资格审查一览表\n投标人承诺：遵守采购要求。', '法定代表人授权委托书\n本授权书声明：注册于……', '投标人资格承诺函', '本公司承诺：遵守招标要求。']) {
 const critical = item('critical', 'format', 'missing', requirement);
 assert(requirementRisk(critical).rejectionRisk, requirement+'须标记风险');
 assert(!requirementRisk({...critical,status:'unclear'}).rejectionRisk, '待核验不得误标不符');
 const criticalSheet=rejectionSheets({rejectionCheckResult:{complianceMatrix:[critical]}}).find(sheet=>sheet.name==='格式与框架异常');
 assert.equal(criticalSheet.cellStyles['1,4'],3,'格式分类中关键材料缺项在Excel标红');
 assert(criticalSheet.rows[1][criticalSheet.rows[0].indexOf('风险提示')].includes('废标风险'));
}
assert(!requirementRisk(item('layout','format','partial','授权委托书的字体字号不一致')).rejectionRisk,'普通排版差异不按材料缺失处理');
const sheets = rejectionSheets({ rejectionCheckResult: result });
const zip = new AdmZip(createXlsx(sheets));
const styles = zip.readAsText('xl/styles.xml');
assert(styles.includes('FFDC2626'));
assert.equal((styles.match(/<alignment vertical="center" wrapText="1"\/>/g) || []).length,4,
  '普通单元格、表头、红字和高风险单元格均垂直居中并自动换行');
assert(!styles.includes('vertical="top"'));
for (const sheet of sheets) {
 const xml = zip.readAsText(`xl/worksheets/sheet${sheets.indexOf(sheet) + 1}.xml`);
 assert(xml.includes(' s="2"'), sheet.name+'表头有样式');
 assert(xml.includes('customHeight="1"'), sheet.name+'根据内容安排行高');
 assert(xml.includes('state="frozen"'), sheet.name+'冻结表头');
}
const scores = sheets.find(sheet=>sheet.name==='评分项覆盖');
assert.equal(scores.cellStyles['1,8'], 4);
assert.equal(scores.cellStyles['2,8'], undefined, '普通评分缺项不升级废标风险');
const formats = sheets.find(sheet=>sheet.name==='格式与框架异常');
assert.equal(formats.cellStyles['1,4'], undefined);
assert.equal(formats.cellStyles['2,4'], 4);
assert(formats.rows[2][formats.rows[0].indexOf("风险提示")].includes('★') && formats.rows[2][formats.rows[0].indexOf("风险提示")].includes('废标风险'));
const mandatory = sheets.find(sheet=>sheet.name==='强制响应异常');
assert.equal(mandatory.cellStyles['1,4'], 3);
assert.equal(mandatory.cellStyles['2,4'], 4);
const qualifications = sheets.find(sheet=>sheet.name==='资格条件');
assert.equal(qualifications.cellStyles['1,3'], 3);
assert.equal(qualifications.rows[1][3], '不完整/不符');
const xml = zip.readAsText(`xl/worksheets/sheet${sheets.indexOf(mandatory)+1}.xml`);
assert(xml.includes('r="E2" s="3"') && xml.includes('r="E3" s="4"'));
assert(Number(xml.match(/<row r="2" ht="([\d.]+)"/)[1])>28, '长段落增加行高');
assert.equal(sheets.find(sheet=>sheet.name==='废标项').cellStyles['1,7'], 4, '高风险废标原因突出显示');
console.log('通过：全部检查表垂直居中、自动换行和行高、资格/实质响应异常红字、★风险醒目标记、普通格式及待核验不误报、高风险废标原因强调。');
