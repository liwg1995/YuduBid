const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFactoryService } = require('../electron/services/factoryService.cjs');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '资料管理验证-'));
  try {
    let content = '需求正文：库存变更需要记录。';
    const service = createFactoryService({ app: { getPath: () => root }, fileService: { importDocument: async () => ({success:true,file_name:'中文需求.md',file_content:content}) }, aiService: { chat: () => new Promise(() => {}) } });
    const id=service.create({title:'资料任务',brief:'检查库存',templateId:'software-design'});
    const other=service.create({title:'其他任务',brief:'检查权限',templateId:'software-design'});
    await service.importMaterial(id);
    const ref=service.get(id).materials[0].ref;
    assert.equal(service.getMaterial({taskId:id,ref}).content,content);
    assert.throws(()=>service.getMaterial({taskId:other,ref}),/不存在/);
    assert.throws(()=>service.getMaterial({taskId:id,ref:'../../outside'}),/不存在/);
    await assert.rejects(service.importMaterial(id),/重复/);
    content='  ';
    await assert.rejects(service.importMaterial(id),/正文/);
    content='x'.repeat(80001);
    await assert.rejects(service.importMaterial(id),/8 万/);
    assert.equal(service.get(id).materials.length,1);
    service.removeMaterial({taskId:id,ref});
    assert.equal(service.get(id).materials.length,0);
    assert.throws(()=>service.getMaterial({taskId:id,ref}),/不存在/);
    content='重新导入正文';
    await service.importMaterial(id);
    const next=service.get(id).materials[0].ref;
    service.start(id);
    assert.throws(()=>service.removeMaterial({taskId:id,ref:next}),/首次运行/);
    assert.equal(service.getMaterial({taskId:id,ref:next}).content,content);
    console.log('资料预览、任务隔离、非法编号、重复与空正文拦截、容量限制、移除重导及运行锁定通过。');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
