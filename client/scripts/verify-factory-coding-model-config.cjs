const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const assert=require('node:assert/strict');
const {createFactoryCodingModelConfig}=require('../electron/services/factoryCodingModelConfig.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'独立编程模型回归-'));const globalFile=path.join(root,'user_config.json');fs.writeFileSync(globalFile,'GLOBAL_CONFIG_MUST_NOT_CHANGE','utf8');
 const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'test',encryptString:value=>Buffer.from(value).reverse(),decryptString:value=>Buffer.from(value).reverse().toString('utf8')};
 const calls=[];const aiService={chat:async()=> 'global',withTextConfig:config=>({chat:async(request)=>{calls.push({name:config.model_name,key:config.api_key});if(request.fixtureTruncated)throw Object.assign(Error('模型响应被截断：'+config.api_key),{code:'FACTORY_OUTPUT_TRUNCATED'});return config.model_name;}})};
 const options={app:{getPath:()=>root},aiService,storageOptions:{safeStorage}};const store=createFactoryCodingModelConfig(options);
 const input={mode:'custom',provider:'custom',baseUrl:'https://example.invalid/v1',modelName:'coding-A',apiKey:'private-coding-key',outputLimit:8192,requestMode:'normal',expectedRevision:0};
 try{
  assert.equal(store.get().mode,'global');assert.equal(await store.resolve().service.chat({}),'global');
  const first=store.save(input);assert.equal(first.hasApiKey,true);assert(!('apiKey' in first));assert(!('api_key' in first));
  const token=store.capture();const files=fs.readdirSync(path.join(root,'workspace','factory-coding-model')).filter(name=>name.includes('-'));
  for(const name of files){const file=path.join(root,'workspace','factory-coding-model',name,'user_config.json');if(fs.existsSync(file))assert(!fs.readFileSync(file,'utf8').includes('private-coding-key'));}
  assert.throws(()=>store.save({...input,expectedRevision:0}),/已变化/);
  store.save({...input,apiKey:undefined,modelName:'coding-B',expectedRevision:1});
  assert.equal(await store.resolve(token).service.chat({}),'coding-A');assert.equal(await store.resolve().service.chat({}),'coding-B');assert.equal(calls.at(-1).key,'private-coding-key');
  await assert.rejects(()=>store.resolve(token).service.chat({fixtureTruncated:true}),error=>error.code==='FACTORY_OUTPUT_TRUNCATED'&&!error.message.includes('private-coding-key'));
  assert.equal((await store.test()).success,true);
  const restored=createFactoryCodingModelConfig(options);assert.equal(restored.get().modelName,'coding-B');
  store.save({mode:'global',expectedRevision:2});assert.equal(await store.resolve().service.chat({}),'global');
  assert.equal(fs.readFileSync(globalFile,'utf8'),'GLOBAL_CONFIG_MUST_NOT_CHANGE');
  assert.throws(()=>store.save({...input,expectedRevision:3,baseUrl:'https://key:secret@example.invalid'}),/服务地址/);
  console.log('独立编程模型、全局配置隔离、密钥加密及不回显、留空保留、配置版本冻结、连接测试、重启恢复和回退全局通过。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
