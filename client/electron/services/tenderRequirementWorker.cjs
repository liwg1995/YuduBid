const { workerData, parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { analyze, hash } = require('./tenderRequirements.cjs');

async function run({ files, sections, selected, lot, comparePrimary, includeTables }) {
  const documents = [];
  for (const { textPath, source, ...file } of files) {
    try {
      const markdown = (await fs.readFile(textPath, 'utf8')).trim();
      if (createHash('sha256').update(markdown, 'utf8').digest('hex') !== file.contentHash)
        throw Error('解析文本与导入版本不一致，请重新导入或恢复快照。');
      let sheets;
      if (/\.xlsx?$/i.test(file.fileName) && source) {
        sheets = await require('./duplicateTenderExcel.cjs').readTenderWorkbook(source, {
          expectedHash: file.sourceHash,
        });
      }
      documents.push({ ...file, markdown, sheets });
    } catch (error) {
      throw Error(file.fileName + ' · ' + (error.code ? '无法读取工作区文件，请从项目快照恢复。' : error.message));
    }
  }
  const primary = comparePrimary ? [] : undefined;
  const report = analyze(documents, sections, selected, lot, primary);
  if (workerData.operation === 'removal') {
    const { plan, before, selection, manifest } = workerData;
    const sameScope = selected ? report.selectedLot === before.lot
      : report.lots.length === 1 && report.lot === before.lot;
    // 绑定本次待提交的完整清单及实际主文件条款，不能跨两次移除复用勾选下标。
    plan.resetStamp = hash([plan.resetStamp, manifest, primary]);
    const result = await require('./tenderIncrement.cjs').planUpdates({
      plan, before, after: null, primary, sameScope, removal: true,
      prepareAi: workerData.prepareAi, aiReview: workerData.aiReview,
      retainedIds: manifest.map(row => row[0]), primaryText: documents[0].markdown,
      selection: selection && { ...selection, keepFacts: false },
    });
    parentPort.postMessage(result);
    return;
  }
  // 只有实际切换需要组装表格，普通核对不向界面重复传输整行单元格。
  if (!includeTables)
    for (const group of report.groups)
      for (const option of group.options) for (const source of option.sources) delete source.table;
  // 项目下拉框的选择不影响已经按标段保存的确认记录。
  const { selectedLot, ...stable } = report;
  // 表格投影来自同一份已校验原件，兼容仅保存行号和原文的旧核对记录。
  parentPort.postMessage({
    report,
    primary,
    signature: hash(stable, (key, value) => (key === 'table' ? undefined : value)),
  });
}
const job = workerData.operation === 'increment'
  ? require('./tenderIncrement.cjs').planUpdates(workerData).then(result => parentPort.postMessage(result))
  : run(workerData);
job.catch((error) => parentPort.postMessage({ error: error.message }));
