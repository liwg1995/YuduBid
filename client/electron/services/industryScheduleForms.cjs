const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');
const { extractResponseTables } = require('./tenderResponseSource.cjs');

// 同一项目在保存、确认和导出时复用已解析的表格，不保留文档原件和正文副本。
const parsedForms = new WeakMap();
const definitions = [
  ['hardware', '信息化', '软硬件设备配置清单', '设备或软件名称|品牌及型号|主要参数|单位|数量|用途', /软硬件|设备配置|软件配置|软硬件采购|信息化设备|硬件清单/, /设备|硬件|软件|终端|交换机|型号|授权|数量/],
  ['team', '信息化', '项目人员投入计划表', '岗位|专业方向|人数|投入阶段|工作职责', /项目人员|人员投入|人员配置|项目团队|人员配备|团队成员/, /人员|工程师|项目经理|团队|岗位|分工|人月|职责/],
  ['delivery', '信息化', '系统实施进度计划表', '实施阶段|工作内容|计划开始|计划完成|交付成果', /实施进度|项目进度|实施计划|交付计划|里程碑/, /进度|周期|实施阶段|里程碑|工期|部署|交付|验收|日历天/],
  ['compute', '信息化', '服务器及资源需求表', '资源用途|处理器|内存|存储|数量|部署位置', /服务器|算力资源|资源需求|资源配置|部署资源/, /服务器|云主机|存储|算力|显存|内存|CPU|GPU|vCPU|GB|TB/i],
  ['interface', '信息化', '系统接口及集成清单', '接口名称|来源系统|目标系统|协议或方式|交换内容|调用频率', /接口清单|系统接口|接口及集成|接口.*一览|集成清单|对接系统/, /接口|协议|交互|数据交换|集成|调用|对接|API|HTTPS/i],
  ['equipment', '工程', '施工设备投入表', '设备名称|型号规格|数量|额定功率|生产能力|用于施工部位', /施工设备|施工机[械具]|机械设备|机具投入|主要设备投入/, /施工设备|机械|机具|挖掘机|吊车|搅拌|功率|规格|施工部位/],
  ['labor', '工程', '劳动力计划表', '工种|准备阶段（人）|施工阶段（人）|收尾阶段（人）|备注', /劳动力|劳务人员|工种.*计划|用工计划/, /劳力|劳动力|工人|工种|工时|电工|焊工|木工|钢筋工|作业人员/],
  ['progress', '工程', '施工进度计划表', '施工阶段|施工内容|开始时间|结束时间|工期|节点要求', /施工进度|施工计划|工程进度|开竣工|施工工期/, /工期|日历天|天内|开工|竣工|进度|工序|施工阶段|验收/],
  ['land', '工程', '临时用地表', '用途|面积（平方米）|位置|需用时间|备注', /临时用地|临时占地|施工用地/, /用地|占地|面积|场地|堆场|临建|驻地|平方米|㎡/],
  ['organization', '工程', '施工组织附表', '施工区域|作业内容|责任班组|资源安排|质量与安全措施', /施工组织|施工安排|施工部署|施工班组/, /施工|班组|作业|质量|安全|工序|责任人|交底/],
].map(([id, group, title, fields, match, keywords]) => ({ id, group, title, columns: ['序号', ...fields.split('|')], match, keywords }));

const digest = value => createHash('sha256').update(value).digest('hex');
const width = row => row.cells.reduce((sum, c) => sum + c.span, 0);
const rowText = row => row.cells.map(c => c.text).join(' ');
const isNumber = name => /^(?:序号|编号|序|项号)$/.test(name.trim());

function identifyForm(table) {
  const { rows } = table;
  if (!rows.length || !rows[0].cells.length) return null;
  const size = rows.reduce((n, r) => Math.max(n, width(r)), 0);
  if (size < 2 || size > 32) return null;
  const embedded = rows[0].cells.length === 1 && width(rows[0]) === size;
  const start = embedded ? 1 : 0;
  if (!rows[start]) return null;
  const title = embedded ? rowText(rows[0]) : table.title;
  const names = rowText(rows[start]).replace(/\s/g, '');
  if (/应答表|偏离表|评分标准|评分细则/.test(title + names)) return null;
  const def = definitions.find(item => item.match.test(title.replace(/\s/g, ''))) ||
    definitions.find(item => item.match.test(names)) ||
    definitions.find(item => ({
      labor: /工种.*(?:阶段|劳动力)/, equipment: /设备名称.*(?:产地|制造年份|额定功率|生产能力|施工部位)/,
      interface: /接口名称.*(?:来源|协议|目标|方向)/, land: /用途.*面积.*位置.*需用时间/,
      hardware: /设备名称.*型号.*数量/, team: /岗位.*人数.*职责/,
    })[item.id]?.test(names));
  if (!def) return null;
  let head = start + 1;
  while (head < rows.length && (rows[head].header ||
    (rows[head - 1].cells.some(c => c.merge === 'restart') && rows[head].cells.some(c => c.merge === 'continue')))) head++;
  const header = rows.slice(start, head);
  const columns = Array.from({ length: size }, (_, col) => {
    const texts = header.map(r => r.cells.find(c => c.col <= col && col < c.col + c.span)?.text).filter(Boolean);
    return texts.join(' / ') || '第' + (col + 1) + '列';
  });
  const data = rows.slice(head);
  const footerAt = data.findIndex(r => /^(?:附?注[：:]|说明[：:]|合计|总计|投标人[：:]|法定代表人[：:])/.test(rowText(r).trim()));
  const body = footerAt < 0 ? data : data.slice(0, footerAt);
  const footer = footerAt < 0 ? [] : data.slice(footerAt);
  const seed = body.map(row => {
    const values = Array(size).fill('');
    for (const cell of row.cells) {
      values[cell.col] = /^(?:[_＿]{2,}|待填写|待填|请填写|[（(]待填[）)])$/.test(cell.text.trim()) ? '' : cell.text;
    }
    return values;
  });
  const serial = isNumber(columns[0]);
  return { type: def.id, group: '招标原表', source: table.source, title: title || def.title, columns, serial,
    header, body, footer, seed, widths: table.widths, notes: table.notes };
}

function builtIn(def) {
  const { title, columns, id, group } = def;
  return { title, columns, id, group, type: id, source: '内置模板', serial: true, seed: [], notes: [],
    header: [{ cells: columns.map((text, col) => ({ text, col, span: 1 })) }], body: [], footer: [] };
}

function sourceSnapshot(store) {
  const state = store.loadTechnicalPlan();
  const markdown = store.readTenderMarkdownForGeneration();
  const basis=store.readWritingBasis?.();
  const scoped = !!state.selectedBidSectionId || !!basis;
  const file = !scoped && store.getTenderSource();
  const source = file ? fs.readFileSync(file) : null;
  const chapters = contentChapters(state.outlineData?.outline);
  const signature = digest(JSON.stringify([state.selectedBidSectionId, state.tenderFile?.contentHash, state.tenderFile?.importedAt,
    digest(markdown), source && digest(source), ...(basis?[basis.id]:[]), state.globalFacts, state.techRequirements, state.projectOverview,
    chapters.map(c => [c.chapterKey, c.id, c.title, c.content])]));
  return { state, source, scoped, markdown, signature, chapters,basis,files:basis&&store.readWritingSources().files };
}

// 仅核对当前正文明确陈述的绝对值，不把招标上限、示例、区间或代码片段当作承诺。
function bodyClaims({ state, chapters }) {
  if (!state.selectedBidSectionId && state.bidSections?.length > 1) return [];
  const { decimal } = require('../../src/shared/utils/bidQuote.mjs');
  const claims = new Map();
  for (const chapter of chapters) {
    const body = chapter.content || '';
    if (!/峰|用地|占地/.test(body) || /示例|样例|参考案例|过往业绩/.test(chapter.title)) continue;
    let fence;
    const visible = body.replace(/<!--[\s\S]*?(?:-->|$)|<(?:pre|code)\b[^>]*>[\s\S]*?(?:<\/(?:pre|code)>|$)/gi,
      match => match.replace(/[^\n]/g, ' '));
    for (const [index, line] of visible.split(/\r?\n/).entries()) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
        continue;
      }
      if (fence || /^(?: {4}|\t)|[`|]|示例|例如|假设|上限|不得|不超过|第[一二三四五六七八九十\d]+标段/.test(line)) continue;
      for (const clause of line.split(/[。；;]/)) {
        const text = clause.trim().replace(/^[-*+]\s+|\*\*/g, '');
        const match = /^(?:本项目|本工程|本标段)?\s*(劳动力(?:计划|投入)?峰值(?:人数)?|(?:施工)?人员投入峰值|(?:施工)?用工峰值|劳动力高峰期(?:投入)?人数|高峰期(?:投入)?劳动力(?:人数)?|临时(?:用地|占地)(?:总面积|面积合计|面积总计|合计面积))\s*(?:为|是)?\s*[：:]?\s*([\d,.，]+)\s*(人|平方米|㎡|m²|m2|亩|公顷)$/.exec(text);
        if (!match) continue;
        const [, label, value, rawUnit] = match;
        const type = label.startsWith('临时') ? 'land' : 'labor';
        const number = decimal(value);
        if (number == null || (type === 'labor') !== (rawUnit === '人') || type === 'labor' && number % 100000000n) continue;
        const unit = /^(?:㎡|m²|m2)$/.test(rawUnit) ? '平方米' : rawUnit;
        const key = type + unit + number;
        if (!claims.has(key)) claims.set(key, {
          type, value, unit, text, source: `${chapter.id} ${String(chapter.title || '').slice(0, 60)} · 第 ${index + 1} 行`,
        });
      }
    }
  }
  return [...claims.values()];
}

async function catalog(snapshot, store) {
  const key = snapshot.signature + (snapshot.state.contentGenerationOptions?.figureTheme || '');
  const cached = parsedForms.get(store);
  if (cached?.key === key) return cached.result;
  const { tables, warning } = await extractResponseTables({ ...snapshot, classify: identifyForm });
  const originals = tables.map((t, i) => ({ ...t, id: 'original-' + i + '-' + digest(JSON.stringify(t)).slice(0, 16) }));
  const engineering = snapshot.state.contentGenerationOptions?.figureTheme === 'engineering';
  const templates = definitions.map(builtIn);
  if (engineering) templates.sort((a, b) => Number(b.group === '工程') - Number(a.group === '工程'));
  const result = { forms: [...originals, ...templates], warning, claims: bodyClaims(snapshot) };
  parsedForms.set(store, { key, result });
  return result;
}

// 只有来源相符的片段进入模型请求。单独保留工期，避免被较长的技术说明挤出。
function evidenceFor(form, snapshot) {
  const def = definitions.find(d => d.id === form.type);
  const candidates = [];
  const seen = new Set();
  const isTime = /工期|日历天|实施周期|项目周期|履约期限|交付期限|合同签订后/;
  function add(label, raw, priority) {
    const text = (raw || '').replace(/<!--[\s\S]*?-->|^```[^\n]*\n[\s\S]*?^```\s*$|!\[[^\]]*\]\([^\n]*?\)/gm, '');
    for (const line of text.split(/[\r\n]+|(?<=[。；])/)) {
      const value = line.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (value.length < 3 || seen.has(value)) continue;
      const match = def.keywords.test(value);
      const deadline = isTime.test(value) && /\d/.test(value);
      if (!match && !deadline && !def.keywords.test(label)) continue;
      seen.add(value);
      candidates.push({ label, text: value.slice(0, 520), priority: priority + (match ? 4 : 0) + (deadline ? 3 : 0), deadline });
    }
  }
  // 重复证据取首次出现的来源，优先保留招标文件的版本与定位。
  if (snapshot.basis) for (const entry of snapshot.basis.entries) add(entry.citations.join('；'),entry.text,5);
  for (const group of snapshot.state.globalFacts || []) add('项目事实 · ' + group.title, group.content, 3);
  for (const chapter of snapshot.chapters) add(chapter.id + ' ' + chapter.title, chapter.content, 2);
  add('项目概述', snapshot.state.projectOverview, 1);
  add('技术要求', snapshot.state.techRequirements, 1);
  if (!snapshot.basis) add('招标文件', snapshot.markdown, 0);
  candidates.sort((a,b) => b.priority - a.priority);
  const samples = candidates.slice(0, 40);
  const term = candidates.find(c => c.deadline);
  if (term) {
    if (samples.includes(term)) samples.splice(samples.indexOf(term), 1);
    samples.unshift(term);
  }
  let remaining = 10000;
  const evidence = [];
  for (const { label, text } of samples) {
    if (remaining < text.length) break;
    remaining -= text.length;
    evidence.push({ id: evidence.length + 1, label: label.slice(0, 100), text });
  }
  return evidence;
}

function locked(form, index, col) {
  const cells = form.body[index]?.cells;
  const cell = cells?.find(c => c.col === col);
  return (form.serial && !col) || (cells && !cell) || cell?.merge === 'continue' || !!form.seed[index]?.[col];
}

function blankRow(form, i) {
  return form.columns.map((_, col) => form.seed[i]?.[col] || (form.serial && col === 0 ? String(i + 1) : ''));
}

module.exports = { catalog, sourceSnapshot, evidenceFor, locked, blankRow };
