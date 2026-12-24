const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const POLICY_VERSION = hash(['../../src/shared/utils/rejectionModes.mjs', 'rejectionReviewPerformance.cjs', 'rejectionRequirementReview.cjs', 'rejectionReviewScope.cjs', 'rejectionSpecialRequirements.cjs', 'rejectionTechnicalRequirements.cjs', 'rejectionFocusedEvidence.cjs', 'rejectionSparseEvidence.cjs', 'rejectionResponseScope.cjs', '../../src/shared/utils/bidText.mjs', '../../src/shared/utils/rejectionSections.mjs', '../../src/shared/utils/rejectionRisk.mjs', 'rejectionCheckTask.cjs', 'rejectionVerdict.cjs', 'rejectionCommitment.cjs', 'rejectionEvidence.cjs', 'logicFindingPolicy.cjs', '../../src/shared/utils/typoGrouping.mjs', '../../src/shared/prompts/rejectionTypoPrompts.cjs'].map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('\n') + fs.readFileSync(path.join(__dirname, '../../src/shared/prompts/rejectionRequirementPrompts.cjs'), 'utf8'));

// 服从当前模型配置，避免长标书在模型有空闲额度时仍固定排成三路。
function reviewLimit(value) {
  return Math.min(6, Math.max(1, Math.floor(Number(value) || 3)));
}

// Stop scheduling after the first failure, but settle in-flight work before returning.
async function mapLimited(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0, failure;
  await Promise.all(Array.from({ length: Math.min(items.length, reviewLimit(limit)) }, async () => {
    while (!failure && cursor < items.length) {
      const index = cursor++;
      try { output[index] = await worker(items[index], index); }
      catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return output;
}

// 空位优先交给已经查完全文的要求定稿，其余空位继续下一组检索。
// 只有本组全部分段（含重取）完成才生成定稿作业。任一服务错误后不再派发新作业。
async function runReviewPipeline(groups, partCount, concurrency) {
  const limit = reviewLimit(concurrency);
  const pending = new Set();
  const ready = [];
  const elapsed = { evidence: 0, verdict: 0 };
  const active = { evidence: 0, verdict: 0 };
  const since = {};
  const remaining = groups.map(() => partCount);
  let cursor = 0, failure;
  function schedule(phase, work) {
    if (active[phase]++ === 0) since[phase] = Date.now();
    const task = Promise.resolve().then(work).catch(error => { failure ||= error; }).finally(() => {
      if (--active[phase] === 0) elapsed[phase] += Date.now() - since[phase];
      pending.delete(task);
    });
    pending.add(task);
  }
  while (failure || pending.size || ready.length || cursor < groups.length * partCount) {
    while (!failure && pending.size < limit) {
      if (ready.length) {
        schedule('verdict', ready.shift());
      } else if (cursor < groups.length * partCount) {
        const index = Math.floor(cursor / partCount);
        const part = cursor++ % partCount;
        schedule('evidence', async () => {
          await groups[index].search(part);
          if (--remaining[index] === 0 && !failure) ready.push(...groups[index].verdicts());
        });
      } else break;
    }
    if (failure) {
      await Promise.all(pending);
      throw failure;
    }
    if (pending.size) await Promise.race(pending);
  }
  return elapsed;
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
// 三类检查共用模型并发额度和一个暂停点，避免并发等待互相覆盖。
// 暂停时接收已经发出的结果，停止时连同排队、重试、JSON 修复一起取消。
function createReviewRequester(service, control, concurrency, flushProgress) {
  const pending = new Set();
  const limit = reviewLimit(concurrency);
  let pause;
  async function collectJsonResponse(request) {
    while (control?.isPauseRequested() || pending.size >= limit) {
      control?.signal?.throwIfAborted();
      if (control?.isPauseRequested()) {
        pause ??= Promise.all(pending).then(async () => {
          // 请求返回后，定稿和发布检查点还需要完成本轮微任务。
          await new Promise(resolve => setImmediate(resolve));
          flushProgress?.();
          return control.checkpoint();
        }).finally(() => { pause = undefined; });
        await pause;
      } else {
        await Promise.race(pending);
      }
    }
    control?.signal?.throwIfAborted();
    const send = service.collectJsonResponse || service.requestJson;
    const response = Promise.resolve(send.call(service, {
      ...request, signal: control?.signal, abort_message: '检查已停止',
    }));
    const settled = response.then(() => {}, () => {});
    pending.add(settled);
    try {
      const payload = await response;
      control?.signal?.throwIfAborted();
      return payload;
    } finally {
      pending.delete(settled);
    }
  }
  return { collectJsonResponse };
}

module.exports = { mapLimited, runReviewPipeline, createReviewCache, hash, createReviewRequester };
