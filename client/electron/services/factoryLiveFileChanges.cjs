const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

const maxFileBytes = 64 * 1024;
const maxSnapshotBytes = 24 * 1024 * 1024;
const excluded = new Set(['.git', 'node_modules', '.npm-cache', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.ssh', '.aws', '.codex', '.claude', '.gemini', '.npmrc']);

function visiblePath(file) {
  return typeof file === 'string' && !path.isAbsolute(file) && !file.includes('\\') && !file.includes(':') &&
    file.split('/').every(part => part && part !== '.' && part !== '..' && !excluded.has(part.toLowerCase()) &&
      !part.toLowerCase().startsWith('.env') && !/\.(pem|key|p12|pfx)$/i.test(part));
}

function textChange(file, before, after) {
  if (!visiblePath(file) || before === after || before === null || after === null) return;
  if (Buffer.byteLength(before || '', 'utf8') > maxFileBytes || Buffer.byteLength(after || '', 'utf8') > maxFileBytes) return;
  return { file, before, after };
}

async function snapshot(root) {
  const files = new Map();
  let count = 0;
  let bytes = 0;
  async function visit(relative) {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const file = relative ? relative + '/' + entry.name : entry.name;
      if (!visiblePath(file)) continue;
      if (++count > 5000) throw Error('snapshot limit');
      if (entry.isDirectory()) await visit(file);
      if (!entry.isFile()) continue;
      const target = path.join(root, file);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.size > maxFileBytes) { files.set(file, null); continue; }
      const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      let data;
      try {
        const buffer = Buffer.allocUnsafe(maxFileBytes + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        data = buffer.subarray(0, bytesRead);
      } finally { await handle.close(); }
      bytes += data.length;
      if (bytes > maxSnapshotBytes) throw Error('snapshot limit');
      const content = data.toString('utf8');
      files.set(file, data.length <= maxFileBytes && !data.includes(0) && Buffer.from(content, 'utf8').equals(data) ? content : null);
    }
  }
  try { await visit(''); return files; }
  catch { return undefined; }
}

function snapshotChanges(before, after) {
  if (!before || !after) return [];
  const changes = [];
  let bytes = 0;
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const change = textChange(file, before.get(file), after.get(file));
    if (!change) continue;
    bytes += Buffer.byteLength(change.before || '', 'utf8') + Buffer.byteLength(change.after || '', 'utf8');
    if (changes.length >= 24 || bytes > 256 * 1024) break;
    changes.push(change);
  }
  return changes;
}

module.exports = { textChange, snapshot, snapshotChanges };
