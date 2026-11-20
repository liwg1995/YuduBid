// 显式运行时会使用本机 Codex CLI 的登录和模型；仅提交本脚本创建的虚构项目。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工程编码实测-'));
  const repo = path.join(root, 'sample'); fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name:'factory-coding-proof',private:true,scripts:{ test:'node --test sum.test.cjs' } }), 'utf8');
  fs.writeFileSync(path.join(repo, 'sum.cjs'), 'module.exports = (a,b) => a-b;\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'sum.test.cjs'), "const assert=require('node:assert/strict');const test=require('node:test');const sum=require('./sum.cjs');test('sum',()=>assert.equal(sum(2,3),5));\n", 'utf8');
  const service = createFactoryProjects({ app:{getPath:()=>path.join(root,'state')}, dialog:{showOpenDialog:async()=>({filePaths:[repo]})} });
  const project = await service.open(); let activeRun;
  async function wait(runId, timeout=180000) { const start=Date.now(); while(Date.now()-start<timeout) { const run=service.get(project.id).runs.find(item=>item.id===runId); if(!['running','stopping'].includes(run.status)) return run; await delay(500); } service.stop({id:project.id,runId}); throw Error('执行超时，已发送停止请求'); }
  try {
    const before = await wait(service.start({id:project.id,script:'test',packageHash:project.packageHash})); assert.equal(before.status,'failed');
    if(!(await service.codingStatus('codex')).available)throw Error('Codex检测未通过');
    activeRun=service.startCoding({id:project.id,executor:'codex',model:process.env.FACTORY_CODING_MODEL || undefined,request:'修复 sum.cjs 中的加法错误，保持 CommonJS，不修改测试文件，不新增依赖，运行 npm test。不要访问其他目录。最终简要说明修复和实际测试结果。'});
    const coding=await wait(activeRun); activeRun=undefined;
    const after=await wait(service.start({id:project.id,script:'test',packageHash:service.get(project.id).packageHash}));
    const report={root,executor:'Codex CLI',before:before.status,coding:coding.status,after:after.status,exitCode:after.exitCode,hasResult:Boolean(coding.result)};
    fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2),'utf8');
    console.log(JSON.stringify(report));
    assert.equal(coding.status,'passed'); assert.equal(after.status,'passed');
  } finally { if(activeRun)service.stop({id:project.id,runId:activeRun}); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
