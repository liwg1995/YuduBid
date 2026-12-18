// 独立临时工作区。模拟文件选择框，走真实 SQLite、模板包与 DOCX 导出逻辑。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}
const Zip = require('adm-zip');
const { Document, HeadingLevel, Packer, Paragraph } = require('docx');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '图片引用与模板复制-'));
const app = { getPath: () => root, once() {} };
let files;
const dialog = { showOpenDialog: async () => ({ filePaths: files }) };
require.cache[require.resolve('electron')] = { loaded:true, exports: { app, dialog } };
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createTemplateStore } = require('../electron/services/templateStore.cjs');
const { createKnowledgeImageService } = require('../electron/services/knowledgeImageService.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const database = createSqliteDatabase(app);
const { db } = database;

async function checkTemplates() {
  const store = createTemplateStore({ app, db });
  const word = await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ text:'技术标正文', heading:HeadingLevel.HEADING_1 }),
    new Paragraph('内部资料 {{项目名称}}'),
  ] }] }));
  for (const id of ['Heading1', '1', 'custom-title']) {
    for (const fonts of ['w:eastAsia="黑体" w:ascii="Arial"', 'w:ascii="Arial" w:eastAsia="黑体"']) {
      const zip = new Zip(word);
      zip.updateFile('word/styles.xml', Buffer.from(zip.readAsText('word/styles.xml')
        .replace(/<w:style\b[^>]*w:styleId="Heading1"[\s\S]*?<\/w:style>/,
          '<w:style w:type="paragraph" w:styleId="'+id+'"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts '+fonts+'/></w:rPr></w:style>')));
      zip.updateFile('word/document.xml', Buffer.from(zip.readAsText('word/document.xml').replaceAll('w:val="Heading1"', 'w:val="'+id+'"')));
      const parsed = require('../electron/services/wordTemplateExtractor.cjs').extractWordTemplate(zip.toBuffer());
      assert.equal(parsed.manifest.chapters[0].title, '技术标正文');
      assert.equal(parsed.config.headings[0].font, '黑体');
    }
  }
  files = [path.join(root, '模板原件.docx')];
  fs.writeFileSync(files[0], word);
  const { template } = await store.importWordTemplate();
  const brief = store.buildPortableTemplate(template.template_id);
  assert(!brief.assets.word_source && !brief.template.source_manifest);
  assert(!JSON.stringify(brief).includes('内部资料'));
  assert.equal(store.duplicate(template.template_id, false).source_manifest, null);
  const copy = store.duplicate(template.template_id, true);
  assert.deepEqual(copy.source_manifest, template.source_manifest);
  store.remove(template.template_id);
  const full = store.buildPortableTemplate(copy.template_id, true);
  assert.deepEqual(Buffer.from(full.assets.word_source.data_base64, 'base64'), word);
  const imported = store.importPortableTemplate(full).template;
  store.remove(copy.template_id);
  assert.deepEqual(imported.source_manifest, template.source_manifest);
  assert(store.buildPortableTemplate(imported.template_id, true).assets.word_source);
}

async function checkImages() {
  const service = createKnowledgeImageService({ app, db });
  const folder = service.createFolder('素材');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  files = ['图片.png','损坏.png'].map(name => path.join(root, name));
  fs.writeFileSync(files[0], png);
  fs.writeFileSync(files[1], 'invalid', 'utf8');
  const first = await service.upload(folder.id);
  assert.equal(first.images.length, 1);
  assert.equal(first.failures.length, 1);
  fs.writeFileSync(files[1], png);
  const retry = await service.upload(folder.id, first.retryId);
  assert.equal(retry.images.length, 1);
  await assert.rejects(service.upload(folder.id, first.retryId), /失效/);
  const [image, other] = service.list(folder.id);
  assert.equal(service.list(folder.id).length, 2);
  const picture = '![素材](' + image.asset_url + ')';
  const outlineData = { project_name: '样本', outline: [{ id:'c', title:'实施方案', content:picture }] };
  for (const dir of ['existing-plan-expansion','technical-plan-projects/technical-plan/new','technical-plan-projects/existing-plan-expansion/new']) {
    const scoped = { getPath: () => path.join(root, dir), once() {} };
    const handle = createSqliteDatabase(scoped, app);
    try {
      const store = createTechnicalPlanStore({ app:scoped,db:handle.db });
      store.updateTechnicalPlan({outlineData});
    } finally { handle.close(); }
  }
  assert.equal(service.findReferences(image.id).reference_count, 3);
  assert(service.remove(image.id).referenced);
  assert(service.remove([other.id, image.id]).referenced);
  assert(service.deleteFolder(folder.id).referenced);
  assert.equal(service.list(folder.id).length, 2);
  const exported = await buildDocxResult(outlineData, {app});
  assert.equal(exported.warnings.length, 0);
  assert.equal(new Zip(exported.buffer).getEntries().filter(e=>/^word\/media\/[^/]+$/.test(e.entryName)).length, 1);
  const bad = path.join(root, 'technical-plan-projects', 'technical-plan', 'bad', 'workspace');
  fs.mkdirSync(bad,{recursive:true});
  fs.writeFileSync(path.join(bad,'yibiao.sqlite'),'invalid','utf8');
  assert.throws(()=>service.remove(other.id), /已取消删除/);
  fs.rmSync(bad,{recursive:true});
  const store = createTechnicalPlanStore({app,db});
  if (store.projectSnapshots) {
    store.importTenderMarkdown({fileName:'样本.md',markdown:'实施方案'});
    const content = '![另一张素材](' + other.asset_url + ')';
    store.updateTechnicalPlan({outlineData:{...outlineData,outline:[{id:'c',title:'章节',content}]}});
    const snapshot = store.projectSnapshots({ action:'create' })[0];
    store.saveChapterContent({nodeId:'c',content:'纯文字'});
    assert(service.findReferences(other.id).references.some(ref=>ref.source==='章节历史'));
    for (let i=0; i<6; i++) store.saveChapterContent({nodeId:'c',content:'纯文字'+i});
    assert.deepEqual(service.findReferences(other.id).references.map(ref=>ref.source),['项目快照']);
    assert(service.remove(other.id).referenced);
    store.projectSnapshots({action:'restore',id:snapshot.id});
    assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, content);
    assert(service.getDataUrl(other.id).startsWith('data:image/png'));
  }
}

checkImages().then(checkTemplates).then(()=>console.log('通过项目与历史图片保护、导入重试、Word 样式、版式包和独立原件副本'))
  .catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>{database.close();fs.rmSync(root,{recursive:true,force:true});});
