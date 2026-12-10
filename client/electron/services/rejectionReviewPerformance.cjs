const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const POLICY_VERSION = hash(['rejectionReviewPerformance.cjs', 'rejectionRequirementReview.cjs', 'rejectionCheckTask.cjs', 'rejectionVerdict.cjs', 'rejectionCommitment.cjs', 'rejectionEvidence.cjs'].map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('\n') + fs.readFileSync(path.join(__dirname, '../../src/shared/prompts/rejectionRequirementPrompts.cjs'), 'utf8'));

// Stop scheduling after the first failure, but settle in-flight work before returning.
async function mapLimited(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0, failure;
  await Promise.all(Array.from({ length: Math.min(items.length, 3, Math.max(1, Math.floor(Number(limit) || 1))) }, async () => {
    while (!failure && cursor < items.length) {
      const index = cursor++;
      try { output[index] = await worker(items[index], index); }
      catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return output;
}

function createReviewCache(directory, profileKey) {
  const namespace = hash(POLICY_VERSION + profileKey);
  const file = (stage, key) => path.join(directory, hash(namespace + stage + key) + '.json');
  let bytesUsed = 0, entryCount = 0, writable = true;
  try {
    fs.mkdirSync(directory, { recursive: true });
    const entries = fs.readdirSync(directory).filter(name => name.endsWith('.json')).map(name => {
      const target = path.join(directory, name), stat = fs.statSync(target);
      return { target, size: stat.size, time: stat.mtimeMs };
    }).sort((a, b) => a.time - b.time);
    let bytes = entries.reduce((sum, entry) => sum + entry.size, 0), count = entries.length;
    for (const entry of entries) {
      if (bytes <= 128 * 1024 * 1024 && count <= 10000) break;
      fs.rmSync(entry.target, { force: true }); bytes -= entry.size; count--;
    }
    bytesUsed = bytes; entryCount = count;
  } catch (error) { writable = false; console.warn('[rejection-cache-init]', error.code); }
  return {
    get(stage, key) {
      try {
        const value = JSON.parse(fs.readFileSync(file(stage, key), 'utf8'));
        return value.digest === hash(JSON.stringify(value.payload)) ? value.payload : undefined;
      } catch { return undefined; }
    },
    set(stage, key, payload) {
      if (!writable) return;
      let temporary;
      try {
        const serialized = JSON.stringify(payload);
        if (!serialized || Buffer.byteLength(serialized, 'utf8') > 2 * 1024 * 1024) return;
        fs.mkdirSync(directory, { recursive: true });
        const target = file(stage, key);
        const previousSize = fs.existsSync(target) ? fs.statSync(target).size : 0;
        const envelope = JSON.stringify({ digest: hash(serialized), payload });
        const nextSize = Buffer.byteLength(envelope, 'utf8');
        if (bytesUsed - previousSize + nextSize > 128 * 1024 * 1024 || (!previousSize && entryCount >= 10000)) return;
        temporary = target + '.' + crypto.randomUUID() + '.tmp';
        fs.writeFileSync(temporary, envelope, 'utf8');
        fs.renameSync(temporary, target);
        bytesUsed += nextSize - previousSize; if (!previousSize) entryCount++;
      } catch (error) {
        console.warn('[rejection-cache-write]', error.code);
        if (temporary) try { fs.rmSync(temporary, { force: true }); } catch {}
      }
    },
  };
}
module.exports = { mapLimited, createReviewCache, hash };
