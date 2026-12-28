const { randomUUID } = require('node:crypto');
const { catalog, sourceSnapshot, evidenceFor, locked, blankRow } = require('./industryScheduleForms.cjs');
const { scheduleMessages } = require('../../src/shared/prompts/industrySchedules.cjs');

const changed = '项目资料或附表已变化，请重新打开专项附表并核对。';
const live = task => ['running', 'stopping', 'pausing'].includes(task?.status);
const unknown = /^(待核验|待定|待确认|待填写|待补充|未知|[?？_]+)$/;
const revision = record => record?.revision || '';

function initialRows(form) {
  return Array.from({ length: form.seed.length || 1 }, (_, i) => blankRow(form, i));
}

// 只取当前招标依据明确给出的项目工期。工作日、混合标段和相互冲突的期限留给人工核对。
function calendarLimit({ state, basis, markdown }) {
  if (!state.selectedBidSectionId && state.bidSections?.length > 1) return;
  const source = basis ? basis.entries.map(entry => entry.text).join('\n') : markdown;
  const text = source.replace(/<!--[\s\S]*?-->|^```[^\n]*\n[\s\S]*?^```\s*$|^~~~[^\n]*\n[\s\S]*?^~~~\s*$/gm, '')
    .replace(/[ \t　*]/g, '');
  const clause = /(?:^|[。；;\n])(?:本项目|本标段|本工程)?(?:施工总?|计划总?|总)?工期[：:]?(?:为|不得超过|不超过|最多|≤|上限为)?(\d{1,5})(日历天|日历日|工作日|天)(?=$|[。；;\n])/g;
  const limits = new Set();
  for (const match of text.matchAll(clause)) {
    if (!match[2].startsWith('日历')) return;
    limits.add(Number(match[1]));
  }
  if (limits.size === 1) return [...limits][0];
}

function confirmedRows(form, input, snapshot) {
  const rows = validate(form, input, true);
  // 内置表的列和起止口径固定。招标原表列名、合并和预填值不一定采用同一口径。
  if (form.id !== 'progress') return rows;
  const limit = calendarLimit(snapshot);
  for (const [i, row] of rows.entries()) {
    const [, , , start, end, duration] = row.map(value => value.replace(/\s/g, ''));
    const from = /^第(\d{1,5})(?:日历)?[天日]$/.exec(start);
    const to = /^第(\d{1,5})(?:日历)?[天日]$/.exec(end);
    const days = /^(\d{1,5})日历[天日]$/.exec(duration);
    const label = `施工进度计划表第 ${i + 1} 行`;
    if (from && to) {
      const span = Number(to[1]) - Number(from[1]) + 1;
      if (span < 1) throw Error(`${label}结束时间早于开始时间，请核对起止日。`);
      if (days && span !== Number(days[1])) throw Error(`${label}从${start}到${end}共 ${span} 天，与所填工期 ${duration} 不符。`);
    }
    if (!limit || !days) continue;
    const total = Math.max(Number(days[1]), Number(to?.[1] || 0));
    if (total > limit) throw Error(`${label}超出招标工期 ${total - limit} 天（上限 ${limit} 日历天），请核对结束时间和工期。`);
  }
  return rows;
}

function validate(form, rows, confirm) {
  if (!Array.isArray(rows) || !rows.length || rows.length < form.seed.length || rows.length > Math.max(1000, form.seed.length)) {
    throw Error('请保留原表行，每张表最多新增至 1000 行。');
  }
  let hasData = false;
  const normalized = rows.map((row, i) => {
    if (!Array.isArray(row) || row.length !== form.columns.length) throw Error('附表列数与原表不符。');
    const original = blankRow(form, i);
    const values = row.map((text, col) => {
      if (locked(form, i, col)) {
        if (text !== original[col]) throw Error('原表预填值、序号和合并区域不能修改。');
        return text;
      }
      if (typeof text !== 'string' || text.length > 2000 || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) throw Error('单元格内容无效或超过 2000 字。');
      return text.trim();
    });
    const filled = values.some((v, j) => v && !(form.serial && !j));
    if (filled) hasData = true;
    if (confirm && (filled || i >= form.seed.length)) {
      const missing = values.findIndex((v, j) => !locked(form, i, j) && !/备注|补充说明/.test(form.columns[j]) && (!v || unknown.test(v)));
      if (missing >= 0) throw Error(`请核对第 ${i + 1} 行的「${form.columns[missing]}」，无此项可填写“不适用”。`);
    }
    return values;
  });
  if (confirm && !hasData) throw Error('请先填写至少一条有效数据。');
  return normalized;
}

function describe(form, record, signature) {
  const stale = !!record && record.signature !== signature;
  return {
    ...form, rows: record?.rows || initialRows(form), revision: revision(record), stale,
    confirmed: !stale && !!record?.confirmed, suggestion: stale ? undefined : record?.suggestion,
    citations: stale ? [] : record?.citations || [],
  };
}

function verifyCurrent(store, signature, targets) {
  if (sourceSnapshot(store).signature !== signature) throw Error(changed);
  const latest = store.readSchedules();
  for (const { id, revision: expected } of targets) {
    if (revision(latest.get(id)) !== expected) throw Error(changed);
  }
}

// 模型只提出空白单元格的候选值。来源和原文由主进程核实，避免误把自行推算的数量写成承诺。
function suggestions(form, base, result, evidence) {
  if (!Array.isArray(result?.rows)) throw Error('返回的附表格式无效，请重试。');
  const rows = base.map(row => [...row]);
  const citations = [];
  const seen = new Set();
  const identity = form.columns.findIndex(name => /岗位|工种|设备名称|软件名称|接口名称|施工区域|资源用途|^用途$|^实施阶段$|^施工阶段$/.test(name));
  for (const item of result.rows) {
    const index = item?.row - 1;
    if (!Number.isInteger(item?.row) || index < 0 || index > rows.length || seen.has(index) ||
      !Array.isArray(item.cells) || item.cells.length !== form.columns.length ||
      !Array.isArray(item.sources) || !item.sources.length || !item.sources.every(id => Number.isInteger(id) && evidence[id - 1])) {
      throw Error('模型返回的行号、列数或依据无效，原表未修改。');
    }
    seen.add(index);
    const old = rows[index] || blankRow(form, index);
    // 用行内的岗位、工种、设备等标识约束引文，不把其他对象的投入量挪到本行。
    const anchor = identity < 0 ? '' : old[identity] || item.cells[identity];
    const refs = [...new Set(item.sources)].map(id => evidence[id - 1]).filter(ref =>
      identity < 0 || (typeof anchor === 'string' && anchor.trim() && ref.text.includes(anchor.trim())));
    if (!refs.length) continue;
    const next = old.map((text, col) => {
      if (text || locked(form, index, col)) return text;
      const value = item.cells[col];
      if (typeof value !== 'string' || value.length > 520 || !value.trim() || unknown.test(value.trim())) return '';
      const candidate = value.trim();
      const pattern = new RegExp('(?<![0-9.])' + candidate.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&') + '(?![0-9.])', 'u');
      return refs.some(ref => pattern.test(ref.text)) ? candidate : '';
    });
    if (!next.some((v, col) => v !== old[col])) continue;
    rows[index] = next;
    citations.push({ row: index + 1, references: refs.slice(0, 8) });
  }
  if (!citations.length) throw Error('未找到可核实的新增字段，原表已保留，请手动补充。');
  return { rows: validate(form, rows, false), citations };
}

async function runSchedule({ workspaceStore, aiService, payload, taskControl, updateTask }) {
  const { form, record, signature, evidence } = payload.input;
  const rows = record?.rows || initialRows(form);
  const progress = (percent, message) => updateTask({ status: 'running', progress: percent, logs: [message], stats: { scheduleId: form.id } }, {});
  progress(12, `已选取 ${evidence.length} 段资料，正在生成${form.title}`);
  const result = await aiService.collectJsonResponse({
    messages: scheduleMessages({ ...form, rows, evidence }), signal: taskControl.signal,
    temperature: 0.1, fail_on_truncated_output: true, max_retries: 0, logTitle: '行业专项附表', progressLabel: '附表建议',
  });
  if (taskControl.signal.aborted) throw Error('已停止生成附表。');
  progress(85, '正在核对来源和原表字段…');
  const suggestion = suggestions(form, rows, result, evidence);
  verifyCurrent(workspaceStore, signature, [{ id: form.id, revision: revision(record) }]);
  workspaceStore.saveSchedule(form.id, { ...record, signature, rows, revision: randomUUID(), suggestion });
  updateTask({ status: 'success', progress: 100, logs: [`${form.title}已有 ${suggestion.citations.length} 行建议，请核对。`] }, {});
}

async function scheduleAction(store, request, controls) {
  if (request.action === 'stop') return controls.stop(request.taskId);
  const snapshot = sourceSnapshot(store);
  const { signature, state } = snapshot;
  if (request.action !== 'inspect' && request.signature !== signature) throw Error(changed);
  const { forms, warning, claims } = await catalog(snapshot, store);
  const records = store.readSchedules();
  const describeAll = () => ({
    signature, warning, claims, task: state.scheduleTask, hasBody: snapshot.chapters.some(c => c.content?.trim()),
    forms: forms.map(f => describe(f, records.get(f.id), signature)),
  });
  if (request.action === 'inspect') return describeAll();
  if (controls.busy() || live(state.scheduleTask) || state.contentGenerationTask?.status === 'paused') throw Error('请先结束正在进行的方案任务。');
  if (request.action === 'export') {
    const { selected, withBody } = request;
    if (!Array.isArray(selected) || !selected.length || new Set(selected.map(s => s.id)).size !== selected.length) throw Error('请选择已确认的附表。');
    if (withBody && !snapshot.chapters.some(c => c.content?.trim())) throw Error('请先保存方案正文。');
    const schedules = selected.map(({ id }) => {
      const form = forms.find(f => f.id === id);
      const saved = records.get(id);
      if (!form || !saved?.confirmed || saved.signature !== signature || saved.suggestion) throw Error('请先逐表确认当前版本的数据。');
      return { ...form, rows: confirmedRows(form, saved.rows, snapshot) };
    });
    verifyCurrent(store, signature, selected);
    return controls.exporter.exportWord({
      workflowKind: 'technical-plan', documentScope: 'bid', exportMode: 'basic', projectId: request.projectId,
      project_name: state.outlineData?.project_name || '技术方案', outline: withBody ? state.outlineData.outline : [],
    }, undefined, undefined, {
      schedules,
      bidOutput: withBody ? require('./bidOutput.cjs').bindOutput(store,{outline:state.outlineData.outline}) : undefined,
      beforeWrite(filePath) {
        verifyCurrent(store, signature, selected);
        require('./tenderResponseSource.cjs').protectOriginals(store,filePath);
      },
    });
  }
  const form = forms.find(item => item.id === request.id);
  if (!form) throw Error(changed);
  const record = records.get(form.id);
  verifyCurrent(store, signature, [request]);
  let next;
  if (request.action === 'generate') {
    if (record?.suggestion && record.signature === signature) throw Error('请先处理上次生成的建议。');
    if (record && record.signature !== signature) throw Error('资料已变更，请先核对并保存当前表。');
    const evidence = evidenceFor(form, snapshot);
    if (!evidence.length) throw Error('当前标段或正文没有匹配的资料，请补充依据或手动填写。');
    if (JSON.stringify([form.title, form.columns, form.notes, record?.rows || form.seed]).length > 24000) throw Error('原表内容过长，请手动填写。');
    return controls.start({ form, record, signature, evidence });
  }
  if (request.action === 'adopt' || request.action === 'reject') {
    if (!record?.suggestion || record.signature !== signature) throw Error(changed);
    next = request.action === 'reject' ? { ...record, suggestion: undefined }
      : { rows: record.suggestion.rows, citations: [
          ...(record.citations || []).filter(previous => !record.suggestion.citations.some(item => item.row === previous.row)),
          ...record.suggestion.citations,
        ], confirmed: false };
  } else if (request.action === 'save' || request.action === 'confirm') {
    if (record?.suggestion && record.signature === signature) throw Error('请先处理本表的生成建议。');
    const confirmed = request.action === 'confirm';
    const rows = confirmed ? confirmedRows(form, request.rows, snapshot) : validate(form, request.rows, false);
    const citations = record?.signature === signature
      ? record.citations?.filter(c => JSON.stringify(rows[c.row - 1]) === JSON.stringify(record.rows[c.row - 1])) : [];
    next = { rows, confirmed, citations };
  } else throw Error('未知附表操作。');
  const saved = { ...next, signature, revision: randomUUID() };
  store.saveSchedule(form.id, saved);
  records.set(form.id, saved);
  return describeAll();
}

module.exports = { scheduleAction, runSchedule };
