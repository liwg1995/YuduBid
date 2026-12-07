const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { buildDocxBuffer } = require('./exportService.cjs');
const { executionEvidencePath } = require('./factoryExecution.cjs');
const { limits, hashBytes, safeMemberPath, memberKey } = require('./factoryBundleFormat.cjs');

const maxEvidenceTotalBytes = 100 * 1024 * 1024;
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function wordPayload(title, content) {
  return {
    documentProfile: 'official-document',
    project_name: title,
    outline: [{ id: '', title, description: '', content }],
  };
}

function evidenceForReport(task, report, markdown) {
  const records = task.execution?.draftId === report.draftId ? task.execution.records : {};
  const all = new Map(Object.entries(records).flatMap(([caseId, record]) =>
    record.attachments.map((attachment) => [attachment.id, { caseId, attachment }])));
  // 早期报告把证据编号写在 Markdown 附件清单中。
  const ids = report.evidenceIds || markdown.split(/\r?\n/).flatMap((line) => {
    const match = /^- .+ · \d+ 字节 · 证据编号 ([0-9a-f\\-]+)$/i.exec(line);
    return match ? [match[1].replaceAll('\\-', '-')] : [];
  });
  return [...new Set(ids)].map((id) => {
    const entry = all.get(id);
    if (!validId.test(id) || !entry) throw new Error('报告快照引用的证据附件无法定位。');
    return entry;
  });
}

function archiveEvidenceName(caseId, attachment) {
  if (!/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(caseId)) throw new Error('用例编号无法用于归档。');
  const stem = path.basename(attachment.name, path.extname(attachment.name))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  const name = [...stem].slice(0, 48).join('') || '证据';
  // 加编号以避免文件系统保留名称及同名附件冲突。
  return '证据附件/用例-' + caseId.replace(/[.]+$/, '') + '/' + attachment.id + '-' + name + '.' + attachment.extension;
}

async function evidenceBuffer(taskDirectory, attachment) {
  const file = executionEvidencePath(taskDirectory, attachment);
  let handle;
  try {
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ELOOP') throw new Error('证据文件无法读取 · ' + attachment.name);
    throw error;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size !== attachment.bytes) {
      throw new Error('证据文件大小与登记记录不一致 · ' + attachment.name);
    }
    const buffer = Buffer.alloc(stats.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const finalStats = await handle.stat();
    if (offset !== stats.size || finalStats.size !== stats.size || finalStats.mtimeMs !== stats.mtimeMs) {
      throw new Error('证据文件在导出期间发生变化 · ' + attachment.name);
    }
    if (attachment.sha256 && hashBytes(buffer) !== attachment.sha256) {
      throw new Error('证据校验失败 · ' + attachment.name);
    }
    return buffer;
  } finally {
    await handle.close();
  }
}

async function buildDeliveryBundle({ task, report, approvedAt, plan, markdown, traceCsv, designs, taskDirectory, at }) {
  const evidence = evidenceForReport(task, report, markdown);
  const totalBytes = evidence.reduce((total, { attachment }) => total + attachment.bytes, 0);
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > maxEvidenceTotalBytes) {
    throw new Error('所选报告的证据总量超过 100 MB，无法一次打包。');
  }
  const zip = new AdmZip();
  const files = [];
  const memberKeys = new Set();
  let expandedSize = 0;
  function add(filePath, role, content, metadata = {}) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
    if (!safeMemberPath(filePath) || memberKeys.has(memberKey(filePath))) {
      throw new Error('交付包内存在无效或重复文件名。');
    }
    expandedSize += buffer.length;
    if (buffer.length > limits.entry || expandedSize > limits.total || files.length + 2 > limits.entries) {
      throw new Error('交付包超出文件数量或大小限制。');
    }
    memberKeys.add(memberKey(filePath));
    zip.addFile(filePath, buffer);
    files.push({ path: filePath, role, bytes: buffer.length, sha256: hashBytes(buffer), ...metadata });
  }
  async function document(filePath, role, title, content, metadata) {
    const buffer = await buildDocxBuffer(wordPayload(title, content), { textOnly: true });
    add(filePath, role, buffer, metadata);
  }

  await document('测试方案.docx', 'test-plan', task.title, plan);
  await document('测试执行报告.docx', 'execution-report', task.title + ' · 测试执行报告', markdown);
  add('需求追踪表.csv', 'traceability', traceCsv);
  for (const [index, design] of designs.entries()) {
    await document(designs.length === 1 ? '引用的设计说明.docx' : '引用的设计说明-' + (index + 1) + '.docx',
      'linked-design', design.source.title, design.content, { source: design.source });
  }
  for (const { caseId, attachment } of evidence) {
    const buffer = await evidenceBuffer(taskDirectory, attachment);
    add(archiveEvidenceName(caseId, attachment), 'evidence', buffer, {
      caseId, attachmentId: attachment.id, originalName: attachment.name, recordedAt: attachment.at,
    });
  }

  add('交付说明.txt', 'readme', [
    '软件工程交付包',
    '任务 · ' + task.title,
    '测试方案版本 · ' + report.draftId,
    '执行报告快照 · ' + report.id,
    '执行状态 · 通过 ' + report.counts.passed + '，失败 ' + report.counts.failed
      + '，阻塞 ' + report.counts.blocked + '，未执行 ' + report.counts['not-run'],
    '证据附件 · ' + evidence.length + ' 份，按所选报告快照收录。',
    '文件路径、版本及各文件 SHA-256 见 manifest.json。',
  ].join('\r\n') + '\r\n');

  const manifest = {
    schemaVersion: 1,
    exportedAt: at,
    task: { id: task.id, title: task.title, templateId: task.template.id, templateVersion: task.template.version },
    testPlan: { draftId: report.draftId, approvedAt },
    executionReport: { id: report.id, createdAt: report.at, counts: report.counts },
    traceability: { draftId: task.trace.draftId, createdAt: task.trace.at },
    linkedDesigns: designs.map((design) => design.source),
    files,
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  if (manifestBytes.length > limits.manifest || expandedSize + manifestBytes.length > limits.total) {
    throw new Error('交付包版本清单或解压总量超出限制。');
  }
  zip.addFile('manifest.json', manifestBytes);
  const buffer = await zip.toBufferPromise();
  if (buffer.length > limits.archive) throw new Error('交付包超过 160 MB。');
  return { buffer, sha256: hashBytes(buffer), fileCount: files.length + 1, evidenceCount: evidence.length };
}

module.exports = { buildDeliveryBundle, wordPayload };
