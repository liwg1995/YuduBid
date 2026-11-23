const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
try {
  const { factorySopDiff } = require('../src/features/factory/factorySopDiff.ts');
  const a = { workflow: { name: '流程', description: '', nodes: [{ id: 'design', name: '设计', type: 'agent', agentId: 'designer', maxAttempts: 2, position: { x: 0, y: 0 } }, { id: 'accept', name: '复核', type: 'approval', rejectTo: 'design' }], edges: [{ id: 'a', source: 'design', target: 'accept', when: 'success' }] }, roles: [{ id: 'designer', prompt: '第一版指令' }] };
  assert.deepEqual(factorySopDiff(a, structuredClone(a)), []);
  const modelChange=structuredClone(a);modelChange.roles[0].textModelSelection={mode:'custom',revision:1,profileId:'00000000-0000-0000-0000-000000000001'};modelChange.roles[0].textModelName='独立设计模型';assert(factorySopDiff(a,modelChange).some(change=>change.field==='角色执行配置'));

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
  const scriptBefore=structuredClone(a);scriptBefore.workflow.nodes[0].type='script';scriptBefore.workflow.nodes[0].script={runner:'python',mode:'inline',code:'print(1)',args:[],timeoutSeconds:30};
  const subBefore=structuredClone(a),subAfter=structuredClone(a);subAfter.workflow.nodes[0].subflow={workflowId:'other',version:1,input:'',output:'delivery.md'};assert(factorySopDiff(subBefore,subAfter).some(change=>change.field==='子SOP引用'));
  const scriptAfter=structuredClone(scriptBefore);scriptAfter.workflow.nodes[0].script.code='print(2)';assert(factorySopDiff(scriptBefore,scriptAfter).some(change=>change.field==='脚本执行配置'&&change.after.includes('print(2)')));

  const { moveFactorySopNode, factorySopSequence, setFactorySopParallel } = require('../src/features/factory/factorySopOrder.ts');
  const sequence = { workflow: { nodes: ['clarify','extra','design','implement','review','accept','deliver'].map(id => ({ id, type: 'agent' })), edges: [] }, roles: [] };
  sequence.workflow.edges = sequence.workflow.nodes.slice(1).map((node,i)=>({id:'e'+i,source:sequence.workflow.nodes[i].id,target:node.id,when:'success'}));
  const fileScript=structuredClone(sequence);fileScript.workflow.nodes.find(node=>node.id==='extra').type='script';assert.equal(factorySopSequence(moveFactorySopNode(fileScript,'extra','implement'))[3].type,'script');
  const moved = moveFactorySopNode(sequence,'extra','implement');
  assert.deepEqual(factorySopSequence(moved).map(node=>node.id),['clarify','design','implement','extra','review','accept','deliver']);
  assert.equal(sequence.workflow.edges[0].target,'extra');
  assert.throws(()=>moveFactorySopNode(sequence,'extra','review'),/独立评审/);
  assert.throws(()=>moveFactorySopNode(sequence,'design','clarify'),/只能/);
  assert.throws(()=>moveFactorySopNode(sequence,'extra','extra'),/独立评审/);
  assert(factorySopDiff(sequence,moved).some(item=>item.field==='执行连线'));
  const parallelDraft={workflow:{nodes:['clarify','a','b','c','d','review'].map(id=>({id,type:'agent'})),edges:[]},roles:[]};parallelDraft.workflow.edges=parallelDraft.workflow.nodes.slice(1).map((node,i)=>({source:parallelDraft.workflow.nodes[i].id,target:node.id,when:'success'}));
  const noScriptGroup=structuredClone(parallelDraft);noScriptGroup.workflow.nodes[2].type='script';assert.throws(()=>setFactorySopParallel(noScriptGroup,'b',true),/相邻/);
  let grouping=setFactorySopParallel(parallelDraft,'b',true);grouping=setFactorySopParallel(grouping,'c',true);grouping=setFactorySopParallel(grouping,'d',true);assert.equal(new Set(grouping.workflow.nodes.slice(1,5).map(node=>node.parallelGroup)).size,1);
  grouping=setFactorySopParallel(grouping,'c',false);assert.notEqual(grouping.workflow.nodes[1].parallelGroup,grouping.workflow.nodes[3].parallelGroup);assert.equal(grouping.workflow.nodes[1].parallelGroup,grouping.workflow.nodes[2].parallelGroup);assert.equal(grouping.workflow.nodes[3].parallelGroup,grouping.workflow.nodes[4].parallelGroup);
  console.log('SOP差异验证通过：角色指令、节点增删、返工目标、布局独立计数、存储顺序无伪差异、输入不变。');
} finally { require.extensions['.ts'] = previous; }
