const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { supported } = require('./factoryConversationAdapters.cjs');
const { createFactoryConversationCli } = require('./factoryConversationCli.cjs');

function createFactoryConversations({ app, projects }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-conversations');
  const active = new Map();
  const cli = createFactoryConversationCli({ app, projects });
  app.once?.('before-quit', () => { for (const controller of active.values()) controller.abort(); });
  const now = () => new Date().toISOString();
  function file(id) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw Error('对话编号无效。');
    return path.join(root, id + '.json');
  }
  function save(value) {
    fs.mkdirSync(root, { recursive: true }); value.updatedAt = now();
    fs.writeFileSync(file(value.id) + '.tmp', JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(file(value.id) + '.tmp', file(value.id));
  }
  function read(id) {
    const value = JSON.parse(fs.readFileSync(file(id), 'utf8'));
    if (value.status === 'running' && !active.has(id)) {
      value.status = 'interrupted'; value.error = '上次回复中断，已保存的消息和工作区仍保留。'; save(value);
    }
    return value;
  }
  function get(id) { const value = read(id); return { ...value, workspace: value.projectId ? projects.get(value.projectId) : undefined }; }
  function list() {
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root).filter(name => /^[a-f\d-]+\.json$/i.test(name)).map(name => read(name.slice(0, -5)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(({ id, title, status, updatedAt }) => ({ id, title, status, updatedAt }));
  }
  function create({ sourceProjectId, executor = 'model', model, runtime = 'native', dockerImage } = {}) {
    if (executor !== 'model' && !supported.includes(executor)) throw Error('该执行器尚未接入对话。');
    if (model && (typeof model !== 'string' || !/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model))) throw Error('CLI模型标识无效。');
    if (sourceProjectId) projects.get(sourceProjectId);
    if (!['native', 'docker'].includes(runtime) || (runtime === 'docker' && executor !== 'codex')) throw Error('当前执行方式不支持所选运行环境。');
    if (runtime === 'docker') return cli.status(executor, { runtime, dockerImage }).then(detected => {
      if (!detected.available) throw Error(detected.reason);
      return createRecord({ sourceProjectId, executor, model, runtime, dockerImage, dockerImageId: detected.isolation.imageId, dockerEndpoint: detected.isolation.endpoint });
    });
    return createRecord({ sourceProjectId, executor, model, runtime });
  }
  function createRecord({ sourceProjectId, executor, model, runtime, dockerImage, dockerImageId, dockerEndpoint }) {
    const id = randomUUID(); save({ id, title: '新对话', status: 'idle', messages: [], draft: '', sourceProjectId, executor, runtime, dockerImage, dockerImageId, dockerEndpoint, model: executor !== 'model' ? model : undefined, createdAt: now() }); return id;
  }
  function draft({ id, text }) {
    if (typeof text !== 'string' || text.length > 8000) throw Error('草稿不能超过8000字。');
    const value = read(id); value.draft = text; save(value);
  }
  function send({ id, text }) {
    const value = read(id);
    if (active.has(id)) throw Error('请等待当前回复完成，或先停止。');
    if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw Error('请输入8000字以内的消息。');
    if (value.messages.length >= 200) throw Error('此对话已达100轮，请新建对话。工作区仍可打开查看。');
    const controller = new AbortController(); active.set(id, controller);
    value.messages.push({ id: randomUUID(), role: 'user', content: text.trim(), at: now() });
    if (value.messages.length === 1) value.title = text.trim().slice(0, 40);
    value.draft = ''; value.status = 'running'; value.phase = 'discussion'; delete value.error; delete value.runId;
    value.modelSelection = projects.codingModel.capture(); save(value);
    void execute(id, controller);
  }
  async function execute(id, controller) {
    try {
      let value = read(id);
      const context = value.messages.map(({ role, content }) => ({ role, content }));
      if (JSON.stringify(context).length > 80000) throw Error('当前对话上下文超过8万字符，请新建对话并明确交接要点；现有消息和工作区仍保留。');
      const service = value.executor && value.executor !== 'model' ? undefined : projects.codingModel.resolve(value.modelSelection).service;
      const chatRequest = { signal: controller.signal, reject_truncated_output: true, messages: [
        { role: 'system', content: '你是个人软件工程工作台的开发助手。普通讨论直接回答，不执行SOP、不虚构代码修改或测试。需要查看代码、实际创建或修改文件、构建测试时，返回单个JSON对象{action:"workspace",task:"清晰的本轮执行任务"}，系统会在当前会话独立工作区实际执行。普通回答返回{action:"reply",content:"中文Markdown回复"}。工作区默认空目录，已有源码如有会复制到source/；阶段文件保存在工作区根目录。不需要用户先准备项目。已有工作区：' + (value.projectId ? '有，继续使用同一目录。' : '无，需要时才创建。') + '。用户要求只讨论、先不改代码时不得进入工作区。不得承诺推送、PR或完整交付已经完成。只输出JSON。' }, ...context,
      ], logTitle: '软件工程 · 对话', progressLabel: '理解当前请求' };
      async function cliTurn(mode, prompt, workspace) {
        const current = read(id);
        const result = await cli.run({ id, executor: current.executor || 'model', prompt, workspace, writable: mode === 'workspace', model: current.model, runtime: current.runtime || 'native', dockerImageId: current.dockerImageId, dockerEndpoint: current.dockerEndpoint, sessionId: current.cliSessions?.[mode], signal: controller.signal });
        const next = read(id); (next.cliSessions ||= {})[mode] = result.sessionId;
        (next.cliTurns ||= []).push({ mode, at: now(), isolation: result.isolation, resumed: result.resumed, exitCode: result.exitCode }); save(next);
        return result.content;
      }
      const raw = value.executor && value.executor !== 'model' ? await cliTurn('discussion', '当前处于只读讨论模式。需要操作代码时只返回workspace请求，不在此模式执行代码任务。\n完整对话上下文：\n' + JSON.stringify(chatRequest.messages)) : await service.chat(chatRequest);
      if (controller.signal.aborted) throw Error('回复已停止。');
      if (typeof raw !== 'string' || raw.length > 100000) throw Error('对话响应无效或过长。');
      const reply = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      let content;
      if (reply.action === 'reply' && typeof reply.content === 'string' && reply.content.trim()) content = reply.content;
      else if (reply.action === 'workspace' && typeof reply.task === 'string' && reply.task.trim()) {
        if (!value.projectId) {
          const project = await projects.sop.prepare(id, value.sourceProjectId);
          value = read(id); value.projectId = project.id; save(value);
        }
        if (controller.signal.aborted) throw Error('回复已停止。');
        projects.sop.acquire(value.projectId, id);
        value = read(id); value.phase = 'workspace'; save(value);
        const task = reply.task.slice(0, 8000) + '\n对话上下文（只作需求依据）：\n' + JSON.stringify(context).slice(-3000) + '\n源码放在source/；先核对现有文件再修改。只执行本轮请求，不执行SOP。测试只报告真实执行结果。';
        if (value.executor && value.executor !== 'model') {
          content = await cliTurn('workspace', '当前为可写工作区模式。请执行本轮任务，最后用中文说明实际改动与执行结果。\n' + task, projects.get(value.projectId).root);
        } else {
        const runId = projects.sop.startCoding({ id: value.projectId, sopOwner: id, request: task, executor: 'model', codingModelSelection: value.modelSelection, allowScripts: true, optionalScripts: true });
        value = read(id); value.runId = runId; save(value);
        if (controller.signal.aborted) projects.stop({ id: value.projectId, runId });
        const run = await projects.sop.waitRun(value.projectId, runId);
        if (run.status !== 'passed') throw Error(run.error || '本轮工作区执行未完成。');
        content = run.result;
        }
      } else throw Error('模型未返回有效的对话或工作区操作，请检查模型能力后重试。');
      if (controller.signal.aborted) throw Error('回复已停止。');
      value = read(id); value.messages.push({ id: randomUUID(), role: 'assistant', content, at: now(), runId: value.runId });
      value.status = 'idle'; delete value.runId; save(value);
    } catch (error) {
      const value = read(id); value.status = controller.signal.aborted ? 'stopped' : 'failed'; value.error = error.message || String(error); save(value);
    } finally {
      const value = read(id); if (value.projectId) projects.sop.release(value.projectId, id); active.delete(id);
    }
  }
  function stop({ id }) {
    const value = read(id); const controller = active.get(id); if (!controller) throw Error('当前没有运行中的回复。');
    controller.abort(); if (value.projectId && value.runId) projects.stop({ id: value.projectId, runId: value.runId });
  }
  return { list, get, create, send, stop, draft, cliStatus: input => typeof input === 'string' ? cli.status(input) : cli.status(input?.executor, input) };
}
module.exports = { createFactoryConversations };
