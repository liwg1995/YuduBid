// 真实临时文件和任务状态。技能校验、Python 和生成器使用替身，不读取本机配置。
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { summary, readJson, importBaseline, stageBaseline, baselineWarnings } = require('../electron/services/factoryFormalBaseline.cjs');
const runner = require('../electron/services/factoryFormalRunner.cjs');
const { createFactoryFormal } = require('../electron/services/factoryFormal.cjs');
const digest = text => createHash('sha256').update(text).digest('hex');
const writeJson = (file, data) => fs.writeFile(file, JSON.stringify(data), 'utf8');

async function run(root) {
  assert.deepEqual(baselineWarnings([
    'FUN-01 third-level use-case detail pending: actor',
    'FUN-02 third-level use-case detail pending: actor',
    'I-GET: integration contract requires normal interface + fault path case',
    '请核对新规则',
  ]), ['请补充用例的参与者（FUN-01、FUN-02）','请核对集成测试是否同时覆盖正常和故障路径（I-GET）','请核对新规则']);
  const id = randomUUID();
  const file = path.join(root, '基线.json');
  const record = '工单创建测试通过\n';
  const evidence = { id: 'EV1', path: 'evidence/工单.log', sha256: digest(record) };
  const data = {
    software_name: '工单台', project_code: 'GD', version: '1.0', language: 'TypeScript', baseline_id: 'B1',
    modules: [{ id: 'M1' }], requirements: [{ id: 'R1' }], functions: [{ id: 'F1' }], classes: [{ id: 'C1' }],
    interfaces: [], unit_cases: [{ id: 'U1' }], integration_cases: [{ id: 'I1' }], system_cases: [{ id: 'S1' }],
    evidence_manifest: [evidence],
  };
  const signal = new AbortController().signal;
  const destination = () => path.join(root, randomUUID());
  const stage = patch => stageBaseline({ file, data: { ...data, ...patch }, source: 'import', dest: destination(), signal });
  const withEvidence = patch => stage({ evidence_manifest: [{ ...evidence, ...patch }] });
  const expected = { softwareName: '工单台', version: '1.0', source: 'import', requirements: 1, unit: 1, integration: 1, system: 1, missingLogs: ['unit','integration'] };
  assert.deepEqual(summary(data, 'import'), expected);
  await assert.rejects(stage({ interfaces: null }), /interfaces/);
  await assert.rejects(stage({ requirements: [] }), /requirements/);
  await assert.rejects(stage({ project_code: '../GD' }), /项目编号/);
  await assert.rejects(stage({ modules: [{ id: 'M1', children: [{ id: '../F1' }] }] }), /路径字符/);
  for (const invalid of ['../file.log', '/tmp/file.txt', 'evidence/../file.txt', 'evidence/document.py', 'evidence/a\\b.log']) {
    await assert.rejects(withEvidence({ path: invalid }), /证据文件必须/);
  }
  await assert.rejects(stageBaseline({ data, source: 'model', dest: destination(), signal }), /原始证据/);
  await assert.rejects(withEvidence({}), /缺少基线引用/);
  await fs.mkdir(path.join(root, 'evidence'));
  await fs.writeFile(path.join(root, evidence.path), record, 'utf8');
  await assert.rejects(withEvidence({ sha256: digest('错误内容') }), /摘要不一致/);
  await fs.link(path.join(root, evidence.path), path.join(root, '硬链接.log'));
  await assert.rejects(withEvidence({}), /普通文件/);
  await fs.unlink(path.join(root, '硬链接.log'));
  await writeJson(file, { ...data, evidence_manifest: [] });
  const companion = path.join(root, 'evidence.json');
  await writeJson(companion, { evidence_manifest: [evidence] });
  const copy = destination();
  assert.deepEqual((await importBaseline(file, copy, 'import', signal)).info, expected);
  assert.equal(await fs.readFile(path.join(copy, evidence.path), 'utf8'), record);
  assert.deepEqual(await readJson(path.join(copy, 'evidence.json')), await readJson(companion));
  await fs.unlink(companion);

  const skill = { id: 'docs', name: 'software-lifecycle-docs', revision: 1 };
  const task = { status: 'completed', round: 1, reviewedSourceHash: 'src1', artifacts: [{ id: 'srs', hash: 'a' }] };
  const choices = { id, unit: 'blank', integration: 'blank', system: 'auto' };
  const opened = [];
  let dismissed = false;
  let generation;
  const create = () => createFactoryFormal({
    app: { getPath: () => root },
    requirements: { deliverableSource: () => task, assets: { lifecycleSkill: () => skill } },
    dialog: { showOpenDialog: async () => ({ canceled: dismissed, filePaths: [file] }) },
    shell: { openPath: async target => { opened.push(target); return ''; } },
  });
  Object.assign(runner, {
    checkSkill: value => assert.equal(value.id, skill.id),
    setupSkill: async work => work,
    runtime: async () => 'mock',
    runPython: async (_, cwd, args) => writeJson(args.at(-1), { passed: true, warnings: ['请核对'] }),
    generate: async ({ choices, signal }) => {
      generation = choices;
      await pause(5000, undefined, { signal });
      throw Error('取消未生效');
    },
  });
  const jobDir = path.join(root, 'workspace', 'factory-formal', id);
  const stateFile = path.join(jobDir, 'state.json');
  const service = create();
  // 等待异步任务写盘和工作目录回收，再用新实例读取，避免只命中内存状态。
  async function settled(status) {
    for (let i = 0; i < 300; i++) {
      await pause(10);
      const state = await service.status(id);
      if (state.status !== status || (await fs.readdir(jobDir)).some(name => name.startsWith('work-'))) continue;
      assert.deepEqual(await create().status(id), state);
      assert.equal('inputId' in state || 'checksums' in state || 'version' in state, false);
      return state;
    }
    assert.fail('状态未落盘 ' + JSON.stringify(await service.status(id)));
  }
  await assert.rejects(service.select('../task'), /有效的需求任务/);
  await assert.rejects(service.open({ id: '../task' }), /有效的需求任务/);
  task.status = 'running';
  await assert.rejects(service.select(id), /完成后/);
  task.status = 'completed';
  task.roles = [{ skills: [skill, { ...skill, revision: 2 }] }];
  await assert.rejects(service.select(id), /技能版本不一致/);
  task.roles = [];
  await fs.writeFile(file, '{', 'utf8');
  assert.equal((await service.select(id)).status, 'preparing');
  assert.match((await settled('failed')).error, /JSON/);
  await assert.rejects(service.start(choices), /请先整理或导入/);
  await writeJson(file, data);
  await service.select(id);
  await service.cancel(id);
  assert.equal((await settled('cancelled')).baseline, undefined);
  const validGate = runner.runPython;
  runner.runPython = async (_, cwd, args) => writeJson(args.at(-1), { passed: false });
  await service.select(id);
  const invalid = await settled('failed');
  assert.equal(invalid.hasDraft, true);
  assert(!invalid.draftId && !invalid.baseline);
  await assert.rejects(service.start(choices), /请先整理或导入/);
  await service.open({ id, code: 'draft' });
  assert.deepEqual(await readJson(opened.pop()), data);
  runner.runPython = validGate;
  await service.select(id);
  const ready = await settled('ready');
  assert.deepEqual(ready.baseline, expected);
  assert.deepEqual(ready.warnings, ['请核对']);
  dismissed = true;
  assert.deepEqual(await service.select(id), ready);
  for (const key of ['unit', 'integration', 'system']) {
    await assert.rejects(service.start({ ...choices, [key]: undefined }), /配图方式/);
  }
  await assert.rejects(service.start({ ...choices, system: 'unknown' }), /配图方式/);
  await assert.rejects(service.start({ ...choices, unit: 'auto' }), /原始日志/);
  assert.equal(generation, undefined);
  await service.open({ id, code: 'baseline' });
  assert.equal(opened.length, 1);
  assert.deepEqual(await readJson(opened[0]), data);
  await writeJson(opened[0], { ...data, version: '预览编辑' });
  assert.equal((await service.start(choices)).status, 'running');
  for (let i = 0; i < 200 && !generation; i++) await pause(10);
  assert.deepEqual(generation, choices);
  await assert.rejects(service.start(choices), /重复开始/);
  await service.cancel(id);
  assert.deepEqual((await settled('cancelled')).baseline, expected);

  const stored = await readJson(stateFile);
  const original = path.join(jobDir, 'inputs', stored.inputId, 'baseline.json');
  assert.deepEqual(await readJson(original), data);
  await writeJson(original, { ...data, version: '私自更改' });
  await service.start(choices);
  assert.match((await settled('failed')).error, /基线已被修改/);
  await writeJson(original, data);
  for (const [object, key] of [[task, 'round'], [task, 'reviewedSourceHash'], [task.artifacts[0], 'hash'], [skill, 'revision']]) {
    const old = object[key];
    object[key] = old + 1;
    assert.equal((await service.status(id)).status, 'idle');
    await assert.rejects(service.start(choices), /请先整理或导入/);
    object[key] = old;
  }

  const runId = randomUUID();
  const output = path.join(jobDir, 'runs', runId);
  await fs.mkdir(output, { recursive: true });
  const doc = { code: 'SRS', name: '需求.docx', bytes: 3 };
  const completed = { ...stored, status: 'completed', runId, files: [doc], checksums: { SRS: digest('doc') } };
  await writeJson(stateFile, { ...completed, files: [{ ...doc, name: '../越界.docx' }] });
  await assert.rejects(service.open({ id, code: 'SRS' }), /Word 文件/);
  await writeJson(stateFile, completed);
  await fs.writeFile(path.join(output, doc.name), 'doc', 'utf8');
  await service.open({ id, code: 'SRS' });
  assert.equal(opened[1], path.join(output, doc.name));
  await fs.writeFile(path.join(output, doc.name), 'new', 'utf8');
  await assert.rejects(service.open({ id, code: 'SRS' }), /审计后文件/);
  for (const key of ['inputId', 'runId']) {
    await writeJson(stateFile, { ...completed, [key]: '../越界' });
    assert.equal((await service.status(id)).status, 'idle');
  }
  assert.equal(opened.length, 2);
  console.log('正式文档离线验证通过：路径、证据与摘要、基线选择、首次失败和取消持久化、配图、版本失效、预览副本和审计后篡改。');
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '正式文档验证-'));
  try { await run(root); }
  finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
