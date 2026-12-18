const fs = require('node:fs/promises');
const path = require('node:path');

function labelBidFiles(files) {
  const names = new Map();
  for (const file of files) names.set(file.file_name, (names.get(file.file_name) || 0) + 1);
  return files.map(file => {
    if (names.get(file.file_name) < 2) return file;
    const folder = file.file_path?.split(/[\\/]/).at(-2);
    return folder ? { ...file, display_name: file.file_name + '（' + folder + '）' } : file;
  });
}

function validateSelection(tenderFile, bidFiles) {
  const ids = new Set();
  const paths = new Set();
  for (const file of [...(bidFiles || []), tenderFile].filter(Boolean)) {
    const resolved = path.resolve(file.file_path);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (paths.has(key) || (file.id && ids.has(file.id))) {
      throw new Error(file === tenderFile
        ? '招标文件与投标文件不能使用同一份文件，请重新选择'
        : '同一份投标文件只能添加一次');
    }
    paths.add(key);
    if (file.id) ids.add(file.id);
  }
}

// 在任务入口重新读取文件属性，缺失文件交给各维度分别报告，保留其余文件的结果。
async function inspectSelection({ tenderFile, bidFiles = [] }) {
  validateSelection(tenderFile, bidFiles);
  const changed = [];
  const missing = [];
  async function inspect(file) {
    if (!file) return null;
    try {
      const stat = await fs.stat(file.file_path);
      if (!stat.isFile()) throw new Error('文件不可用');
      const modified = stat.mtime.toISOString();
      if (stat.size !== file.size || modified !== file.modified_at) changed.push(file);
      return { ...file, size: stat.size, modified_at: modified };
    } catch {
      missing.push(file);
      return file;
    }
  }
  const [tender, ...bids] = await Promise.all([tenderFile, ...bidFiles].map(inspect));
  return { tenderFile: tender, bidFiles: bids, changed, missing };
}

async function checkResultSources(state) {
  if (!state?.metadataAnalysis || state.analysisTask?.status === 'running') return state;
  const { changed, missing } = await inspectSelection(state);
  const failed = new Set(state.metadataAnalysis.contentFiles?.filter(f => f.status === 'error').map(f => f.file_id));
  const lost = missing.filter(f => !failed.has(f.id));
  const warnings = [];
  if (changed.length) warnings.push(`${changed.length} 份源文件已修改`);
  if (lost.length) warnings.push(`${lost.length} 份源文件不可用`);
  if (state.contentAnalysis?.status === 'success' && !state.contentAnalysis.coverage) warnings.push('当前为旧版查重记录');
  if (!warnings.length) return state;
  return { ...state, sourceWarning: warnings.join('，') + '。当前显示历史结果，请重新查重后导出。' };
}

module.exports = { labelBidFiles, validateSelection, inspectSelection, checkResultSources };
