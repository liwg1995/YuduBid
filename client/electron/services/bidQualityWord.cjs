const { Paragraph, TextRun, Table, TableRow, WidthType, HeadingLevel } = require('docx');
const { formCell, formParagraph } = require('./tenderResponseWord.cjs');

const levels = { important: '优先处理', review: '人工复核', pending: '检查待补', traced: '找到出处' };
const referenceLabels = { tender: '招标依据', fact: '全局事实', material: '项目资信快照', knowledge: '知识库原文' };
const colors = { important: 'AB392F', review: '876119', pending: '435D7B' };

// 全部按纯文本写入。招标原文和模型摘录不能作为 Markdown、链接或图片指令执行。
function qualityBlocks(report) {
  const rows = [['核查范围', '核查摘要', '待办数'], ...report.sections.map(s => [s.title, s.summary, String(s.count)])];
  const blocks = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: '综合质量报告', bold: true, font: '黑体', size: 38, color: '19365A' })],
    }),
    formParagraph([report.projectName, report.bidSection].filter(Boolean).join(' · '), true),
    formParagraph('核查时间  ' + report.checkedAt + '    ·    共 ' + report.issues.length + ' 项待办'),
    formParagraph('本报告基于已保存正文。未完成或过期的检查不参与响应统计。本地一致性核查比对项目名称、关键岗位、期限、架构和性能的明确表述，差异需人工核验。'),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [2400, 5100, 1400],
      rows: rows.map((row, i) => new TableRow({
        tableHeader: !i, children: row.map(text => formCell(text, {}, !i)),
      })),
    }),
  ];
  if (!report.issues.length) blocks.push(formParagraph('当前检查范围内未发现待办。'));
  if (report.formRecords) blocks.push(formParagraph('整册表单按已确认目录、当前标段与本项目已准备的商务部分核查。未准备合并的草稿不计入，签字、印章和实际提交范围需对照原件确认。'));
  const sections = [...report.sections,
    { title: '已定位和本册无需提交的表单', count: report.formRecords?.length, records:report.formRecords },
    { title: '资料出处索引', count: report.traced?.length, records:report.traced }];
  for (const section of sections) {
    if (!section.count) continue;
    blocks.push(new Paragraph({
      heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 260, after: 120 },
      children: [new TextRun({ text: section.title + '（' + section.count + '）', bold: true, size: 26, color: '19365A' })],
    }));
    const rows = section.category ? report.issues.filter(item => item.category === section.category) : section.records;
    for (const issue of rows) {
      blocks.push(formParagraph('【' + (issue.category==='forms' && issue.level==='traced' ? '核对记录' : levels[issue.level]) + '】' + issue.title, true, false, colors[issue.level]),
        formParagraph(issue.detail));
      if (issue.writing) blocks.push(formParagraph('修改建议  ' + issue.writing.suggestion, false, false, '435D7B'));
      if (issue.source) blocks.push(formParagraph('核查依据  ' + issue.source, false, false, '435D7B'));
      for (const ref of issue.references || []) {
        const kind = referenceLabels[ref.kind];
        blocks.push(formParagraph(kind + (ref.value ? ' · ' + ref.value : '') + '  ' + ref.title + '　“' + ref.quote + '”', false, false, '435D7B'));
      }
      for (const place of issue.places) {
        blocks.push(formParagraph('正文' + (place.value ? ' · ' + place.value : '') + '  ' + place.id + ' ' + place.title +
          (place.position ? ' · ' + place.position : '') +
          (place.quote ? '　“' + place.quote + '”' : '')));
      }
    }
  }
  return blocks;
}

module.exports = { qualityBlocks };
