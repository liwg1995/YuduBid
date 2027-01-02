// 离线回放模型响应，不访问用户模型或工作区。
const assert = require('node:assert/strict');
const { prepareBaseline } = require('../electron/services/factoryFormalModel.cjs');

const task = {
  title: '不应替代软件名的任务标题',
  invalidatedArtifactIds: ['stale'],
  artifacts: [
    { id: 'old', path: 'requirement.md', content: '旧内容，不能发送' },
    { id: 'srs', path: 'requirement.md', content: [
      '**软件名称**：工单台。**开发语言**：JavaScript。项目代号：GD。版本号：V1.1。基线编号：Q1。',
      '| REQ-07 | 登录时校验输入 |',
    ].join('\n') },
    { id: 'design', path: 'design.md', content: '| DES-12 | validate(name) | REQ-07 |' },
    { id: 'plan', path: 'unit-test-plan.md', content: '在临时目录中测试' },
    { id: 'unit', path: 'unit-test-description.md', content: '### UT-09 输入校验（REQ-07）' },
    { id: 'tests', path: 'test-cases.md', content: '| TC-35 | 登录 | REQ-07 |\n| TC-36 | 空输入 | REQ-07 |\n| TC-38 | 取消 | REQ-07 |' },
    { id: 'impl', path: 'implementation.md', content: '实现 validate(name)' },
    { id: 'stale', path: 'design.md', content: '已失效，不能发送' },
    { id: 'other', path: 'test-report.md', content: '无关数据，不能发送' },
  ],
};
const skill = { id: 'skill-a', revision: 'rev-7' };
const assets = {
  skillFile(request) {
    assert.deepEqual(request, { ...skill, file: 'references/schema.md' });
    return { format: 'text', content: '- `requirements`：测试需求规则\n- `system_cases[]`：测试用例规则' };
  },
};
const requirement_ids = ['REQ-07'];
const requirements = {
  software_name: '冒名', language: '错误的语言', project_code: '伪造', version: 'V99', baseline_id: '错误',
  overview: '输入校验',
  modules: [{ id: 'MOD-01', name: '登录', description: '处理登录', submodules: [{ id: 'SUB-01', name: '校验', description: '检查输入是否合法' }] }],
  functions: [{ id: 'FUN-01', name: '处理输入', description: '读取输入', submodule_id: 'SUB-01', requirement_ids: ['错号'] }],
  requirements: [{ id: 'REQ-07', text: '校验用户输入', acceptance: '空输入提示错误', kind: 'function', function_id: 'FUN-01' }],
};
const method = { id: 'M-12', name: 'validate', signature: 'validate(name)', inputs: '用户名', outputs: '布尔值', errors: ['输入无效'], algorithm: '非空检查', requirement_ids };
const design = {
  classes: [{ id: 'CLS-01', name: '登录校验', responsibility: '登录校验', submodule_id: 'SUB-01', methods: [method] }],
  interfaces: [{ id: 'IF-01', name: '登录', kind: 'internal', from: '页面', to: '后端', protocol: 'HTTP', request: '姓名', response: '状态', error_handling: '提示', requirement_ids }],
  design_decisions: [{ id: 'DES-12', name: '输入校验', text: '验证用户名不能为空', requirement_ids }],
};
function example(id, category, extra = {}) {
  return { id, name: '校验', category, requirement_ids, steps: [{ action: '输入内容', expected: '校验完成', actual: '虚构' }],
    expected: '符合约束', criterion: '空输入有提示', command: '不可执行', status: 'PASS', actual: '虚构', ...extra };
}
function reply(input) {
  switch (input.stage) {
    case 'requirements': return structuredClone(requirements);
    case 'design': return structuredClone(design);
    case 'unit': return { unit_cases: input.target.originalOnly
      ? [example('UT-09', 'normal', { method_ids: ['M-12'] })]
      : [example('UT-PLAN-1-01', 'normal', { method_ids: ['M-12'] }), example('UT-PLAN-1-02', 'edge', { method_ids: ['M-12'] })] };
    case 'integration': return { integration_cases: ['interface', 'chain', 'recovery'].map((mode, i) => example('IT-' + i, mode, { interface_ids: ['IF-01'] })) };
    case 'system': return { system_cases: Object.keys(input.target.originals).map(id => example(id, 'function')) };
  }
}

function run({ override, source = task, signal, contextTokens = 32000 } = {}) {
  const calls = [], updates = [];
  const aiService = {
    contextLimits: () => ({ contextTokens, outputTokens: 1024 }),
    async chat(payload) {
      assert.equal(payload.reject_truncated_output, true);
      if (payload.signal !== signal) assert.ok(payload.signal instanceof AbortSignal && !payload.signal.aborted);
      const [system, user] = payload.messages;
      assert.doesNotMatch(user.content, /不能发送/);
      const input = JSON.parse(user.content);
      if (input.stage === 'requirements') assert.match(system.content, /测试需求规则/);
      if (input.stage === 'system') assert.match(system.content, /测试用例规则/);
      calls.push(input);
      const answer = reply(input);
      const raw = override?.(input, answer, calls.length);
      if (raw !== undefined) return raw;
      const forbidden = { runs: [{ status: 'PASS' }], evidence_manifest: [{ id: '假的执行证据' }], filename: '../危险路径' };
      return '```json\n' + JSON.stringify({ ...answer, ...forbidden }) + '\n```';
    },
  };
  return prepareBaseline({ task: source, aiService, assets, skill, signal,
    progress: (message, percent) => updates.push([message, percent]) }).then(data => ({ data, calls, updates }));
}

async function verify() {
  const { data, calls, updates } = await run({
    override(input, answer) {
      if (input.stage === 'design' && !input.correction) answer.classes[0].methods[0].requirement_ids = ['REQ-77'];
      if (input.stage === 'unit' && !input.target.originalOnly && !input.correction) answer.unit_cases.pop();
      if (input.stage === 'system' && input.target.originals['TC-38'] && !input.correction) return '{';
    },
  });
  assert.deepEqual(calls.map(item => item.stage), ['requirements', 'design', 'design', 'unit', 'unit', 'unit', 'integration', 'system', 'system', 'system']);
  assert.match(calls[2].correction, /REQ-77/);
  assert.deepEqual(calls[3].target.originals, { 'UT-09': ['REQ-07'] });
  assert.deepEqual(calls[3].target.method_ids, []);
  assert.equal(calls[3].target.prefix, undefined);
  assert.deepEqual(calls[4].target.originals, {});
  assert.match(calls[5].correction, /M-12/);
  assert.deepEqual(data.unit_cases.map(row => row.id), ['UT-09', 'UT-PLAN-1-01', 'UT-PLAN-1-02']);
  for (const {target} of calls.filter(item => item.stage === 'system')) {
    assert.equal(target.originalOnly, true);
    assert.equal(target.prefix, undefined, '提取系统原号时不能引导模型编造新用例');
  }
  assert.match(calls.at(-1).correction, /JSON/);
  assert.equal(updates.at(-1)[1], 90);
  assert.ok(updates.every(([, n], i) => n >= (updates[i - 1]?.[1] || 0) && n <= 90));
  assert.equal(new Set(calls.flatMap(call => Object.keys(call.documents))).size, 6);
  assert.deepEqual([data.software_name, data.version, data.project_code, data.baseline_id, data.language], ['工单台', 'V1.1', 'GD', 'Q1', 'JavaScript']);
  assert.deepEqual(data.modules[0].submodules[0].function_ids, ['FUN-01']);
  assert.deepEqual(data.functions[0].requirement_ids, ['REQ-07']);
  assert.deepEqual(data.system_cases.map(row => row.id), ['TC-35', 'TC-36', 'TC-38']);
  assert.deepEqual(data.runs, []);
  assert.deepEqual(data.evidence_manifest, []);
  assert.doesNotMatch(JSON.stringify(data), /不可执行|虚构|PASS|危险路径|假的执行证据/);

  const missing = structuredClone(task);
  missing.invalidatedArtifactIds.push('tests');
  await assert.rejects(run({ source: missing }), /test-cases.md/);
  await assert.rejects(run({ contextTokens: 800 }), /输入预算/);
  await assert.rejects(run({ override(input, answer) {
    if (input.stage === 'requirements') answer.requirements[0].id = 'REQ-999';
  } }), /REQ-07/);
  await assert.rejects(run({ override(input, answer) {
    if (input.stage === 'integration') answer.integration_cases[0].id = 'M-12';
  } }), /编号重复/);
  await assert.rejects(run({ override(input, answer) {
    if (input.stage === 'system') answer.system_cases.push(example('ST-PLAN-99', 'function'));
  } }), /删除超出本批原文的编号 ST-PLAN-99/);
  const unknown = structuredClone(task);
  unknown.artifacts[1].content = '软件名称：工单台。\n| REQ-07 | 输入校验 |';
  await assert.rejects(run({ source: unknown }), /开发语言/);
  const abort = new AbortController();
  await assert.rejects(run({ signal: abort.signal, override() { abort.abort(); } }), { name: 'AbortError' });
  console.log('正式文档基线离线回放通过，已检查版本选择、技能规则、分批重试、编号追踪、执行证据隔离与取消。');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
