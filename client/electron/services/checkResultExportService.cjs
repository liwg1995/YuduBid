const { planCompleteness } = require('../../src/shared/utils/planCompleteness.mjs');
const { resultMode, reviewModes, reviewScopeSummary } = require('../../src/shared/utils/rejectionModes.mjs');
const { requirementRisk, separateFindings } = require('../../src/shared/utils/rejectionRisk.mjs');
const { groupTypoFindings, restoreTypoLocations } = require('../../src/shared/utils/typoGrouping.mjs');
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { isSelfRefutingLogicFinding } = require('./logicFindingPolicy.cjs');

const { labelBidFiles, checkResultSources } = require('./duplicateCheckFiles.cjs');

const excelCellLimit = 32767;

function cleanText(value) {
  const text = String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return text.length > excelCellLimit ? `${text.slice(0, 32740)}……（已截断）` : text;
}

function escapeXml(value) {
  return cleanText(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function columnName(index) {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function sheetXml(rows, widths = [], options = {}) {
  const cols = widths.length
    ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rowHeight = (row, index) => {
    if (!options.review) return '';
    const lines = Math.max(1, ...row.map((value, column) => {
      const width = Math.max(4, (widths[column] || 18) - 2);
      return cleanText(value).split(/\r?\n/).reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).reduce((size, char) => size + (/[^\x00-\xff]/.test(char) ? 2 : 1), 0) / width)), 0);
    }));
    return ` ht="${index === 0 ? Math.max(28, lines * 16 + 8) : Math.min(409, Math.max(28, lines * 16 + 10))}" customHeight="1"`;
  };
  const body = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}"${rowHeight(row, rowIndex)}>${row.map((value, columnIndex) => {
    const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
    const style = options.review ? ` s="${rowIndex === 0 ? 2 : options.cellStyles?.[`${rowIndex},${columnIndex}`] || 1}"` : '';
    return typeof value === 'number' && Number.isFinite(value)
      ? `<c r="${ref}"${style}><v>${value}</v></c>`
      : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${options.review ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''}${cols}<sheetData>${body}</sheetData>${options.review && rows.length > 1 ? `<autoFilter ref="A1:${columnName(rows[0].length - 1)}${rows.length}"/>` : ''}</worksheet>`;
}

function createXlsx(sheets) {
  const zip = new AdmZip();
  const add = (name, value) => zip.addFile(name, Buffer.from(value, 'utf-8'));
  add('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFDC2626"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFEEEE"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>');
  add('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name).slice(0, 31)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  sheets.forEach((sheet, index) => add(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet.rows, sheet.widths, sheet)));
  return zip.toBuffer();
}

function statusText(result) {
  if (result?.status === 'success') return '已完成';
  if (result?.status === 'error') return '失败';
  if (result?.status === 'stopped') return '已停止（未完成）';
  if (result?.status === 'running') return '执行中';
  return '未执行';
}

function rejectionSheets(state) {
  const stored = state?.rejectionCheckResult || {};
  const previousMode = resultMode(stored.inputSignature);
  const mode = state?.checkOptions?.mode || previousMode || 'full';
  const rejection = previousMode && previousMode !== mode ? {} : stored;
  const { stars, standalone } = separateFindings(rejection);
  const findings = [...standalone, ...stars];
  const scoringStars = stars.filter(star => rejection.scoringMatrix?.some(row => row.id === star.id));
  const typo = state?.checkOptions?.typoCheck === false ? {} : state?.typoCheckResult || {};
  const logic = state?.checkOptions?.logicCheck === false ? {} : state?.logicCheckResult || {};
  const logicFindings = (logic.findings || []).filter((item) => !isSelfRefutingLogicFinding(item));
  const typoFindings = state?.bidDocument?.content ? restoreTypoLocations(typo.findings || [], state.bidDocument.content, state.bidDocument.fileName) : typo.findings || [];
  const typoStats = groupTypoFindings(typoFindings);
  const positionIds = new Map();
  let pendingIndex = 0;
  const typoDetails = typoStats.groups.flatMap((group) => group.occurrences.map((item) => {
    if (item.locationKey && !positionIds.has(item.locationKey)) positionIds.set(item.locationKey, `P${String(positionIds.size + 1).padStart(3, '0')}`);
    return [`T${String(group.index).padStart(3, '0')}`, item.locationKey ? positionIds.get(item.locationKey) : `U${String(++pendingIndex).padStart(3, '0')}`, item.verified ? '已定位' : '待确认定位', item.sourceFile || state?.bidDocument?.fileName || '', item.locationHint || '待确认定位', item.originalExcerpt, item.wrongText, item.correctText, item.reason, item.ids.length];
  }));
  const submission = state?.submissionChecklist || [];
  const submissionStatus = { pending: '待确认', passed: '已通过', risk: '有风险', notApplicable: '不适用' };
  const scoringStatus = { covered: '已覆盖', partial: '部分覆盖', missing: '未覆盖', unclear: '待复核' };
  const resolutionStatus = { pending: '待处理', processing: '处理中', resolved: '已解决', accepted: '接受风险' };
  const qualificationStatus = { met: '满足', partial: '不完整/不符', missing: '缺项', manual: '人工核验' };
  const factStatus = { consistent: '一致', conflict: '存在冲突', unclear: '待复核' };
  const resolutions = rejection.resolutions || {};
  const resolutionTask = (id) => {
    const item = resolutions[id] || {};
    return [resolutionStatus[item.status] || '待处理', item.note || ''];
  };
  const sheets = [
    { name: '检查概览', widths: [20, 18, 18, 16, 18, 18], rows: [['检查类型', '状态', '问题数量/已定位处数', '问题类别数', '待确认定位条数', '建议冲突位置数'], [reviewModes[mode].label, statusText(rejection), standalone.length + scoringStars.length + (rejection.complianceMatrix || []).filter((item) => ['partial', 'missing'].includes(item.status)).length + (rejection.qualificationChecks || []).filter((item) => ['partial', 'missing'].includes(item.status)).length], ['错别字', statusText(typo), typoStats.locatedCount, typoStats.groupCount, typoStats.unlocatedCount, typoStats.conflictCount], ['逻辑问题', statusText(logic), logicFindings.length], ['提交前自查', submission.length && submission.every((item) => ['passed', 'notApplicable'].includes(item.status)) ? '已完成' : '待确认', submission.filter((item) => item.status === 'risk').length]] },
    ...['format', 'mandatory'].map((kind) => ({ name: kind === 'format' ? '格式与框架异常' : '强制响应异常', widths: [8, 48, 48, 54, 18, 44], rows: [['序号', '招标要求', '投标问题', '证据位置', '状态', '招标依据'], ...(rejection.complianceMatrix || []).filter((item) => (kind === 'format' ? item.kind === 'format' : item.kind !== 'format') && ['partial', 'missing'].includes(item.status)).map((item, index) => [index + 1, item.requirement, item.response || item.risk, item.evidence, item.status === 'missing' ? '缺项' : '不完整/不符', item.requirementSource || ''])] })),
    { name: '待核验事项', widths: [8, 48, 54, 48], rows: [['序号', '要求', '投标证据', '待核验原因'], ...[...(rejection.complianceMatrix || []).filter((item) => item.status === 'unclear'), ...(rejection.qualificationChecks || []).filter((item) => item.status === 'manual')].map((item, index) => [index + 1, item.requirement, item.evidence, item.risk || item.response || '材料内容待核验'])] },
    { name: '废标项', widths: [8, 12, 12, 28, 42, 42, 42, 42, 42, 16, 40], rows: [['序号', '类型', '风险等级', '标题', '摘要', '招标要求', '投标证据', '风险原因', '修改建议', '处理状态', '处理备注'], ...findings.map((item, index) => [index + 1, item.type === 'invalidBid' ? '无效标' : '废标项', ({ high: '高', medium: '中', low: '低' })[item.severity] || '', item.title, item.summary, item.requirement, item.bidEvidence, item.riskReason, item.suggestion, ...resolutionTask(item.id)])] },
    { name: '评分项覆盖', widths: [8, 14, 30, 12, 12, 48, 42, 48, 16, 40, 40, 16, 40], rows: [['序号', '类别', '评分项', '可核算得分（空白待评审）', '最高分', '评分规则', '投标响应', '证据位置', '覆盖状态', '潜在失分', '补强建议', '处理状态', '处理备注'], ...(rejection.scoringMatrix || []).map((item, index) => [index + 1, item.category, item.scoringItem, item.estimatedScore ?? '', item.maxScore ?? '', item.scoringRule, item.response, item.evidence, scoringStatus[item.status] || '待复核', item.gap, item.suggestion, ...resolutionTask(item.id)])] },
    { name: '资格条件', widths: [8, 16, 48, 16, 28, 28, 28, 48, 40, 40, 16, 40], rows: [['序号', '类别', '招标资格条件', '核验状态', '主体', '证书或材料', '有效期', '投标证据', '风险', '处理建议', '处理状态', '处理备注'], ...(rejection.qualificationChecks || []).filter((item) => ['partial', 'missing'].includes(item.status)).map((item, index) => [index + 1, item.category, item.requirement, qualificationStatus[item.status] || '人工核验', item.subject, item.certificate, item.validity, item.evidence, item.risk, item.suggestion, ...resolutionTask(item.id)])] },
    { name: '关键事实一致性', widths: [8, 16, 30, 16, 30, 72, 40, 40, 16, 40], rows: [['序号', '类别', '事实名称', '状态', '建议统一值', '全部取值及位置', '风险', '处理建议', '处理状态', '处理备注'], ...(rejection.factConsistencyChecks || []).map((item, index) => [index + 1, item.category, item.label, factStatus[item.status] || '待复核', item.canonicalValue, (item.occurrences || []).map((entry) => `${entry.value}（${entry.sourceFile ? `${entry.sourceFile} · ` : ''}${entry.location}）`).join('\n'), item.risk, item.suggestion, ...resolutionTask(item.id)])] },
    { name: '错别字汇总', review: true, widths: [14, 24, 24, 16, 20, 18, 48], rows: [['分类编号', '错误文本', '建议改正', '已定位处数', '待确认定位条数', '位置记录数', '说明'], ...typoStats.groups.map((group) => [`T${String(group.index).padStart(3, '0')}`, group.wrongText, group.correctText, group.occurrences.filter((item) => item.verified).length, group.occurrences.filter((item) => !item.verified).length, group.occurrences.length, typoStats.conflictCount ? '请留意明细中相同位置编号下的不同修改建议。' : '同一位置的重复报告已合并；不同位置逐处保留。'])] },
    { name: '错别字明细', review: true, widths: [14, 14, 18, 30, 42, 64, 24, 24, 52, 16], rows: [['分类编号', '位置编号', '定位状态', '来源文件', '位置', '原文摘录', '本处错误文本', '本处建议改正', '判断原因', '合并的报告条数'], ...typoDetails] },
    { name: '逻辑问题', widths: [8, 28, 30, 54, 42, 42], rows: [['序号', '标题', '位置', '原文', '问题原因', '修改建议'], ...logicFindings.map((item, index) => [index + 1, item.title, item.locationHint, item.originalText, item.fallacyReason, item.suggestion])] },
    { name: '提交前自查', widths: [8, 22, 52, 16, 52, 24], rows: [['序号', '类别', '确认事项', '状态', '备注', '最后更新'], ...submission.map((item, index) => [index + 1, item.category, item.label, submissionStatus[item.status] || '待确认', item.note, item.updatedAt || ''])] },
  ];
  const groups = {
    '格式与框架异常': { items: (rejection.complianceMatrix || []).filter(item => item.kind === 'format' && ['partial', 'missing'].includes(item.status)), statusColumn: 4 },
    '强制响应异常': { items: (rejection.complianceMatrix || []).filter(item => item.kind !== 'format' && ['partial', 'missing'].includes(item.status)), statusColumn: 4 },
    '评分项覆盖': { items: (rejection.scoringMatrix || []).map(item => ({ ...item, kind: 'format', requirement: `${item.scoringItem}\n${item.scoringRule}` })), statusColumn: 8, requirementColumn: 2 },
    '资格条件': { items: (rejection.qualificationChecks || []).filter(item => ['partial', 'missing'].includes(item.status)), statusColumn: 3, qualification: true },
  };
  const excluded = new Set();
  if (mode !== 'full') {
    for (const name of ['格式与框架异常', '资格条件', '关键事实一致性']) excluded.add(name);
    if (!findings.length) excluded.add('废标项');
    if (mode === 'special') excluded.add('评分项覆盖');
  }
  if (state?.checkOptions?.typoCheck === false) {
    excluded.add('错别字汇总');
    excluded.add('错别字明细');
    sheets[0].rows[2] = ['错别字', '未启用'];
  }
  if (state?.checkOptions?.logicCheck === false) {
    excluded.add('逻辑问题');
    sheets[0].rows[3] = ['逻辑问题', '未启用'];
  }
  if (state?.checkOptions?.completenessCheck) {
    const topics = planCompleteness(state.tenderDocument?.content, state.bidDocument?.content);
    sheets[0].rows.push(['方案完整性', topics.length ? '本地定位，仅供参考' : '未识别章节', topics.filter(item => item.status !== 'located').length]);
    sheets.push({ name: '方案完整性', widths: [8, 26, 18, 24, 36, 54, 44], rows: [
      ['序号', '招标主题', '招标位置', '本地检查结果', '投标位置', '正文摘录', '核对建议（不计入废标风险）'],
      ...topics.map((item, i) => [i + 1, item.title, item.source, item.label, item.location, item.excerpt, item.advice]),
    ] });
  }
  sheets[0].rows.push(['检查范围', reviewModes[mode].description]);
  if (mode === 'full' && rejection.reviewScope) {
    sheets[0].rows.push(['资格与商务', reviewScopeSummary(rejection.reviewScope)]);
    if (rejection.reviewScope.qualification === 'skipped' && !rejection.qualificationChecks?.length) excluded.add('资格条件');
  }
  if (mode !== 'full') sheets[0].rows.push(['范围说明', '仅核验所选范围，未执行全面检查。']);
  return sheets.filter(sheet => !excluded.has(sheet.name)).map(sheet => {
    const group = groups[sheet.name];
    if (mode === 'technical' && sheet.name === '评分项覆盖') sheet.name = '技术评分';
    if (mode !== 'full' && sheet.name === '强制响应异常') sheet.name = reviewModes[mode].response + '异常';
    sheet.review = true;
    if (sheet.name === '废标项') {
      sheet.cellStyles = {};
      findings.forEach((item, index) => {
        if (item.severity === 'high') [2, 3, 7].forEach(column => { sheet.cellStyles[`${index + 1},${column}`] = 4; });
      });
    }
    if (!group) return sheet;
    sheet.cellStyles = {};
    const riskColumn = sheet.rows[0].length;
    sheet.rows[0].push('风险提示', '承诺逐字核验', '招标承诺正文', '投标承诺正文');
    sheet.widths.push(32, 48, 54, 54);
    group.items.forEach((item, index) => {
      const risk = requirementRisk(item, group.qualification, mode);
      sheet.rows[index + 1].push(risk.label, item.commitmentCheck?.message || '', (item.commitmentCheck?.expected || []).join('\n\n'), (item.commitmentCheck?.actual || []).join('\n\n'));
      if (risk.rejectionRisk) {
        sheet.cellStyles[`${index + 1},${group.statusColumn}`] = risk.star || risk.commitment ? 4 : 3;
        sheet.cellStyles[`${index + 1},${riskColumn}`] = risk.star || risk.commitment ? 4 : 3;
        if (risk.star || risk.commitment) sheet.cellStyles[`${index + 1},${group.requirementColumn ?? (group.qualification ? 2 : 1)}`] = 4;
      }
    });
    return sheet;
  });
}

function duplicateSheets(state) {
  const metadata = state?.metadataAnalysis || {};
  const outline = state?.outlineAnalysis || {};
  const content = state?.contentAnalysis || {};
  const image = state?.imageAnalysis || {};
  const fileNames = new Map(labelBidFiles(state?.bidFiles || []).map((file, index) => [
    file.id, columnName(index) + ' · ' + (file.display_name || file.file_name || file.id),
  ]));
  labelBidFiles([state?.tenderFile, ...(state?.tenderAttachments || [])].filter(Boolean))
    .forEach((file, i) => fileNames.set(file.id, '招' + (i + 1) + ' · ' + (file.display_name || file.file_name)));
  const names = ids => (ids || []).map(id => fileNames.get(id) || id).join('；');
  const summary = (label, section, count) => {
    const { coverage } = section;
    const details = (coverage?.failures || section.files?.filter(file => file.status === 'error') || [])
      .map(file => (fileNames.get(file.file_id) || file.file_name) + ' ' + file.error);
    const hasCount = coverage ? coverage.comparable : section.status === 'success';
    return [label, coverage?.label || statusText(section), hasCount ? count : '—', section.message, details.join('\n')];
  };
  const overview = [
    ['分析维度', '状态', '结果数量', '比对范围', '未完成原因'],
    summary('元数据', metadata, metadata.rows?.length || 0),
    summary('目录', outline, outline.duplicateGroups?.length || 0),
    summary('正文', content, content.duplicateSentences?.length || 0),
    summary('图片', image, image.duplicateImages?.length || 0),
    ['投标图片', '发现', image.totalImageCount || 0, '读取成功 ' + ((image.totalImageCount || 0) - (image.unreadableImageCount || 0)) + ' 张，失败 ' + (image.unreadableImageCount || 0) + ' 张'],
    ['招标共有图片', '已排除', image.tenderImages?.length || 0],
    ...Array.from(fileNames.values(), name => ['文件对照', name]),
  ];
  // Excel 单元格有长度限制，超长原句分行保留完整内容。
  const sentences = (content.duplicateSentences || []).flatMap((item, index) => {
    const chunks = String(item.sentence || item.normalized || '').match(/[\s\S]{1,16000}/gu) || [''];
    return chunks.map((chunk, part) => [index + 1, chunk, names(item.file_ids), (part + 1) + ' / ' + chunks.length]);
  });
  return [
    { name: '查重概览', widths: [20, 38, 14, 64, 80], rows: overview },
    { name: '元数据', widths: [28, 42, 42], rows: [['元数据项', '重复文件', '同日文件'], ...(metadata.rows || []).map((item) => [item.label, names(item.duplicate_file_ids), names(item.same_day_file_ids)])] },
    { name: '目录重复', widths: [8, 12, 42, 14, 48], rows: [['序号', '类型', '标题', '相似度', '涉及文件'], ...(outline.duplicateGroups || []).map((item, index) => [index + 1, item.type === 'duplicate' ? '重复' : '相似', item.title, item.score, names(item.file_ids)])] },
    { name: '文件相似度', widths: [36, 36, 16, 14], rows: [['文件 A', '文件 B', '综合相似度', '风险'], ...(outline.pairwiseSimilarities || []).map((item) => [fileNames.get(item.file_a_id) || item.file_a_id, fileNames.get(item.file_b_id) || item.file_b_id, item.score, ({ high: '高', medium: '中', low: '低', none: '无' })[item.risk] || '无'])] },
    { name: '重复句子', widths: [8, 72, 48, 12], rows: [['序号', '重复句子', '涉及文件', '分段'], ...sentences] },
    { name: '重复图片', widths: [8, 70, 48], rows: [['序号', '图片 Hash', '涉及文件'], ...(image.duplicateImages || []).map((item, index) => [index + 1, item.hash, names(item.file_ids)])] },
    { name: '招标共有图片', widths: [8, 70, 48, 50], rows: [['序号', '已排除图片 Hash', '涉及文件', '招标来源'],
      ...(image.tenderImages || []).map((item, index) => [index + 1, item.hash, names(item.file_ids), item.sources?.join('；')])] },
    { name: '招标公共字段', widths: [8, 64, 36, 48, 50], rows: [['序号', '公共字段（不计入重复句）', '判断依据', '涉及文件', '招标来源'],
      ...(content.publicFields || []).map((item, index) => [index + 1, item.text, item.reason, names(item.file_ids), item.sources?.join('；')])] },
    { name: '招标引用', widths: [8, 24, 72, 48, 50], rows: [['序号', '判断依据', '已排除内容', '涉及文件', '招标来源'],
      ...[...(outline.exclusions || []), ...(content.exclusions || [])].flatMap((item, index) =>
        (item.text.match(/[\s\S]{1,16000}/gu) || []).map(text => [index + 1, item.reason, text, names(item.file_ids), item.sources?.join('；')]))] },
  ];
}

function createCheckResultExportService({ app, dialog, rejectionCheckStore, duplicateCheckStore }) {
  async function save(kind, sheets) {
    const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const result = await dialog.showSaveDialog({
      title: `导出${kind}结果`,
      defaultPath: path.join(app.getPath('downloads'), `${kind}结果_${timestamp}.xlsx`),
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true, message: '已取消导出' };
    const outputPath = /\.xlsx$/i.test(result.filePath) ? result.filePath : `${result.filePath}.xlsx`;
    fs.writeFileSync(outputPath, createXlsx(sheets));
    return { success: true, path: outputPath, message: 'Excel 已导出' };
  }
  return {
    exportRejectionExcel: () => save('废标检查', rejectionSheets(rejectionCheckStore.loadRejectionCheck())),
    async exportDuplicateExcel() {
      const state = await checkResultSources(duplicateCheckStore.loadDuplicateCheck());
      if (state.sourceWarning) return { success: false, message: state.sourceWarning };
      if (['running', 'stopping'].includes(state.analysisTask?.status)) return { success: false, message: '查重尚未结束，请稍后再导出' };
      if (state.analysisTask?.status === 'stopped') return { success: false, message: '查重已取消，请重新查重后导出' };
      return save('标书查重', duplicateSheets(state));
    },
  };
}

module.exports = { createCheckResultExportService, __test__: { cleanText, createXlsx, rejectionSheets, duplicateSheets } };
