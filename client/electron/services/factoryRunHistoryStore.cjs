const fs = require('node:fs');
const path = require('node:path');

const detailFields = new Set(['events', 'output', 'request', 'questionAnswers', 'executionCheckpoint', 'resumeCheckpoint', 'skillBindings', 'mcpBindings']);
const finishedStatuses = new Set(['passed', 'failed', 'stopped', 'interrupted', 'waiting']);
const identifier = /^[a-f\d-]{36}$/i;

function createFactoryRunHistoryStore(root) {
  const references = new WeakMap();

  function detailPath(projectId, runId) {
    if (!identifier.test(projectId) || !identifier.test(runId)) throw Error('执行记录编号无效。');
    return path.join(root, projectId, runId + '.json');
  }

  function attach(projectId, run) {
    const keys = run.historyFields;
    if (!Array.isArray(keys)) return run;
    delete run.historyFields;
    const file = detailPath(projectId, run.id);
    let details;
    const state = { projectId, keys, dirty: false };
    function load() {
      details ||= JSON.parse(fs.readFileSync(file, 'utf8'));
      return details;
    }
    for (const key of keys) {
      if (!detailFields.has(key)) throw Error('执行记录字段无效。');
      Object.defineProperty(run, key, {
        enumerable: true,
        configurable: true,
        get: () => load()[key],
        set: value => { load()[key] = value; state.dirty = true; },
      });
    }
    references.set(run, state);
    return run;
  }

  function detach(projectId, run) {
    if (!finishedStatuses.has(run.status)) return run;
    const existing = references.get(run);
    const keys = Object.keys(run).filter(key => detailFields.has(key));
    if (!keys.length) return run;

    const summary = Object.fromEntries(Object.keys(run).filter(key => !detailFields.has(key)).map(key => [key, run[key]]));
    if (existing?.projectId === projectId && !existing.dirty && keys.length === existing.keys.length &&
        keys.every(key => existing.keys.includes(key) && Object.getOwnPropertyDescriptor(run, key)?.get)) {
      return { ...summary, historyFields: keys };
    }

    const data = Object.fromEntries(keys.map(key => [key, run[key]]));
    const file = detailPath(projectId, run.id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    if (Array.isArray(data.events)) summary.eventCount = data.events.filter(item => !['model', 'context-budget'].includes(item.action)).length;
    return { ...summary, historyFields: keys };
  }

  function afterSave(projectId, run, stored) {
    if (!stored.historyFields) return run;
    const reference = references.get(run);
    if (reference?.projectId === projectId && !reference.dirty &&
        stored.historyFields.length === reference.keys.length &&
        stored.historyFields.every(key => reference.keys.includes(key) && Object.getOwnPropertyDescriptor(run, key)?.get)) return run;
    return attach(projectId, { ...stored });
  }

  return { attach, detach, afterSave };
}

module.exports = { createFactoryRunHistoryStore };
