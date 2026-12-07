const { estimate, estimateMessage, budget, inputRatio } = require('./factoryContextBudget.cjs');

const prefixLength = 2;
const recentMessages = 4;
const checkpointAction = { role: 'assistant', content: '{"action":"checkpoint"}' };

function toolReceipt(actionMessage, resultMessage) {
  try {
    const action = JSON.parse(actionMessage.content);
    const result = JSON.parse(resultMessage.content)?.toolResult;
    if (typeof action?.action === 'string' && result && typeof result === 'object') {
      return { action, result };
    }
  } catch {}
  return undefined;
}

function checkpointMessage(operations, taskPlan) {
  return {
    role: 'user',
    content: JSON.stringify({
      toolResult: {
        operations,
        taskPlan,
        instruction: '较早操作已整理。以下是实际回执，原始目标仍在首条任务中。任务清单如有更新，以最新回执为准。长正文按需按路径或 resultId 读取，不重复已完成的操作。',
      },
    }),
  };
}

function reference(action, result) {
  return {
    action: action.action, path: action.path, offset: action.offset, nextOffset: result.nextOffset,
    script: action.script, command: typeof action.command === 'string' ? action.command.slice(0, 240) : undefined, skillId: action.id,
    server: action.server, tool: action.tool, success: result.status ? result.status === 'passed' : !result.error,
    hash: result.hash, resultId: result.resultId, exitCode: result.exitCode, error: String(result.error || '').slice(0, 240),
  };
}

function compact(messages, limits, { force = false, taskPlan } = {}) {
  const ratio = inputRatio(limits);
  const bounds = budget(limits);
  let tokens = estimate(messages);
  const before = Math.ceil(tokens * ratio);
  if ((!force && before <= bounds.pressureTokens) || messages.length <= prefixLength) {
    return { changed: false, before, after: before };
  }

  const operations = [];
  let end = prefixLength;
  let summary;
  const target = force ? Math.min(bounds.targetTokens, Math.floor(before * .72)) : bounds.targetTokens;
  const reserve = estimateMessage(checkpointAction);
  const keep = force ? 0 : before <= bounds.inputTokens ? recentMessages : 2;
  while (end + 1 < messages.length - keep) {
    const entry = toolReceipt(messages[end], messages[end + 1]);
    if (entry?.action.action === 'checkpoint') operations.push(...(entry.result.operations || []));
    else if(entry?.action.action==='read_many'&&Array.isArray(entry.result.items)) {
      for(const item of entry.result.items)operations.push(reference({action:'read',path:item.path,offset:item.offset},item));
    }
    else if (entry) operations.push(reference(entry.action, entry.result));

    tokens -= estimateMessage(messages[end]) + estimateMessage(messages[end + 1]);
    end += 2;
    const memory = operations.slice(-40);
    while (JSON.stringify(memory).length > 7000) memory.shift();
    summary = checkpointMessage(memory, taskPlan);
    let projected = Math.ceil((tokens + reserve + estimateMessage(summary)) * ratio);
    // Keep recent full receipts when possible. When space is tight, drop old
    // reference metadata before removing a recent tool response.
    while (projected > bounds.pressureTokens && memory.length) {
      memory.shift();
      summary = checkpointMessage(memory, taskPlan);
      projected = Math.ceil((tokens + reserve + estimateMessage(summary)) * ratio);
    }
    if (projected <= target || (!force && messages.length - end <= recentMessages && projected <= bounds.inputTokens)) break;
  }

  const checkpoint = summary && Math.ceil((tokens + reserve + estimateMessage(summary)) * ratio) < before
    ? [checkpointAction, summary]
    : [];
  const after = Math.ceil((tokens + checkpoint.reduce((total, message) => total + estimateMessage(message), 0)) * ratio);
  if (end === prefixLength || after >= before || (taskPlan && !checkpoint.length)) return { changed: false, before, after: before };
  messages.splice(prefixLength, end - prefixLength, ...checkpoint);
  return { changed: true, before, after };
}

module.exports = { compact, toolReceipt };
