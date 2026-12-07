const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {remoteTarget,normalizeConnection,createFactoryScmProviders}=require('../electron/services/factoryScmProviders.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'多平台仓库-'));const requests=[];const created=new Map();let failure;
 const token='private-platform-token-123456';const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'test',encryptString:v=>Buffer.from(v).reverse(),decryptString:b=>Buffer.from(b).reverse().toString('utf8')};
 const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1');requests.push({path:url.pathname,query:url.searchParams,headers:req.headers,method:req.method});if(failure==='redirect'){res.writeHead(302,{Location:'/other'});return res.end();}if(failure==='auth'){res.writeHead(401);return res.end(token);}if(failure==='invalid'){return res.end('partial');}const provider=url.pathname.split('/')[2];assert.equal(provider==='gitee'?url.searchParams.get('access_token'):provider==='gitlab'?req.headers['private-token']:req.headers.authorization,provider==='gitee'||provider==='gitlab'?token:(provider==='gitea'?'token ':'Bearer ')+token);res.setHeader('Content-Type','application/json');if(/\/(pulls|merge_requests)\/1$/.test(url.pathname))return res.end(JSON.stringify(created.get(provider)));if(!/\/(pulls|merge_requests)$/.test(url.pathname))return res.end(JSON.stringify({id:1}));if(req.method==='GET')return res.end(JSON.stringify(created.has(provider)?[created.get(provider)]:[]));let raw='';for await(const chunk of req)raw+=chunk;const body=provider==='gitee'?Object.fromEntries(new URLSearchParams(raw)):JSON.parse(raw);assert.equal(provider==='gitlab'?body.source_branch:body.head,'factory/task');assert.equal(provider==='gitlab'?body.target_branch:body.base,'main');assert(!body.merge);if(provider==='gitlab')assert(body.title.startsWith('Draft:'));if(provider==='gitea')assert(!('draft' in body));else if(provider!=='gitlab')assert(['true',true].includes(body.draft));const repo=provider==='gitlab'?'team/sub/repo':'team/repo';const web='http://127.0.0.1:'+server.address().port+'/service/'+provider;const item={id:1,head:{ref:'factory/task'},base:{ref:'main'},source_branch:'factory/task',target_branch:'main',state:provider==='gitlab'?'opened':'open',draft:provider!=='gitea',html_url:web+'/'+repo+'/'+(provider==='gitlab'?'-/merge_requests/1':'pulls/1')};created.set(provider,item);res.writeHead(201);res.end(JSON.stringify(item));}catch(e){res.writeHead(500);res.end('fixture failure');console.error(e);}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const app={getPath:()=>root};const service=createFactoryScmProviders({app,safeStorage});
 try{
  for(const [host,platform]of Object.entries({'github.com':'github','gitlab.com':'gitlab','gitcode.com':'gitcode','gitee.com':'gitee'}))assert.equal(remoteTarget('https://'+host+'/team/repo.git').platform,platform);
  assert.equal(remoteTarget('ssh://dev@git.private:2222/team/sub/repo.git').repository,'team/sub/repo');assert.equal(remoteTarget('ssh://dev@git.private:29418/repo.git').platform,'git');
  assert.throws(()=>remoteTarget('https://key:secret@git.private/team/repo'),/凭据/);assert.throws(()=>normalizeConnection({provider:'gitlab',webUrl:'https://evil.invalid',repository:'team/repo'},'git@git.private:team/repo.git'),/同一/);
  assert.equal(normalizeConnection({provider:'gitlab',webUrl:'https://git.private/gitlab',repository:'team/sub/repo'},'https://git.private/gitlab/team/sub/repo.git').apiBaseUrl,'https://git.private/gitlab/api/v4');
  for(const provider of ['github','gitlab','gitcode','gitee','gitea']){
   const repository=provider==='gitlab'?'team/sub/repo':'team/repo';const remote='ssh://git@127.0.0.1:2222/'+repository+'.git';
   const profile=service.save({provider,webUrl:origin+'/service/'+provider,repository,token},remote);assert(profile.hasToken);assert(!JSON.stringify(profile).includes(token));
   assert.equal((await service.test(profile.id)).available,true);
   const value={branch:'factory/task',baseBranch:'main',title:'真实需求标题',body:'完成个人复核'};
   const first=await service.create(profile.id,value);assert(first.url.startsWith(origin));assert.equal(first.draft,provider!=='gitea');
   const posts=requests.filter(x=>x.method==='POST').length;const second=await service.create(profile.id,value);assert.equal(first.url,second.url);assert.equal(requests.filter(x=>x.method==='POST').length,posts);
   const statusValue={...value,pullRequestUrl:first.url,commit:'a'.repeat(40)};
   let state=await service.status(profile.id,statusValue);assert.equal(state.state,'open');
   const item=created.get(provider);item.head.sha='a'.repeat(40);item.state='closed';
   state=await service.status(profile.id,statusValue);assert.equal(state.state,'closed');assert.equal(state.matchesPreview,true);
   item.merged=true;item.head.sha='b'.repeat(40);state=await service.status(profile.id,statusValue);assert.equal(state.state,'merged');assert.equal(state.matchesPreview,false);
   item.head.ref='other';item.source_branch='other';await assert.rejects(service.status(profile.id,statusValue),/不一致/);item.head.ref=value.branch;item.source_branch=value.branch;
   assert.throws(()=>service.reuse(profile.id,'ssh://git@127.0.0.1:9999/'+repository+'.git'),/不属于/);
   assert.equal(service.reuse(profile.id,remote).provider,provider);assert(!JSON.stringify(service.list(remote)).includes(token));
   assert(service.save({provider,webUrl:origin+'/service/'+provider,repository},remote,profile.id).hasToken);
   failure='auth';await assert.rejects(service.test(profile.id),error=>!error.message.includes(token)&&error.message.includes('401'));
   failure='redirect';const count=requests.length;await assert.rejects(service.test(profile.id),/重定向/);assert.equal(requests.length,count+1);
   failure='invalid';await assert.rejects(service.test(profile.id),/JSON/);failure=undefined;
   const edited=service.save({provider,webUrl:origin+'/service/'+provider,repository},remote,profile.id);service.retire(profile.id,edited.id);assert.equal(service.list(remote).filter(item=>item.provider===provider).length,1);assert.throws(()=>service.reuse(profile.id,remote),/移出/);assert((await service.test(profile.id)).available);service.retire(edited.id);assert(!service.list(remote).some(item=>item.provider===provider));assert((await service.test(edited.id)).available);
  }
  assert.equal(service.list('git@different.private:team/repo.git').length,0);
  const files=fs.readdirSync(path.join(root,'workspace/factory-scm-connections'));for(const name of files)assert(!fs.readFileSync(path.join(root,'workspace/factory-scm-connections',name),'utf8').includes(token));
  const restored=createFactoryScmProviders({app,safeStorage});assert.equal(restored.resolve(files[0].slice(0,-5)).token,token);
  const unavailable=createFactoryScmProviders({app,safeStorage:{isEncryptionAvailable:()=>false}});assert.throws(()=>unavailable.save({provider:'gitlab',webUrl:origin,repository:'team/repo',token},'git@127.0.0.1:team/repo.git'),/密钥/);
  console.log('五平台API契约及私有部署通过：嵌套组、自定义端口/子路径、加密令牌、不回显、真实本地HTTP请求、PR/MR创建与去重、认证失败和重定向阻止、同仓库连接复用、PR/MR开关/合并状态与来源提交变化。远程平台为本地协议替身。');
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
