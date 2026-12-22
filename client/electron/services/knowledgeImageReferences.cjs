const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');

// 与项目路由一致。历史生成和历史扩写各有独立的 workspace，新项目按工作流分目录。
function projectWorkspaces(root, checkPath = () => {}) {
  const registry = path.join(root, 'workspace', 'technical-plan', 'projects.json');
  checkPath(registry);
  let projects = [];
  try {
    projects = JSON.parse(fs.readFileSync(registry, 'utf8')).projects || [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[knowledge-images] 未读取到项目名称，将按目录检查');
  }
  const targets = [];
  for (const kind of ['technical-plan', 'existing-plan-expansion']) {
    const label = kind === 'technical-plan' ? '方案生成' : '方案扩写';
    const add = (dir, id) => {
      const name = Array.isArray(projects) && projects.find(p => p.workflowKind === kind && p.id === id)?.name;
      targets.push({ workspace: path.join(dir, 'workspace'), name: label + '「' + (name || (id === 'default' ? '历史项目' : id)) + '」' });
    };
    add(kind === 'technical-plan' ? root : path.join(root, kind), 'default');
    const folder = path.join(root, 'technical-plan-projects', kind);
    checkPath(folder);
    for (const entry of directories(folder, checkPath)) add(path.join(folder, entry.name), entry.name);
  }
  return targets;
}

function directories(folder, checkPath) {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter(entry => {
      if (entry.name === 'archive') return false;
      if (entry.isSymbolicLink()) checkPath?.(path.join(folder, entry.name));
      return entry.isDirectory();
    });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// 一个批次只遍历一次数据库和快照。扫描失败时不能把“不确定”当作“零引用”。
function knowledgeImageReferences(app, db, rows) {
  if (!rows.length) return [];
  const wanted = new Set(rows.map(row => row.file_path));
  const references = [];
  let project = '';
  try {
    for (const { workspace, name } of projectWorkspaces(app.getPath('userData'))) {
      project = name;
      const databasePath = path.join(workspace, 'yibiao.sqlite');
      function scan(text, source, id = '', title = '') {
        if (!text?.includes('knowledge-images/')) return;
        for (const match of text.matchAll(/yibiao-asset:\/\/knowledge-images\/([^\s'"<>?#)\\]+)/gi)) {
          let asset;
          try { asset = decodeURIComponent(match[1]); } catch { continue; }
          if (!wanted.has(asset)) continue;
          references.push({ project: name, source, database_path: databasePath, node_id: id, title: title || source });
          return;
        }
      }
      let connection;
      try {
        // 不依赖注册表，确保未登记但仍可恢复的项目也受到保护。
        let exists = true;
        try { fs.statSync(databasePath); } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          exists = false;
        }
        if (exists) {
          connection = databasePath === db.name ? db : new Database(databasePath, { readonly: true, fileMustExist: true });
          const has = table => connection.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
          if (has('technical_plan_outline_nodes')) {
            for (const row of connection.prepare("SELECT node_id,title,content FROM technical_plan_outline_nodes WHERE instr(content,'knowledge-images/')").iterate())
              scan(row.content, '当前正文', row.node_id, row.title);
          }
          if (has('technical_plan_chapter_versions')) {
            for (const row of connection.prepare("SELECT node_id,content FROM technical_plan_chapter_versions WHERE instr(content,'knowledge-images/')").iterate())
              scan(row.content, '章节历史', row.node_id);
          }
          if (connection.prepare("PRAGMA table_info(technical_plan_meta)").all().some(c => c.name === 'content_generation_runtime_json')) {
            const meta = connection.prepare('SELECT content_generation_runtime_json AS runtime FROM technical_plan_meta WHERE id=1').get();
            scan(meta?.runtime, '扩写历史或任务断点');
          }
        }
      } finally {
        if (connection && connection !== db) connection.close();
      }
      const snapshots = path.join(workspace, 'bid-snapshots');
      for (const entry of directories(snapshots)) {
        if (!/^[\da-f-]{36}$/i.test(entry.name)) continue;
        const folder = path.join(snapshots, entry.name);
        const state = fs.readFileSync(path.join(folder, 'state.gz'));
        const meta = JSON.parse(fs.readFileSync(path.join(folder, 'meta.json'), 'utf8'));
        if (createHash('sha256').update(state).digest('hex') !== meta.checksum) throw Error('快照校验失败');
        scan(gunzipSync(state).toString('utf8'), '项目快照', entry.name, meta.label);
      }
    }
  } catch (error) {
    console.warn('[knowledge-images] 引用检查中止', { code: error.code || error.name });
    throw Error('未能完整检查' + (project || '项目目录') + '的图片引用，已取消删除。请检查项目文件和快照后重试。');
  }
  return references;
}

function deletionWarning(references) {
  const groups = new Map();
  for (const ref of references) {
    if (!groups.has(ref.project)) groups.set(ref.project, new Set());
    groups.get(ref.project).add(ref.source);
  }
  const names = Array.from(groups, ([name, sources]) => name + '（' + [...sources].join('、') + '）');
  return { success: false, referenced: true, reference_count: references.length,
    message: '以下位置仍在使用所选图片。' + names.join('、') };
}

module.exports = { knowledgeImageReferences, deletionWarning, projectWorkspaces };
