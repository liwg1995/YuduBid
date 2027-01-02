// cd client && node scripts/verify-official-document.cjs
// 临时中文工作区、本地真实文件解析和固定模型返回值，不访问网络。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '公文工作区-');
const { app, dialog } = require('electron');
const { getOfficialDocumentDir } = require('../electron/utils/paths.cjs');
const { createOfficialDocumentService } = require('../electron/services/officialDocumentService.cjs');
const { summarizeOfficialDocumentState } = require('../electron/agents/tools/officialDocumentReadTools.cjs');
const { deriveOfficialDocumentAction } = require('../electron/agents/planners/officialDocumentPlanner.cjs');

app.setPath('userData', root);
const action = state => deriveOfficialDocumentAction(summarizeOfficialDocumentState(state));

async function verify() {
  await app.whenReady();
  let calls = 0;
  let reply = '';
  const aiService = {
    chat(request) {
      calls++;
      assert.equal(request.reject_truncated_output, true);
      return reply;
    },
    requestJson(request) {
      calls++;
      assert.equal(request.fail_on_truncated_output, true);
      return reply;
    },
  };
  const open = () => createOfficialDocumentService({ app, aiService });
  const service = open();
  const events = [];
  const sender = { isDestroyed: () => false, once() {}, send: (_, state) => events.push(state.task?.status) };
  service.subscribe(sender);
  service.subscribe(sender);
  const draft = '  第一版正文\n\n请在月底前反馈。\n';
  const input = service.saveInput({ documentType: '请示', issuer: '办公室', facts: '月底前反馈', needTitle: false }).input;
  reply = '补充具体反馈时间。';
  let state = await service.checkDraft({ draft });
  assert.deepEqual(events, [undefined, undefined, 'running', 'success']);
  assert.equal(state.draft, draft);
  assert.equal(action(state), 'polish-draft');
  assert.equal(service.saveDraft(draft).review, reply);
  assert.equal(service.saveInput({ ...input, tone: '简明' }).review, reply);
  for (const [key, value] of Object.entries({
    issuer: '综合处', recipient: '各单位', facts: '月底前提交', audienceRelation: '上行', documentType: '通知',
  })) {
    const checked = await service.checkDraft({ input, draft });
    assert.equal(checked.review, reply);
    assert.equal(service.saveInput({ ...input, [key]: value }).review, '', key);
  }
  await service.checkDraft({ input, draft });
  assert.equal(service.saveDraft('替换稿').review, '');
  assert.equal(open().loadState().review, '');
  console.log('检查意见随正文或审核依据变化失效，原稿格式和订阅次数验证通过');

  await service.checkDraft({ draft });
  reply = '润色版';
  state = await service.polishDraft();
  assert.equal(state.review, '');
  assert.equal(state.revisions[1].content, draft);
  assert.equal(action(state), 'review-and-export');
  const polished = state.revisions[0];
  assert.deepEqual(service.saveRevision().revisions[0], polished);
  assert.equal(action(service.saveDraft('全新手稿')), 'check-draft');
  assert.equal(action(await service.checkDraft()), 'polish-draft');
  service.saveDraft(polished.content);
  reply = '定向改写版';
  state = await service.rewriteDraft({ instruction: '精简表述' });
  assert.equal(state.revisions[0].title, '请示改写版');
  assert.deepEqual(state.revisions[1], polished);
  assert.equal(action(state), 'review-and-export');
  service.saveDraft('准备生成前的手稿');
  reply = '重新生成的公文';
  state = await service.generateDraft({ input });
  assert.equal(state.revisions[0].type, 'draft');
  assert.equal(state.revisions[1].content, '准备生成前的手稿');
  assert.equal(action(state), 'check-draft');
  reply = { issuer: '', documentType: '无法识别', needTitle: true, facts: '提取的材料' };
  state = await service.extractInputFromDraft();
  assert.equal(state.input.issuer, input.issuer);
  assert.equal(state.input.documentType, input.documentType);
  assert.equal(state.input.needTitle, false);
  assert.match(state.prompt, /提取的材料/);
  console.log('生成、润色和改写可恢复原稿，提取要素及 Agent 当前稿判断通过');

  const original = state.draft;
  for (const value of ['', '   ', null]) {
    reply = value;
    await assert.rejects(service.polishDraft(), /有效内容/);
    assert.equal(service.loadState().draft, original);
    assert.equal(service.loadState().task.status, 'error');
  }
  assert.equal(service.saveDraft('修正后的正文').task, undefined);
  let release;
  reply = new Promise(resolve => { release = resolve; });
  const pending = service.checkDraft();
  assert.equal(service.loadState().task.status, 'running');
  for (const change of [() => service.saveDraft('重复保存'), () => service.saveRevision(), () => service.saveInput(input), () => service.clear()]) {
    assert.throws(change, /处理中/);
  }
  await assert.rejects(service.importDraft(), /处理中/);
  await assert.rejects(service.polishDraft(), /处理中/);
  const dir = getOfficialDocumentDir(app);
  fs.writeFileSync(path.join(dir, 'draft.md'), '外部修改', 'utf8');
  release('原稿的过期意见');
  await assert.rejects(pending, /草稿已更改/);
  assert.equal(open().loadState().draft, '外部修改');
  assert.equal(open().loadState().review, '');
  console.log('模型空回复、并发保存、重复任务和外部改稿保护通过');

  const file = path.join(root, '真实导入材料.txt');
  fs.writeFileSync(file, '导入的新公文', 'utf8');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  const importing = service.importDraft();
  assert.throws(() => service.clear(), /正在导入/);
  await assert.rejects(service.checkDraft(), /正在导入/);
  const imported = await importing;
  assert.ok(imported.success, imported.message);
  assert.equal(imported.state.draft, '导入的新公文');
  assert.equal(imported.state.revisions[1].content, '外部修改');
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  assert.equal((await service.importDraft()).success, false);
  assert.deepEqual(open().loadState(), imported.state);

  const longDraft = '  ' + '长'.repeat(120000) + '文末核验\n';
  for (let i = 0; i < 12; i++) service.saveRevision({ content: '原稿' + i });
  service.saveRevision({ content: longDraft });
  const restored = open().loadState();
  assert.equal(restored.revisions.length, 10);
  assert.equal(new Set(restored.revisions.map(item => item.id)).size, 10);
  assert.equal(restored.revisions[0].content, longDraft);
  assert.equal(restored.draft, longDraft);
  const before = calls;
  await assert.rejects(service.extractInputFromDraft({ draft: longDraft.slice(0, 60001) }), /60000/);
  await assert.rejects(service.checkDraft(), /120000/);
  await assert.rejects(service.rewriteDraft({ instruction: '精简' }), /120000/);
  await assert.rejects(service.polishDraft(), /120000/);
  assert.equal(calls, before);
  assert.equal(open().loadState().draft, longDraft);
  const stateFile = path.join(dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    ...restored, task: { id: 'interrupted', status: 'running', type: 'polish', progress: 10 },
  }), 'utf8');
  const recovered = open().loadState();
  assert.equal(recovered.task.status, 'error');
  assert.equal(recovered.draft, longDraft);
  assert.deepEqual(open().loadState(), recovered);
  assert.ok(service.clear().success);
  const empty = open().loadState();
  assert.equal(empty.draft, '');
  assert.equal(empty.review, '');
  assert.equal(empty.revisions.length, 0);
  assert.equal(empty.importedFileName, '');
  assert.equal(fs.existsSync(path.join(dir, 'draft.md')), false);
  console.log('中文路径导入和取消、长稿原文及历史版本保留、超长请求拦截和清空通过');
}

verify().then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
