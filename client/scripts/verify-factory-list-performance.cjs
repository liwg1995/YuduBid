// 用文件读取次数验证刷新开销，耗时只用于同机比较。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createFactoryProjects} = require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements} = require('../electron/services/factoryRequirements.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(),'流程列表回归-'));
const app = {getPath: () => root};
const read = fs.readFileSync;
try {
  const projects = createFactoryProjects({app});
  const service = createFactoryRequirements({app, projects});
  const folder = path.join(root, 'workspace', 'factory-requirements');
  const ids = Array.from({length: 24}, (_, index) => service.create({
    title:'待开发模块 ' + index, description:'确认范围和验收条件',
    workflowId:'generic-backend-delivery', sourceMode:'new',
  }));
  const file = id => path.join(folder, id + '.json');
  function patch(id, fields) {
    const record = JSON.parse(read(file(id), 'utf8'));
    fs.writeFileSync(file(id)+'.tmp', JSON.stringify({...record,...fields}), 'utf8');
    fs.renameSync(file(id)+'.tmp', file(id));
  }
  for (const id of ids) patch(id, {artifacts:[{id:'design',path:'design.md',content:'流程材料'.repeat(40000)}]});
  let reads = 0;
  fs.readFileSync = (name,...args) => {
    if (typeof name === 'string' && path.dirname(name) === folder) reads++;
    return read(name,...args);
  };
  const first = service.list();
  assert.equal(first.length,ids.length);
  reads = 0;
  const timings = [];
  for (let i=0; i<9; i++) {
    const start = performance.now();
    const current = service.list();
    timings.push(performance.now() - start);
    assert.deepEqual(current, first);
  }
  console.log('24 项任务，9 次刷新，读取正文', reads, '次，中位耗时',timings.sort((a,b)=>a-b)[4].toFixed(2),'ms');
  assert.equal(reads, 0);
  patch(ids[0], {title:'刚替换的任务'});
  assert.equal(service.list().find(item=>item.id===ids[0]).title,'刚替换的任务');
  assert.equal(reads, 1);
  patch(ids[1], {status:'running'});
  assert.equal(service.list().find(item=>item.id===ids[1]).status,'interrupted');
  fs.unlinkSync(file(ids[2]));
  assert.equal(service.list().length, ids.length - 1);
  console.log('已验证原子替换、启动时中断恢复与移除。');
} finally {
  fs.readFileSync = read;
  fs.rmSync(root, {recursive:true, force:true});
}
