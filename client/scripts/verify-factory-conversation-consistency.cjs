// cd client && node --test scripts/verify-factory-conversation-consistency.cjs
// 使用真实对话存储，控制模型回调与用户操作的顺序，不连接外部服务。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
const { createFactoryConversationDeliveries } = require('../electron/services/factoryConversationDeliveries.cjs');

const ask = {
  action: 'ask', mode: 'discussion', task: '确定交付范围',
  questions: [{ id: 'scope', question: '需要哪些文档？', options: [{ label: '全部', value: 'all' }, { label: '仅设计', value: 'design' }] }],
};
const reply = { action: 'reply', content: '已整理' };

async function until(predicate, message) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await delay(5);
  }
  assert.fail(message);
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工厂对话时序-'));
  const app = { getPath: () => root };
  const calls = [];
  const aiService = {
    chat(input) {
      return new Promise((resolve, reject) => {
        calls.push({ ...input, resolve, reject, finish: value => resolve(JSON.stringify(value)) });
      });
    },
  };
  const projects = createFactoryProjects({ app, aiService });
  const chat = createFactoryConversations({ app, projects });
  const id = chat.create();
  const current = () => chat.get(id);
  const status = state => until(() => current().status === state, '等待对话状态超时 ' + state);
  const call = async index => {
    await until(() => calls[index], '模型未开始请求 ' + index);
    return calls[index];
  };
  t.after(async () => {
    if (current().status === 'running') chat.stop({ id });
    for (const pending of calls) pending.finish(reply);
    await delay(5);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { id, chat, current, status, calls, call, root, app, projects };
}

test('等待补充信息时保留排队消息、草稿及之后的配置修改，回答问题后仍可恢复队列', async t => {
  const { chat, id, call, current, status } = fixture(t);
  chat.send({ id, text: '整理资料' });
  const first = await call(0);
  const queued = chat.send({ id, text: '接着生成清单', mode: 'queue' });
  chat.draft({ id, text: '还没写完的下一条', modelResourceId: 'global' });
  first.finish(ask);
  await status('waiting');
  const waiting = current();
  assert.equal(waiting.draft, '还没写完的下一条');
  assert.equal(waiting.modelResourceId, 'global');
  assert.equal(waiting.queue[0].id, queued.id);
  assert.equal(waiting.queuePaused, true);
  assert.throws(() => chat.queueAction({ id, action: 'resume' }), /问题/);
  assert.throws(() => chat.queueAction({ id, action: 'steer', itemId: queued.id, expectedRevision: 1 }), /问题/);
  chat.answerQuestion({ id, questionId: waiting.pendingQuestion.id, answers: [{ id: 'scope', value: 'design' }] });
  (await call(1)).finish(reply);
  await status('idle');
  assert.equal(current().draft, waiting.draft);
  chat.queueAction({ id, action: 'resume' });
  (await call(2)).finish(reply);
  await status('idle');
  assert.equal(current().messages.at(-2).id, queued.id);
  assert.equal(current().draft, waiting.draft);
});

test('补充问题未答时新入队的消息需要等待，输入选项重试不会重复发送', async t => {
  const { id, chat, call, current, status } = fixture(t);
  chat.send({ id, text: '确定范围' });
  (await call(0)).finish(ask);
  await status('waiting');
  assert.equal(chat.send({ id, mode: 'queue', text: '补充材料' }).status, 'queued');
  assert.equal(current().status, 'waiting');
  assert.equal(current().queuePaused, true);
  const choice = { id, text: '仅设计', requestId: randomUUID() };
  chat.draft({ id, text: choice.text });
  const result = chat.send(choice);
  assert.equal(current().draft, '');
  assert.equal(chat.send(choice).id, result.id);
  (await call(1)).finish(reply);
  await status('idle');
  assert.equal(chat.send(choice).id, result.id);
  assert.equal(current().messages.length, 3);
  assert.equal(current().queue.length, 1);
});

test('前一轮结束或取消后，迟到的正文、模型和用量回调不能写入当前对话', async t => {
  const { id, chat, call, current, status } = fixture(t);
  chat.send({ id, text: '第一次' });
  const first = await call(0);
  first.finish(reply);
  await status('idle');
  chat.send({ id, text: '第二次' });
  const second = await call(1);
  first.streamCallback({ content: JSON.stringify(reply) });
  first.responseMetaCallback({ model: '旧模型', usage: { total_tokens: 500 } });
  assert.equal(current().live, undefined);
  assert.equal(current().modelInfo, undefined);
  assert.equal(current().lastUsage, undefined);
  chat.stop({ id });
  await status('stopped');
  second.responseMetaCallback({ model: '已取消' });
  assert.equal(current().modelInfo, undefined);
});

test('超限恢复摘要即使不响应取消，停止也会立即生效且不再重试', async t => {
  const { id, chat, call, calls, current, status } = fixture(t);
  chat.send({ id, text: '第一次' });
  (await call(0)).finish(reply);
  await status('idle');
  chat.send({ id, text: '第二次' });
  (await call(1)).reject(Error('maximum context length'));
  const summary = await call(2);
  assert.match(summary.logTitle, /超限恢复摘要/);
  chat.stop({ id });
  await status('stopped');
  assert(summary.signal.aborted);
  summary.resolve('迟到的摘要');
  await delay(10);
  assert.equal(calls.length, 3);
  assert.equal(current().status, 'stopped');
  assert.equal(current().contextState.compactions, 0);
});

test('超限重试不会把失败请求的半截回复和思考过程当成新结果', async t => {
  const { id, chat, call, current, status } = fixture(t);
  chat.send({ id, text: '整理上文' });
  (await call(0)).finish(reply);
  await status('idle');
  chat.send({ id, text: '提炼要点' });
  const failed = await call(1);
  failed.streamCallback({ content: '{"action":"reply","content":"旧内容', reasoning: '旧过程' });
  assert.equal(current().live.reasoning, '旧过程');
  failed.reject(Error('maximum context length'));
  (await call(2)).resolve('交接摘要');
  const retry = await call(3);
  failed.responseMetaCallback({ model: '旧模型' });
  assert.equal(current().modelInfo, undefined);
  assert.equal(current().live?.reasoning || '', '');
  retry.finish(reply);
  await status('idle');
  assert.equal(current().messages.at(-1).content, reply.content);
  assert.equal(current().messages.at(-1).reasoning, undefined);
  assert.equal(current().contextState.compactions, 1);
});

test('消息写入失败时可以直接用原草稿重试，不会遗留运行锁', async t => {
  const { id, chat, call, current, status, root } = fixture(t);
  const tempFile = path.join(root, 'workspace', 'factory-conversations', id + '.json.tmp');
  const text = '尚未保存的内容';
  chat.draft({ id, text });
  fs.mkdirSync(tempFile);
  try {
    assert.throws(() => chat.send({ id, text }), error => ['EISDIR', 'EACCES', 'EPERM'].includes(error.code));
    assert.equal(current().draft, text);
    assert.equal(current().messages.length, 0);
  } finally {
    fs.rmdirSync(tempFile);
  }
  chat.send({ id, text });
  (await call(0)).finish(reply);
  await status('idle');
  assert.equal(current().draft, '');
  assert.equal(current().messages.length, 2);
});

test('流式回复中途无法落盘时释放运行锁，恢复写入后可手动继续队列', async t => {
  const { id, chat, call, status, current, root } = fixture(t);
  const tempFile = path.join(root, 'workspace', 'factory-conversations', id + '.json.tmp');
  const warn = t.mock.method(console, 'warn', () => {});
  const logged = label => warn.mock.calls.some(item => item.arguments[0] === label && item.arguments[1].conversationId === id);
  chat.send({ id, text: '生成建议' });
  const first = await call(0);
  chat.send({ id, mode: 'queue', text: '后续操作' });
  first.streamCallback({ content: '{"action":"reply","content":"一' });
  fs.mkdirSync(tempFile);
  try {
    first.streamCallback({ content: '{"action":"reply","content":"一条建议' });
    await until(() => logged('[factory-conversation-stream-save]'), '没有记录流式暂存故障');
    first.finish(reply);
    await until(() => logged('[factory-conversation-finalize]'), '没有记录回复写入故障');
  } finally {
    fs.rmdirSync(tempFile);
  }
  assert.equal(current().status, 'interrupted');
  assert.equal(current().queuePaused, true);
  chat.queueAction({ id, action: 'resume' });
  (await call(1)).finish(reply);
  await status('idle');
  assert.equal(current().messages.at(-2).content, '后续操作');
});

test('重复获取列表不重读未变更的历史，发送、外部替换、删除后显示最新状态', async t => {
  const { id, chat, call, status, root } = fixture(t);
  const filename = path.join(root, 'workspace', 'factory-conversations', id + '.json');
  const another = chat.create();
  const read = t.mock.method(fs, 'readFileSync');
  const count = () => read.mock.calls.filter(item => item.arguments[0] === filename).length;
  const summary = () => chat.list().find(item => item.id === id);
  const first = summary();
  const reads = count();
  first.title = '外部修改列表对象';
  assert.notEqual(summary().title, first.title);
  assert.equal(count(), reads);
  chat.send({ id, text: '更新标题' });
  assert.equal(summary().status, 'running');
  assert.equal(summary().title, '更新标题');
  (await call(0)).finish(reply);
  await status('idle');
  assert.equal(summary().status, 'idle');
  const value = JSON.parse(fs.readFileSync(filename, 'utf8'));
  fs.writeFileSync(filename + '.tmp', JSON.stringify({ ...value, title: '文件已替换' }), 'utf8');
  fs.renameSync(filename + '.tmp', filename);
  assert.equal(summary().title, '文件已替换');
  chat.remove({ id: another });
  assert.equal(chat.list().length, 1);
});

test('普通讨论轮询成果和推送增量不重读正文，新增角色产出仍可登记', async t => {
  const { id, chat, root, app, projects, call, status } = fixture(t);
  const deliveries = createFactoryConversationDeliveries({ app, projects, conversations: chat });
  const linked = chat.create();
  const project = await projects.sop.prepare(randomUUID());
  const filename = path.join(root, 'workspace', 'factory-conversations', linked + '.json');
  const value = { ...JSON.parse(fs.readFileSync(filename, 'utf8')), projectId: project.id };
  fs.writeFileSync(filename, JSON.stringify(value), 'utf8');
  chat.list();
  const getProject = t.mock.method(projects, 'get');
  const read = t.mock.method(fs, 'readFileSync');
  const count = () => read.mock.calls.filter(item => path.dirname(item.arguments[0]) === path.dirname(filename)).length;
  for (let n = 0; n < 3; n++) assert.deepEqual(deliveries.list(), []);
  assert.equal(count(), 0);
  chat.draft({ id: linked, text: '只讨论方案' });
  assert.deepEqual(deliveries.list(), []);
  assert.equal(getProject.mock.callCount(), 0);
  let pushed = false;
  const unsubscribe = chat.subscribe(event => { if (event.live) pushed = true; });
  t.after(unsubscribe);
  chat.send({ id, text: '先讨论' });
  const model = await call(0);
  model.streamCallback({ content: '{"action":"reply","content":"已整理' });
  const readsBeforePush = count();
  await until(() => pushed, '未收到流式推送');
  assert.equal(count(), readsBeforePush);
  model.finish(reply);
  await status('idle');
  assert(chat.deliverySources().some(item => item.projectId === project.id), '工作区删除保护仍检查没有成果的会话');
  value.roleCalls = [{ id: randomUUID(), status: 'completed', output: '协作意见' }];
  fs.writeFileSync(filename, JSON.stringify(value), 'utf8');
  assert.deepEqual(deliveries.list().map(item => item.id), [linked]);
});
