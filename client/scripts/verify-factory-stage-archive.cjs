const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFactoryAutoVersions } = require('../electron/services/factoryAutoVersions.cjs');
const { createFactoryStageArchive } = require('../electron/services/factoryStageArchive.cjs');
const { confirmedDevelopmentBatches } = require('../electron/services/factoryStageArtifacts.cjs');

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), '阶段档案-'));
  try {
    const app = { getPath: () => userData };
    const folder = path.join(userData, 'workspace', 'factory-code', '成绩管理');
    fs.mkdirSync(path.join(folder, 'source'), { recursive: true });
    const project = { id: 'project', root: fs.realpathSync(folder), requirementPrepared: true, runs: [] };
    const versions = createFactoryAutoVersions({ app });
    const save = (file, content) => fs.writeFileSync(path.join(project.root, file), content, 'utf8');
    save('source/old.ts', 'const oldValue = 1;\n');
    const base = versions.snapshot(project, '批次开始').commit;
    save('source/seed.ts', 'const seed = 1;\n');
    save('implementation.md', '# 本批报告');
    fs.unlinkSync(path.join(project.root, 'source/old.ts'));
    const done = versions.snapshot(project, '批次确认').commit;
    assert(base && done);
    save('source/seed.ts', 'const seed = 2;\n');
    save('source/unrelated.ts', 'const next = 3;\n');
    project.runs = [
      { id: 'original-run', status: 'passed', versionBefore: base, writtenFiles: ['source/seed.ts', 'implementation.md', 'source/dist/output.js', 'source/.env'] },
      { id: 'confirmed-run', status: 'passed', versionAfter: done, events: [{ action: 'write', phase: 'completed', success: true, path: 'source/seed.ts' }] },
      { id: 'next-run', status: 'running', writtenFiles: ['source/unrelated.ts'] },
    ];
    const task = {
      projectId: project.id, artifacts: [{ path: 'implementation.md' }],
      attempts: [{ batchId: 'original', runId: 'original-run' }, { batchId: 'confirmed', runId: 'confirmed-run' }, { batchId: 'next', runId: 'next-run' }],
      developmentPlan: { modules: [{ id: 'seed', name: '数据种子' }], batches: [
        { id: 'original', status: 'revision', runId: 'original-run', moduleIds: ['seed'] },
        { id: 'confirmed', status: 'completed', revisionOf: 'original', runId: 'confirmed-run', moduleIds: ['seed'], report: '# 本批报告' },
        { id: 'next', status: 'running', runId: 'next-run', moduleIds: ['other'] },
      ] },
    };
    const archive = createFactoryStageArchive({ app, read: () => task, projects: {
      get: () => project,
      readFile: ({ file }) => ({ file, content: fs.readFileSync(path.join(project.root, file), 'utf8') }),
    } });
    const input = { id: 'task', batchId: 'confirmed' };
    assert.deepEqual(confirmedDevelopmentBatches(task).map(batch => batch.modules), [['数据种子']]);
    await assert.rejects(() => archive.changes({ ...input, batchId: 'next' }), /已确认档案/);
    const exact = await archive.changes(input);
    assert.equal(exact.source, 'version');
    assert.deepEqual(exact.files, [{ path: 'source/old.ts', kind: 'deleted' }, { path: 'source/seed.ts', kind: 'added' }]);
    assert.equal(exact.report, '# 本批报告');
    assert.equal((await archive.file({ ...input, source: 'version', file: 'source/seed.ts' })).content, 'const seed = 1;\n');
    assert.equal((await archive.file({ ...input, source: 'version', file: 'source/old.ts', side: 'before' })).content, 'const oldValue = 1;\n');
    await assert.rejects(() => archive.file({ ...input, source: 'version', file: 'source/unrelated.ts' }), /版本差异/);
    delete project.runs[1].versionAfter;
    const legacy = await archive.changes(input);
    assert.equal(legacy.source, 'record');
    assert.deepEqual(legacy.files, [{ path: 'source/seed.ts', kind: 'recorded' }]);
    assert.equal((await archive.file({ ...input, source: 'record', file: 'source/seed.ts' })).content, 'const seed = 2;\n');
    await assert.rejects(() => archive.file({ ...input, source: 'record', file: 'source/unrelated.ts' }), /版本记录/);
    console.log('阶段档案通过：只读已确认批次、归并返工记录、归档版本和删除前预览、旧批次路径及当前内容、排除后续和构建文件。');
  } finally { fs.rmSync(userData, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
