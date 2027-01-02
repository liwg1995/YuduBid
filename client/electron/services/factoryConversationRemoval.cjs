const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const busyMessage = '请先暂停流程、结束执行或关闭预览，再删除对话。';
const sharedMessage = '工作区或关联流程仍被其他对话、项目或档案引用，请保留产物。';
const changedMessage = '对话或关联流程已更新，请重新核对删除范围。';
function checkedId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('删除范围中存在无效编号。');
  return id;
}

function createFactoryConversationRemoval({ app, projects, requirements, conversations, deliveries, formal, shell }) {
  const base = path.join(app.getPath('userData'), 'workspace');

  // 只处理工厂管理的目录。不能通过软链接父目录移走其他位置的文件。
  function local(...parts) {
    if (fs.lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('工作区目录是符号链接，请先核对目录。');
    let file = base;
    for (const part of parts) {
      file = path.join(file, part);
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('删除范围中存在符号链接，请先核对目录。');
    }
    return file;
  }

  function inspect(id) {
    checkedId(id);
    const value = conversations.get(id);
    if (value.id !== id || value.projectId !== value.workspace?.id) throw Error('对话工作区记录不一致，请核对后重试。');
    const busy = value.status === 'running' || deliveries.busy?.(id) ||
      value.workspace?.sopOwner || value.workspace?.runs.some(run => ['running', 'stopping'].includes(run.status));
    try {
      return collectScope(id, value, busy);
    } catch (error) {
      // 对关联工作区的核查失败时，禁止整组删除，仍允许正常保存当前对话的产物。
      console.warn('[Factory] 无法核对关联流程的删除范围', { code: error.code, message: error.message });
      return { value, busy, info: {
        id, title: value.title, updatedAt: value.updatedAt, workspacePath: value.workspace?.root,
        canDeleteAll: false, reason: '无法核对关联流程或工作区，请保留产物后单独管理。',
        scope: '', workflows: [], workspaceCount: 0,
      }};
    }
  }

  function collectScope(id, value, busy) {
    const tasks = (requirements?.list() || []).map(item => {
      const task = (requirements.deliverableSource || requirements.get)(checkedId(item.id));
      if (task.id !== item.id) throw Error('关联流程记录不一致。');
      return task;
    });
    const takeover = tasks.find(task => task.id === value.takeoverRequirementId && task.projectId && task.projectId === value.projectId);
    // 检查点恢复出来的副本沿用来源说明，但已经是独立流程。
    const owned = new Set(tasks.filter(task => !task.parentRequirementId &&
      (task === takeover || (!task.checkpointOrigin && task.originConversation?.id === id))).map(task => task.id));
    for (let size = -1; size !== owned.size;) {
      size = owned.size;
      for (const task of tasks) if (owned.has(task.parentRequirementId)) owned.add(task.id);
    }
    const related = tasks.filter(task => owned.has(task.id)).sort((a,b) => a.id.localeCompare(b.id));
    const projectIds = new Set([value.projectId, ...related.map(task => task.projectId)].filter(Boolean));
    const parallel = [];
    const branchIds = new Set();
    const directory = owned.size && local('factory-parallel-groups');
    if (directory && fs.existsSync(directory)) {
      for (const name of fs.readdirSync(directory)) {
        if (!name.endsWith('.json') || !uuid.test(name.slice(0, -5))) continue;
        const group = JSON.parse(fs.readFileSync(local('factory-parallel-groups', name), 'utf8'));
        if (!owned.has(group.owner) || !projectIds.has(group.projectId) || group.id + '.json' !== name) continue;
        parallel.push(name);
        for (const branch of group.branches) branchIds.add(checkedId(branch.projectId));
      }
    }
    for (const branch of branchIds) projectIds.add(branch);
    const workspaces = [];
    let reason;
    if (busy || related.some(task => ['running','pausing','stopping'].includes(task.status) ||
        formal?.busy(task.id) || requirements.removalBusy?.(task.id, task.projectId))) reason = busyMessage;

    if (!reason && (owned.size || projectIds.size)) {
      const others = conversations.deliverySources().filter(item => item.id !== id);
      const refers = item => projectIds.has(item.projectId) || projectIds.has(item.sourceProjectId);
      if (others.some(item => refers(item) || owned.has(item.takeoverRequirementId) || item.id === takeover?.originConversation?.id)
        || conversations.projectList().some(refers)
        || tasks.some(task => !owned.has(task.id) && (refers(task) || task.attempts?.some(item => projectIds.has(item.projectId))))
        || deliveries.references?.(id, projectIds, owned)
        || projectIds.has(value.sourceProjectId)) reason = sharedMessage;
    }

    for (const projectId of projectIds) {
      if (reason) break;
      checkedId(projectId);
      const project = projectId === value.projectId ? value.workspace : projects.get(projectId);
      if (project.id !== projectId) throw Error('关联项目记录不一致。');
      if (project.sopOwner || ['running', 'waiting'].includes(project.delivery?.status) || project.runs.some(run => ['running','stopping'].includes(run.status))) {
        reason = busyMessage;
        break;
      }
      const key = path.basename(project.root);
      // 对话转流程时会为源码快照创建随机编号的独立工作区。
      const snapshot = related.some(task => task.projectId === projectId && task.sourceProjectId === projectId &&
        task.originConversation?.requestId && !task.checkpointOrigin);
      if (!project.requirementPrepared || !uuid.test(key) || !(key === id || owned.has(key) || snapshot || branchIds.has(projectId))
          || project.root !== fs.realpathSync(local('factory-code', key))) {
        reason = '该工作区不是本对话或关联流程的专属目录，请保留产物后单独管理。';
        break;
      }
      workspaces.push(project);
    }
    const scope = createHash('sha256').update(JSON.stringify([
      id, value.updatedAt, value.projectId, value.takeoverRequirementId,
      related.map(task => [task.id,task.title,task.updatedAt,task.status,task.projectId,task.parentRequirementId]),
      workspaces.map(project => [project.id, project.root]),
    ])).digest('hex');
    const info = {
      id, title: value.title, updatedAt: value.updatedAt, workspacePath: value.workspace?.root,
      canDeleteAll: !reason, reason, scope, workspaceCount: workspaces.length,
      workflows: related.map(task => ({ id: checkedId(task.id), title: task.title, takeover: task === takeover })),
    };
    return { info, value, busy, workspaces, related, parallel };
  }

  function stageFiles(id, {workspaces, related, parallel}, checkpoints) {
    const files = new Set();
    const add = (...parts) => files.add(local(...parts));
    add('factory-conversations', id + '.json');
    add('factory-conversation-deliveries', id + '.json');
    add('factory-conversation-cli', id);
    for (const name of parallel) add('factory-parallel-groups', name);
    add('factory-project-memory', id + '.json');
    add('factory-conversations', 'project-' + id + '.json');
    for (const task of related) {
      add('factory-requirements', task.id + '.json');
      add('factory-acceptance', task.id);
      add('factory-formal', task.id);
      add('factory-repository-deliveries', task.id + '.json');
      add('factory-repository-deliveries', task.id + '.targets.json');
      for (const target of requirements.repository?.targets(task.id) || [])
        add('factory-repository-deliveries', 'targets', checkedId(target.targetId), task.id + '.json');
    }
    // 检查点副本可能沿用运行编号，只有原始的执行才拥有这些独立文件。
    for (const project of workspaces) {
      add('factory-code', path.basename(project.root));
      add('factory-projects', project.id + '.json');
      add('factory-projects', 'run-history', project.id);
      add('factory-artifact-index', project.id + '.json');
      add('factory-application-preview', project.id + '.json');
      add('factory-conversations', 'project-' + project.id + '.json');
      for (const run of project.runs) {
        if (typeof run.id !== 'string' || !uuid.test(run.id) || (run.sopOwner && run.sopOwner !== id && !related.some(task => task.id === run.sopOwner))) continue;
        add('factory-tool-results', run.id);
        add('factory-projects', 'command-runtime', run.id);
        add('factory-script-runtime', run.id);
      }
    }
    for (const item of checkpoints) add('factory-checkpoints', checkedId(item.id));
    return files;
  }

  async function trash(id, files) {
    if (typeof shell?.trashItem !== 'function') throw Error('系统废纸篓暂不可用，文件已保留。');
    const staging = local('factory-removal-staging', id + '-' + randomUUID());
    fs.mkdirSync(staging, { recursive: true });
    const moved = [];
    try {
      for (const file of files) {
        if (!fs.existsSync(file)) continue;
        const target = path.join(staging, String(moved.length));
        fs.renameSync(file, target);
        moved.push({ file, target });
      }
      fs.writeFileSync(path.join(staging,'删除范围.json'), JSON.stringify(
        moved.map(item => ({ originalPath: item.file, storedName: path.basename(item.target) })), null, 2), 'utf8');
      await shell.trashItem(staging);
    } catch (error) {
      let incomplete = false;
      for (const item of moved.reverse()) {
        try {
          if (fs.existsSync(item.file)) throw Error('恢复位置已被占用。');
          fs.renameSync(item.target, item.file);
        } catch { incomplete = true; }
      }
      if (incomplete) throw Error('移至废纸篓失败，部分文件仍保存在临时目录 ' + staging);
      fs.rmSync(staging, { recursive: true, force: true });
      throw error;
    }
  }

  async function remove({ id, mode = 'keep', expectedUpdatedAt, expectedScope }) {
    if (!['keep','all'].includes(mode)) throw Error('请选择产物保留方式。');
    return conversations.withRemoval(id, async () => {
      const { info, value, busy } = inspect(id);
      if (expectedUpdatedAt && expectedUpdatedAt !== info.updatedAt) throw Error(changedMessage);
      if (busy) throw Error(busyMessage);
      const owner = 'conversation-delivery:' + id;
      if (mode === 'keep') {
        if (value.workspace) projects.sop.acquire(value.workspace.id, owner);
        try {
          const record = await deliveries.retain({id});
          conversations.remove({id});
          return { retained: true, retainedId: record?.id, workspacePath: info.workspacePath,
            workspaceOnly: Boolean(record?.submissions.at(-1)?.workspaceOnly) };
        } finally {
          if (value.workspace) projects.sop.release(value.workspace.id, owner);
        }
      }
      if (!info.canDeleteAll) throw Error(info.reason);
      if ((expectedScope || info.workflows.length) && expectedScope !== info.scope) throw Error(changedMessage);
      const leases = new Set([id, owner, ...info.workflows.map(item => item.id)]);
      const checkpoints = await projects.checkpoints.list(leases);
      // 异步读取后再核对一次，直到全部目录移入暂存区之前不让出执行权。
      const current = inspect(id);
      if (!current.info.canDeleteAll) throw Error(current.info.reason);
      if (current.info.scope !== info.scope) throw Error(changedMessage);
      const acquired = [];
      try {
        for (const project of current.workspaces) {
          projects.sop.acquire(project.id, owner);
          acquired.push(project.id);
        }
        const files = stageFiles(id, current, checkpoints);
        await trash(id, files);
        conversations.forgetRemoved(id);
        console.info('[Factory] 对话已移至废纸篓', { workflows: info.workflows.length, workspaces: acquired.length, checkpoints: checkpoints.length });
        return { retained: false };
      } finally {
        for (const projectId of acquired) projects.sop.release(projectId, owner);
      }
    });
  }
  return { preview: ({id}) => inspect(id).info, remove };
}
module.exports = {createFactoryConversationRemoval};
