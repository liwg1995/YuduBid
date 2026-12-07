const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createFactoryAutoVersions}=require('../electron/services/factoryAutoVersions.cjs');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'自动版本-'));
(async()=>{try{
 const root=path.join(temp,'workspace/factory-code/中文项目');fs.mkdirSync(path.join(root,'source'),{recursive:true});
 const project={id:'test',root:fs.realpathSync(root),requirementPrepared:true};
 const versions=createFactoryAutoVersions({app:{getPath:()=>temp}});
 fs.writeFileSync(path.join(root,'source/app.js'),'const version = 1;','utf8');
 fs.writeFileSync(path.join(root,'.env'),'fixture-secret','utf8');fs.mkdirSync(path.join(root,'node_modules'));fs.writeFileSync(path.join(root,'node_modules/ignored.js'),'fixture','utf8');
 fs.writeFileSync(path.join(root,'.gitignore'),'ignored.txt\n','utf8');fs.writeFileSync(path.join(root,'ignored.txt'),'fixture','utf8');
 assert(versions.snapshot(project,'基线').enabled);
 const tracked=execFileSync('git',['ls-files'],{cwd:root,encoding:'utf8'});assert(tracked.includes('source/app.js'));assert(!tracked.includes('.env'));assert(!tracked.includes('node_modules'));assert(!tracked.includes('ignored.txt'));
 assert.equal((await versions.history(project)).length,1);versions.snapshot(project,'无变化');assert.equal((await versions.history(project)).length,1);
 fs.writeFileSync(path.join(root,'source/app.js'),'const version = 2;','utf8');assert((await versions.snapshotAsync(project,'开发完成')).enabled);assert.equal((await versions.history(project)).length,2);assert((await versions.lastDiff(project)).includes('+const version = 2;'));
 fs.unlinkSync(path.join(root,'source/app.js'));assert(versions.snapshot(project,'删除文件').enabled);assert.equal((await versions.history(project)).length,3);
 const outside=path.join(temp,'外部项目');fs.mkdirSync(outside);assert.equal(versions.snapshot({...project,root:outside},'不要初始化'),undefined);assert(!fs.existsSync(path.join(outside,'.git')));
 console.log('自动版本验证通过：中文路径、首次基线、增量版本、去重、删除、安全排除、外部项目隔离。');
}finally{fs.rmSync(temp,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
