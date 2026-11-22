const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
try {
  const { factorySopDiff } = require('../src/features/factory/factorySopDiff.ts');
  const a = { workflow: { name: '流程', description: '', nodes: [{ id: 'design', name: '设计', type: 'agent', agentId: 'designer', maxAttempts: 2, position: { x: 0, y: 0 } }, { id: 'accept', name: '复核', type: 'approval', rejectTo: 'design' }], edges: [{ id: 'a', source: 'design', target: 'accept', when: 'success' }] }, roles: [{ id: 'designer', prompt: '第一版指令' }] };
  assert.deepEqual(factorySopDiff(a, structuredClone(a)), []);
  const b = structuredClone(a); b.workflow.nodes.reverse(); b.workflow.edges[0].id = 'new-id';
  assert.deepEqual(factorySopDiff(a, b), [], '数组存储顺序与连线编号不等于执行变化');
  b.workflow.nodes.find(n => n.id === 'design').position.x = 40;
  assert.equal(factorySopDiff(a, b).filter(item => item.layout).length, 1);
  b.roles[0].prompt = '第二版\n<不可信内容>';
  b.workflow.nodes.find(n => n.id === 'accept').rejectTo = 'extra';
  b.workflow.nodes.push({ id: 'extra', name: '补充', type: 'agent', agentId: 'extra' }); b.roles.push({ id: 'extra', prompt: '辅助指令' });
  const changes = factorySopDiff(a, b);
  assert(changes.some(item => item.field === '角色指令' && item.before === '第一版指令' && item.after.includes('<不可信内容>')));
  assert(changes.some(item => item.field === '复核返工目标'));
  assert(changes.some(item => item.field === '新增节点' && item.after.includes('辅助指令')));
  assert(factorySopDiff(b, a).some(item => item.field === '移除节点'));
  assert.equal(a.roles[0].prompt, '第一版指令');
  console.log('SOP差异验证通过：角色指令、节点增删、返工目标、布局独立计数、存储顺序无伪差异、输入不变。');
} finally { require.extensions['.ts'] = previous; }
