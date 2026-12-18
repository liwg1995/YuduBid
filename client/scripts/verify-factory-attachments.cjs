const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createConversationAttachments}=require('../electron/services/factoryConversationAttachments.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-inputs-'));try{
 const service=createConversationAttachments({app:{getPath:()=>root},model:()=>{throw Error('文本附件不得调用模型');}});
 const text='ATTACHMENT_UNIT_MARKER\n'+('学生管理需求\n'.repeat(1500));const ref=await service.importFile({name:'中文需求.md',base64:Buffer.from(text).toString('base64')});assert(ref.data.truncated);assert(ref.data.content.length===4000);assert.equal(service.capture({id:ref.id,hash:ref.hash}).name,'中文需求.md');assert.throws(()=>service.capture({id:ref.id,hash:'changed'}));
 const encoded=Buffer.concat([Buffer.from([255,254]),Buffer.from('中文UTF16需求','utf16le')]);assert.equal((await service.importFile({name:'Unicode.txt',base64:encoded.toString('base64')})).data.content,'中文UTF16需求');
 const work=path.join(root,'project');fs.mkdirSync(work);service.materialize(work,[ref]);assert.equal(fs.readFileSync(path.join(work,ref.data.file),'utf8'),text);assert.equal(fs.readFileSync(path.join(work,ref.data.original),'utf8'),text);
 await assert.rejects(service.importFile({name:'../bad.txt',base64:'YQ=='}));await assert.rejects(service.importFile({name:'bad.exe',base64:Buffer.from([77,90,0,1]).toString('base64')}));await assert.rejects(service.importFile({name:'bad.txt',base64:'invalid=='}));await assert.rejects(service.importFile({name:'empty.txt',base64:''}));
 const link=path.join(root,'linked-project');fs.mkdirSync(link);fs.symlinkSync(work,path.join(link,'.factory-inputs'),'dir');assert.throws(()=>service.materialize(link,[ref]));
 const Module=require('node:module'),original=Module._load;const selected=path.join(root,'粘贴需求.txt');fs.writeFileSync(selected,'NATIVE_CLIPBOARD_MARKER','utf8');Module._load=function(id,...args){if(id==='electron')return {clipboard:{availableFormats:()=>['public.file-url'],readBuffer:()=>Buffer.from(require('node:url').pathToFileURL(selected).href)}};return original.call(this,id,...args);};try{const next=await service.clipboardImport();assert.equal(next.references.length,1);assert(next.references[0].data.content.includes('NATIVE_CLIPBOARD_MARKER'));}finally{Module._load=original;}
 const href=require('node:url').pathToFileURL(selected).href;
 const samples=[
   ['text/uri-list',Buffer.from(href)],
   ['electron application/osclipboard;format="public.file-url"',Buffer.from(href)],
   ['electron application/osclipboard;format="FileNameW"',Buffer.from(selected+'\0','utf16le')],
 ];
 for(const [type,data] of samples){
   const item={types:['text/plain',type],async getType(requested){assert.equal(requested,type);return new Blob([data]);}};
   Module._load=function(id,...args){if(id==='electron')return {clipboard:{read:async()=>[item,item]}};return original.call(this,id,...args);};
   try{const next=await service.clipboardImport();assert.equal(next.references.length,1);assert(next.references[0].data.content.includes('NATIVE_CLIPBOARD_MARKER'));}
   finally{Module._load=original;}
 }
 console.log('附件服务通过：中文文本、长文全文保存、受限节选、完整性检查、路径与类型校验、链接阻断、原生剪贴板文件导入。');
}finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
