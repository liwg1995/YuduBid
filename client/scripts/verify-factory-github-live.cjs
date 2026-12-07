// 仅在用户明确授权后运行：创建独立私有仓库，保留仓库和关闭后的测试PR供核对。
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');const {randomUUID}=require('node:crypto');
const {createFactoryRepositoryDelivery}=require('../electron/services/factoryRepositoryDelivery.cjs');
const {factorySourceFingerprint}=require('../electron/services/factorySourceFingerprint.cjs');
(async()=>{
 if(process.env.FACTORY_GITHUB_LIVE!=='authorized')throw Error('此脚本会创建真实私有仓库及PR，必须先获得用户明确授权。');
 const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
 const login=gh('api','user','--jq','.login');const name='factory-live-verification-'+Date.now();const slug=login+'/'+name;
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'软件工程GitHub实测-'));
 const original=path.join(root,'repo'),workspace=path.join(root,'workspace'),source=path.join(workspace,'source');fs.mkdirSync(original);fs.mkdirSync(source,{recursive:true});
 const git=(cwd,...args)=>execFileSync('git',['-c','credential.helper=','-c','credential.helper=!gh auth git-credential',...args],{cwd,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
 let url; let stage='create-private-repository'; let success=false;
 try {
  url=gh('repo','create',slug,'--private','--description','Disposable software-engineering delivery verification. Synthetic fixtures only.');
  stage='seed-repository';git(original,'init','--initial-branch=main');git(original,'config','user.name',login);git(original,'config','user.email',login+'@users.noreply.github.com');
  fs.writeFileSync(path.join(original,'README.md'),'# Factory verification\nSynthetic test data only.\n','utf8');git(original,'add','.');git(original,'commit','-m','Initialize synthetic verification');git(original,'remote','add','origin','https://github.com/'+slug+'.git');git(original,'push','origin','main');
  fs.writeFileSync(path.join(source,'sum.cjs'),'module.exports=(a,b)=>a+b;\n','utf8');fs.writeFileSync(path.join(source,'sum.test.cjs'),"const assert=require('node:assert/strict');assert.equal(require('./sum.cjs')(2,3),5);\n",'utf8');execFileSync(process.execPath,['sum.test.cjs'],{cwd:source,stdio:'pipe'});
  const id=randomUUID();const task={id,title:'Verify personal software delivery',description:'Synthetic addition fixture; no project or personal data.',sourceMode:'new',projectId:'workspace',status:'completed',workflow:{nodes:[{id:'mr'}]},reviewedSourceHash:await factorySourceFingerprint(source)};
  const wrapper=path.join(root,'git-auth.cjs');fs.writeFileSync(wrapper,'#!'+process.execPath+'\nconst r=require("node:child_process").spawnSync("git",["-c","credential.helper=","-c","credential.helper=!gh auth git-credential",...process.argv.slice(2)],{cwd:process.cwd(),env:process.env,encoding:"utf8"});process.stdout.write(r.stdout||"");process.stderr.write(r.stderr||"");process.exit(r.status??1);',{encoding:'utf8',mode:0o755});
  const service=createFactoryRepositoryDelivery({app:{getPath:()=>path.join(root,'state')},projects:{get:key=>({root:fs.realpathSync(key==='target'?original:workspace),runs:[]})},requirement:()=>task,gitCommand:wrapper});
  const wait=async()=>{for(let n=0;n<900;n++){const value=service.get(id);if(!['preparing','publishing'].includes(value.status))return value;await new Promise(r=>setTimeout(r,300));}throw Error('Live delivery timeout');};
  stage='prepare-and-publish';service.prepare({id,projectId:'target'});let value=await wait();assert.equal(value.status,'prepared',value.error);service.publish({id,previewId:value.previewId,createPullRequest:true});value=await wait();assert.equal(value.status,'published',value.error);
  const pr=value.pullRequestUrl;const refresh=async()=>{let error;for(let n=0;n<3;n++){try{return await service.refresh({id});}catch(e){error=e;}}throw error;};stage='query-draft';let status=await refresh();assert.equal(status.remoteStatus.pullRequest.state,'open');assert.equal(status.remoteStatus.pullRequest.draft,true);assert.equal(status.remoteStatus.matchesPreview,true);
  stage='mark-ready-and-query';gh('pr','ready',pr);status=await refresh();assert.equal(status.remoteStatus.pullRequest.draft,false);
  stage='close-and-query';gh('pr','close',pr);status=await refresh();assert.equal(status.remoteStatus.pullRequest.state,'closed');assert.equal(git(original,'status','--porcelain'),'');
  success=true;console.log(JSON.stringify({repository:'https://github.com/'+slug,private:true,pullRequest:pr,verified:['real branch push','draft PR','remote commit matches','ready state','closed state','original repository unchanged'],cleanup:'PR closed; private repository retained for inspection'},null,2));
 } catch(error){console.error('失败阶段：'+stage+'；本地验证状态保留：'+root);console.error('真实GitHub测试未完成。已创建的测试仓库（若有）：https://github.com/'+slug);throw Error(error.stderr?'GitHub/Git操作失败，请检查权限与网络（凭据未输出）。':error.message);}
 finally{if(success)fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
