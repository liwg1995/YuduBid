const fs = require('node:fs');
const path = require('node:path');

function createFactoryTaskDraftStore({ root, writeJson, now, templates }) {
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const directory = path.join(root, 'task-drafts');
  function file(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('任务草稿编号无效。');
    return path.join(directory, id + '.json');
  }
  function load(id) {
    const location = file(id);
    const draft = fs.existsSync(location) ? JSON.parse(fs.readFileSync(location, 'utf-8')) : { id, revision: 0, data: null };
    let consumed = -1;
    if (fs.existsSync(root)) for (const entry of fs.readdirSync(root)) {
      const taskFile = path.join(root, entry, 'task.json');
      if (!uuid.test(entry) || !fs.existsSync(taskFile)) continue;
      const origin = JSON.parse(fs.readFileSync(taskFile, 'utf-8')).originDraft;
      if (origin?.id === id) consumed = Math.max(consumed, origin.revision);
    }
    return consumed >= draft.revision ? { id, revision: consumed + 1, data: null } : draft;
  }
  function check(id, expectedRevision) {
    const current = load(id);
    if (current.revision !== expectedRevision) throw new Error('任务草稿已更新或已创建任务，请重新打开草稿核对。当前填写内容仍保留在窗口中。');
    return current;
  }
  function write(id, expectedRevision, data) {
    check(id, expectedRevision);
    const record = { id, revision: expectedRevision + 1, updatedAt: now(), data };
    fs.mkdirSync(directory, { recursive: true });
    writeJson(file(id), record);
    return record;
  }
  function save({ id, expectedRevision, data }) {
    if (!data || typeof data.title !== 'string' || data.title.length > 100 || typeof data.brief !== 'string' || data.brief.length > 12000) throw new Error('任务草稿内容无效或超出长度限制。');
    templates.get(data.templateId, data.templateVersion);
    if (!Number.isInteger(data.templateVersion)) throw new Error('请选择任务模板版本。');
    if (data.source && (typeof data.source.taskId !== 'string' || typeof data.source.outputId !== 'string' || typeof data.source.title !== 'string')) throw new Error('草稿引用资料无效。');
    return write(id, expectedRevision, { title: data.title, brief: data.brief, templateId: data.templateId, templateVersion: data.templateVersion, ...(data.source && {source:{taskId:data.source.taskId,outputId:data.source.outputId,title:data.source.title,...(data.source.kind === 'requirements' && {kind:'requirements'})}}) });
  }
  function discard({ id, expectedRevision }) { return write(id, expectedRevision, null); }
  function list() {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter((name) => name.endsWith('.json') && uuid.test(name.slice(0, -5))).map((name) => load(name.slice(0,-5))).filter((item) => item.data).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return { load, save, discard, list, check };
}
module.exports = { createFactoryTaskDraftStore };
