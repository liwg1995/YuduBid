const { normalizeUsage, reportedCachedTokens, reportedInputTokens } = require('./usageStatsStore.cjs');

// 每个阶段独立采样。队列按执行顺序排列，并发数只用于换算批次，不再除以实测吞吐量。
function createWorkTimer(previous) {
  const rates = { ...previous?.batchMs };
  let sample;
  function estimate(work, elapsedMs) {
    const [current] = work;
    if (!current) return {};
    const { stage, completed, concurrency } = current;
    if (stage !== sample?.stage || completed < sample.last) {
      sample = { stage, start: elapsedMs, initial: completed, last: completed, advanced: elapsedMs };
    }
    if (completed > sample.last) {
      const duration = elapsedMs - sample.start;
      const units = completed - sample.initial;
      // 同一批回调可能集中到达。首个结果先计一批，避免用首项耗时乘以全部并发数。
      if (duration >= 1000) {
        const batches = current.fractional ? units / Math.min(concurrency, current.total - sample.initial)
          : Math.ceil(units / concurrency);
        rates[stage] = Math.round(duration / batches);
      }
      sample.last = completed;
      sample.advanced = elapsedMs;
    }
    // 新阶段还没有首批结果时，暂用本任务已测得的模型请求批次耗时。
    const reference = rates.generating || rates.planning || rates.expanding || rates.auditing || rates[stage];
    let remaining = 0;
    for (const job of work) {
      const left = Math.max(0, job.total - job.completed);
      if (!left) continue;
      // 本地校验按实际校验速度计，不能套用一次模型调用的耗时。
      const batchMs = rates[job.stage] || (job.stage !== 'validating-images' && reference);
      if (!batchMs) continue;
      const batches = job.fractional ? left / Math.min(job.concurrency, job.total - sample.initial)
        : Math.ceil(left / job.concurrency);
      remaining += batches * batchMs;
    }
    if (remaining && Number.isFinite(remaining)) {
      // 重复的日志和 Token 事件不重置倒计时。超过估时后等待下次真实进度。
      return { remainingMs: Math.max(0, Math.round(remaining - (elapsedMs - sample.advanced))) };
    }
    return {};
  }
  return { estimate, rates };
}

// 每次启动单独计时，恢复时累计先前已保存的运行时长，不计入暂停时间。
function createTaskMeter(previous, clock = Date.now) {
  const old = previous?.stats?.meter;
  const base = previous?.progress || 0;
  const timer = createWorkTimer(old);
  const start = clock();
  const usage = {
    requests: old?.requests || 0,
    tokens: old?.tokens || 0,
    input: old?.input || 0,
    output: old?.output || 0,
    unknown: old?.unknown || 0,
    reported: old?.reported || 0,
    inputReported: old?.inputReported || 0,
    outputReported: old?.outputReported || 0,
    cached: old?.cached || 0,
    cacheReported: old?.cacheReported || 0,
    firstTextMs: old?.firstTextMs || 0,
    firstTextSamples: old?.firstTextSamples || 0,
    queueMs: old?.queueMs || 0,
    queueSamples: old?.queueSamples || 0,
  };
  let pausedAt = null,
    paused = 0;
  function onUsage(raw, firstTextMs) {
    const data = normalizeUsage(raw);
    const input = reportedInputTokens(raw);
    const output = raw?.completion_tokens ?? raw?.output_tokens;
    if (input !== undefined) usage.inputReported++;
    if (output != null && Number.isSafeInteger(Number(output)) && Number(output) >= 0) usage.outputReported++;
    if (reportedCachedTokens(raw) !== undefined) {
      usage.cacheReported++;
      usage.cached += data.cached_tokens;
    }
    if (Number.isFinite(firstTextMs) && firstTextMs >= 0) {
      usage.firstTextSamples++;
      usage.firstTextMs += firstTextMs;
    }
    if (!data.total_tokens) {
      usage.unknown++;
      return;
    }
    usage.reported++;
    usage.tokens += data.total_tokens;
    usage.input += data.prompt_tokens;
    usage.output += data.completion_tokens;
    if (
      !raw?.total_tokens &&
      (input === undefined || output == null)
    )
      usage.unknown++;
  }
  function snapshot(progress = 0, status = 'running', work) {
    const now = clock();
    if (status === 'paused') pausedAt ??= now;
    if (pausedAt !== null && status !== 'paused') {
      paused += now - pausedAt;
      pausedAt = null;
    }
    const activeMs = Math.max(0, (pausedAt ?? now) - start - paused);
    const elapsedMs = (old?.elapsedMs || 0) + activeMs;
    if (work) {
      const estimate = timer.estimate(work, elapsedMs);
      return {
        ...usage, elapsedMs, phased: true,
        ...(status === 'running' ? estimate : {}),
        ...(['paused', 'pausing'].includes(status) ? { batchMs: { ...timer.rates } } : {}),
      };
    }
    const remainingMs =
      status === 'running' && activeMs >= 3000 && progress > base && progress < 100
        ? Math.round((activeMs * (100 - progress)) / (progress - base))
        : undefined;
    return { ...usage, elapsedMs, remainingMs };
  }
  function onQueueWait(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    usage.queueMs += ms;
    usage.queueSamples++;
  }
  return { onRequestStart() { usage.requests++; }, onQueueWait, onUsage, snapshot };
}
module.exports = { createTaskMeter };
