const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { coverageFingerprint, getCurrentCoverageReport } = require('./scoringCoverage.cjs');
const { extractResponseTables } = require('./tenderResponseSource.cjs');

const kinds = ['技术要求点对点应答表', '商务要求点对点应答表', '技术偏离表', '商务偏离表', '评分因素页码索引表'];
const statuses = ['待核验', '无偏离', '正偏离', '负偏离', '不适用'];
const hash = value => createHash('sha256').update(value).digest('hex');
const compact = value => String(value || '').replace(/[\s*]/g, '').replace(/[。；;]$/, '');
const changed = '招标文件、标段、正文或核查依据已变化，请重新打开应答表核对。';

function snapshot(store) {
  const state = store.loadTechnicalPlan();
  const markdown = store.readTenderMarkdownForGeneration();
  const basis=store.readWritingBasis?.();
  const sourcePath = state.selectedBidSectionId || basis ? null : store.getTenderSource();
  const source = sourcePath ? fs.readFileSync(sourcePath) : null;
  const checks = ['deviationReview', 'scoringCoverage'].map(key => state.bidAnalysisTasks?.[key]);
  const scope = hash(JSON.stringify([state.tenderFile?.importedAt, state.selectedBidSectionId, hash(markdown), source && hash(source),...(basis?[basis.id]:[])]));
  const fingerprint = hash(JSON.stringify([scope, coverageFingerprint(state), checks.map(c => [c?.status, c?.content])]));
  return { state, source, markdown, scope, fingerprint,basis, files:basis&&store.readWritingSources().files };
}

function bodyChapters(items, chapters = []) {
  for (const item of items || []) {
    const text = (item.content || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '')
      .replace(/!\[[^\]]*\]\([^\n]*?\)/g, '').replace(/<\/?[a-z][^>\n]*>/gi, '').replace(/^#{1,6}\s.*$/gm, '');
    const excerpts = text.split(/[\r\n]+|(?<=[。；！？])/).map(s => s.trim()).filter(s => s && !/^[|:\- ]+$/.test(s))
      .flatMap(s => s.match(/.{1,500}/gu) || []);
    if (excerpts.length) chapters.push({ id: item.id, title: item.title, excerpts });
    bodyChapters(item.children, chapters);
  }
  return chapters;
}

// 只比较同一指标、同一单位、单一阈值和明确承诺值。区间、否定、条件句交给人工。
function measure(value, rule) {
  const match = /^(?:本系统|系统|本项目)?([\u4e00-\u9fff]{2,20}?)(不少于|不低于|至少|≥|>=|不超过|不高于|至多|≤|<=|支持|达到|为|为期|可达|提供|是)?(\d+(?:\.\d+)?)(人|户|用户|个|台|次|秒|分钟|小时|天|日历天|工作日|个月|年|%|GB|MB|Gbps|Mbps)$/.exec(compact(value));
  if (!match || /不|未|否|无|如|若|假设|建议|要求|预估|预计|目标|测试|低于|少于|超过|仅|不足|至多|至少/.test(match[1])) return;
  const [, metric, op, n, unit] = match;
  const sense = ['不少于', '不低于', '至少', '≥', '>='].includes(op) ? 1 : ['不超过', '不高于', '至多', '≤', '<='].includes(op) ? -1 : 0;
  if (Boolean(sense) !== rule || !Number.isFinite(Number(n))) return;
  return { metric, key: metric + ':' + unit, sense, value: Number(n) };
}

function matchEvidence(chapters, state) {
  const quotes = [];
  const byChapter = new Map();
  const quantities = new Map();
  const reports = new Map();
  for (const chapter of chapters) {
    const local = [];
    byChapter.set(chapter.id, local);
    for (const [pos, excerpt] of chapter.excerpts.entries()) {
      const value = measure(excerpt, false);
      const item = { chapterId: chapter.id, pos, answer: excerpt, text: compact(excerpt), value };
      quotes.push(item);
      local.push(item);
      if (value) {
        if (!quantities.has(value.key)) quantities.set(value.key, []);
        quantities.get(value.key).push(item);
      }
    }
  }
  for (const key of ['deviationReview', 'scoringCoverage']) {
    const report = getCurrentCoverageReport(state, undefined, key);
    if (report.status !== 'current') continue;
    for (const row of report.rows) {
      for (const evidence of row.evidence || []) {
        const quote = compact(evidence.quote);
        if (!quote) continue;
        const found = byChapter.get(evidence.id)?.find(q => q.text.includes(quote));
        if (!found) continue;
        const name = compact(row.source || row.title);
        if (!reports.has(name)) reports.set(name, []);
        reports.get(name).push({ ...found, reason: '核查记录 · ' + row.label });
      }
    }
  }
  return entry => {
    const fields = entry.fields.map(compact).filter(Boolean);
    const key = fields.at(-1);
    const rule = measure(fields.join(''), true);
    const results = reports.get(fields.join('')) || (key?.length >= 5 && reports.get(key));
    const candidates = rule ? quantities.get(rule.key) : null;
    let hits = results || candidates;
    // 发现另一处同指标数值，即使带有「仅」「预计」等限定语，也不能自动定性。
    if (!results && candidates?.length === 1) {
      const conflict = quotes.find(q => q !== candidates[0] && q.text.includes(rule.metric) && /\d/.test(q.text));
      if (conflict) hits = [...candidates, conflict];
    }
    if (!hits?.length && key?.length >= 5) {
      hits = quotes.filter(q => q.text.includes(key) && fields.every(f => q.text.includes(f)));
    }
    const unique = hits?.length && hits.every(q => q.chapterId === hits[0].chapterId && q.pos === hits[0].pos);
    const found = unique && hits[0];
    let status = '待核验';
    if (found && !results && rule && found.value?.key === rule.key) {
      const delta = (found.value.value - rule.value) * rule.sense;
      status = !delta ? '无偏离' : delta > 0 ? '正偏离' : '负偏离';
    }
    return {
      answer: found?.answer || '', status, chapterId: found?.chapterId || '', pos: found ? found.pos : -1,
      reason: found ? found.reason || (status === '待核验' ? '正文原句，待确认' : '同指标同单位比对，请复核')
        : hits?.length ? '有多处依据，请选择' : '未找到唯一依据',
    };
  };
}

function validate(entry, chapters) {
  const { answer, status, chapterId, pos } = entry;
  if (typeof answer !== 'string' || answer.length > 3000 || !statuses.includes(status)) throw Error('应答内容或偏离情况无效。');
  const chapter = chapters.find(c => c.id === chapterId);
  if (chapterId !== '' && (!chapter || !Number.isInteger(pos) || !chapter.excerpts[pos])) throw Error('请选择当前正文中的有效依据。');
  if ((!chapter || !answer.trim()) && status !== '待核验') throw Error('缺少正文依据或应答内容，请保留待核验。');
  return { answer: answer.trim(), status, chapterId, pos: chapter ? pos : -1 };
}

function createTenderResponseService(getStore, exporter) {
  async function read(projectId, expected) {
    const store = getStore(projectId);
    const data = snapshot(store);
    if (expected && expected !== data.fingerprint) throw Error(changed);
    const parsed = await extractResponseTables({ ...data, scoped: !!data.state.selectedBidSectionId });
    const chapters = bodyChapters(data.state.outlineData?.outline);
    return { ...data, ...parsed, store, chapters };
  }

  async function inspect(projectId) {
    const { store, state, fingerprint, scope, tables, warning, chapters } = await read(projectId);
    const draft = store.readResponseDraft();
    const match = matchEvidence(chapters, state);
    return {
      fingerprint, kinds, statuses, chapters, warning,
      tables: tables.map(({ title, entries, notes, kind, source }, index) => {
        const saved = draft?.scope === scope && draft.tables[index];
        const fresh = saved?.fingerprint === fingerprint;
        return {
          title, source, notes, kind: saved?.kind || kind, stale: !!saved && !fresh,
          rows: entries.map(entry => {
            const manual = fresh && saved.edits[entry.index];
            return { index: entry.index, number: entry.number, requirement: entry.requirement,
              previous: !fresh && saved ? saved.edits[entry.index]?.answer : undefined,
              ...(manual ? { ...manual, reason: '人工编辑', edited: true } : match(entry)) };
          }),
        };
      }),
    };
  }

  async function submit(request) {
    const { projectId, fingerprint, tableIndex, kind, rows, mode } = request;
    if (!fingerprint || !kinds.includes(kind) || !Number.isInteger(tableIndex) || !['save', 'table', 'body'].includes(mode)) throw Error('应答表参数无效。');
    const { store, scope, state, tables, chapters } = await read(projectId, fingerprint);
    const table = tables[tableIndex];
    if (!table || !Array.isArray(rows) || rows.length !== table.entries.length) throw Error(changed);
    if (mode === 'body' && !chapters.length) throw Error('请先保存方案正文。');
    const edits = {};
    table.kind = kind;
    table.entries = table.entries.map((entry, i) => {
      if (entry.index !== rows[i]?.index) throw Error(changed);
      const answer = validate(rows[i], chapters);
      if (rows[i].edited === true) edits[entry.index] = answer;
      const chapter = chapters.find(c => c.id === answer.chapterId);
      return { ...entry, ...answer, chapterTitle: chapter?.title, quote: chapter?.excerpts[answer.pos] };
    });
    function check() {
      if (getStore(projectId) !== store || snapshot(store).fingerprint !== fingerprint) throw Error(changed);
    }
    check();
    if (mode === 'save') {
      const draft = store.readResponseDraft();
      const saved = draft?.scope === scope ? draft.tables : {};
      store.saveResponseDraft({ scope, tables: { ...saved, [tableIndex]: { fingerprint, kind, edits } } });
      return { success: true, message: '当前应答表已保存' };
    }
    return exporter.exportWord({
      documentScope: 'bid', exportMode: 'basic', workflowKind: 'technical-plan', projectId,
      project_name: state.outlineData?.project_name || state.outlineData?.projectName || '技术方案',
      outline: mode === 'body' ? state.outlineData.outline : [],
    }, undefined, undefined, {
      responseTable: table,
      bidOutput:mode==='body' ? require('./bidOutput.cjs').bindOutput(store,{outline:state.outlineData.outline}) : undefined,
      beforeWrite(filePath) {
        check();
        require('./tenderResponseSource.cjs').protectOriginals(store,filePath);
      },
    });
  }
  return { inspect, submit };
}

module.exports = { createTenderResponseService };
