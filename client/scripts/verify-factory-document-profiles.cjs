const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { documentProfileFor, profilePrompt, inspectDocument } = require('../electron/services/factoryDocumentProfiles.cjs');
const { createFactoryService } = require('../electron/services/factoryService.cjs');
const { setTimeout: delay } = require('node:timers/promises');
function complete(profile) {
  return profile.sections.map((item,index)=>`## ${index+1}. ${item.title}\n本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。`).join('\n\n');
}
(async()=>{
 for (const origin of ['requirements-spec','software-design','test-design']) {
   const profile=documentProfileFor(origin);
   assert(profile.references.every((item)=>item.url.startsWith('https://')));
   assert(profilePrompt(profile,'draft').includes(profile.sections[0].title));
   assert.equal(profilePrompt(profile,'optional_example'),'');
   const good=inspectDocument(profile,complete(profile),'output-a');
   assert.equal(good.passed,true); assert.equal(good.outputId,'output-a');
   const missing=inspectDocument(profile,'# 普通正文\n存在REQ-001，不能冒充完整文档。','output-b');
   assert.equal(missing.passed,false); assert.equal(missing.checks.filter(item=>item.passed).length,0);
   assert.equal(inspectDocument(profile,'```markdown\n'+complete(profile)+'\n```','code').passed,false);
   assert.equal(inspectDocument(profile,'~~~\n'+complete(profile)+'\n~~~','tilde').passed,false);
   assert.equal(inspectDocument(profile,'<!--\n'+complete(profile)+'\n-->','comment').passed,false);
   const empty=complete(profile).replace('本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。','');
   assert.equal(inspectDocument(profile,empty,'empty').checks[0].passed,false);
   const altered=documentProfileFor(origin); altered.sections[0].title='被修改的副本';
   assert.notEqual(documentProfileFor(origin).sections[0].title,altered.sections[0].title);
 }
 const profile=documentProfileFor('requirements-spec');
 const noIds=complete(profile).replace(/REQ-001|TC-001/g,'自定义编号');
 assert(inspectDocument(profile,noIds,'custom').findings.some(item=>item.id==='requirement-ids' && item.severity==='warning'));
 const setext=complete(profile).replace('## 1. 文档控制','文档控制\n---');
 assert.equal(inspectDocument(profile,setext,'setext').passed,true);
 const emptySetext=setext.replace('本章节记录实际项目依据、约束与适用内容。REQ-001对应验收条件。TC-001为待执行用例。','');
 assert.equal(inspectDocument(profile,emptySetext,'empty-setext').checks[0].passed,false);
 assert.equal(inspectDocument(profile,complete(profile).replace('业务背景与系统边界','总体描述'),'alias').passed,true);
 const nested=complete(profile).replace('## 1. 文档控制\n','## 1. 文档控制\n### 修订说明\n');
 assert.equal(inspectDocument(profile,nested,'nested').passed,true);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'文档规范版本验证-'));
 try {
  let draftBody='# 不完整的正文\nREQ-001';
  const service=createFactoryService({app:{getPath:()=>root},aiService:{chat:async({progressLabel,messages})=>{
    if(progressLabel==='编制需求规格说明'){assert(messages[0].content.includes('需求规格说明书规范'));return draftBody;}return '# 中间产物';
  }}});
  const id=service.create({title:'规范基线',brief:'REQ-001 查询库存',templateId:'requirements-spec'});
  async function wait(){for(let n=0;n<120;n++){const task=service.get(id);if(task.status==='waiting')return task;if(task.status==='failed')throw Error(task.error);await delay(10);}throw Error('超时');}
  service.start(id); let task=await wait();
  service.review({id,reviewId:task.reviewId,decision:'approve'});task=await wait();
  const before=task.current.draft;
  assert.equal(task.documentQualities[before].passed,false);
  draftBody=complete(profile);
  service.review({id,reviewId:task.reviewId,decision:'return',target:'draft',note:'补全文档规范章节'});task=await wait();
  assert.equal(task.documentQualities[before].passed,false);
  assert.equal(task.documentQualities[task.current.draft].passed,true);
  assert.equal(task.documentProfile.version,1);
  assert.equal(task.documentProfilePinned,true);
  const saved=JSON.parse(fs.readFileSync(path.join(root,'workspace','factory',id,'task.json'),'utf-8'));
  assert.equal(saved.documentProfile.id,'srs');
  delete saved.documentProfile;
  fs.writeFileSync(path.join(root,'workspace','factory',id,'task.json'),JSON.stringify(saved),'utf-8');
  assert.equal(service.get(id).documentProfilePinned,false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'workspace','factory',id,'task.json'),'utf-8')).documentProfile,undefined);
 } finally {fs.rmSync(root,{recursive:true,force:true});}
 console.log('三类文档规范、章节缺失、空正文、代码/注释伪装、别名层级、编号提醒、规范快照、历史版本隔离及返工复查通过。');
})().catch(error=>{console.error(error);process.exitCode=1;});
