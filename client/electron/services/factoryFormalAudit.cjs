// 在后台工作线程复验实际交付字节。生成器的成功状态不替代正文、版式和追踪核对。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const AdmZip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');

const titles = {
  SRS: '需求规格说明', SDD: '软件设计说明',
  UTP: '单元测试计划', UTD: '单元测试说明', UTR: '单元测试报告',
  ITP: '集成测试计划', ITD: '集成测试说明', ITR: '集成测试报告',
  STP: '系统测试计划', STD: '系统测试说明', STN: '系统测试记录', STR: '系统测试报告',
};
const codes = Object.keys(titles);

function readLocal(directory, name) {
  if (typeof name !== 'string' || name.includes('\0') || name.includes(':')) throw Error('路径无效');
  let file = directory;
  for (const part of name.split(/[\\/]/)) {
    if (!part || part === '.' || part === '..') throw Error('路径超出交付目录');
    file = path.join(file, part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('不能引用符号链接');
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || !stat.size) throw Error('不是有效文件');
  return fs.readFileSync(file);
}

function readJson(directory, name) {
  try {
    const data = JSON.parse(readLocal(directory, name).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
    return data;
  } catch { throw Error(name + ' 缺失或内容无效'); }
}

const sha256 = data => createHash('sha256').update(data).digest('hex');
const splitIds = s => String(s || '').split(/[,，；;]/).map(v => v.trim()).filter(Boolean);
const same = (a,b) => Array.isArray(a) && Array.isArray(b)
  && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// 先从原始基线重建四类直接关系和 SRS 内部映射，随后对比清单和 Word 两端的每一行。
function buildTrace(baseline, trace, issues) {
  const owners = new Set();
  const maps = {};
  function register(code, source, target, columns, pairs, required = []) {
    const forward = new Map(), reverse = new Map();
    const allowed = new Set(required);
    for (const [downstream, links] of pairs) {
      if (!downstream || owners.has(downstream)) issues.push(code + ' 有重复或缺失的条目标识 ' + downstream);
      owners.add(downstream);
      const ids = [...new Set(links)];
      if (!ids.length) issues.push(code + ' 条目 ' + downstream + ' 没有上游依据');
      reverse.set(downstream, ids);
      for (const id of ids) {
        if (!allowed.has(id)) issues.push(code + ' 引用了未知上游 ' + id);
        if (!forward.has(id)) forward.set(id, []);
        forward.get(id).push(downstream);
      }
    }
    if (!reverse.size) issues.push(code + ' 无追踪条目');
    if (code !== 'IT' && code !== 'SRS') {
      for (const id of allowed) if (!forward.has(id)) issues.push(id + ' 缺少 ' + code + ' 覆盖');
    }
    const key = target + '_to_' + source;
    if (code === 'SRS') {
      // SRS JSON 仅存业务用例到需求的方向，Word 另有反向矩阵。
      compareMatrix(reverse, Object.entries(trace.SRS_internal_function_to_requirement || {}), issues, 'SRS 用例清单');
      maps.SRS = { forward:reverse, reverse:forward, columns };
    } else {
      compareMatrix(forward, Object.entries(trace[key]?.['forward_' + source + '_to_' + target] || {}), issues, key + ' 正向清单');
      compareMatrix(reverse, Object.entries(trace[key]?.['reverse_' + key] || {}), issues, key + ' 逆向清单');
      maps[code] = { forward, reverse, columns };
    }
  }
  const requirements = baseline.requirements.map(item=>item.id);
  for (const id of requirements) {
    if (!id || owners.has(id)) issues.push('需求编号缺失或重复 ' + id);
    owners.add(id);
  }
  register('SRS', null, null, ['业务用例标识', '需求项标识'], baseline.functions.map(fn=>[fn.id,
    [...fn.requirement_ids || [], ...baseline.requirements.filter(r=>r.function_id===fn.id).map(r=>r.id)],
  ]), requirements);
  const design = [], methods = [];
  for (const cls of baseline.classes) {
    const refs = [...cls.requirement_ids || []];
    for (const method of cls.methods || []) {
      refs.push(...method.requirement_ids || []);
      design.push([method.id, method.requirement_ids || []]);
      methods.push(method.id);
    }
    design.push([cls.id, refs]);
  }
  for (const item of [...baseline.interfaces || [], ...baseline.design_decisions || [], ...baseline.data_entities || []]) {
    design.push([item.id, item.requirement_ids || []]);
  }
  for (const metric of baseline.performance_metrics || []) design.push([metric.id, [metric.requirement_id]]);
  register('SDD','SRS','SDD',['SRS需求标识','SDD设计标识'],design,requirements);
  register('UT','SDD','UNIT',['SDD设计标识','单元测试用例标识'],
    baseline.unit_cases.map(c=>[c.id,[...c.method_ids || [], ...c.design_ids || []]]),methods);
  register('IT','SDD','INTEGRATION',['SDD设计标识','集成测试用例标识'],
    baseline.integration_cases.map(c=>[c.id,[...c.interface_ids || [], ...c.design_ids || []]]),design.map(([id])=>id));
  register('ST','SRS','SYSTEM',['SRS需求标识','系统测试用例标识'],
    baseline.system_cases.map(c=>[c.id,c.requirement_ids || []]),requirements);
  return maps;
}

function compareMatrix(expected, rows, issues, label) {
  const remaining = new Set(expected.keys());
  for (const [id, links] of rows) {
    if (!remaining.delete(id) || !same(links,expected.get(id))) {
      issues.push(label + ' 的 ' + id + ' 追踪关系与基线不一致');
      return;
    }
  }
  if (remaining.size) issues.push(label + ' 遗漏 ' + [...remaining].slice(0,4).join('、'));
}

function inspectEvidence(directory, baseline, evidence, report) {
  const registry = new Map(), digests = new Map();
  const runs = new Map((evidence.runs ?? baseline.runs ?? []).map(run=>[run.case_id,run]));
  for (const item of evidence.evidence_manifest ?? baseline.evidence_manifest ?? []) {
    if (!item.id || registry.has(item.id)) report.issues.push('执行证据编号缺失或重复 ' + item.id);
    registry.set(item.id,item);
  }
  function verified(record, id, step) {
    if (!record.actual?.trim() || !Array.isArray(record.evidence_ids) || !record.evidence_ids.length) return false;
    return record.evidence_ids.every(key=>{
      const file = registry.get(key);
      if (!file || file.case_id !== id || file.is_execution_evidence === false ||
          !file.kind || /^(illustration|synthetic|mock|placeholder|expected_visual|design_illustration)$/i.test(file.kind.trim()) ||
          (step && file.step_number != null && file.step_number !== step)) return false;
      try {
        if (!digests.has(file.path)) digests.set(file.path,sha256(readLocal(directory,file.path)));
        return digests.get(file.path) === file.sha256?.toLowerCase();
      } catch { return false; }
    });
  }
  const cases = [...baseline.unit_cases,...baseline.integration_cases,...baseline.system_cases];
  for (const test of cases) {
    const run = runs.get(test.id);
    if (!run || ['NOT_RUN','BLOCKED'].includes(run.status)) { report.evidence.pending++; continue; }
    const seen = new Set();
    const validSteps = (run.step_results || []).every(step=>{
      const n = step.step_number;
      if (!Number.isInteger(n) || n<1 || n>test.steps?.length || seen.has(n)) return false;
      seen.add(n);
      return (step.status==='PASS' || (step.status==='FAIL' && run.status==='FAIL')) && verified(step,test.id,n);
    });
    if (!['PASS','FAIL'].includes(run.status) || !run.date || !run.executor || !verified(run,test.id) || !validSteps) {
      report.issues.push(test.id + ' 缺少可核验的执行记录，或证据归属、摘要不匹配');
    } else {
      report.evidence.verified++;
      if (run.status === 'FAIL') report.evidence.failed++;
    }
  }
  if (report.evidence.pending) report.warnings.push(report.evidence.pending + ' 条用例尚无执行结论');
  if (report.evidence.failed) report.warnings.push(report.evidence.failed + ' 条用例实测失败，请核对报告');
  return runs;
}

function parseXml(zip, name) {
  const entry = zip.getEntry(name);
  if (!entry || entry.header.size > 64*1024*1024) throw Error(name + ' 缺失或过大');
  const xml = entry.getData().toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('不接受包含自定义实体的 XML');
  const invalid = () => {throw Error(name + ' 无法解析');};
  return new DOMParser({errorHandler:{warning:invalid,error:invalid,fatalError:invalid}}).parseFromString(xml,'application/xml');
}
const all = (node,tag)=>Array.from(node.getElementsByTagName(tag));
const value = (node,tag,attr='w:val')=>node.getElementsByTagName(tag).item(0)?.getAttribute(attr);
const textOf = node=>all(node,'w:t').map(t=>t.textContent).join('').trim();

function inspectLayout(zip, xml, issues) {
  const styles = parseXml(zip,'word/styles.xml');
  const numbering = parseXml(zip,'word/numbering.xml');
  const standard = new Map(all(styles,'w:style').map(n=>[value(n,'w:name')?.toLowerCase(),n]));
  for (const key of ['normal','heading 1','heading 2','heading 3','heading 4','heading 5','heading 6']) {
    const node = standard.get(key);
    if (!node || value(node,'w:rFonts','w:eastAsia') !== (key==='normal'?'宋体':'黑体') ||
        value(node,'w:sz') !== '28' || value(node,'w:spacing','w:line') !== '360') {
      issues.push(key + ' 的字体、字号或行距不符合正式文档规则');
    }
  }
  if (!all(numbering,'w:abstractNum').some(n=>all(n,'w:lvl').length>=6) || !all(xml,'w:numPr').length) {
    issues.push('章节未使用六级自动编号');
  }
  const fields = [...all(xml,'w:instrText').map(v=>v.textContent),...all(xml,'w:fldSimple').map(v=>v.getAttribute('w:instr'))];
  if (!['TOC','PAGEREF','SEQ'].every(tag=>fields.some(s=>s.trim().split(/\s+/)[0]===tag))) issues.push('缺少可更新的目录、页码或题注域');
  const bookmarks = new Set(all(xml,'w:bookmarkStart').map(n=>n.getAttribute('w:name')));
  if (fields.some(f=>/^\s*PAGEREF\s/.test(f)&&!bookmarks.has(f.trim().split(/\s+/)[1]))) issues.push('目录页码引用了不存在的书签');
  if (!all(xml,'w:sectPr').length || !all(xml,'w:pgSz').length) issues.push('缺少页面设置');
  if (all(xml,'wp:anchor').length) issues.push('含有浮动图片，请使用嵌入布局');
  const rels = all(parseXml(zip,'word/_rels/document.xml.rels'),'Relationship');
  const images = new Map(rels.filter(r=>r.getAttribute('Type').endsWith('/image')).map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));
  for (const embed of all(xml,'a:blip')) {
    const target = images.get(embed.getAttribute('r:embed'));
    if (!target || !zip.getEntry(path.posix.join('word',target))?.header.size) { issues.push('正文引用的图片缺失'); break; }
  }
  return images;
}

// 用例可能出现在多项方法下，逐处比对真实嵌入的图片和相邻题注，不能只核对数量。
function inspectPictures(zip,xml,images,file,runs,context) {
  const {code,issues}=file;
  const stage={UTR:'unit',ITR:'integration',STN:'system',STR:'system'}[code];
  if (!stage || context.modes?.[stage]!=='auto') return;
  const {directory,registry,choices}=context;
  const expected=[];
  const compact=s=>s.replace(/\s/g,'');
  for (const item of choices.items.filter(x=>x.document_code===code)) {
    const id=item.case_id;
    const run=runs.get(id);
    const image=readLocal(directory,item.image_path);
    expected.push({id,hash:sha256(image)});
    if(stage!=='system' && run?.command && run.console_output) {
      const lines=readJson(directory,item.image_check_path).layout.text.slice(1).map(row=>row.text);
      if(compact(lines.join(''))!==compact('$'+run.command+run.console_output)) {
        issues.push(id+' 命令行配图与实测输出不一致');
      }
    }
    if(stage==='system') {
      for(const key of run?.evidence_ids || []) {
        const ref=registry.get(key);
        if(ref?.kind==='screenshot' && ref.case_id===id) {
          expected.push({id,hash:ref.sha256.toLowerCase(),description:ref.description});
        }
      }
    }
  }
  const paragraphs=all(xml,'w:p');
  for(const [index,p] of paragraphs.entries()) {
    const embed=value(p,'a:blip','r:embed');
    if(!embed)continue;
    const target=images.get(embed);
    const entry=target?.startsWith('media/') && zip.getEntry('word/'+target);
    const caption=paragraphs[index+1] ? textOf(paragraphs[index+1]) : '';
    if(!entry || !caption.startsWith('图'))continue;
    const hash=sha256(entry.getData());
    const at=expected.findIndex(ref=>ref.hash===hash && caption.split(/\s+/).includes(ref.id)
      && (!ref.description || caption.includes(ref.description)));
    if(at>=0)expected.splice(at,1);
    else issues.push('未匹配到原件或用例的测试配图 '+caption.slice(0,70));
  }
  if(expected.length)issues.push('测试配图与用例、原件或题注不一致 '+expected.slice(0,4).map(x=>x.id).join('、'));
}

function inspectTables(xml, code, matrix, runs, issues) {
  const tables = all(xml,'w:tbl').map(table=>{
    const [header,...rows] = all(table,'w:tr').map(row=>Array.from(row.childNodes)
      .filter(node=>node.nodeName==='w:tc').map(textOf));
    return {header,rows};
  });
  function rowsWith(header) {
    return tables.filter(t=>t.header?.join('|')===header.join('|')).flatMap(t=>t.rows);
  }
  if (code !== 'STN') {
    const columns = matrix.columns;
    const backward = code==='SRS' ? ['需求标识','业务用例标识'] : [...columns].reverse();
    const pairs = header=>rowsWith(header).map(([key,links])=>[key,splitIds(links)]);
    compareMatrix(matrix.forward,pairs(columns),issues,'正向追踪表');
    compareMatrix(matrix.reverse,pairs(backward),issues,'逆向追踪表');
  }
  if (!['UTR','ITR','STN','STR'].includes(code)) return;
  let results;
  if (code==='STN') {
    // 原始记录没有独立的正反矩阵。分别核对分类清单和逐项记录的真实引用。
    const summary = rowsWith(['测试项名称','测试项标识','追踪关系','测试范围'])
      .filter(row=>row[1]!=='待补充' && row[1]!=='—').map(row=>[row[1],splitIds(row[2])]);
    compareMatrix(matrix.reverse,summary,issues,'系统测试项清单');
    const records = tables.filter(t=>t.header?.join('|')==='项目|记录内容').map(t=>Object.fromEntries(t.rows));
    compareMatrix(matrix.reverse,records.map(row=>[row['测试用例标识'],splitIds(row['追踪关系'])]),issues,'逐项记录');
    results = records.map(row=>[row['测试用例标识'],row['用例判定'],row['用例证据编号'],row['用例实际结果']]);
  } else {
    results = rowsWith(['用例标识','结论','证据引用','缺陷编号']);
    const detailed=new Set();
    for (const [index,table] of tables.entries()) {
      if (table.header?.join('|')!=='字段|内容') continue;
      const fields=Object.fromEntries(table.rows);
      const id=fields['测试标识'];
      const run=runs.get(id);
      if(!run || !['PASS','FAIL'].includes(run.status))continue;
      detailed.add(id);
      if(fields['实际结果']!==run.actual.trim() || fields['执行结论']!==run.status) {
        issues.push(id+' 详细测试结果与执行记录不一致');
      }
      const steps=tables[index+1]?.rows || [];
      for(const step of run.step_results || []) {
        const row=steps[step.step_number-1];
        if(row?.[0]!==String(step.step_number) || row[3]!==step.status+' · '+step.actual.trim()) {
          issues.push(id+' 第 '+step.step_number+' 步与实测记录不一致');
        }
      }
    }
    for(const id of matrix.reverse.keys()) {
      if(runs.get(id)?.step_results?.length && !detailed.has(id))issues.push(id+' 缺少步骤实测明细');
    }
  }
  const missing = new Set(matrix.reverse.keys());
  for (const [id,status,evidence,actual] of results) {
    const run = runs.get(id);
    if (!missing.delete(id) || status!==(run?.status ?? 'NOT_RUN') ||
        (run?.evidence_ids?.length && !same(splitIds(evidence),run.evidence_ids)) ||
        (code==='STN' && run?.actual && actual!==run.actual.trim())) {
      issues.push(id + ' 的测试结论、实测内容或证据编号与执行记录不一致');
      break;
    }
  }
  if (missing.size) issues.push('测试报告缺少 ' + [...missing].slice(0,4).join('、'));
}

function inspectWord(data, file, baseline, matrix, runs, context) {
  const {code,issues} = file;
  const zip = new AdmZip(data);
  const xml = parseXml(zip,'word/document.xml');
  const expected = '文档标识：'+baseline.project_code+'-'+code+'；软件名称：'+baseline.software_name+
    '；软件版本：'+baseline.version+'；基线：'+baseline.baseline_id+'。';
  const paragraphs = all(xml,'w:p').map(textOf);
  if (xml.documentElement.nodeName!=='w:document' || !paragraphs.includes(expected)) issues.push('正文标识、软件名称、版本或基线不一致');
  if (code==='SRS' && paragraphs.some(t=>t.startsWith('追踪依据：软件设计说明追踪需求规格说明'))) issues.push('需求规格说明误用了设计说明的追踪依据');
  const images=inspectLayout(zip,xml,issues);
  inspectPictures(zip,xml,images,file,runs,context);
  inspectTables(xml,code,matrix,runs,issues);
}

function inspectSuite(directory, report) {
  const { issues, warnings } = report;
  const status = readJson(directory,'generation-status.json');
  const { current } = status;
  if (current?.status!=='succeeded' || current.exit_code!==0 || !current.run_id ||
      current.run_id!==status.last_success?.run_id || current.unreadable_artifacts?.length) {
    issues.push('最新一轮生成未完整成功，不能沿用旧文件');
    return;
  }
  report.runId = current.run_id;
  const quality = readJson(directory,'quality-report.json');
  if (quality.run_id!==current.run_id || quality.passed!==true || quality.exit_code!==0 ||
      quality.blockers?.length || quality.errors?.length || quality.baseline_gate?.passed!==true) {
    issues.push('质量报告与本轮不匹配或存在阻断项');
  }
  const baseline = readJson(directory,'baseline.json');
  if (!['project_code','software_name','version','baseline_id'].every(k=>typeof baseline[k]==='string' && baseline[k].trim())) {
    throw Error('基线未提供项目代号、名称、版本或基线编号');
  }
  const trace = buildTrace(baseline,readJson(directory,'traceability.json'),issues);
  report.traceLinks = Object.values(trace).reduce((sum,{forward})=>sum+[...forward.values()].reduce((n,ids)=>n+ids.length,0),0);
  const evidence = fs.existsSync(path.join(directory,'evidence.json')) ? readJson(directory,'evidence.json') : {};
  const runs = inspectEvidence(directory,baseline,evidence,report);
  const context={directory,modes:quality.screenshot_modes,choices:readJson(directory,'screenshot-choices.json'),
    registry:new Map((evidence.evidence_manifest ?? baseline.evidence_manifest ?? []).map(x=>[x.id,x]))};
  const required = ['quality-report.json','traceability.json','README.md','pagination-status.json','source-fidelity-report.json',
    'screenshot-audit-report.json','screenshot-choices.json','diagram-manifest.json','upstream-reuse-report.json'];
  for (const name of required) {
    if (!Object.hasOwn(current.artifacts,name)) issues.push('本轮未登记 ' + name);
  }
  for (const name of ['screenshot-audit-report.json','source-fidelity-report.json','upstream-reuse-report.json']) {
    if (readJson(directory,name).passed!==true) issues.push(name + ' 未通过');
  }
  if (quality.screenshot_confirmed_by_user===false) warnings.push('测试配图方式尚未确认');
  if (quality.pagination?.rendering_performed===false) warnings.push('未渲染页面的原件需先用 Word 或 WPS 复核。若已生成终稿，请以终稿的逐页报告为准。');
  if (quality.reference_parity?.private_profiles_supplied===false) warnings.push('使用技能内置模板，未提供项目私有原稿用于逐项比对');
  else if (quality.reference_parity?.full_match===false) warnings.push('原件结构对照仍有差异，请查看原件对照报告');
  if (!baseline.organization?.trim()) warnings.push('签发前请补充编制单位，并由实际责任人签署');
  let findings = 0;
  for (const file of report.files) {
    const {code} = file;
    file.name = baseline.project_code+'-'+code+'-'+titles[code]+'.docx';
    if (path.basename(file.name)!==file.name || /[\\/:]/.test(file.name)) throw Error('项目代号不能包含路径');
    const appendix = {SRS:'j',SDD:'k'}[code] || {P:'d',D:'m',R:'n'}[code.at(-1)];
    const key = code==='STN' ? 'stn_execution' : code.toLowerCase()+'_appendix_'+appendix;
    const name = key.replaceAll('_','-')+'-report.json';
    if (!Object.hasOwn(current.artifacts,name) || !['passed','passed_with_findings'].includes(quality[key]?.status)) {
      file.issues.push('缺少有效的章节内容审计');
    } else {
      const detail = readJson(directory,name);
      if (detail.status!==quality[key].status || detail.passed===false) file.issues.push('章节审计结果不一致');
      if (detail.status==='passed_with_findings') findings++;
    }
  }
  if (findings) warnings.push(findings+' 份文档有待确认内容，详见各文档的章节审计');
  if (!same(quality.outputs,report.files.map(f=>f.name))) issues.push('质量报告未列出同版本的全套文档');
  const filesByName = new Map(report.files.map(file=>[file.name,file]));
  for (const [name,hash] of Object.entries(current.artifacts)) {
    const file = filesByName.get(name);
    try {
      const data = readLocal(directory,name);
      if (sha256(data)!==hash) (file?.issues || issues).push(name+' 与生成记录的文件摘要不符');
      if (file) {
        file.bytes = data.length;
        inspectWord(data,file,baseline,trace[file.code] || trace[file.code.slice(0,2)],runs,context);
      } else if (/\.docx$/i.test(name)) issues.push('本轮包含非预期文档 '+name);
    } catch {
      (file?.issues || issues).push(name+' 文件缺失、损坏或不可读');
    }
  }
  for (const file of report.files) {
    if (!Object.hasOwn(current.artifacts,file.name)) file.issues.push('最新一轮未生成此文档');
  }
}

async function auditFormalSuite(directory) {
  const files = codes.map(code=>({code,name:'',bytes:0,issues:[]}));
  const report = {passed:false,files,issues:[],warnings:[],runId:'',traceLinks:0,evidence:{verified:0,pending:0,failed:0}};
  try {
    inspectSuite(directory,report);
  } catch (error) {
    report.issues.push(error.code || error instanceof TypeError ? '交付目录、基线或追踪数据格式不正确' : error.message);
  }
  for (const file of files) for (const issue of file.issues) report.issues.push(file.code+' · '+issue);
  report.passed = !report.issues.length;
  return report;
}

module.exports = { auditFormalSuite };
