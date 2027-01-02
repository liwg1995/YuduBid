const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const sections=['modules','requirements','functions','classes','interfaces','unit_cases','integration_cases','system_cases'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = data => JSON.stringify(data,null,2)+'\n';
const safeId = /^[\p{L}\p{N}_.-]{1,90}$/u;

async function readJson(file) {
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.nlink!==1||stat.size>8*1024*1024)throw Error('请选择 8 MB 以内的本地 JSON 文件，不支持链接。');
  try{return JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));}
  catch{throw Error('无法读取 '+path.basename(file)+'，请检查文件的 JSON 格式及 UTF-8 编码。');}
}

function summary(data,source,evidence) {
  if(!data || typeof data!=='object')throw Error('未找到有效的软件基线。');
  for(const key of ['software_name','project_code','version','language','baseline_id']){
    if(typeof data[key]!=='string'||!data[key].trim()) throw Error('基线未填写 '+key+'。');
  }
  if(!safeId.test(data.project_code)||data.project_code.startsWith('.'))throw Error('项目编号只能使用文字、数字、点、下划线或短横线。');
  for(const key of sections){
    if(!Array.isArray(data[key])||(key!=='interfaces'&&!data[key].length))throw Error('基线缺少 '+key+'，请补齐后重试。');
    if(data[key].length>2000) throw Error('基线条目过多，请按子系统分别整理。');
  }
  const visit=obj=>{
    if(!obj||typeof obj!=='object')return;
    if(Object.hasOwn(obj,'id')&&(typeof obj.id!=='string'||!safeId.test(obj.id)||obj.id.startsWith('.')))throw Error('基线标识包含不可用的路径字符，或超过 90 字。');
    Object.values(obj).forEach(visit);
  };
  visit(data);
  const records=evidence?.runs??data.runs??[];
  if(!Array.isArray(records))throw Error('执行记录应为用例数组。');
  const runs=new Map(records.map(row=>[row.case_id,row]));
  const missingLogs=['unit','integration'].filter(stage=>data[stage+'_cases'].some(test=>{
    const record=runs.get(test.id);
    return !['command','console_output'].every(key=>typeof record?.[key]==='string'&&record[key].trim());
  }));
  return {softwareName:data.software_name,version:data.version,source,requirements:data.requirements.length,
    unit:data.unit_cases.length,integration:data.integration_cases.length,system:data.system_cases.length,missingLogs};
}

// 只读取证据清单明确指向的普通文件。禁止在导入 JSON 中指定外部文件、解释器、模板或命令。
async function copyEvidence(root,dest,manifest,signal) {
  if(!Array.isArray(manifest)||manifest.length>5000)throw Error('测试证据登记表无效或过大。');
  let total=0;
  const copied=new Map();
  for(const item of manifest){
    signal.throwIfAborted();
    const parts=typeof item?.path==='string'?item.path.split('/'):[];
    if(parts[0]!=='evidence'||parts.length<2||parts.some(p=>!p||p.startsWith('.')||/[\\:*?"<>|\0]/.test(p)||/[ .]$/.test(p)||p.toLowerCase()==='archive')||
      !/\.(?:txt|log|json|csv|png|jpe?g|md|xml|tap|pdf)$/i.test(item.path))throw Error('证据文件必须位于基线同级的 evidence/ 内，请检查 '+(item?.id||'未编号证据')+'。');
    if(!copied.has(item.path)){
      let file=root;
      for(const part of parts.slice(0,-1)){
        file=path.join(file,part);
        if(!(await fs.lstat(file)).isDirectory()) throw Error('证据目录不能使用链接。');
      }
      file=path.join(file,parts.at(-1));
      const info=await fs.lstat(file);
      if(!info.isFile()||info.nlink!==1||(total+=info.size)>200*1024*1024)throw Error('证据必须是普通文件，总大小不超过 200 MB。');
      const bytes=await fs.readFile(file);
      const to=path.join(dest,...parts);
      await fs.mkdir(path.dirname(to),{recursive:true});
      await fs.writeFile(to,bytes,{flag:'wx',mode:0o600});
      copied.set(item.path,sha(bytes));
    }
    if(copied.get(item.path)!==item.sha256?.toLowerCase()) throw Error('原始证据内容与登记摘要不一致，无法引用 '+item.path);
  }
}

async function stageBaseline({file,data,evidence,source,dest,signal}){
  const info=summary(data,source,evidence);
  await fs.mkdir(dest,{recursive:true,mode:0o700});
  const entries=evidence?.evidence_manifest??data.evidence_manifest??[];
  if(entries.length&&!file)throw Error('含执行记录的基线请连同原始证据一起导入。');
  try{await copyEvidence(file?path.dirname(file):'',dest,entries,signal);}
  catch(e){if(e.code==='ENOENT')throw Error('缺少基线引用的证据文件，请保留同目录 evidence 文件夹。');throw e;}
  const text=json(data);
  await fs.writeFile(path.join(dest,'baseline.json'),text,{encoding:'utf8',mode:0o600,flag:'wx'});
  if(evidence)await fs.writeFile(path.join(dest,'evidence.json'),json(evidence),{encoding:'utf8',mode:0o600,flag:'wx'});
  return {info,hash:sha(text+(evidence?json(evidence):''))};
}

async function importBaseline(file,dest,source,signal){
  const data=await readJson(file);
  let evidence;
  const companion=path.join(path.dirname(file),'evidence.json');
  if(!data.evidence_manifest?.length && !data.runs?.length && await fs.lstat(companion).catch(()=>null))evidence=await readJson(companion);
  return stageBaseline({file,data,evidence,dest,source,signal});
}

// 只合并含义一致的检查项，保留原编号。未知规则原样显示，便于核对不同版本的技能输出。
function baselineWarnings(warnings) {
  const details = {actor:'参与者',trigger:'触发条件',preconditions:'前置条件',inputs:'输入',outputs:'输出',normal_flow:'正常流程',exception_flow:'异常流程'};
  const tests = {performance:'性能',security:'安全',recovery:'恢复',interface:'接口',capacity:'容量',boundary:'边界'};
  const groups = new Map();
  function add(label, id) {
    if (!groups.has(label)) groups.set(label, new Set());
    if (id) groups.get(label).add(id);
  }
  for (const line of warnings) {
    let match = /^(.+) third-level use-case detail pending: (\w+)$/.exec(line);
    if (match && Object.hasOwn(details, match[2])) {
      add('请补充用例的' + details[match[2]], match[1]);
      continue;
    }
    match = /^(.+): recommend a matching ST category (\w+)$/.exec(line);
    if (match && Object.hasOwn(tests, match[2])) {
      add('建议补充' + tests[match[2]] + '类系统测试', match[1]);
      continue;
    }
    match = /^(.+): integration contract requires normal interface \+ fault path case$/.exec(line);
    if (match) add('请核对集成测试是否同时覆盖正常和故障路径', match[1]);
    else if ((match = /^(.+): no class; explain if intentionally external-only$/.exec(line))) {
      add('请核对未关联设计类的子模块，若只调用外部服务请说明', match[1]);
    } else if (line === 'SDD ER: multiple entities but no confirmed relationships; do not fabricate foreign keys') {
      add('请核实数据实体之间的关系，避免添加未经确认的外键。');
    } else add(line);
  }
  return Array.from(groups, ([label, ids]) => ids.size ? label + '（' + [...ids].join('、') + '）' : label);
}

module.exports={importBaseline,stageBaseline,readJson,summary,sha,baselineWarnings};
