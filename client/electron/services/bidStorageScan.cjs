// 在独立线程只读核对所有方案。图片库跨工作流共用，不能只查当前项目。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { parentPort, workerData } = require('node:worker_threads');
const Database = require('better-sqlite3');
const { fingerprint } = require('./bidSnapshots.cjs');
const { projectWorkspaces } = require('./knowledgeImageReferences.cjs');

const week = 7 * 86400000;
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const asset = new RegExp(
  '^(figure-|visio-|html-|\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z-)(' + uuid + ')\\.(\\w+)$',
  'i',
);
const tempPattern = 'original-plan-\\d{13}\\.tmp\\.md|\\.requirements-' + uuid;
const temporary = new RegExp('^(?:' + tempPattern + ')$');
const tempNames = new RegExp(tempPattern, 'gi');
const snapshot = new RegExp('^' + uuid + '$', 'i');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const sourceLabels = {
  technical_plan_outline_nodes: '当前目录或正文',
  technical_plan_chapter_versions: '章节历史',
  technical_plan_meta: '项目设置、扩写历史或任务断点',
  technical_plan_revisions: '全文调整或撤销记录',
  technical_plan_content_sections: '已保存的正文或配图',
};

// 仅将本模块定义的提示传到界面，避免系统异常带出文件路径或正文。
class ScanIssue extends Error {}

function stamp(stat) {
  return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink].join(':') : '';
}

// 所有文件均从已知根目录枚举。逐层 lstat，拒绝链接、联接和目录穿越。
function inspect(root, file) {
  const relative = path.relative(root, file);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).some((p) => p === '..' || p === 'archive')) {
    throw new ScanIssue('无法核对文件路径');
  }
  let current = root,
    stat;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new ScanIssue('存在链接，无法核对引用');
  }
  return stat;
}

function scan(root) {
  const watched = new Map();
  function watch(file) {
    const stat = inspect(root, file);
    const value = stamp(stat);
    if (watched.has(file) && watched.get(file) !== value) throw new ScanIssue('扫描期间文件发生变化');
    watched.set(file, value);
    return stat;
  }
  function names(dir) {
    if (!watch(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => name !== 'archive')
      .sort();
  }
  const images = path.join(root, 'workspace', 'generated-images');
  const groups = new Map();
  const rows = [];
  function add(row, file, stat) {
    row.files.push({ path: file, stamp: stamp(stat), size: stat.size });
    row.bytes += stat.size;
    if (!stat.isFile() || stat.nlink !== 1) row.reason = '非常规文件或存在硬链接';
    else if (stat.mtimeMs > Date.now() - week) row.reason ||= '最近 7 天内有改动';
  }
  function make(kind, title, project) {
    const row = { kind, title, project, files: [], bytes: 0, reason: '' };
    rows.push(row);
    return row;
  }
  for (const name of names(images)) {
    const file = path.join(images, name);
    const stat = fs.lstatSync(file);
    const match = asset.exec(name);
    if (!match) {
      if (!stat.isDirectory()) {
        const row = make('image', name, '共享配图库');
        add(row, file, stat);
        row.reason = '不属于可识别的生成文件';
      }
      continue;
    }
    const [, prefix, id, ext] = match;
    const key = id.toLowerCase();
    const stem = name.slice(0, -ext.length - 1);
    const row = groups.get(key) || make('image', stem, '共享配图库');
    groups.set(key, row);
    add(row, file, stat);
    const valid =
      prefix === 'visio-' ? ['png', 'json'] : prefix === 'figure-'
        ? ['png', 'svg', 'json']
        : prefix === 'html-'
          ? ['png', 'html', 'json']
          : ['jpg', 'png', 'webp', 'bmp', 'gif', 'svg'];
    if (row.title !== stem || !valid.includes(ext)) row.reason = '文件组合无法确认';
  }

  // 按 UUID 核对，兼容 Markdown、JSON、Windows 路径和转义后的资源地址。
  const ids = new RegExp(uuid, 'gi');
  const referencedTemps = new Map();
  function reference(text, reason) {
    if (typeof text !== 'string' || text.length < 30) return;
    if (text.includes('%'))
      text = text.replace(/%([a-f\d]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
    if (text.includes('\\u00'))
      text = text.replace(/\\u00([a-f\d]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
    for (const name of text.match(tempNames) || []) referencedTemps.set(name.toLowerCase(), reason);
    for (const id of text.match(ids) || []) {
      const row = groups.get(id.toLowerCase());
      if (row) row.reason ||= reason;
    }
  }
  function database(file, project, backup = false) {
    const stat = watch(file);
    if (!stat) return;
    if (!stat.isFile()) throw new ScanIssue('无法识别项目数据库');
    const wal = watch(file + '-wal');
    const shm = inspect(root, file + '-shm');
    if (watch(file + '-journal')?.size || (wal?.size && !shm)) throw new ScanIssue('数据库待恢复');
    let source = file;
    if (!wal || !shm || backup) {
      // 已关闭的 WAL 数据库直接只读打开也会生成 -wal、-shm。仅对无待合并日志的
      // 内存副本按 SQLite 单文件格式读取，磁盘上的数据库和迁移备份保持原样。
      if (wal?.size || stat.size > 256 * 1024 * 1024) throw new ScanIssue('无法安全读取数据库副本');
      source = fs.readFileSync(file);
      if (source[18] === 2 && source[19] === 2) source[18] = source[19] = 1;
    }
    const db = new Database(source, { readonly: true, fileMustExist: true, timeout: 1000 });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      if (!tables.some((row) => row.name === 'technical_plan_meta')) throw new ScanIssue('未识别项目数据库');
      for (const { name } of tables) {
        if (!/^\w+$/.test(name)) throw new ScanIssue('未识别数据表');
        const reason = project + ' · ' + (sourceLabels[name] || '其他业务记录');
        // 历史项目共用数据库，其他模块保存的正文也可能使用同一图库。
        const columns = db.pragma('table_info("' + name + '")').filter((c) => /TEXT|CHAR|CLOB/i.test(c.type));
        if (!columns.length) continue;
        const fields = columns.map((c) => '"' + c.name.replaceAll('"', '""') + '"').join(',');
        for (const values of db
          .prepare('SELECT ' + fields + ' FROM "' + name + '"')
          .raw()
          .iterate()) {
          for (const value of values) reference(value, reason);
        }
      }
    } finally {
      db.close();
    }
  }
  // 原格式扩写可能通过内嵌 PNG 找回可编辑 SVG。保护原始字节和可能被 Word 降采样的同宽高比图稿。
  const originals = new Map();
  const ratios = [];
  function ratio(buffer) {
    if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.readUInt32BE(20))
      return buffer.readUInt32BE(16) / buffer.readUInt32BE(20);
  }
  function original(file, reason) {
    const stat = watch(file);
    if (stat.size > 512 * 1024 * 1024) throw new ScanIssue('原稿过大');
    const zip = new (require('adm-zip'))(file);
    let budget = 512 * 1024 * 1024;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !/^word\/(?:media\/|document\.xml$)/i.test(entry.entryName)) continue;
      budget -= entry.header.size;
      if (budget < 0) throw new ScanIssue('原稿解压大小超限');
      const bytes = entry.getData();
      if (entry.entryName === 'word/document.xml') reference(bytes.toString('utf8'), reason);
      else {
        originals.set(hash(bytes), reason);
        const value = ratio(bytes);
        if (value) ratios.push({ value, reason });
      }
    }
  }
  function textFile(file, reason, stat = watch(file)) {
    if (!stat) return;
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new ScanIssue('无法完整读取项目文件');
    reference(fs.readFileSync(file, 'utf8'), reason);
  }

  function sources(dir, reason, current = false) {
    for (const name of names(dir)) {
      const file = path.join(dir, name);
      const stat = watch(file);
      if (stat.isDirectory()) {
        if (name === 'original-source' || name === 'tender-source' || !current) sources(file, reason);
        else if (/^\.(basis|tender-import|tender-draft)-/.test(name)) throw new ScanIssue('存在导入草稿或恢复备份');
      } else if (stat.isFile()) {
        if (current && temporary.test(name)) {
          const row = make('temporary', name, reason);
          add(row, file, stat);
          const target = name.startsWith('.') ? 'tender-source/requirements.json' : 'original-plan.md';
          const saved = watch(path.join(dir, target));
          if (!saved?.isFile()) row.reason = '未找到正式文件，可能需要恢复';
          else if (saved.mtimeMs < stat.mtimeMs) row.reason = '临时文件较新，可能需要恢复';
        }
        if (/\.(md|txt|json|html|xml)$/i.test(name) || temporary.test(name)) {
          textFile(file, reason, stat);
        } else if (/\.docx$/i.test(name)) original(file, reason + ' · Word 原稿');
      }
    }
  }

  let project = '共享配图库';
  try {
    // AI 配图和技术图也供其他模块使用。补查非 SQLite 持久化的正文及项目状态。
    const shared = path.join(root, 'workspace');
    const presales = path.join(shared, 'presales-workbench', 'projects');
    for (const name of names(presales)) {
      if (name.endsWith('.json')) textFile(path.join(presales, name), '售前工作台');
    }
    textFile(path.join(shared, 'software-copyright', 'state.json'), '软件著作权');
    const reports = path.join(shared, 'feasibility-report');
    for (const name of names(reports)) {
      if (name.endsWith('.md')) textFile(path.join(reports, name), '可研报告');
    }
    // 新版可研正文按项目存入 SQLite，同样引用共享的 SVG、Visio 和 AI 配图。
    const reportRoot = path.join(root, 'feasibility-report-projects');
    const reportWorkspaces = [];
    for (const id of names(reportRoot)) {
      const dir = path.join(reportRoot, id);
      if (watch(dir).isDirectory()) reportWorkspaces.push({ workspace: path.join(dir, 'workspace'), name: '可研报告' });
    }
    for (const { workspace, name } of [...projectWorkspaces(root, watch), ...reportWorkspaces]) {
      project = name;
      const entries = names(workspace);
      if (!entries.length) continue;
      database(path.join(workspace, 'yibiao.sqlite'), name);
      for (const entry of entries) {
        if (/^yibiao\.sqlite-wal\.backup-/.test(entry) && watch(path.join(workspace, entry))?.size)
          throw new ScanIssue('迁移备份包含未合并日志');
        if (/^yibiao\.sqlite\.backup-\d{8}-\d{6}$/.test(entry))
          database(path.join(workspace, entry), name + ' · 数据库备份', true);
      }
      textFile(path.join(workspace, 'technical_plan.json'), name + ' · 历史数据');
      sources(path.join(workspace, 'technical-plan'), name, true);
      const folder = path.join(workspace, 'bid-snapshots');
      for (const id of names(folder)) {
        const dir = path.join(folder, id);
        if (!watch(dir).isDirectory()) continue;
        if (!snapshot.test(id)) throw new ScanIssue('存在待核对的快照目录');
        const stateFile = path.join(dir, 'state.gz'),
          metaFile = path.join(dir, 'meta.json');
        const stateStat = watch(stateFile),
          metaStat = watch(metaFile);
        if (!stateStat?.isFile() || !metaStat?.isFile()) throw new ScanIssue('快照不完整');
        if (metaStat.size > 1024 * 1024 || stateStat.size > 256 * 1024 * 1024) throw new ScanIssue('快照过大');
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        const state = fs.readFileSync(stateFile);
        if (hash(state) !== meta.checksum || fingerprint(dir, watch) !== meta.files)
          throw new ScanIssue('快照校验失败');
        const text = gunzipSync(state, { maxOutputLength: 256 * 1024 * 1024 }).toString('utf8');
        if (!Array.isArray(JSON.parse(text).technical_plan_meta)) throw new ScanIssue('快照结构异常');
        const reason = name + ' · 项目快照';
        reference(text, reason);
        sources(path.join(dir, 'technical-plan'), reason);
      }
    }
    for (const row of rows) {
      if (row.kind === 'temporary') row.reason ||= referencedTemps.get(row.title.toLowerCase()) || '';
    }
    for (const row of groups.values()) {
      if (row.reason || !originals.size) continue;
      for (const file of row.files) {
        if (!/\.(png|jpg|gif|webp|bmp|svg)$/.test(file.path)) continue;
        if (file.size > 128 * 1024 * 1024) {
          row.reason = '图片过大，暂时保留';
          break;
        }
        const bytes = fs.readFileSync(file.path);
        row.reason = originals.get(hash(bytes));
        if (!row.reason && row.title.startsWith('figure-') && file.path.endsWith('.png')) {
          const r = ratio(bytes);
          row.reason = ratios.find((item) => Math.abs(item.value / r - 1) <= 0.01)?.reason;
        }
        if (row.reason) break;
      }
    }
  } catch (error) {
    const detail = error instanceof ScanIssue ? error.message : '无法完整读取项目资料';
    console.warn('[bid-storage] 核对未完成', detail, error.code || error.name);
    return {
      rows,
      warning: project + ' · ' + detail + '。所有文件均已保留，请检查后重新扫描。',
    };
  }
  return { rows, watched: [...watched] };
}

if (parentPort && workerData?.bidStorageRoot) {
  try {
    parentPort.postMessage(scan(workerData.bidStorageRoot));
  } catch (error) {
    console.warn('[bid-storage] 读取文件清单失败', error.code || error.name);
    parentPort.postMessage({ error: '无法安全读取方案文件，请检查目录权限和链接。' });
  }
}
module.exports = { stamp, inspect };
