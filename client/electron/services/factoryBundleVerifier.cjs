const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { crc32, inflateRaw } = require('node:zlib');
const { limits, requiredFiles, hashBytes, safeMemberPath, memberKey } = require('./factoryBundleFormat.cjs');

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const inflate = promisify(inflateRaw);
const hexDigest = /^[a-f0-9]{64}$/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const statuses = ['passed', 'failed', 'blocked', 'not-run'];
const roles = [...Object.values(requiredFiles), 'linked-design', 'evidence'];

// 交付包使用单卷 ZIP32，核对目录及本地文件头后在内存中读取条目。
function findDirectory(buffer) {
  const last = buffer.length - 22;
  for (let end = last, start = Math.max(0, last - 65535); end >= start; end -= 1) {
    if (buffer.readUInt32LE(end) !== 0x06054b50 || buffer.readUInt16LE(end + 20) !== last - end) continue;
    const count = buffer.readUInt16LE(end + 10);
    const size = buffer.readUInt32LE(end + 12);
    const offset = buffer.readUInt32LE(end + 16);
    if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || buffer.readUInt16LE(end + 8) !== count
      || !count || count > limits.entries || size < count * 46 || offset + size !== end) break;
    return { offset, end, count };
  }
  throw new Error('无法读取 ZIP 目录，或文件超出交付包格式范围。');
}

function zipMembers(buffer) {
  const directory = findDirectory(buffer);
  const members = new Map();
  const names = new Set();
  const spans = [];
  let cursor = directory.offset;
  let total = 0;
  for (let index = 0; index < directory.count; index += 1) {
    if (cursor + 46 > directory.end || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP 文件目录损坏。');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressed = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameBytes = buffer.readUInt16LE(cursor + 28);
    const next = cursor + 46 + nameBytes + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
    const mode = (buffer.readUInt32LE(cursor + 38) >>> 16) & 0xf000;
    const local = buffer.readUInt32LE(cursor + 42);
    if (next > directory.end || !nameBytes || nameBytes > 1024 || buffer.readUInt16LE(cursor + 34)) {
      throw new Error('ZIP 文件目录包含无效条目。');
    }
    const nameBuffer = buffer.subarray(cursor + 46, cursor + 46 + nameBytes);
    const rawName = utf8.decode(nameBuffer);
    const folder = rawName.endsWith('/');
    const name = folder ? rawName.slice(0, -1) : rawName;
    const key = memberKey(name);
    if (!safeMemberPath(name) || names.has(key)) throw new Error('ZIP 中存在无效或重复的文件路径。');
    names.add(key);
    if (flags & ~0x080e || (method !== 0 && method !== 8) || (mode && mode !== (folder ? 0x4000 : 0x8000))
      || (folder && (size || compressed)) || (method === 0 && compressed !== size)) {
      throw new Error('ZIP 含有加密、链接或不支持的文件条目 · ' + name);
    }
    total += size;
    if (size > limits.entry || total > limits.total || (name === 'manifest.json' && size > limits.manifest)) {
      throw new Error('ZIP 文件超出单项或解压总量限制。');
    }
    if (local + 30 > directory.offset || buffer.readUInt32LE(local) !== 0x04034b50
      || buffer.readUInt16LE(local + 6) !== flags || buffer.readUInt16LE(local + 8) !== method
      || buffer.readUInt16LE(local + 26) !== nameBytes
      || !buffer.subarray(local + 30, local + 30 + nameBytes).equals(nameBuffer)) {
      throw new Error('ZIP 文件头与目录不一致 · ' + name);
    }
    if (!(flags & 8) && (buffer.readUInt32LE(local + 14) !== crc
      || buffer.readUInt32LE(local + 18) !== compressed || buffer.readUInt32LE(local + 22) !== size)) {
      throw new Error('ZIP 文件大小或校验码与目录不一致 · ' + name);
    }
    const dataStart = local + 30 + nameBytes + buffer.readUInt16LE(local + 28);
    const dataEnd = dataStart + compressed;
    if (dataEnd > directory.offset) throw new Error('ZIP 文件数据超出有效范围 · ' + name);
    spans.push({ start: local, end: dataEnd });
    if (!folder) members.set(name, { method, crc, size, dataStart, dataEnd });
    cursor = next;
  }
  spans.sort((left, right) => left.start - right.start);
  const fileKeys = new Set([...members.keys()].map(memberKey));
  if (cursor !== directory.end || spans.some((span, index) => index > 0 && span.start < spans[index - 1].end)
    || [...names].some((name) => name.split('/').slice(0, -1).some((_, index, parts) => fileKeys.has(parts.slice(0, index + 1).join('/'))))) {
    throw new Error('ZIP 文件目录含有路径冲突或重叠条目。');
  }
  return members;
}

async function memberData(buffer, entry) {
  const compressed = buffer.subarray(entry.dataStart, entry.dataEnd);
  const data = entry.method === 0 ? compressed : await inflate(compressed, { maxOutputLength: Math.max(1, entry.size) });
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error('ZIP 内部校验不一致。');
  return data;
}

function validId(value) {
  return typeof value === 'string' && uuid.test(value);
}

function validDate(value) {
  return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
}

function manifestData(text) {
  const body = JSON.parse(text);
  if (body?.schemaVersion !== 1 || !validId(body.task?.id) || typeof body.task?.title !== 'string'
    || !body.task.title.trim() || body.task.title.length > 100 || !validDate(body.exportedAt)
    || !validId(body.testPlan?.draftId) || !validDate(body.testPlan.approvedAt)
    || !validId(body.executionReport?.id) || !validDate(body.executionReport.createdAt)
    || statuses.some((status) => !Number.isSafeInteger(body.executionReport.counts?.[status]) || body.executionReport.counts[status] < 0)
    || body.traceability?.draftId !== body.testPlan.draftId || !validDate(body.traceability.createdAt)
    || !Array.isArray(body.files) || body.files.length >= limits.entries) {
    throw new Error('版本清单格式无效或版本引用不一致。');
  }
  const keys = new Set([memberKey('manifest.json')]);
  const files = new Map();
  for (const file of body.files) {
    if (!safeMemberPath(file?.path) || keys.has(memberKey(file.path)) || !roles.includes(file.role)
      || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > limits.entry
      || typeof file.sha256 !== 'string' || !hexDigest.test(file.sha256)) {
      throw new Error('版本清单包含无效或重复的文件记录。');
    }
    keys.add(memberKey(file.path));
    files.set(file.path, file);
  }
  if (Object.entries(requiredFiles).some(([file, role]) => files.get(file)?.role !== role)) {
    throw new Error('版本清单缺少测试方案、执行报告、追踪表或交付说明。');
  }
  return { body, files };
}

async function verifyBundle(buffer, expected) {
  const sha256 = hashBytes(buffer);
  const issues = [];
  const digestMatches = expected ? expected === sha256 : undefined;
  if (digestMatches === false) issues.push({ path: 'ZIP', message: '整包 SHA-256 与提供的校验值不一致。' });
  const result = { sha256, digestMatches, fileCount: 0, matchedCount: 0, issues, valid: false };
  let members;
  try {
    members = zipMembers(buffer);
  } catch (error) {
    issues.push({ path: 'ZIP', message: error.message });
    return result;
  }
  const manifest = members.get('manifest.json');
  members.delete('manifest.json');
  result.fileCount = members.size;
  if (!manifest) {
    issues.push({ path: 'manifest.json', message: '找不到交付包版本清单。' });
    return result;
  }
  let parsed;
  try {
    parsed = manifestData(utf8.decode(await memberData(buffer, manifest)));
  } catch (error) {
    issues.push({ path: 'manifest.json', message: '版本清单校验失败 · ' + error.message });
    return result;
  }
  const { body, files } = parsed;
  result.manifest = {
    title: body.task.title, exportedAt: body.exportedAt, draftId: body.testPlan.draftId,
    reportId: body.executionReport.id, reportAt: body.executionReport.createdAt, counts: body.executionReport.counts,
  };
  for (const [filePath, file] of files) {
    const entry = members.get(filePath);
    if (!entry) {
      issues.push({ path: filePath, message: '清单中的文件缺失。' });
      continue;
    }
    if (entry.size !== file.bytes) {
      issues.push({ path: filePath, message: '文件大小与清单不一致。' });
      continue;
    }
    try {
      if (hashBytes(await memberData(buffer, entry)) !== file.sha256.toLowerCase()) {
        issues.push({ path: filePath, message: '文件 SHA-256 与清单不一致。' });
      } else {
        result.matchedCount += 1;
      }
    } catch {
      issues.push({ path: filePath, message: '文件内容损坏，无法通过 ZIP 内部校验。' });
    }
  }
  for (const filePath of members.keys()) {
    if (!files.has(filePath)) issues.push({ path: filePath, message: '压缩包中有清单未登记的文件。' });
  }
  result.valid = issues.length === 0;
  return result;
}

async function readBundle(file) {
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  try {
    const initial = await handle.stat();
    if (!initial.isFile() || initial.size > limits.archive) throw new Error('请选择不超过 160 MB 的 ZIP 文件。');
    const buffer = Buffer.alloc(initial.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const latest = await handle.stat();
    if (offset !== initial.size || latest.size !== initial.size || latest.mtimeMs !== initial.mtimeMs) {
      throw new Error('压缩包在校验期间发生变化，请重新选择。');
    }
    return buffer;
  } finally {
    await handle.close();
  }
}

function createFactoryBundleVerifier({ dialog }) {
  let checking = false;
  return async function verify(expectedSha256 = '') {
    const raw = typeof expectedSha256 === 'string' ? expectedSha256.trim() : null;
    const expected = raw?.replace(/^sha256:\s*/i, '').toLowerCase();
    if (raw === null || (raw && !hexDigest.test(expected))) throw new Error('请输入完整的 64 位 SHA-256 校验值。');
    if (checking) throw new Error('已有交付包正在校验。');
    checking = true;
    try {
      const selection = await dialog.showOpenDialog({
        title: '选择要校验的测试交付包',
        properties: ['openFile'],
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      });
      const file = selection.filePaths?.[0];
      if (selection.canceled || !file) return null;
      const buffer = await readBundle(file);
      return { fileName: path.basename(file), bytes: buffer.length, ...await verifyBundle(buffer, expected) };
    } finally {
      checking = false;
    }
  };
}

module.exports = { createFactoryBundleVerifier };
