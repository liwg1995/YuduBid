const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const { auditFormalSuite } = require('../electron/services/factoryFormalAudit.cjs');
const { writeFormalReports, pages } = require('../electron/services/factoryFormalReport.cjs');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(),'正式文档复验-'));
const local = file=>path.join(temporary,file);
const write = (file,data)=>fs.writeFileSync(local(file),data,'utf8');
const digest = file=>createHash('sha256').update(fs.readFileSync(local(file))).digest('hex');
const save = (file,obj)=>write(file,JSON.stringify(obj));
const generation = {status:'succeeded',run_id:'run-1',exit_code:0,artifacts:{}};
const record = file=>{generation.artifacts[file] = digest(file);};
function seal() { save('generation-status.json',{current:generation,last_success:generation}); }

// 这些微型 XML 仅模拟技能交付协议。传入真实交付目录可另行只读复验实际文档。
const pairs = {
  SRS:['业务用例标识','需求项标识','FUN-01','REQ-01'],
  SDD:['SRS需求标识','SDD设计标识','REQ-01','CLS-01, M-01'],
  UT:['SDD设计标识','单元测试用例标识','M-01','UT-01'],
  IT:['SDD设计标识','集成测试用例标识','CLS-01','IT-01'],
  ST:['SRS需求标识','系统测试用例标识','REQ-01','TC-01'],
};
const titles = {SRS:'需求规格说明',SDD:'软件设计说明',UTP:'单元测试计划',UTD:'单元测试说明',UTR:'单元测试报告',
  ITP:'集成测试计划',ITD:'集成测试说明',ITR:'集成测试报告',STP:'系统测试计划',STD:'系统测试说明',STN:'系统测试记录',STR:'系统测试报告'};
const file = code=>'APP-'+code+'-'+titles[code]+'.docx';
const paragraph = text=>'<w:p><w:r><w:t>'+text+'</w:t></w:r></w:p>';
const table = (...rows)=>'<w:tbl>'+rows.map(row=>'<w:tr>'+row.map(cell=>'<w:tc>'+paragraph(cell)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
function word(code, edit = xml=>xml) {
  const [left,right,up,down]=pairs[code]||pairs[code.slice(0,2)];
  const zip=new AdmZip();
  const add = (name,xml)=>zip.addFile('word/'+name,Buffer.from(xml));
  const styles = ['Normal','Heading 1','Heading 2','Heading 3','Heading 4','Heading 5','Heading 6'].map((key,i)=>
    '<w:style><w:name w:val="'+key+'"/><w:pPr><w:spacing w:line="360"/></w:pPr><w:rPr><w:rFonts w:eastAsia="'+
    (i?'黑体':'宋体')+'"/><w:sz w:val="28"/></w:rPr></w:style>');
  add('styles.xml','<w:styles xmlns:w="w">'+styles.join('')+'</w:styles>');
  add('numbering.xml','<w:numbering xmlns:w="w"><w:abstractNum>'+'<w:lvl/>'.repeat(6)+'</w:abstractNum></w:numbering>');
  add('_rels/document.xml.rels','<Relationships/>');
  const identity='文档标识：APP-'+code+'；软件名称：例程；软件版本：V1；基线：A。';
  let body=paragraph(identity)+'<w:numPr/><w:bookmarkStart w:name="A"/><w:instrText>TOC</w:instrText>'+
    '<w:fldSimple w:instr="PAGEREF A"/><w:fldSimple w:instr="SEQ Table"/><w:sectPr><w:pgSz/></w:sectPr>';
  if (code==='STN') {
    body+=table(['测试项名称','测试项标识','追踪关系','测试范围'],['首页',down,up,'界面'])+
      table(['项目','记录内容'],['测试用例标识',down],['追踪关系',up],['用例判定','PASS'],['用例证据编号','EV-01'],['用例实际结果','已显示']);
  } else {
    body+=table([left,right],[up,down])+table([code==='SRS'?'需求标识':right,left],...down.split(', ').map(id=>[id,up]));
    if (code.endsWith('R')) body+=table(['用例标识','结论','证据引用','缺陷编号'],[down,code==='STR'?'PASS':'NOT_RUN',code==='STR'?'EV-01':'待提供','-']);
  }
  if(code==='STR'){
    body+=table(['字段','内容'],['测试标识',down],['执行结论','PASS'],['实际结果','已显示'])+
      table(['步骤','操作/输入','预期观察点','实际结果（执行记录填写）'],['1','加载','首页','PASS · 首页可见']);
  }
  add('document.xml','<w:document xmlns:w="w"><w:body>'+edit(body)+'</w:body></w:document>');
  write(file(code),zip.toBuffer());
  record(file(code));
}

function setup() {
  write('原始日志.txt','已显示');
  save('baseline.json',{
    project_code:'APP',software_name:'例程',version:'V1',baseline_id:'A',functions:[{id:'FUN-01',requirement_ids:['REQ-01']}],
    requirements:[{id:'REQ-01'}],classes:[{id:'CLS-01',methods:[{id:'M-01',requirement_ids:['REQ-01']}]}],
    unit_cases:[{id:'UT-01',method_ids:['M-01']}],integration_cases:[{id:'IT-01',design_ids:['CLS-01']}],
    system_cases:[{id:'TC-01',name:'<script>测试</script>',requirement_ids:['REQ-01'],steps:[{action:'加载'}]}],
    runs:[{case_id:'TC-01',date:'2026-12-01',executor:'测试',status:'PASS',actual:'已显示',evidence_ids:['EV-01'],
      step_results:[{step_number:1,status:'PASS',actual:'首页可见',evidence_ids:['EV-01']}]}],
    evidence_manifest:[{id:'EV-01',case_id:'TC-01',path:'原始日志.txt',kind:'log',sha256:digest('原始日志.txt')}],
  });
  save('traceability.json',{
    SRS_internal_function_to_requirement:{'FUN-01':['REQ-01']},
    SDD_to_SRS:{forward_SRS_to_SDD:{'REQ-01':['CLS-01','M-01']},reverse_SDD_to_SRS:{'CLS-01':['REQ-01'],'M-01':['REQ-01']}},
    UNIT_to_SDD:{forward_SDD_to_UNIT:{'M-01':['UT-01']},reverse_UNIT_to_SDD:{'UT-01':['M-01']}},
    INTEGRATION_to_SDD:{forward_SDD_to_INTEGRATION:{'CLS-01':['IT-01']},reverse_INTEGRATION_to_SDD:{'IT-01':['CLS-01']}},
    SYSTEM_to_SRS:{forward_SRS_to_SYSTEM:{'REQ-01':['TC-01']},reverse_SYSTEM_to_SRS:{'TC-01':['REQ-01']}},
  });
  const quality={run_id:'run-1',passed:true,exit_code:0,baseline_gate:{passed:true},outputs:Object.keys(titles).map(file)};
  for (const code of Object.keys(titles)) {
    word(code);
    const appendix={SRS:'j',SDD:'k'}[code]||{P:'d',D:'m',R:'n'}[code.at(-1)];
    const key=code==='STN'?'stn_execution':code.toLowerCase()+'_appendix_'+appendix;
    quality[key]={status:'passed',passed:true};
    save(key.replaceAll('_','-')+'-report.json',quality[key]);
  }
  save('quality-report.json',quality);
  write('README.md','测试套件');
  for (const name of ['pagination-status','source-fidelity-report','screenshot-audit-report','screenshot-choices','diagram-manifest','upstream-reuse-report']) save(name+'.json',{passed:true});
  for (const name of fs.readdirSync(temporary)) if (!['baseline.json','原始日志.txt'].includes(name)) record(name);
  seal();
}

async function main() {
  setup();
  const result=await auditFormalSuite(temporary);
  assert(result.passed,result.issues.join('\n'));
  assert.equal(result.files.length,12);
  assert.equal(result.traceLinks,6);
  assert.deepEqual(result.evidence,{verified:1,pending:2,failed:0});
  const hashes=await writeFormalReports(temporary,{...result,checks:[]});
  assert.equal(hashes.quality,digest(pages.quality));
  assert.equal(hashes.trace,digest(pages.trace));
  const matrix=fs.readFileSync(local(pages.trace),'utf8');
  assert.match(matrix,/&lt;script&gt;测试/);
  assert.doesNotMatch(matrix,/<script>/);
  // 重签破坏后的文件，证明还会检查 DOCX 本体，不能只依赖生成清单。
  word('SRS',xml=>xml.replace('软件版本：V1','软件版本：V2'));
  word('UTP',xml=>xml.replace('PAGEREF A','PAGEREF B'));
  word('ITD',xml=>xml.replace('IT-01','IT-X'));
  word('STN',xml=>xml.replace('PASS','FAIL'));
  word('STR',xml=>xml.replace('PASS · 首页可见','待执行'));
  word('UTR',xml=>xml.replace('SEQ Table','纯文本'));
  write(file('STD'),'broken');record(file('STD'));
  fs.unlinkSync(local(file('ITP')));
  write('原始日志.txt','已被替换');
  write('README.md','摘要变化');
  seal();
  const invalid=await auditFormalSuite(temporary);
  assert.equal(invalid.passed,false);
  const issues=invalid.issues.join('\n');
  assert.match(issues,/STR.*第 1 步/);
  for (const message of [/SRS.*版本/,/UTP.*书签/,/ITD.*追踪关系/,/STN.*测试结论/,/UTR.*题注/,/ITP.*缺失/,/STD.*损坏/,/TC-01.*证据/,/README.*摘要/]) assert.match(issues,message);
  save('generation-status.json',{current:{...generation,status:'failed'},last_success:generation});
  assert.match((await auditFormalSuite(temporary)).issues.join(),/最新一轮/);
  console.log('12 份 Word 复验通过，覆盖正反向追踪、文档身份、书签、题注、结论、证据、缺件、损坏和旧产物。');
  if (process.argv[2]) {
    const real=await auditFormalSuite(path.resolve(process.argv[2]));
    assert(real.passed,real.issues.join('\n'));
    console.log('实物复验通过',real.files.length,'份文档',real.traceLinks,'组关联',real.evidence);
  }
}

main().catch(error=>{console.error(error);process.exitCode=1})
  .finally(()=>fs.rmSync(temporary,{recursive:true,force:true}));
