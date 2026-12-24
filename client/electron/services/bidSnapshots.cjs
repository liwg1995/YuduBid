const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { gzipSync, gunzipSync } = require('node:zlib');
const { getWorkspaceDir } = require('../utils/paths.cjs');

// 只复制本项目的业务表及托管文件，历史项目与其他功能共用数据库和项目注册表。
const tables = [
  'meta',
  'tasks',
  'bid_items',
  'reference_docs',
  'outline_nodes',
  'content_sections',
  'content_plans',
  'global_fact_groups',
  'chapter_versions',
  'revisions',
  'schedules',
].map((name) => 'technical_plan_' + name);
const files = [
  'tender.md',
  'original-plan.md',
  'original-source',
  'tender-source',
  'business-volume.docx',
  'business-session.zip',
].map((name) => 'technical-plan/' + name);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const digest = (data) => createHash('sha256').update(data).digest('hex');
function copy(source, target) {
  if (fs.lstatSync(source).isSymbolicLink()) throw Error('快照不支持符号链接');
  if (fs.statSync(source).isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(target, name));
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_FICLONE);
  }
}
function assets(root) {
  const imported = path.join(root, 'imported-images');
  return [
    ...files,
    ...(fs.existsSync(imported)
      ? fs
          .readdirSync(imported)
          .filter((name) => /^technical-plan(?:-|$)/.test(name))
          .map((name) => 'imported-images/' + name)
      : []),
  ].filter((name) => fs.existsSync(path.join(root, name)));
}
function fingerprint(root, checkPath) {
  checkPath?.(path.join(root, 'technical-plan'));
  checkPath?.(path.join(root, 'imported-images'));
  const hash = createHash('sha256');
  function walk(name) {
    const file = path.join(root, name);
    const stat = checkPath ? checkPath(file) : fs.lstatSync(file);
    hash.update(JSON.stringify([name, stat.isDirectory()]));
    if (stat.isDirectory()) for (const child of fs.readdirSync(file).sort()) walk(name + '/' + child);
    else if (stat.isFile()) {
      const input = fs.openSync(file, 'r');
      try {
        const bytes = Buffer.allocUnsafe(Math.min(stat.size, 1024 * 1024));
        const content = createHash('sha256');
        let size;
        while ((size = fs.readSync(input, bytes, 0, bytes.length, null)) > 0) content.update(bytes.subarray(0, size));
        hash.update(content.digest());
      } finally {
        fs.closeSync(input);
      }
    } else throw Error('快照文件类型异常');
  }
  for (const name of assets(root).sort()) walk(name);
  return hash.digest('hex');
}
function createBidSnapshots(app, db) {
  const workspace = getWorkspaceDir(app);
  const root = path.join(workspace, 'bid-snapshots');
  const list = () =>
    !fs.existsSync(root)
      ? []
      : fs
          .readdirSync(root)
          .filter((id) => uuid.test(id))
          .map((id) => {
            try {
              const { date, label, chapters } = JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'), 'utf8'));
              return { id, date, label, chapters };
            } catch {
              return { id, date: '', label: '快照损坏', chapters: 0 };
            }
          })
          .sort((a, b) => b.date.localeCompare(a.date));
  function prune(keep) {
    let other = 0;
    for (const row of list()) {
      if (row.id === keep || ++other <= 4) continue;
      try {
        fs.rmSync(path.join(root, row.id), { recursive: true, force: true });
      } catch {
        console.warn('[bid-snapshots] 旧快照清理失败');
      }
    }
  }
  function save(label, automatic = false, trim = true) {
    const info = db.prepare('SELECT * FROM technical_plan_meta WHERE id=1').get();
    const chapters = db
      .prepare('SELECT count(*) AS n FROM technical_plan_outline_nodes WHERE length(trim(content))>0')
      .get().n;
    if (
      automatic &&
      !chapters &&
      !info?.tender_markdown_path &&
      !info?.original_plan_markdown_path &&
      !db.prepare('SELECT 1 FROM technical_plan_outline_nodes LIMIT 1').get()
    )
      return;
    const id = randomUUID(),
      tmp = path.join(root, '.tmp-' + id);
    try {
      fs.mkdirSync(tmp, { recursive: true });
      const data = Object.fromEntries(tables.map((table) => [table, db.prepare('SELECT * FROM ' + table).all()]));
      // 回到生成前的断点，绝不把旧任务标成仍在运行。
      for (const section of data.technical_plan_content_sections) {
        if (section.status === 'running') {
          section.status = 'error';
          section.error = '从快照恢复，请继续生成。';
        }
      }
      for (const task of data.technical_plan_tasks) {
        if (!['running', 'pausing', 'stopping'].includes(task.status)) continue;
        task.pause_requested = 0;
        task.status = task.type === 'content-generation' ? 'paused' : 'error';
      }
      const state = gzipSync(JSON.stringify(data), { level: 1 });
      fs.writeFileSync(path.join(tmp, 'state.gz'), state);
      for (const name of assets(workspace)) copy(path.join(workspace, name), path.join(tmp, name));
      const meta = {
        date: new Date().toISOString(),
        label,
        chapters,
        checksum: digest(state),
        files: fingerprint(tmp),
      };
      fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify(meta), 'utf8');
      fs.renameSync(tmp, path.join(root, id));
      if (trim) prune(id);
      return id;
    } finally {
      fs.rmSync(tmp, { force: true, recursive: true });
    }
  }
  function snapshotPath(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw Error('无效快照');
    return path.join(root, id);
  }
  function readSnapshot(id) {
    const source = snapshotPath(id);
    const meta = JSON.parse(fs.readFileSync(path.join(source, 'meta.json'), 'utf8'));
    const state = fs.readFileSync(path.join(source, 'state.gz'));
    if (digest(state) !== meta.checksum || fingerprint(source) !== meta.files)
      throw Error('快照文件缺失或损坏，已取消恢复。');
    const data = JSON.parse(gunzipSync(state).toString('utf8'));
    const kind = db.prepare('SELECT workflow_kind FROM technical_plan_meta WHERE id=1').get()?.workflow_kind;
    if (!data.technical_plan_meta?.[0] || data.technical_plan_meta[0].workflow_kind !== kind)
      throw Error('快照与项目类型不一致。');
    return { source, data };
  }

  function replaceTables(data, selected) {
    for (const table of [...selected].reverse()) db.prepare('DELETE FROM ' + table).run();
    for (const table of selected) {
      // v40 和 v41 之前的快照分别缺少调整记录和专项附表。
      const rows = ['technical_plan_revisions', 'technical_plan_schedules'].includes(table) ? data[table] || [] : data[table];
      if (!rows.length) continue;
      const cols = db
        .pragma('table_info(' + table + ')')
        .map((row) => row.name)
        .filter((name) => Object.hasOwn(rows[0], name));
      const insert = db.prepare(
        'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')',
      );
      for (const row of rows) insert.run(...cols.map((col) => row[col]));
    }
  }

  // 目录编辑只影响数据库。撤销时不切换附件、不还原无关表，也不占用新的快照名额。
  const outlineTables = ['meta', 'tasks', 'outline_nodes', 'content_sections', 'content_plans',
    'global_fact_groups', 'chapter_versions', 'revisions'].map(name => 'technical_plan_' + name);

  function outlineVersion() {
    const hash = createHash('sha256');
    for (const table of tables) hash.update(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()));
    return hash.digest('hex');
  }

  function undoOutline(id, version) {
    if (outlineVersion() !== version) throw Error('项目内容已变化，无法撤销本次删除。可在项目快照中核对删除前的版本。');
    const { data } = readSnapshot(id);
    db.pragma('defer_foreign_keys = ON');
    replaceTables(data, outlineTables);
  }

  function restore(id) {
    const { source, data } = readSnapshot(id);
    const before = save('恢复前自动保存', false, false);
    const backup = path.join(root, '.rollback-' + randomUUID());
    const moved = [],
      added = [];
    try {
      db.transaction(() => {
        db.pragma('defer_foreign_keys = ON');
        replaceTables(data, tables);
        for (const name of assets(workspace)) {
          const old = path.join(backup, name);
          fs.mkdirSync(path.dirname(old), { recursive: true });
          fs.renameSync(path.join(workspace, name), old);
          moved.push(name);
        }
        for (const name of assets(source)) {
          added.push(name);
          copy(path.join(source, name), path.join(workspace, name));
        }
      })();
    } catch (error) {
      for (const name of added) fs.rmSync(path.join(workspace, name), { force: true, recursive: true });
      for (const name of moved) fs.renameSync(path.join(backup, name), path.join(workspace, name));
      fs.rmSync(backup, { force: true, recursive: true });
      fs.rmSync(path.join(root, before), { force: true, recursive: true });
      throw error;
    }
    try {
      fs.rmSync(backup, { force: true, recursive: true });
    } catch {
      console.warn('[bid-snapshots] 恢复临时目录清理失败');
    }
    prune(before);
  }
  function manage({ action, id }) {
    if (action === 'list') return list();
    if (db.prepare("SELECT 1 FROM technical_plan_tasks WHERE status IN ('running','pausing','stopping')").get())
      throw Error('请先暂停或停止项目任务。');
    if (action === 'create') save('手动保存');
    else if (action === 'restore') restore(id);
    else if (action === 'delete' || action === 'clear') {
      if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw Error('快照目录不能是符号链接');
      // 允许删除损坏的快照，保留恢复过程的临时备份。
      const targets = action === 'clear' ? list() : [{ id }];
      for (const target of targets) fs.rmSync(snapshotPath(target.id), { recursive: true, force: true });
    } else throw Error('不支持的快照操作');
    return list();
  }
  return {
    manage,
    outlineVersion,
    undoOutline,
    automatic: (label) => save(label, true),
    clear: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
module.exports = { createBidSnapshots, fingerprint };
