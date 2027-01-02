// 在私有运行副本执行已核验的文档技能，模型和项目均不能指定可执行文件或命令。
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

const stages = ['unit','integration','system'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const release = '95f028cddf8b8b514517229e826e4931d559a27645c7a790bbc91504da360d61';

function checkSkill(skill) {
  if (!skill) throw Error('请在技能管理中启用一个 software-lifecycle-docs 技能。');
  const fingerprint = digest(JSON.stringify((skill.files || []).map(file => [file.path,file.hash]).sort()));
  if (fingerprint !== release) throw Error('请导入已验证的 software-lifecycle-docs 3.23.0 完整包。当前附件版本不匹配，未执行任何脚本。');
}

async function setupSkill(root, assets, skill) {
  checkSkill(skill);
  assets.materialize(root,[skill]);
  const cwd = path.join(root,'.factory-skills',skill.id+'-v'+skill.revision);
  // 3.23.0 的追踪表已映射成矩阵名，追踪说明仍用旧文档名查询，导致 SRS 错套 SDD 的说明。
  const file = path.join(cwd,'scripts','generate_docs.py');
  const text = await fs.readFile(file,'utf8');
  const before = "upstream={'SRS':'本文件子模块用例及需求项内部追踪','SDD':";
  if (!text.includes(before)) throw Error('技能追踪模板与已验证版本不一致。');
  for (const adapter of ['factory_formal_content.py','factory_formal_layout.py','factory_formal_driver.py']) {
    await fs.copyFile(path.join(__dirname,adapter),path.join(cwd,'scripts',adapter));
  }
  const saveDocument = '        run.save_document(fn.name, doc)';
  if (text.split(saveDocument).length !== 2) throw Error('无法定位技能的文档保存步骤，请复核文档技能版本。');
  const generator=text.replace(before,"upstream={'SRS_internal_function_to_requirement':'本文件子模块用例及需求项内部追踪','SDD_to_SRS':")
    .replace(saveDocument, [
      '        from factory_formal_layout import prepare_layout',
      '        prepare_layout(doc, code)',
      saveDocument,
    ].join('\n'))
    .replace('    elif cnt==4:ratios=', "    elif cnt==4 and caption_text=='执行记录来源':ratios=[.14,.16,.25,.45]\n    elif cnt==4:ratios=")
    .replace('step_rows(x, record)', 'step_rows(x, record, run)')
    .replace('stn_index_rows(tests)', 'stn_index_rows(tests, d, i)')
    .replace("title(doc,'7 测试结果')", "$&\n        para(doc,'明细按方法展开。同一用例可验证多个方法，汇总按用例编号去重。')")
    .replace("para(doc,'包括软件项、硬件与固件项、测试材料、许可证、环境安装控制、与目标环境的差异分析及人员分工。')",
      "para(doc,value(d.get('test_environment')) or '测试环境待确认。')")
    .replace("para(doc,'测试级别、测试方法、测试类别、一般测试条件、测试进展、数据记录与分析。')",
      "para(doc,f'本轮按需求标识组织 {len(d[typ])} 个系统测试用例。各项均以用例规定的观察点和判定准则为准，逐步结果见系统测试记录。')")
    .replace("'待确认',d.get('language','待确认'),'待确认',d.get('organization','待确认')",
      "x.get('safety_level') or '未定级',d['language'],x.get('line_count') or '未单独统计',d.get('organization') or '待确认'")
    .replace("para(doc,'依据实际环境差异、依赖条件及运行约束分析。')",
      "para(doc,d.get('test_environment_impact') or '结论适用于本节所列配置。变更运行平台、依赖版本或数据规模后需重新验证。')")
    .replace("para(doc,'根据已发现的问题提出建议；未执行时标识为待确认。')",
      "para(doc,d.get('test_recommendations') or '回归时优先复测本次变更涉及的设计项、边界输入及其上下游调用。')")
    .replace("para(doc,'本章应填写真实执行日期、环境、源日志文件路径、缺陷编号、修复/复测历史。无原始证据不得补写为已执行。')",
      "from factory_formal_content import execution_log\n    execution_log(doc,data,runs,evidence,d)")
    .replace("本文件如缺执行证据，仅属待执行记录/报告草稿。","执行状态以测试日志和证据对照表为准。未执行的用例不计入通过数。")
    .replace("title(doc,'7.2 关键业务链路集成测试证据',2)",
      "$&\n        table(doc, INTEGRATION_EVIDENCE_HEADERS, integration_evidence_rows(grouped['chain'], runs), '业务链路执行证据索引')")
    .replace("title(doc,'7.3 异常与恢复联动测试证据',2)",
      "$&\n        table(doc, INTEGRATION_EVIDENCE_HEADERS, integration_evidence_rows(grouped['recovery'], runs), '异常恢复执行证据索引')")
    .replace("for i,x in enumerate(grouped[cat],1):",
      "if not grouped[cat] and cat in d.get('system_test_tailoring',{}):para(doc,system_tailoring_text(d['system_test_tailoring'][cat]))\n            $&")
    .replace("for ki,x in enumerate(grouped[cat],1):",
      "if code=='STR' and not grouped[cat] and cat in d.get('system_test_tailoring',{}):para(doc,system_tailoring_text(d['system_test_tailoring'][cat]))\n            $&");
  await fs.writeFile(file,generator,'utf8');
  await require('./factoryFormalHeadings.cjs').adaptHeadings(cwd);
  // 原模板丢弃了逐步实测值。生成和复验均传入对应执行记录，未实测的步骤不能借用整例结论。
  const adapt=async(name,update)=>{
    const script=path.join(cwd,'scripts',name+'.py');
    const original=await fs.readFile(script,'utf8');
    const updated=update(original);
    if(original===updated)throw Error('技能接口不一致，无法核对 '+name);
    await fs.writeFile(script,updated,'utf8');
  };
  await adapt('system_test_content',source=>source
    .replace('def step_rows(case, record=False):','from factory_formal_content import step_observation, excluded_rows\n\ndef step_rows(case, record=False, run=None):')
    .replace("'待执行' if record else '—'", "step_observation(run,index) if record else '—'")
    .replace('def stn_index_rows(cases):','def stn_index_rows(cases, baseline, group):')
    .replace("[('待补充', '待补充', '待确认', '不适用时必须说明原因')]","excluded_rows(baseline, group)"));
  await adapt('stn_audit',source=>source.replace('stn_index_rows(cases)','stn_index_rows(cases, baseline, group_index)'));
  await adapt('system_test_appendix_audit',source=>source.replace('step_rows(case, record)',"step_rows(case, record, runs.get(case['id']))"));
  await adapt('component_test_appendix_audit',source=>source
    .replace("step_rows(case, kind == 'R')","step_rows(case, kind == 'R', run)")
    .replace("integration_evidence_rows(groups.get('interface', []), runs),\n                  rule='EVIDENCE_INDEX')",
      "$&\n            for n, cat in enumerate(('chain','recovery'),2):\n                table(f'7.{n}', INTEGRATION_EVIDENCE_HEADERS, integration_evidence_rows(groups[cat], runs), rule='EVIDENCE_INDEX')"));
  await adapt('component_test_content',source=>source
    .replace("'待执行', '待执行')","'见单元测试报告', '见报告')")
    .replace("'待执行'), '待记录')", "'待执行'), runs.get(case['id'], {}).get('actual') or '无实测记录')"));
  // 按实际子项计算宽度，不能让“等 N 项”替代完整的组成关系。
  const diagram=path.join(cwd,'scripts','reference_diagrams.py');
  const imageSource=(await fs.readFile(diagram,'utf8'))
    .replace('CW=198;', "CW=max(198, 57*max(len(m.get('submodules',[])) for m in mods)+10);")
    .replace('actual=min(4,sub_count)','actual=sub_count')
    .replace('enumerate(sublist[:4])','enumerate(sublist)')
    .replace(/            if len\(sublist\)>4:\n +_text\(dwg,'等'.*\n/,'');
  await fs.writeFile(diagram,imageSource,'utf8');
  const flows=path.join(cwd,'scripts','diagram_support.py');
  await fs.writeFile(flows,(await fs.readFile(flows,'utf8')).replace("errs=method.get('errors',[])", "errs=method.get('errors',[])\n    if isinstance(errs,str):errs=[errs]"),'utf8');
  // 每个用例有一份结果画面，另外每张已核实的原始截图都需要自己的 SEQ Figure 题注。
  const screenshots=path.join(cwd,'scripts','screenshot_audit.py');
  const script=(await fs.readFile(screenshots,'utf8'))
    .replace('if seq!=len(refs):', "expected_figures=len(refs)+sum(len(r.get('original_evidence_ids',[])) for r in refs)\n        if seq!=expected_figures:")
    .replace('!= {len(refs)}','!= {expected_figures}')
    .replace('len(doc.inline_shapes)<len(refs)','len(doc.inline_shapes)<expected_figures');
  await fs.writeFile(screenshots,script,'utf8');
  return cwd;
}

function runPython(python,cwd,args,signal,onOutput) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const env={};
    for (const key of ['PATH','Path','SystemRoot','WINDIR','HOME','USERPROFILE','LOCALAPPDATA','TMPDIR','TMP','TEMP','LANG','APPDATA','ProgramFiles']) {
      if (process.env[key]) env[key]=process.env[key];
    }
    if(process.platform==='darwin'){
      env.PATH='/opt/homebrew/bin:/usr/local/bin:'+env.PATH;
      env.DYLD_FALLBACK_LIBRARY_PATH='/opt/homebrew/lib:/usr/local/lib:/usr/lib';
    }
    const child=spawn(python,['-E','-s','-B','-X','utf8','-u',...args],{
      cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:600000,signal,
    });
    let out='',err='',overflow=false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(out.length+chunk.length>8*1024*1024){overflow=true; child.kill(); return;}
      out+=chunk;
      onOutput?.(chunk);
    });
    child.stderr.on('data',chunk=>{err=(err+chunk).slice(-6500);});
    child.on('error',reject);
    child.on('close',code=>{
      if(overflow) return reject(Error('审计输出过大，已停止处理。'));
      if(code!==0) {
        const errors=err.split('\n').filter(line=>!/^Warning: Orthogonal edges do not currently handle edge labels\./.test(line)).join('\n').trim();
        const message=errors||out.trim()||'文档进程未正常结束';
        const reason=message.includes('Traceback (most recent call last)')?message.split('\n').at(-1):message;
        return reject(Object.assign(Error(reason.slice(-900)),{stdout:out}));
      }
      resolve(out);
    });
  });
}
async function runtime(cwd,signal,review=false) {
  const venv=path.join(os.homedir(),'.local','share','openbidkit','factory-docs');
  const candidates=process.platform==='win32'?[path.join(venv,'Scripts/python.exe'),'python.exe']:
    [path.join(venv,'bin/python'),'/opt/homebrew/bin/python3','/usr/local/bin/python3','python3'];
  const probe=[
    'import sys, docx, lxml, pypdfium2',
    'from PIL.Image import Resampling',
    'from docx.oxml.table import CT_Tc',
    'if sys.version_info < (3,10) or pypdfium2.PYPDFIUM_INFO.major != 5 or not hasattr(CT_Tc, "grid_span"): sys.exit("文档复核依赖版本不兼容")',
  ].join('\n');
  let reason='';
  for(const exe of candidates){
    try{
      await runPython(exe,cwd,review ? ['-c',probe] : ['scripts/generate_docs.py','--help'],signal);
      return exe;
    }catch(error){
      signal.throwIfAborted();
      if(!reason && error.code!=='ENOENT') reason=error.message.split('\n').at(-1).slice(0,160);
    }
  }
  if(review) throw Error('逐页复核需要在工厂 Python 环境安装 python-docx、lxml、Pillow 和 pypdfium2 5.x。'+reason);
  throw Error('未找到可用的 Python 环境。请用 Python 3.10 以上版本安装技能 requirements.txt 中的依赖及 Cairo。'+reason);
}

async function auditScripts({python,cwd,directory,signal,progress}){
  const files=(await fs.readdir(directory)).filter(name=>name.endsWith('.docx'));
  const results=[];
  const checks=['format','standards','layout','frontmatter','toc','word_word_compat','diagram','screenshot'];
  const labels=['排版与样式','章节与内容','版心与表格','封面与签署页','目录与页码域','Word 兼容性','设计图','测试配图'];
  const reports=path.join(directory,'audits');
  await fs.mkdir(reports);
  for(const [i,key] of checks.entries()){
    signal.throwIfAborted();
    progress('审计'+labels[i],68+i*3);
    const args=key==='toc'?files.map(name=>path.join(directory,name)):[directory];
    if(key==='standards') {
      args.push('--baseline',path.join(directory,'baseline.json'));
      const evidence=path.join(directory,'evidence.json');
      if(await fs.stat(evidence).catch(()=>null)) args.push('--evidence',evidence);
    }
    const script='scripts/'+key+'_audit.py';
    let report;
    try{
      const json=await runPython(python,cwd,[script,...args],signal);
      report=JSON.parse(json);
    }catch(error){
      signal.throwIfAborted();
      try{report=JSON.parse(error.stdout||error.message);}catch{report={passed:false,errors:[error.message]};}
    }
    const rows=Array.isArray(report)?report:[report];
    const passed=rows.length>0&&rows.every(item=>item.passed===true);
    results.push({name:labels[i],key,passed,issues:rows.flatMap(item=>item.errors||[]).slice(0,5)});
    await fs.writeFile(path.join(reports,key+'.json'),JSON.stringify(report,null,2),'utf8');
  }
  return results;
}

async function generationFailure(directory, error) {
  // 图形引擎的警告可能淹没真正阻断生成的章节或用例，优先从本轮结构化审计取明细。
  const read=async name=>JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
  const report=await read('quality-report.json').catch(()=>null);
  if(!Array.isArray(report?.blockers) || !report.blockers.length) return error;
  const lines=[];
  for(const item of report.blockers.slice(0,4)){
    const key=item?.check;
    if(typeof key!=='string'||!/^[a-z0-9_]+$/.test(key))continue;
    const detail=await read(key.replaceAll('_','-')+'-report.json').catch(()=>null);
    const finding=detail?.findings?.find(row=>row.severity==='error');
    const reason=finding ? [finding.location,finding.object_id,finding.message].filter(Boolean).join(' ') : detail?.errors?.[0];
    lines.push([key, typeof reason==='string'?reason:'未通过'].join(' '));
  }
  return lines.length ? Error('文档审计未通过。'+lines.join('；').slice(0,780)) : error;
}

async function generate({cwd,directory,baseline,choices,signal,progress}){
  if(!stages.every(stage=>['auto','blank'].includes(choices[stage]))) throw Error('请逐项选择单元、集成和系统测试配图。');
  progress('核验 Python 和技能依赖',5);
  const python=await runtime(cwd,signal);
  const config=path.join(cwd,'choices.json');
  await runPython(python,cwd,['scripts/screenshot_choice.py','record','--source','factory_ui','--out',config,...stages.flatMap(stage=>['--'+stage,choices[stage]])],signal);
  const args=['scripts/factory_formal_driver.py',baseline,'--documents','ALL','--out',directory,
    '--template-dir','assets/templates','--screenshot-config',config,'--diagrams','auto',
    '--diagram-style','strict_reference','--pagination','deferred','--profile-times'];
  const evidence=path.join(path.dirname(baseline),'evidence.json');
  if(await fs.stat(evidence).catch(()=>null)) args.push('--evidence',evidence);
  // 具备执行记录时启用附录评审模式；设计阶段的未执行项交给质量报告逐项标注。
  const records=JSON.parse(await fs.readFile(args.includes('--evidence')?evidence:baseline,'utf8'));
  if(records.runs?.length)args.push('--srs-mode','review','--sdd-mode','review','--system-test-mode','review','--component-test-mode','review');
  progress('校验需求、设计、测试与执行证据',10);
  let count=0;
  await runPython(python,cwd,args,signal,chunk=>{
    for(const line of chunk.split('\n')){
      const code=line.match(/\b(SRS|SDD|UT[DPR]|IT[DPR]|ST[DPNR])\b/);
      if(code&&line.includes('TIMING')&&count<12)progress('编排 Word 文档 · '+code[1],14+4*++count);
    }
  }).catch(async error=>{
    signal.throwIfAborted();
    throw await generationFailure(directory,error);
  });
  signal.throwIfAborted();
  await fs.copyFile(baseline,path.join(directory,'baseline.json'));
  for(const name of ['evidence.json','evidence']){
    const source=path.join(path.dirname(baseline),name);
    if(await fs.stat(source).catch(()=>null)) await fs.cp(source,path.join(directory,name),{recursive:true});
  }
  return auditScripts({python,cwd,directory,signal,progress});
}

module.exports={generate,checkSkill,setupSkill,auditScripts,runtime,runPython};
