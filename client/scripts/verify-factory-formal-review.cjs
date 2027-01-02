// Offline integration test. Keep the real service, state storage, publication and report writer.
// Only Office, Python and the desktop shell are replaced. No installed suite or model is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const office = require('../electron/services/factoryOffice.cjs');
const runner = require('../electron/services/factoryFormalRunner.cjs');
const {sha} = require('../electron/services/factoryFormalBaseline.cjs');
const {createFactoryFormal} = require('../electron/services/factoryFormal.cjs');

const codes = ['SRS','SDD','UTP','UTD','UTR','ITP','ITD','ITR','STP','STD','STN','STR'];
const pages = code => code === 'SRS' ? 3 : 2;
const json = async file => JSON.parse(await fs.readFile(file,'utf8'));

async function until(check) {
  for (let i=0; i<500; i++) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail('等待文档复核或临时目录清理超时。');
}

test('软件工厂 · 正式文档原件保护、逐页复核与终稿交付', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'工厂 复核-'));
  const id = randomUUID(), runId = randomUUID();
  const root = path.join(tmp,'workspace','factory-formal',id);
  const directory = path.join(root,'runs',runId);
  const skill = {id:randomUUID(),revision:1};
  const task = {reviewedSourceHash:'sig',round:1,status:'completed',roles:[],artifacts:[]};
  const opened = [];
  const deps = {
    app:{getPath:()=>tmp},
    requirements:{deliverableSource:()=>task,assets:{lifecycleSkill:()=>skill}},
    shell:{openPath:async file=>{opened.push(file);return '';}},
  };
  const service = createFactoryFormal(deps);
  t.after(async () => {
    service.dispose();
    await until(async ()=>!(await fs.readdir(root)).some(name=>name.startsWith('work-')));
    await fs.rm(tmp,{recursive:true,force:true});
  });
  const state = {
    id,runId,inputId:randomUUID(),version:sha(JSON.stringify(['sig',1,[],skill.id,1])),
    status:'completed',progress:100,output:directory,files:[],issues:[],checksums:{},
    warnings:['未渲染页面，请复核','签署待定'],traceLinks:117,
  };
  await fs.mkdir(directory,{recursive:true});
  for (const code of codes) {
    const name = '工单台 '+code+'.docx';
    await fs.writeFile(path.join(directory,name),code,'utf8');
    state.files.push({code,name,bytes:code.length,issues:[]});
    state.checksums[code] = sha(code);
  }
  await fs.writeFile(path.join(root,'state.json'),JSON.stringify(state),'utf8');

  let engines = [], scenario = '';
  const calls = [];
  const warnings = [];
  const warn = console.warn;
  t.mock.method(console,'warn',(tag,...args)=>{
    if (tag==='[factory-review]' || tag==='[factory-office]') warnings.push(args[0]);
    else warn(tag,...args);
  });
  t.mock.method(office,'availableEngines',async ()=>engines);
  t.mock.method(office,'renderPdf',async ({engine,input,output,signal})=>{
    const code = path.basename(path.dirname(input));
    calls.push({engine,code});
    if (scenario==='cancel') {
      signal.throwIfAborted();
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    }
    if (scenario==='fallback' && engine==='word' && code==='SDD') throw Error('模拟 Word 无法导出');
    await fs.writeFile(output,'%PDF-'+engine+' '+await fs.readFile(input,'utf8'),'utf8');
    return {engine,version:'1.0',pages:pages(code)+(scenario==='mismatch'?1:0)};
  });
  t.mock.method(runner,'checkSkill',value=>assert.equal(value,skill));
  t.mock.method(runner,'runtime',async ()=> 'mock-python');
  t.mock.method(runner,'runPython',async (python,cwd,args)=>{
    const [script,mode,original,input,...options] = args;
    assert.equal(script,'factory_finalize.py');
    assert.equal(python,'mock-python');
    if (mode==='prepare') {
      const [code] = options;
      await fs.copyFile(original,input);
      return JSON.stringify({changes:code==='SRS'?['调整封面']:[]});
    }
    assert.equal(mode,'check');
    const [pdf,next,thumbs,code,round] = options;
    assert.equal(await fs.readFile(original,'utf8'),code);
    assert.equal(await fs.readFile(pdf,'utf8'),'%PDF-'+path.basename(cwd)+' '+await fs.readFile(input,'utf8'));
    if (round==='1' || scenario==='unstable') {
      await fs.writeFile(next,code+' 终稿 '+path.basename(cwd),'utf8');
      return JSON.stringify({pages:pages(code),changes:['按实际分页更新目录']});
    }
    const pageChecks = [];
    await fs.mkdir(thumbs,{recursive:true});
    for (let i=1; i<=pages(code); i++) {
      await fs.writeFile(path.join(thumbs,code+'-'+i+'.jpg'),'thumbnail');
      pageChecks.push({physicalPage:i,pageNumber:i,issues:[]});
    }
    if (scenario==='page-error') pageChecks.at(-1).issues.push('图注跨页');
    return JSON.stringify({
      pages:pages(code),pageChecks,changes:[],issues:[],tableCount:1,figureCount:0,
      tocMatches:scenario!=='toc-error',cacheMatches:true,tocChecked:1,
      headings:[{title:'1 <概述>',physicalPage:2,page:2}],
    });
  });

  async function start(mode,engine='auto') {
    scenario = mode;
    calls.length = 0;
    const launched = await service.review({id,engine});
    assert.equal(launched.status,'running');
    assert.equal(launched.review.requested,engine);
  }
  async function finish() {
    await until(async ()=>(await service.status(id)).status!=='running' &&
      !(await fs.readdir(root)).some(name=>name.startsWith('work-')));
    const result = await service.status(id);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.progress,100);
    assert.equal(result.traceLinks,117);
    assert.ok(!('checksums' in result || 'final' in result));
    return result;
  }
  async function pending(reason) {
    const result = await finish();
    assert.equal(result.review.status,'pending');
    assert.match(result.review.message,reason);
    assert.equal(result.output,directory);
    assert.deepEqual(result.warnings,state.warnings);
    await assert.rejects(service.open({id,code:'pages'}),/没有复核通过/);
    await assert.rejects(service.open({id,code:'final'}),/没有复核通过/);
  }
  const published = async ()=>(await fs.readdir(directory)).filter(name=>name.startsWith('复核终稿-'));

  await assert.rejects(service.review({id,engine:'off'}),/Word 或 WPS/);
  await start('offline');
  await pending(/未检测到/);
  assert.equal(calls.length,0);
  await service.open({id,code:'SRS'});
  const original = path.join(directory,state.files[0].name);
  assert.equal(opened.pop(),original);

  engines = ['word','wps'];
  await start('cancel','word');
  await until(()=>calls.length>0);
  // A second service instance reads only the durable checkpoint, as after a restart.
  const checkpoint = await createFactoryFormal(deps).status(id);
  assert.equal(checkpoint.review.status,'pending');
  assert.equal(checkpoint.output,directory);
  await assert.rejects(service.review({id}),/重复开始/);
  await service.cancel(id);
  await pending(/已停止复核/);
  assert.ok(warnings.some(entry=>entry.id===id && entry.code==='CANCELLED'));
  assert.equal(calls.length,1);

  for (const [mode,reason,count] of [
    ['mismatch',/页数不一致/,1], ['page-error',/复核未通过/,2],
    ['toc-error',/复核未通过/,2], ['unstable',/页码仍有变化/,4],
  ]) {
    await start(mode);
    await pending(reason);
    assert.equal(calls.length,count);
    assert.ok(calls.every(call=>call.engine==='word'),'内容错误不能切换引擎绕过检查');
  }
  await start('fallback','word');
  await pending(/无法导出/);
  assert.ok(calls.every(call=>call.engine==='word'));
  assert.deepEqual(await published(),[]);

  await start('fallback');
  const passed = await finish();
  assert.deepEqual(passed.review,{status:'passed',requested:'auto',engine:'wps',pages:25,repairs:1});
  assert.deepEqual(passed.warnings,['签署待定']);
  assert.deepEqual(passed.files.map(file=>file.pages), codes.map(pages));
  assert.deepEqual(calls.filter(c=>c.engine==='wps').map(c=>c.code),codes.flatMap(code=>[code,code]));
  assert.equal((await published()).length,1);
  const folder = passed.output;
  const report = await json(path.join(folder,'复核记录.json'));
  assert.equal(report.runId,runId);
  assert.equal(report.pages,25);
  assert.deepEqual(report.files.map(file=>file.code),codes);
  for (const file of report.files) {
    assert.equal(file.passes.length,2);
    assert.ok(file.passes.every(pass=>pass.engine==='wps'));
    assert.equal(await fs.readFile(path.join(folder,file.name),'utf8'),file.code+' 终稿 wps');
    assert.equal(await fs.readFile(path.join(directory,file.name),'utf8'),file.code);
  }
  const html = path.join(folder,'逐页复核.html');
  const content = await fs.readFile(html,'utf8');
  assert.equal(content.match(/<img /g)?.length,25);
  assert.match(content,/&lt;概述&gt;/);
  const finalDoc = path.join(folder,state.files[0].name);
  await start('mismatch','word');
  const kept = await finish();
  assert.equal(kept.output,folder);
  assert.equal(kept.review.engine,'wps');
  assert.match(kept.review.message,/页数不一致/);
  for (const [code,target] of [['pages',html],['final',folder],['SRS',finalDoc]]) {
    await service.open({id,code});
    assert.equal(opened.pop(),target);
  }
  await fs.appendFile(path.join(folder,'PDF','工单台 SRS.pdf'),'changed');
  await assert.rejects(service.open({id,code:'pages'}),/已改变/);
  await assert.rejects(service.open({id,code:'final'}),/已改变/);
  await fs.appendFile(finalDoc,'changed');
  await assert.rejects(service.open({id,code:'SRS'}),/已改变/);
  assert.deepEqual(opened,[]);

  await start('mismatch');
  await pending(/页数不一致/);
  await service.open({id,code:'SRS'});
  assert.equal(opened.pop(),original);
  await start('retry','word');
  const retried = await finish();
  assert.equal(retried.review.status,'passed');
  assert.equal(retried.review.engine,'word');
  assert.notEqual(retried.output,folder);
  await service.open({id,code:'final'});
  assert.equal(opened.pop(),retried.output);

  await fs.appendFile(original,'changed');
  await start('tamper');
  await pending(/已改变/);
  assert.equal(calls.length,0);
  task.round++;
  assert.equal((await service.status(id)).status,'idle');
  await assert.rejects(service.review({id}),/请先生成/);
});
