import type { FactoryCommandRun, FactoryExecutionEvent } from '../../shared/types/factoryProjects';

export interface FactoryOperation {
  key: string;
  note?: string;
  event?: FactoryExecutionEvent;
  command?: FactoryCommandRun;
}

// 早期记录只有按行保存的日志。只在查看详情时解析，列表刷新不读取整份日志。
function readEvents(run: FactoryCommandRun): FactoryExecutionEvent[] {
  if (run.events?.length) return run.events;
  return (run.output || '').split('\n').flatMap(line => {
    try {
      const value = JSON.parse(line);
      return typeof value?.action === 'string' ? [{ ...value, at: value.at || '' }] : [];
    } catch {
      return [];
    }
  });
}

// 将开始、完成合为一项。说明跟随后面的操作翻页，避免翻页、倒序时说明和操作分离。
export function factoryOperations(run: FactoryCommandRun, runs: FactoryCommandRun[]) {
  const events = readEvents(run);
  const items: FactoryOperation[] = [];
  const pending = new Map<string, FactoryOperation>();
  const mapped = new Set<string>();
  let note: string | undefined;
  for (const event of events) {
    if (event.commandRunId) mapped.add(event.commandRunId);
    if (['model', 'context-budget', 'skill-usage'].includes(event.action)) continue;
    if (event.action === 'commentary') {
      if (note) items.push({ key: 'note:' + items.length, note });
      note = event.content;
      continue;
    }
    const id = [event.turn, event.action, event.path, event.script].join(':');
    const started = pending.get(id);
    if (event.phase === 'completed' && started) {
      started.event = event;
      pending.delete(id);
      continue;
    }
    const item = { key: [id, event.at, items.length].join(':'), note, event };
    note = undefined;
    if (event.phase === 'started') pending.set(id, item);
    items.push(item);
  }
  if (note) items.push({ key: 'note:' + items.length, note });
  const commands = runs.filter(child => child.parentRunId === run.id && !mapped.has(child.id));
  if (run.executor && run.executor !== 'model') commands.unshift(run);
  for (const command of commands) items.push({ key: command.id, command });
  return { items, last: events.at(-1) };
}
