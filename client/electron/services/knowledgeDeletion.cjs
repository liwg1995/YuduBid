const fs = require('node:fs');
const path = require('node:path');
const { getKnowledgeBaseDir, getImportedImagesDir } = require('../utils/paths.cjs');
const { listImportedImageBatches } = require('../utils/importedImages.cjs');

// 目录名记录要删除的索引项。进程中断后以 SQLite 中该项是否存在决定恢复还是清理。
function createKnowledgeDeletion(app, store, getLogPath) {
  const base = getKnowledgeBaseDir(app);
  const pending = path.join(base, '.pending-delete');
  const images = getImportedImagesDir(app);
  const root = app.getPath('userData');

  function checked(target) {
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('知识库文件路径无效');
    let current = root;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error('知识库目录包含链接，已停止删除');
      }
    }
    return target;
  }

  function paths(folder, documents) {
    const id = folder ? folder.id : documents[0].id;
    const folderId = folder ? id : documents[0].folder_id;
    for (const value of [folderId, ...documents.map(doc => doc.id)]) {
      if (!value || /[\\/:]|^\.{1,2}$/.test(value)) throw new Error('知识库标识无效');
    }
    const folderPath = path.join(base, 'folders', folderId);
    for (const doc of documents) {
      if (path.resolve(base, doc.document_dir) !== path.resolve(folderPath, 'documents', doc.id)) {
        throw new Error('知识库文档路径与所属文件夹不一致，已停止删除');
      }
    }
    // 旧索引允许存绝对路径，校验后直接使用规范路径，不能再拼一次知识库根目录。
    const source = folder ? folderPath : path.join(folderPath, 'documents', id);
    return {
      dir: checked(path.join(pending, (folder ? 'folder-' : 'doc-') + id)),
      source: checked(source),
      logs: new Map(documents.map(doc => [path.basename(getLogPath(doc.id)), getLogPath(doc.id)])),
      scopes: new Set(documents.map(doc => 'knowledge-' + doc.id)),
    };
  }

  function belongsToDocument(name, scopes, knownScopes = scopes) {
    // 批次名为 knowledge-<文档 ID>-<时间戳>-<随机值>，优先匹配最长的已知 ID。
    for (let key = name; key; key = key.slice(0, key.lastIndexOf('-'))) {
      if (knownScopes.has(key)) return scopes.has(key);
      if (!key.includes('-')) break;
    }
    return false;
  }

  function restore({ dir, source, logs, scopes }) {
    const failures = [];
    for (const name of fs.readdirSync(dir)) {
      try {
        const target = name === 'source' ? source : logs.get(name)
          || (belongsToDocument(name, scopes) ? path.join(images, name) : null);
        if (!target || fs.existsSync(checked(target))) throw new Error('恢复位置已被占用');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.renameSync(checked(path.join(dir, name)), target);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, '部分知识库资料暂时无法恢复，请关闭占用文件的程序并重启客户端');
    fs.rmdirSync(dir);
  }

  function discard(dir) {
    // 索引已提交，不再让大目录的递归清理或 Windows 文件锁阻塞主进程。
    fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(error => {
      console.warn('[knowledge-base] 暂存文件仍被占用，下次启动重试', error.code);
    });
  }

  const blockedFolders = new Set();
  function recover() {
    if (!fs.existsSync(checked(pending))) return;
    const index = store.list();
    for (const entry of fs.readdirSync(pending, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const match = /^(doc|folder)-(.+)$/.exec(entry.name);
      if (!match) continue;
      const [, kind, id] = match;
      const folder = kind === 'folder' && index.folders.find(row => row.id === id);
      const documents = index.documents.filter(doc => (kind === 'doc' ? doc.id : doc.folder_id) === id);
      if (!folder && !documents.length) {
        discard(path.join(pending, entry.name));
        continue;
      }
      try {
        restore(paths(folder, documents));
      } catch (error) {
        blockedFolders.add(folder ? folder.id : documents[0].folder_id);
        console.warn('[knowledge-base] 暂存恢复未完成', error.message);
      }
    }
  }

  // 启动恢复失败时保留暂存区并允许其他功能继续使用。
  let recoveryFailed = false;
  try { recover(); } catch (error) {
    recoveryFailed = true;
    console.warn('[knowledge-base] 暂存恢复未完成', error.message);
  }

  return (folder, documents, index) => {
    const folderId = folder ? folder.id : documents[0].folder_id;
    if (recoveryFailed || blockedFolders.has(folderId)) {
      throw new Error('上次删除尚未恢复，请关闭占用文件的程序并重启客户端');
    }
    const plan = paths(folder, documents);
    const move = (file, name) => {
      if (fs.lstatSync(checked(file), { throwIfNoEntry: false })) fs.renameSync(file, path.join(plan.dir, name));
    };
    fs.mkdirSync(pending, { recursive: true });
    if (fs.existsSync(plan.dir)) throw new Error('上次删除尚未恢复，请关闭占用文件的程序并重启客户端');
    fs.mkdirSync(plan.dir);
    try {
      // 同一文件夹的原件及解析结果整体移动，不逐份销毁。
      move(plan.source, 'source');
      for (const [name, file] of plan.logs) move(file, name);
      const batches = plan.scopes.size && fs.existsSync(checked(images)) ? listImportedImageBatches(app, 'knowledge') : [];
      if (batches.length) {
        const knownScopes = new Set((index || store.list()).documents.map(doc => 'knowledge-' + doc.id));
        for (const file of batches) {
          const name = path.basename(file);
          if (belongsToDocument(name, plan.scopes, knownScopes)) move(file, name);
        }
      }
      if (folder) store.deleteFolder(folder.id);
      else store.deleteDocument(documents[0].id);
    } catch (error) {
      try { restore(plan); } catch (failure) {
        blockedFolders.add(folderId);
        throw failure;
      }
      if (['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
        throw new Error('知识库资料正在被占用或无权移动，已取消删除。请关闭占用文件的程序后重试。');
      }
      throw error;
    }
    discard(plan.dir);
  };
}

module.exports = { createKnowledgeDeletion };
