const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { buildDeliveryBundle, wordPayload } = require('./factoryDeliveryBundle.cjs');
const { executionView } = require('./factoryExecution.cjs');

const statusLabels = {
  passed: '通过',
  failed: '失败',
  blocked: '阻塞',
  'not-run': '未执行',
};

function plainMarkdown(value) {
  return String(value ?? '').replace(/[\\`*_{}\[\]()#+\-.!|<>~&]/g, '\\$&');
}

function inlineMarkdown(value) {
  return plainMarkdown(String(value ?? '').replace(/\s+/g, ' '));
}

function displayTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', { hour12: false, timeZoneName: 'short' });
}

function renderExecutionReport(task, execution, at) {
  const { counts, cases, draftId } = execution;
  const trace = task.trace.table;
  const evaluated = counts.passed + counts.failed;
  const lines = [
    '## 报告范围',
    '任务 · ' + inlineMarkdown(task.title),
    '已验收方案版本 · ' + inlineMarkdown(draftId),
    '报告生成时间 · ' + displayTime(at),
    '追踪表生成时间 · ' + displayTime(task.trace.at),
    '## 执行汇总',
    [
      '| 指标 | 结果 |',
      '| --- | --- |',
      '| 识别并纳入台账的用例 | ' + cases.length + ' |',
      ...Object.entries(statusLabels).map(([status, name]) => '| ' + name + ' | ' + counts[status] + ' |'),
      '| 通过率（通过 ÷ 通过与失败合计） | ' + (evaluated ? (100 * counts.passed / evaluated).toFixed(1) + '%' : '暂无已判定用例') + ' |',
    ].join('\n'),
    '## 需求追踪情况',
    '识别需求 ' + trace.rows.length + ' 条，其中 ' + trace.uncoveredCount + ' 条缺少用例。',
    '需求依据缺失或无法定位的用例 ' + trace.casesWithoutBasis.length + ' 个。',
  ];
  if (trace.rows.some((row) => !row.cases.length)) {
    lines.push('缺少用例 · ' + trace.rows.filter((row) => !row.cases.length).map((row) => inlineMarkdown(row.id)).join('、'));
  }
  if (trace.casesWithoutBasis.length) {
    lines.push('依据缺失用例 · ' + trace.casesWithoutBasis.map((item) => inlineMarkdown(item.id)).join('、'));
  }
  for (const [status, name] of Object.entries(statusLabels)) {
    const group = cases.filter((item) => item.status === status);
    if (!group.length) continue;
    lines.push('## ' + name + '用例（' + group.length + '）');
    for (const item of group) {
      lines.push('### ' + inlineMarkdown(item.id + ' · ' + item.title));
      if (item.actual) lines.push('实际结果', plainMarkdown(item.actual).replace(/\r?\n/g, '  \n'));
      if (item.updatedAt) lines.push('记录时间 · ' + displayTime(item.updatedAt));
      if (item.attachments.length) {
        lines.push('证据附件');
        const attachments = item.attachments.map((file) => '- ' + inlineMarkdown(file.name) + ' · ' + file.bytes + ' 字节 · 证据编号 ' + inlineMarkdown(file.id));
        lines.push(attachments.join('\n'));
      }
    }
  }
  return lines.join('\n\n');
}

function csvCell(value) {
  let text = String(value ?? '');
  // 原文和模型生成的名称均按文本写入，避免表格软件解释为公式。
  if (/^[\t\r\n]|^[\s\u0000-\u001f]*[=+@-]/u.test(text.normalize('NFKC'))) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function traceCsv(trace) {
  const lines = [[
    '关系状态', '需求编号', '需求名称', '需求来源', '需求依据',
    '设计章节', '设计来源及依据', '用例编号', '用例名称', '用例来源', '用例依据', '测试方案版本',
  ]];
  for (const row of trace.table.rows) {
    for (const testCase of row.cases.length ? row.cases : [null]) {
      lines.push([
        testCase ? '已关联' : '缺少用例', row.id, row.title, row.evidence.source, row.evidence.quote,
        row.design.map((entry) => entry.section).join('\n'),
        row.design.map((entry) => entry.source + ' · ' + entry.quote).join('\n'),
        testCase?.id, testCase?.title, testCase?.evidence.source, testCase?.evidence.quote, trace.draftId,
      ]);
    }
  }
  for (const testCase of trace.table.casesWithoutBasis) {
    for (const link of testCase.missing.length ? testCase.missing : [null]) {
      const excerpt = link?.evidence || testCase.evidence;
      lines.push([
        link ? '需求编号无法定位' : '未填写需求编号', link?.id, '', '', '', '', '',
        testCase.id, testCase.title, excerpt.source, excerpt.quote, trace.draftId,
      ]);
    }
  }
  return '\uFEFF' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function exportName(title, suffix) {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) + suffix;
}

async function writeOutput(outputPath, content) {
  const temporary = path.join(path.dirname(outputPath), '.factory-' + randomUUID() + '.tmp');
  const handle = await fs.promises.open(temporary, 'wx');
  try {
    try {
      await handle.writeFile(content, 'utf-8');
    } finally {
      await handle.close();
    }
    await fs.promises.rename(temporary, outputPath);
  } finally {
    await fs.promises.unlink(temporary).catch(() => undefined);
  }
}

function createFactoryReports({ app, dialog, exportService, read, save, readText, writeText, directory, now, canGenerateTrace }) {
  const pendingExports = new Set();

  function requireReport(task, reportId) {
    const report = (task.reports || []).find((item) => item.id === reportId);
    if (!report) throw new Error('找不到指定的测试执行报告。');
    return report;
  }

  function create(id) {
    const task = read(id);
    const execution = executionView(task, canGenerateTrace(task));
    if (!execution?.ready || !execution.cases.length) {
      throw new Error('请先验收测试方案并生成包含用例的需求追踪表。');
    }
    const digest = createHash('sha256').update(JSON.stringify(execution)).digest('hex');
    const existing = task.reports?.find((entry) => entry.draftId === execution.draftId && entry.digest === digest);
    if (existing) return existing.id;

    const at = now();
    const reportId = writeText(id, renderExecutionReport(task, execution, at));
    const report = {
      id: reportId, draftId: execution.draftId, at, digest, counts: execution.counts,
      evidenceIds: execution.cases.flatMap((item) => item.attachments.map((file) => file.id)),
      exports: [],
    };
    task.reports = [report, ...(task.reports || [])];
    try {
      save(task);
    } catch (error) {
      try { fs.unlinkSync(path.join(directory(id), reportId + '.md')); } catch { /* 尽可能清理未登记快照 */ }
      throw error;
    }
    return reportId;
  }

  function get({ taskId, reportId }) {
    const task = read(taskId);
    const report = requireReport(task, reportId);
    return { id: report.id, content: readText(taskId, report.id) };
  }

  async function exportWord({ taskId, reportId }) {
    const task = read(taskId);
    const report = requireReport(task, reportId);
    const key = 'report:' + report.id;
    if (pendingExports.has(key)) throw new Error('该报告正在导出。');
    pendingExports.add(key);
    try {
      const content = readText(taskId, report.id);
      const title = task.title + ' · 测试执行报告';
      const result = await exportService.exportWord(wordPayload(title, content), undefined, undefined, { textOnly: true });
      if (!result.success) return false;
      const latest = read(taskId);
      requireReport(latest, reportId).exports.push({ fileName: path.basename(result.filePath), at: now() });
      save(latest);
      return true;
    } finally {
      pendingExports.delete(key);
    }
  }

  async function exportTrace({ taskId, draftId }) {
    const task = read(taskId);
    const trace = task.trace;
    if (!canGenerateTrace(task) || trace?.status !== 'completed' || trace.draftId !== draftId || task.current.draft !== draftId) {
      throw new Error('当前测试方案版本没有可导出的需求追踪表。');
    }
    const key = 'trace:' + draftId;
    if (pendingExports.has(key)) throw new Error('该需求追踪表正在导出。');
    pendingExports.add(key);
    try {
      const fileName = exportName(task.title, '-需求追踪表.csv');
      const result = await dialog.showSaveDialog({
        title: '导出需求追踪表',
        defaultPath: path.join(app.getPath('documents'), fileName),
        filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
      });
      if (result.canceled || !result.filePath) return false;
      const outputPath = path.extname(result.filePath).toLowerCase() === '.csv' ? result.filePath : result.filePath + '.csv';
      await writeOutput(outputPath, traceCsv(trace));
      const latest = read(taskId);
      latest.exports.push({ kind: 'trace-csv', fileName: path.basename(outputPath), outputId: draftId, at: now() });
      save(latest);
      return true;
    } finally {
      pendingExports.delete(key);
    }
  }

  async function exportBundle({ taskId, reportId }) {
    const task = read(taskId);
    const report = requireReport(task, reportId);
    const approval = task.history.findLast((item) => item.stage === 'final-review' && item.decision === 'approve');
    const draft = task.history.find((item) => item.stage === 'draft' && item.id === report.draftId);
    if (task.status !== 'completed' || approval?.outputId !== report.draftId || !draft?.ref
      || task.trace?.status !== 'completed' || task.trace.draftId !== report.draftId) {
      throw new Error('报告对应的已验收测试方案或需求追踪表缺失。');
    }

    const key = 'bundle:' + report.id;
    if (pendingExports.has(key)) throw new Error('该报告的交付包正在导出。');
    pendingExports.add(key);
    try {
      const result = await dialog.showSaveDialog({
        title: '导出测试交付包',
        defaultPath: path.join(app.getPath('documents'), exportName(task.title, '-交付包-' + report.id.slice(0, 8) + '.zip')),
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      });
      if (result.canceled || !result.filePath) return false;

      const at = now();
      const designs = task.materials.filter((material) => material.source).map((material) => ({
        source: material.source,
        content: readText(taskId, material.ref),
      }));
      const bundle = await buildDeliveryBundle({
        task, report, approvedAt: approval.at, at, designs, taskDirectory: directory(taskId),
        plan: readText(taskId, draft.ref),
        markdown: readText(taskId, report.id),
        traceCsv: traceCsv(task.trace),
      });
      const outputPath = path.extname(result.filePath).toLowerCase() === '.zip' ? result.filePath : result.filePath + '.zip';
      await writeOutput(outputPath, bundle.buffer);
      const latest = read(taskId);
      const saved = requireReport(latest, reportId);
      saved.bundleExports ||= [];
      saved.bundleExports.push({
        fileName: path.basename(outputPath), at, sha256: bundle.sha256,
        fileCount: bundle.fileCount, evidenceCount: bundle.evidenceCount,
      });
      save(latest);
      return true;
    } finally {
      pendingExports.delete(key);
    }
  }

  return { create, get, exportWord, exportTrace, exportBundle };
}

module.exports = { createFactoryReports };
