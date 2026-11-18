const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { hashFile } = require('../utils/updateIntegrity.cjs');

const statuses = ['not-run', 'passed', 'failed', 'blocked'];
const extensions = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'txt', 'log', 'csv', 'json'];
const maxAttachmentBytes = 20 * 1024 * 1024;
const maxAttachmentsPerCase = 10;

function caseCatalog(table) {
  // 旧版追踪表在需求行和缺项清单中保存了全部用例。
  const cases = table.cases || [...table.rows.flatMap((row) => row.cases), ...table.casesWithoutBasis];
  return [...new Map(cases.map((item) => [item.id, item])).values()];
}

function acceptedDraft(task) {
  if (task.status !== 'completed') return undefined;
  const approval = task.history.findLast((item) => item.stage === 'final-review' && item.decision === 'approve');
  return approval?.outputId === task.current.draft ? approval?.outputId : undefined;
}

function executionView(task, traceAvailable) {
  if (!traceAvailable || task.status !== 'completed') return undefined;
  const draftId = acceptedDraft(task);
  if (!draftId) return undefined;
  const trace = task.trace;
  if (trace?.draftId !== draftId || trace.status !== 'completed') return { draftId, ready: false };
  const saved = task.execution?.draftId === draftId ? task.execution.records : {};
  const cases = caseCatalog(trace.table).map(({ id, title, evidence }) => ({
    id, title, evidence,
    status: 'not-run',
    actual: '',
    revision: 0,
    attachments: [],
    ...saved[id],
  }));
  const counts = { 'not-run': 0, passed: 0, failed: 0, blocked: 0 };
  for (const item of cases) counts[item.status] += 1;
  return { draftId, ready: true, cases, counts };
}

function executionEvidencePath(taskDirectory, attachment) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attachment.id) || !extensions.includes(attachment.extension)) {
    throw new Error('证据文件编号或类型无效。');
  }
  return path.join(taskDirectory, 'execution-evidence', attachment.id + '.' + attachment.extension);
}

function createFactoryExecution({ read, save, directory, now, dialog, shell, canGenerateTrace }) {
  function loadCase({ taskId, draftId, caseId }) {
    const task = read(taskId);
    const execution = executionView(task, canGenerateTrace(task));
    if (!execution?.ready || execution.draftId !== draftId) {
      throw new Error('请使用已验收版本并先生成需求追踪表。');
    }
    const item = execution.cases.find((entry) => entry.id === caseId);
    if (!item) throw new Error('找不到该用例，请刷新后重试。');
    return { task, item };
  }

  function saveCase(task, draftId, item) {
    const { id, status, actual, revision, attachments, updatedAt } = item;
    if (task.execution?.draftId !== draftId) task.execution = { draftId, records: {} };
    task.execution.records[id] = { status, actual, revision, attachments, updatedAt };
    save(task);
  }

  function saveResult(input) {
    const { draftId, status, expectedRevision } = input;
    const { task, item } = loadCase(input);
    if (expectedRevision !== item.revision) throw new Error('执行记录已更新，请重新载入后再保存。');
    if (!statuses.includes(status)) throw new Error('请选择有效的执行结果。');
    if (typeof input.actual !== 'string' || input.actual.trim().length > 8000) {
      throw new Error('实际结果须为 8000 字以内的文本。');
    }
    const actual = input.actual.trim();
    if (status !== 'not-run' && !actual) throw new Error('请填写实际结果或阻塞原因。');
    const revision = item.revision + 1;
    saveCase(task, draftId, { ...item, status, actual, revision, updatedAt: now() });
    return revision;
  }

  async function attachEvidence(input) {
    const { taskId, draftId } = input;
    const { item } = loadCase(input);
    if (item.attachments.length >= maxAttachmentsPerCase) throw new Error('每个用例最多添加 10 份证据。');
    const selection = await dialog.showOpenDialog({
      title: '选择测试证据',
      properties: ['openFile'],
      filters: [{ name: '图片、PDF 或文本记录', extensions }],
    });
    if (selection.canceled || !selection.filePaths[0]) return false;

    const selected = selection.filePaths[0];
    const extension = path.extname(selected).slice(1).toLowerCase();
    if (!extensions.includes(extension)) throw new Error('请选择图片、PDF 或文本记录。');
    const stats = await fs.promises.stat(selected);
    if (!stats.isFile() || stats.size > maxAttachmentBytes) throw new Error('请选择不超过 20 MB 的文件。');
    const attachment = { id: randomUUID(), name: path.basename(selected), extension, at: now() };
    const destination = executionEvidencePath(directory(taskId), attachment);
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    try {
      await fs.promises.copyFile(selected, destination, fs.constants.COPYFILE_EXCL);
      const copied = await fs.promises.stat(destination);
      if (copied.size > maxAttachmentBytes) throw new Error('文件超过 20 MB。');
      attachment.sha256 = await hashFile(destination);
      const latest = loadCase(input);
      if (latest.item.attachments.length >= maxAttachmentsPerCase) throw new Error('每个用例最多添加 10 份证据。');
      attachment.bytes = copied.size;
      latest.item.attachments.push(attachment);
      saveCase(latest.task, draftId, latest.item);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') await fs.promises.unlink(destination).catch(() => undefined);
      throw error;
    }
  }

  function revealEvidence(input) {
    const { item } = loadCase(input);
    const attachment = item.attachments.find((entry) => entry.id === input.attachmentId);
    if (!attachment) throw new Error('证据附件不存在。');
    const file = executionEvidencePath(directory(input.taskId), attachment);
    if (!fs.existsSync(file)) throw new Error('本地证据文件已丢失。');
    shell.showItemInFolder(file);
  }

  return { saveResult, attachEvidence, revealEvidence };
}

module.exports = { createFactoryExecution, executionEvidencePath, executionView };
