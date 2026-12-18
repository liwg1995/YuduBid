const { normalizeUsage } = require('./usageStatsStore.cjs');

// 每次启动单独计时，恢复时累计先前已保存的运行时长，不计入暂停时间。
function createTaskMeter(previous, clock = Date.now) {
  const old = previous?.stats?.meter;
  const base = previous?.progress || 0;
  const start = clock();
  const usage = {
    tokens: old?.tokens || 0,
    input: old?.input || 0,
    output: old?.output || 0,
    unknown: old?.unknown || 0,
    reported: old?.reported || 0,
  };
  let pausedAt = null,
    paused = 0;
  function onUsage(raw) {
    const data = normalizeUsage(raw || {});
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
      ((raw?.prompt_tokens ?? raw?.input_tokens) == null || (raw?.completion_tokens ?? raw?.output_tokens) == null)
    )
      usage.unknown++;
  }
  function snapshot(progress = 0, status = 'running') {
    const now = clock();
    if (status === 'paused') pausedAt ??= now;
    if (pausedAt !== null && status !== 'paused') {
      paused += now - pausedAt;
      pausedAt = null;
    }
    const activeMs = Math.max(0, (pausedAt ?? now) - start - paused);
    const remainingMs =
      status === 'running' && activeMs >= 3000 && progress > base && progress < 100
        ? Math.round((activeMs * (100 - progress)) / (progress - base))
        : undefined;
    return { ...usage, elapsedMs: (old?.elapsedMs || 0) + activeMs, remainingMs };
  }
  return { onUsage, snapshot };
}
module.exports = { createTaskMeter };
