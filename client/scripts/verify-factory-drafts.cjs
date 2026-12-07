const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFactoryService } = require('../electron/services/factoryService.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), '模板草稿恢复-'));
try {
  const dependencies = { app: { getPath: () => root } };
  const service = createFactoryService(dependencies);
  const source = service.listTemplateVersions('software-design')[0];
  const target = { sourceId: source.id, sourceVersion: 1, mode: 'copy' };
  const data = { name: '', description: '', instructions: '', steps: source.stages };
  assert.equal(service.loadTemplateDraft(target).revision, 0);
  const first = service.saveTemplateDraft({ target, data, expectedRevision: 0 });
  assert.equal(first.revision, 1);
  const restarted = createFactoryService(dependencies);
  assert.equal(restarted.listTemplateDrafts().length, 1);
  assert.equal(restarted.loadTemplateDraft(target).data.name, '');
  assert.throws(() => restarted.saveTemplateDraft({ target, data, expectedRevision: 0 }), /其他窗口/);
  const latest = restarted.saveTemplateDraft({ target, data: { ...data, name: '恢复草稿' }, expectedRevision: 1 });
  const fields = {
    name: '', sourceId: source.id, sourceVersion: 1, draftRevision: latest.revision,
    stages: source.stages.map((stage) => ({ id: stage.id, text: stage.instruction || '' })),
  };
  assert.throws(() => restarted.copyTemplate(fields), /须填写/);
  assert.equal(restarted.loadTemplateDraft(target).data.name, '恢复草稿');
  assert.throws(() => restarted.copyTemplate({ ...fields, name: '发布草稿', draftRevision: 1 }), /其他窗口/);
  const published = restarted.copyTemplate({ ...fields, name: '发布草稿' });
  assert.equal(restarted.loadTemplateDraft(target).data, null);
  assert.equal(restarted.listTemplateDrafts().length, 0);
  assert.throws(() => restarted.saveTemplateDraft({ target, data, expectedRevision: 2 }), /其他窗口/);
  const next = restarted.loadTemplateDraft(target);
  const fresh = restarted.saveTemplateDraft({ target, data: { ...data, name: '新一轮编辑' }, expectedRevision: next.revision });
  assert.equal(fresh.revision, 4);
  const publishTarget = { mode: 'publish', sourceId: published.id, sourceVersion: 1 };
  restarted.saveTemplateDraft({ target: publishTarget, data: { ...data, name: '第二版' }, expectedRevision: 0 });
  const v2 = restarted.publishTemplate({
    templateId: published.id, expectedVersion: 1, baseVersion: 1, draftRevision: 1,
    name: '第二版', stages: fields.stages,
  });
  assert.equal(v2.version, 2);
  assert.equal(restarted.loadTemplateDraft(publishTarget).data, null);
  assert.equal(restarted.loadTemplateDraft(target).data.name, '新一轮编辑');
  assert.throws(() => restarted.loadTemplateDraft({ ...target, sourceId: '../../outside' }), /不存在/);
  assert.throws(() => restarted.saveTemplateDraft({ target, expectedRevision: fresh.revision, data: { ...data, steps: [null] } }), /无效/);
  assert.throws(() => restarted.discardTemplateDraft({ target, expectedRevision: 0 }), /其他窗口/);
  const removed = restarted.discardTemplateDraft({ target, expectedRevision: fresh.revision });
  assert.equal(removed.data, null);
  assert.throws(() => restarted.saveTemplateDraft({ target, expectedRevision: fresh.revision, data }), /其他窗口/);
  assert.equal(createFactoryService(dependencies).loadTemplateDraft(target).data, null);
  const forkTarget = { ...target, draftId: 'conflict-copy' };
  const fork = restarted.saveTemplateDraft({ target: forkTarget, expectedRevision: 0, data: { ...data, name: '冲突保留副本' } });
  assert.equal(restarted.listTemplateDrafts()[0].name, '冲突保留副本');
  assert.equal(restarted.loadTemplateDraft(target).data, null);
  assert.throws(() => restarted.copyTemplate({ ...fields, name: '错误来源', draftRevision: fork.revision, draftTarget: { ...forkTarget, mode: 'publish' } }), /不一致/);
  restarted.copyTemplate({ ...fields, name: '独立副本', draftRevision: fork.revision, draftTarget: forkTarget });
  assert.equal(restarted.loadTemplateDraft(forkTarget).data, null);
  assert.equal(restarted.listTemplateDrafts().length, 0);
  assert.throws(() => restarted.loadTemplateDraft({ ...target, draftId: '../outside' }), /编号/);
  console.log('草稿保存、重启恢复、修订冲突、发布保留与清理、放弃草稿、迟到写入拦截及独立副本发布通过。');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
