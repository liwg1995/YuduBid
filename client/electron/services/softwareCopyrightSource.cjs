const fs = require('node:fs');
const path = require('node:path');
const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');
const { buildCodeMaterial, countSourceLines, readSourceFile } = require('./softwareCopyrightCodePipeline.cjs');
const { detectProjectTechnologies } = require('./softwareProjectTechnologyDetector.cjs');

const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.scss', '.less', '.html', '.htm', '.xml', '.vue', '.svelte', '.astro', '.py', '.java', '.kt', '.kts', '.go', '.rs', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs', '.swift', '.m', '.mm', '.php', '.rb', '.dart', '.lua', '.scala', '.sql', '.sh']);
const SKIP_DIRS = new Set(['.git', '.hg', '.svn', '.idea', '.vscode', '.venv', 'venv', 'node_modules', 'dist', 'build', 'release', 'coverage', 'archive', '软件著作权申请资料']);
const SKIP_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'tsconfig.tsbuildinfo']);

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

function walkFiles(root, results = []) {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const filePath = path.join(root, entry.name);
    if (isSkipped(filePath)) continue;
    if (entry.isDirectory()) {
      walkFiles(filePath, results);
    } else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      const stat = fs.statSync(filePath);
      if (stat.size > 900_000 || stat.size <= 0) continue;
      results.push({ filePath, size: stat.size });
    }
  }
  return results;
}

function classifyFile(relativePath) {
  const r = relativePath.toLowerCase();
  const name = path.basename(r);
  if (['main.ts', 'main.tsx', 'main.js', 'main.jsx', 'app.tsx', 'app.vue', 'index.tsx', 'index.jsx'].includes(name)) return '入口';
  if (r.includes('/router') || r.includes('/routes') || name.includes('router') || name.includes('route')) return '路由';
  if (r.includes('/pages/') || r.includes('/views/') || r.includes('/screens/') || r.includes('/app/')) return '页面';
  if (r.includes('/services/') || r.includes('/api/') || r.includes('/ipc/') || r.includes('/handlers/') || r.includes('/controllers/') || r.includes('/middleware/') || r.includes('/models/') || r.includes('/repositories/')) return '业务服务';
  if (r.includes('/components/')) return '组件';
  if (r.includes('/store') || r.includes('/stores') || r.includes('/redux')) return '状态数据';
  if (r.includes('/utils/') || r.includes('/shared/') || r.includes('/hooks/')) return '通用能力';
  if (['.css', '.scss', '.less'].includes(path.extname(r))) return '样式';
  return '源码';
}

function categoryPriority(category) {
  const index = ['入口', '路由', '页面', '业务服务', '状态数据', '组件', '通用能力', '源码', '样式'].indexOf(category);
  return index >= 0 ? index : 99;
}

function analyzeProject(projectDir) {
  const files = walkFiles(projectDir).map((item) => {
    const relativePath = rel(item.filePath, projectDir);
    const lineCount = countSourceLines(readSourceFile(item.filePath).text);
    const category = classifyFile(relativePath);
    return {
      path: relativePath,
      file_path: item.filePath,
      extension: path.extname(item.filePath).toLowerCase(),
      size: item.size,
      line_count: lineCount,
      category,
    };
  });

  files.sort((a, b) => categoryPriority(a.category) - categoryPriority(b.category) || b.line_count - a.line_count);
  const technology = detectProjectTechnologies(projectDir, files);
  const packageJson = technology.packageJson;
  const lineCount = files.reduce((sum, item) => sum + item.line_count, 0);
  const languages = Array.from(new Set(files.map((item) => item.extension.replace('.', '')).filter(Boolean))).slice(0, 8);

  return {
    projectRoot: projectDir,
    projectName: path.basename(projectDir),
    packageName: packageJson.name || '',
    packageVersion: packageJson.version || '',
    scripts: packageJson.scripts || {},
    frameworks: technology.frameworks,
    technologiesScanned: true,
    languages,
    fileCount: files.length,
    lineCount,
    candidates: files.map(({ file_path, ...item }) => item),
    readmeExcerpt: readReadme(projectDir),
  };
}

function readReadme(projectDir) {
  const readme = ['README.md', 'README.zh.md', 'readme.md'].map((name) => path.join(projectDir, name)).find((candidate) => fs.existsSync(candidate));
  if (!readme) return '';
  return readSourceFile(readme).text.slice(0, 5000).split(/\r?\n/).slice(0, 80).join('\n');
}

// Both automatic and custom file selection must see the same candidates. Only
// return metadata to the main thread, never the contents of all source files.
function runSourceJob(type, args) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { softwareSource: type, args } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`源码处理意外退出（${code}），请重试`)));
  });
}

if (!isMainThread && workerData?.softwareSource) {
  const execute = workerData.softwareSource === 'scan' ? analyzeProject : buildCodeMaterial;
  parentPort.postMessage(execute(...workerData.args));
}

module.exports = {
  analyzeProject,
  categoryPriority,
  scanProject: (projectDir) => runSourceJob('scan', [projectDir]),
  prepareCodeMaterial: (projectDir, selectedFiles, fields, options) =>
    runSourceJob('material', [projectDir, selectedFiles, fields, options]),
};
