// 仅使用本地合成数据与模拟模型，运行 npm run verify:content-revision。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), '调整验证-'));
const app = Object.assign(new EventEmitter(), { getPath: () => dir });
let database, store, manager, respond;
const events = [];
const api = async (action, rest) => manager.contentRevision({ action, projectId: 'demo', ...rest });
const load = () => store.loadTechnicalPlan();
const content = () => load().outlineData.outline[0].content;
const wait = () => new Promise(resolve => setTimeout(resolve, 10));

function open() {
  database = createSqliteDatabase(app);
  store = createTechnicalPlanStore({ app, db: database.db });
  manager = createTaskService({
    app, rejectionCheckStore: { loadRejectionCheck: () => ({}) }, duplicateCheckStore: { loadDuplicateCheck: () => ({}) },
    aiService: { collectJsonResponse: request => respond(request) },
    technicalPlanStore: {
      forWorkflow: () => store, loadTechnicalPlan: ({ workflowKind }) => workflowKind === 'technical-plan' ? load() : {},
      updateTechnicalPlan: patch => store.updateTechnicalPlan(patch),
    },
  });
  manager.subscribe({ once: () => {}, isDestroyed: () => false, send: (_, event) => events.push(event.task) });
}

async function finished(status = 'success') {
  for (let i = 0; i < 600 && manager.peekActiveTasks().length; i++) await wait();
  const view = await api('inspect');
  assert.equal(view.task.status, status, view.task.error);
  return view.draft;
}

async function verifyChapterReview() {
  const { createQualityService } = require('../electron/services/bidQuality.cjs');
  const inspect = () => createQualityService(() => store).inspect('demo');
  const body = '工期为180天。项目经理为李四。\n\n![结构](yibiao-asset://images/local.png)\n\n```mermaid\nA-->B\n```';
  const other = '工期为150天。项目经理为王五。只在第二章可见的内容。';
  store.importTenderMarkdown({fileName: '工期要求.md', markdown: '工期为150天。'});
  store.updateTechnicalPlan({outlineData: {outline:[
    {id:'1',title:'项目实施',content:body}, {id:'2',title:'其他章节',content:other},
    {id:'3',title:'保密',content:'保密材料。'}, {id:'4',title:'尚未生成'},
  ]}});
  const report = await inspect();
  const index = report.issues.findIndex(issue => issue.title.includes('工期存在'));
  assert(index >= 0);
  const review = {fingerprint:report.fingerprint, nodeId:'1', indices:[index], instruction:'按招标工期调整。'};
  await assert.rejects(api('review',{...review,fingerprint:'old'}),/变化/);
  await assert.rejects(api('review',{...review,nodeId:'3'}),/不属于/);
  await assert.rejects(api('review',{...review,indices:[]}),/选择/);
  await assert.rejects(api('review',{...review,nodeId:'4',indices:[report.issues.findIndex(r=>r.title==='小节正文为空')]}),/有正文/);
  await assert.rejects(api('review',{...review,instruction:'x'.repeat(1001)}),/1000/);
  await assert.rejects(api('review',{...review,indices:[report.issues.findIndex(r=>r.category==='figures')]}),/不支持/);
  await assert.rejects(api('review',{...review,projectId:'other'}),/变化/);
  assert(!store.readRevision().draft);
  respond = async ({ messages }) => {
    const { passages, instruction, review } = JSON.parse(messages[1].content);
    assert.equal(instruction,'按招标工期调整。');
    assert.equal(review.issues.length,1);
    assert.equal(review.issues[0].references[0].quote,'工期为150天');
    assert.equal(review.issues[0].places[1].id,'2');
    assert.equal(review.nodeId,'1');
    assert(passages.every(p=>p.chapter==='1'));
    assert.doesNotMatch(messages[1].content,/只在第二章|保密材料|王五|伪造|yibiao-asset|A-->B/);
    return {edits:[{id:1,before:'工期为180天',after:'工期为150天',reason:'按工期要求统一'}]};
  };
  await api('review',{...review,indices:[index,index],issues:[{source:'伪造'}]});
  const preview=await finished();
  assert.equal(preview.edits.length,1);
  assert.equal(content(),body);
  await assert.rejects(api('review',review),/已有待确认/);
  await assert.rejects(start(),/预览已变化/);
  const apply=()=>api('apply',{id:preview.id,indices:[0]});
  database.close();
  open();
  assert.equal((await api('inspect')).draft.review.nodeId,'1');
  // 旧版 B6 的报告签名包含原分类名和检查项。升级后不应强制重写未应用的预览。
  const prior = await createQualityService(()=>store).inspect('demo',{legacy:true});
  assert.notEqual(prior.fingerprint,report.fingerprint);
  assert.equal(prior.sections.find(s=>s.category==='body').title,'正文完整性');
  delete preview.review.reportVersion;
  preview.review.version=require('../electron/services/bidQuality.cjs').qualityInputVersion(load(),1);
  preview.review.fingerprint=prior.fingerprint;
  store.saveRevisionDraft(preview);
  await apply();
  assert.equal(content(),body.replace('180天','150天'));
  assert.equal(load().outlineData.outline[1].content,other);
  assert(!(await inspect()).issues.some(r=>r.title.includes('工期存在')));
  await api('undo',{id:(await api('inspect')).undo.id});
  assert.equal(content(),body);
  const success = respond;
  respond = async () => { throw Error('模拟模型连接中断'); };
  await api('review',{...review,fingerprint:(await inspect()).fingerprint});
  const failed = await finished('error');
  assert.equal(content(),body);
  assert.equal(failed.review.nodeId,'1');
  respond = success;
  await api('retry',{id:failed.id,source:(await api('inspect')).source});
  const pending = await finished();
  assert.equal(pending.edits.length,1);
  // 模拟仅事实发生变化。常规全量重算还会一并清理草稿，无法覆盖此处的签名校验。
  database.db.prepare('INSERT INTO technical_plan_global_fact_groups (group_id,title,content,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run('a','工期','工期为120天。',0,'2026-01-01','2026-01-01');
  assert.equal((await api('inspect')).stale,true);
  await assert.rejects(api('apply',{id:pending.id,indices:[0]}),/变化/);
  assert.equal(content(),body);
  await api('discard',{id:pending.id});
  console.log('通过章节复核、问题取证、跨项目隔离、草稿互斥、重启预览、应用、撤销及事实变更保护');
}

async function verifyWritingReview() {
  const { createQualityService } = require('../electron/services/bidQuality.cjs');
  const inspect = () => createQualityService(() => store).inspect('demo');
  const vague = '我方承诺提供优质高效的服务，确保项目顺利实施。';
  const slogan = '我们将高度重视，全力以赴，为系统上线保驾护航。';
  const original = [vague, slogan, '其他段落不参与。', '我方持有星舟运维资质。'].join('\n\n');
  store.updateTechnicalPlan({outlineData:{outline:[{id:'1',title:'服务保障',content:original}]}});
  const report = await inspect();
  const review = {
    nodeId: '1', instruction: '按已确认的工单流程简写，保留既有承诺。', fingerprint: report.fingerprint,
    indices: report.issues.flatMap((item,i) => item.writing ? [i] : []),
  };
  assert.equal(review.indices.length,2);
  const claim = report.issues.findIndex(item=>item.evidence);
  assert(claim>=0);
  await assert.rejects(api('review',{...review,indices:[claim]}),/核对原件/);
  assert(!store.readRevision().draft);
  respond = ({messages}) => {
    const {review,passages} = JSON.parse(messages[1].content);
    assert.deepEqual(passages.map(p=>p.text),[vague,slogan]);
    assert(review.issues.every(item=>item.writing.suggestion));
    assert.match(messages[0].content,/不能自行增加/);
    return {edits:[
      {id:1,before:'优质高效的服务',after:'15分钟内到场的服务',reason:'擅自补写指标'},
      {id:2,before:slogan,after:'系统上线期间按已确认的工单流程办理。',reason:'去掉口号'},
    ]};
  };
  await api('review',review);
  const draft = await finished();
  assert.equal(draft.edits.length,1);
  assert.equal(draft.notes.length,1);
  assert.match(draft.notes[0].reason,/已跳过/);
  assert.equal(content(),original);
  // 模拟升级前 B4 保存的真实结构。新增加的未佐证声明不能使旧预览报废。
  const v2 = await createQualityService(()=>store).inspect('demo',{reportVersion:2});
  assert(!v2.issues.some(item=>item.evidence));
  draft.review.reportVersion=2;
  draft.review.version=require('../electron/services/bidQuality.cjs').qualityInputVersion(load(),2);
  draft.review.fingerprint=v2.fingerprint;
  store.saveRevisionDraft(draft);
  await api('apply',{id:draft.id, indices:[0]});
  assert.equal(content(),original.replace(slogan,draft.edits[0].after));
  await api('undo',{id:(await api('inspect')).undo.id});
  assert.equal(content(),original);
  store.saveChapterContent({nodeId:'1',content:vague+'\n\n'+vague});
  const ambiguous = await inspect();
  respond = () => { throw Error('定位不唯一时不应发起请求'); };
  await api('review',{...review,fingerprint:ambiguous.fingerprint,indices:[ambiguous.issues.findIndex(i=>i.writing)]});
  const skipped = await finished();
  assert.equal(skipped.edits.length,0);
  assert.match(skipped.notes[0].reason,/唯一定位/);
  await api('discard',{id:skipped.id});
  console.log('通过表达问题定向改写、非目标段落隔离、无依据时限拦截、重复定位、确认与撤销');
}

async function start(input = {}) {
  const { source } = await api('inspect');
  return api('start', { source, nodeIds: ['1', '1.1'], mode: 'replace', find: '180天', replace: '150天', ...input });
}

async function test() {
  open();
  const protectedText = [
    '## 标题180天', '![180天](yibiao-asset://illustration/180天.png)', '<!-- yibiao-illustration:abc -->',
    '```mermaid\nA-->B[180天]\n```', '`180天`', '[参考](https://example.org/180天)', '<table><tr><td>180天</td></tr></table>',
  ].join('\n\n');
  const first = '总工期180天，验收180天。\n\n' + protectedText;
  const second = '|事项|时间|\n|---|---|\n|交付|180天|';
  store.importTenderMarkdown({ fileName: '要求.md', markdown: '项目工期' });
  store.updateTechnicalPlan({ outlineData: { outline: [
    { id: '1', title: '进度管理', content: first, children: [{ id: '1.1', title: '交付', content: second }] },
    { id: '2', title: '未选', content: '不可外传的180天' },
  ] } });
  database.db.exec('DROP TABLE technical_plan_revisions; PRAGMA user_version=39');
  database.close();
  open();
  assert.equal(content(), first);
  await assert.rejects(start({ nodeIds: ['gone'] }), /请选择/);
  await start();
  const preview = await finished();
  assert.equal(preview.edits.length, 3);
  assert.equal(content(), first);
  assert(events.some(t => t.type === 'content-revision' && t.status === 'running'));
  database.close();
  open();
  assert.deepEqual((await api('inspect')).draft, preview);
  await assert.rejects(api('apply', { id: preview.id, indices: [999] }), /有效/);
  const apply = () => api('apply', { id: preview.id, indices: [0, 2] });
  database.db.exec("CREATE TRIGGER fail_write BEFORE UPDATE OF content ON technical_plan_outline_nodes WHEN OLD.node_id='1.1' BEGIN SELECT RAISE(ABORT,'模拟失败'); END;");
  await assert.rejects(apply(), /模拟失败/);
  assert.equal(content(), first);
  assert.equal(store.chapterVersions('1').length, 0);
  database.db.exec('DROP TRIGGER fail_write');
  const { state } = await apply();
  assert.equal(content(), '总工期150天，验收180天。\n\n' + protectedText);
  assert.equal(state.outlineData.outline[0].children[0].content, second.replace('180天', '150天'));
  assert.equal(state.outlineData.outline[1].content, '不可外传的180天');
  assert.equal(store.chapterVersions('1')[0].content, first);
  assert(store.projectSnapshots({ action: 'list' }).some(s => s.label === '全文调整应用前'));
  await assert.rejects(apply(), /已变化/);
  const { undo } = await api('inspect');
  await api('undo', { id: undo.id });
  assert.equal(content(), first);
  assert.equal(load().outlineData.outline[0].children[0].content, second);
  assert(!store.readRevision().undo);

  respond = async ({ messages }) => {
    const { passages, instruction } = JSON.parse(messages[1].content);
    assert(!messages[1].content.includes('不可外传'));
    assert(!messages[1].content.includes('yibiao-asset'));
    assert.match(instruction, /工期/);
    return { edits: [{ id: passages[0].id, before: '总工期180天', after: '总工期150天', reason: '工期统一' }],
      notes: [{ id: passages.at(-1).id, reason: '请核对交付承诺' }] };
  };
  const ai = { mode: 'ai', instruction: '工期改为150天' };
  await start(ai);
  const draft = await finished();
  assert.equal(draft.notes.length, 1);
  assert.equal(draft.edits[0].after, '总工期150天');
  store.saveChapterContent({ nodeId: '1', content: '人工已改' });
  await assert.rejects(api('apply', { id: draft.id, indices: [0] }), /已变化/);
  assert.equal(content(), '人工已改');
  await api('discard', { id: draft.id });

  store.saveChapterContent({ nodeId: '1', content: first });
  for (const bad of [
    [{ id: 1, before: '180天', after: '150天' }],
    [{ id: 1, before: '不存在', after: '150天' }],
    [{ id: 1, before: '总工期', after: '![图片](file:///tmp/no)' }],
    [{ id: 1, before: '总工期', after: '工期' }, { id: 1, before: '工期', after: '时间' }],
  ]) {
    respond = async () => ({ edits: bad });
    await start(ai);
    const failed = await finished('error');
    assert(!failed.complete && !failed.edits.length);
    await api('discard', { id: failed.id });
  }
  await start({ replace: 'a|b' });
  const unsafe = await finished();
  await assert.rejects(api('apply', { id: unsafe.id, indices: [2] }), /结构/);
  await api('discard', { id: unsafe.id });
  assert.equal(content(), first);

  store.saveChapterContent({ nodeId: '1', content: '交付工期180天。' + '甲'.repeat(12500) });
  let calls = 0;
  respond = async ({ messages }) => {
    calls++;
    if (calls > 1) assert.equal(JSON.parse(messages[1].content).priorChanges[0].after, '150天');
    if (calls === 2) throw Error('模拟断流');
    return { edits: calls === 1 ? [{ id: 1, before: '180天', after: '150天' }] : [] };
  };
  await start(ai);
  const partial = await finished('error');
  assert.equal(partial.done, 1);
  store.updateTechnicalPlan({ revisionTask: { ...load().revisionTask, status: 'running' } });
  database.close();
  open();
  manager.getActiveTasks();
  assert.equal(load().revisionTask.status, 'error');
  assert.match(load().revisionTask.error, /中断/);
  assert.equal(store.readRevision().draft.done, 1);
  await api('retry', { id: partial.id, source: partial.source });
  const complete = await finished();
  assert.equal(complete.edits.length, 1);
  assert.equal(calls, complete.total + 1);
  await api('discard', { id: complete.id });
  respond = async ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('中止')), { once: true }));
  const { task } = await start(ai);
  await wait();
  await assert.rejects(start(ai), /任务/);
  assert.throws(() => store.saveOutlineConfig({ outlineMode: 'free' }), /全文调整/);
  assert.throws(() => store.importTenderMarkdown({ fileName: '不能替换.md', markdown: '其他项目' }), /全文调整/);
  assert.throws(() => require('../electron/services/technicalProjectDeletion.cjs').deleteTechnicalProject({
    workflowKind: 'technical-plan', projectId: 'demo', registry: { projects: [{ id: 'demo', workflowKind: 'technical-plan' }] },
    store, close: () => assert.fail('不应关闭数据库'),
  }), /任务正在运行/);
  await assert.rejects(api('stop', { taskId: 'other' }), /结束/);
  await api('stop', { taskId: task.task_id });
  const canceled = await finished('stopped');
  assert(!canceled.complete);
  assert(content().includes('180天'));
  store.importTenderMarkdown({ fileName: '新标段.md', markdown: '其他标段' });
  assert(!store.readRevision().draft);
  const outline = Array.from({ length: 150 }, (_, i) => ({
    id: String(i + 1), title: '工作计划' + i, content: '工期为180天。' + '验收程序与材料交付。'.repeat(200),
  }));
  store.updateTechnicalPlan({ outlineData: { outline } });
  const nodeIds = outline.map(c => c.id);
  const started = Date.now();
  await start({ nodeIds });
  const large = await finished();
  assert.equal(large.edits.length, outline.length);
  await api('apply', { id: large.id, indices: [...large.edits.keys()] });
  assert(load().outlineData.outline.every(c => c.content.startsWith('工期为150天。')));
  const last = (await api('inspect')).undo;
  const snapshot = store.projectSnapshots({ action: 'list' })[0];
  store.saveChapterContent({ nodeId: '1', content: '事后人工修订' });
  await assert.rejects(api('undo', { id: last.id }), /已变化/);
  store.projectSnapshots({ action: 'restore', id: snapshot.id });
  assert.equal(content(), outline[0].content);
  assert.equal(store.readRevision().draft.id, large.id);
  await api('discard', { id: large.id });
  await verifyChapterReview();
  await verifyWritingReview();
  console.log('150 节共', outline.reduce((n, c) => n + c.content.length, 0), '字，本地替换、应用、撤销过期拦截、快照恢复共', Date.now() - started, '毫秒');
  console.log('全文调整通过：旧库迁移、范围与结构保护、逐项应用、事务回滚、快照、撤销、过期拦截、断点续试、停止。');
}

test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  database?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
