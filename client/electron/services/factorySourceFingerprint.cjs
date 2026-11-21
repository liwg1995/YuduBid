const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const excluded = new Set(['.git', 'node_modules', 'dist', 'build', 'release', 'archive', 'coverage', '.next', '.cache', '.turbo', '.env', '.ssh', '.aws']);
async function factorySourceFingerprint(root) {
  const rootStat = await fs.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw Error('源码根目录必须为真实目录，不能使用链接。');
  const hash = createHash('sha256'); let count = 0; let bytes = 0;
  async function visit(relative) {
    const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
    entries.sort((a,b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (excluded.has(entry.name) || entry.name.startsWith('.env.') || /\.(pem|key|p12|pfx)$/i.test(entry.name)) continue;
      const file = path.join(relative, entry.name);
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) throw Error('源码核对不支持链接或特殊文件：' + file);
      if (entry.isDirectory()) { await visit(file); continue; }
      bytes += (await fs.stat(path.join(root,file))).size;
      if (++count > 5000 || bytes > 64*1024*1024) throw Error('源码核对超过5000文件或64MB，请缩小范围。');
      const content = await fs.readFile(path.join(root,file)); hash.update(JSON.stringify([file,content.length])); hash.update(content);
    }
  }
  await visit(''); return hash.digest('hex');
}
module.exports = { factorySourceFingerprint };
