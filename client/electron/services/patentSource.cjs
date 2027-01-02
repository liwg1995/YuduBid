const fs = require('node:fs');
const path = require('node:path');
const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');

const TEXT_EXTS = new Set(['.md', '.txt', '.doc.md', '.markdown', '.json', '.yml', '.yaml']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html', '.vue', '.py', '.java', '.go', '.rs', '.cs', '.sql']);
const SKIP_DIRS = new Set(['.git', '.hg', '.svn', '.idea', '.vscode', 'node_modules', 'dist', 'build', 'release', 'coverage', 'archive', '.venv', '__pycache__', '软件著作权申请资料']);
const SKIP_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'tsconfig.tsbuildinfo']);
const MAX_SCAN_FILES = 44;
const MAX_FILE_CHARS = 3800;
const MAX_PROMPT_CHARS = 120_000;

function readExcerpt(file) {
  const fd = fs.openSync(file.filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(Math.min(file.size, MAX_FILE_CHARS * 4));
    const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
    const data = buf.subarray(0, bytes);
    if (data.includes(0)) return '';
    // 截取大文件开头时，不把最后一个不完整的 UTF-8 字符当成编码错误。
    const options = { stream: bytes < file.size };
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data, options);
    } catch {
      text = new TextDecoder('gb18030').decode(data, options);
    }
    return text.replace(/\r\n?/g, '\n').slice(0, MAX_FILE_CHARS);
  } finally {
    fs.closeSync(fd);
  }
}

function rel(filePath, root) {
  return path.relative(root, filePath).split(path.sep).join('/');
}

function isSkipped(filePath) {
  const parts = filePath.split(path.sep);
  if (parts.some((part) => SKIP_DIRS.has(part))) return true;
  const name = path.basename(filePath);
  if (SKIP_FILES.has(name)) return true;
  if (name.endsWith('.map') || name.endsWith('.min.js') || name.endsWith('.min.css')) return true;
  return false;
}

function classifyFile(relativePath) {
  const r = '/' + relativePath.toLowerCase();
  const name = path.basename(r);
  if (r.includes('/doc') || r.includes('/docs') || r.endsWith('.md') || r.endsWith('.txt')) return '技术文档';
  if (['main.ts', 'main.tsx', 'main.js', 'main.jsx', 'app.tsx', 'index.tsx', 'index.jsx'].includes(name)) return '入口';
  if (r.includes('/router') || r.includes('/routes') || name.includes('router') || name.includes('route')) return '路由';
  if (r.includes('/pages/') || r.includes('/views/') || r.includes('/screens/') || r.includes('/app/')) return '页面';
  if (r.includes('/services/') || r.includes('/api/') || r.includes('/ipc/') || r.includes('/handlers/') || r.includes('/tasks/')) return '业务服务';
  if (r.includes('/store') || r.includes('/stores') || r.includes('/redux')) return '状态数据';
  if (r.includes('/utils/') || r.includes('/shared/') || r.includes('/hooks/')) return '通用能力';
  if (r.includes('/components/')) return '组件';
  return '源码';
}

function categoryPriority(category) {
  const order = ['技术文档', '业务服务', '入口', '路由', '页面', '状态数据', '通用能力', '组件', '源码'];
  const index = order.indexOf(category);
  return index >= 0 ? index : 99;
}

function walkPatentSourceFiles(root, dir = root, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (isSkipped(entry.name)) continue;
    const filePath = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        walkPatentSourceFiles(root, filePath, results);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTS.has(ext) && !CODE_EXTS.has(ext)) continue;
      const { size } = fs.statSync(filePath);
      if (size <= 0 || size > 900_000) continue;
      const relativePath = rel(filePath, root);
      const category = classifyFile(relativePath);
      results.push({ filePath, path: relativePath, size, category, priority: categoryPriority(category) });
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    }
  }
  return results;
}

function scan(projectDir) {
  if (!projectDir || !fs.existsSync(projectDir)) {
    throw new Error('项目目录不存在，请重新选择用于专利挖掘的项目目录');
  }
  if (!fs.statSync(projectDir).isDirectory()) {
    throw new Error('请选择一个有效的项目目录');
  }

  // 先按路径和大小筛选，避免对未入选的数千个文件逐个读取正文。
  const files = walkPatentSourceFiles(projectDir);
  files.sort((a, b) => a.priority - b.priority || b.size - a.size);
  let promptText = '';
  const promptFiles = [];
  for (const file of files) {
    if (promptFiles.length >= MAX_SCAN_FILES) break;
    const prefix = `## ${file.path}\n类型：${file.category}\n` + '```\n';
    const suffix = '\n```\n';
    const remaining = MAX_PROMPT_CHARS - promptText.length - prefix.length - suffix.length;
    if (remaining <= 0 || (remaining < MAX_FILE_CHARS && file.size > remaining * 4)) break;
    let excerpt;
    try {
      excerpt = readExcerpt(file);
    } catch (error) {
      if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) continue;
      throw error;
    }
    if (!excerpt.trim()) continue;
    if (excerpt.length > remaining) break;
    promptText += prefix + excerpt + suffix;
    promptFiles.push({
      path: file.path,
      category: file.category,
      line_count: excerpt.split('\n').length,
      size: file.size,
    });
  }
  if (!promptFiles.length) {
    throw new Error('未找到可分析的资料，请选择包含源码、Markdown 或文本文件的项目目录。');
  }

  const categorySummary = promptFiles.reduce((acc, file) => {
    acc[file.category] = (acc[file.category] || 0) + 1;
    return acc;
  }, {});

  return {
    projectName: path.basename(projectDir),
    projectRoot: projectDir,
    fileCount: files.length,
    scannedFileCount: promptFiles.length,
    categorySummary,
    files: promptFiles,
    promptText,
  };
}

function scanProjectMaterials(projectDir, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(__filename, { workerData: { patentSource: projectDir } });
    // Electron 正在初始化线程时立即终止会打断 node_init。先让启动完成，取消请求本身立即返回。
    let ready = false;
    const abort = () => {
      if (ready) void worker.terminate();
      reject(signal.reason);
    };
    worker.once('online', () => {
      ready = true;
      if (signal?.aborted) void worker.terminate();
    });
    signal?.addEventListener('abort', abort, { once: true });
    let received = false;
    worker.once('message', (result) => {
      received = true;
      resolve(result);
    });
    worker.once('error', reject);
    worker.once('exit', () => {
      signal?.removeEventListener('abort', abort);
      if (!received) reject(new Error('资料扫描中断，请重试。'));
    });
  });
}

if (!isMainThread && workerData?.patentSource !== undefined) {
  parentPort.postMessage(scan(workerData.patentSource));
}

module.exports = { scanProjectMaterials };
