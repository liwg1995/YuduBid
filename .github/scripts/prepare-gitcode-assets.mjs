import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

// 只从同一标签的 GitHub 公开附件下载。部分文件从已有长度续传，等长但摘要错误时整份重取。
export async function downloadFiles(directory, repo, release, names, execute = run) {
  const queue = release.assets.filter(a => names.includes(a.name)).sort((a, b) => b.size - a.size);
  const base = 'https://github.com/' + repo + '/releases/download/' + encodeURIComponent(release.tag_name) + '/';
  async function worker() {
    while (queue.length) {
      const { name, size } = queue.shift();
      const file = join(directory, name);
      const existing = await lstat(file).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (existing && !existing.isFile()) throw new Error('同步文件路径异常 ' + name);
      const resume = existing?.size > 0 && existing.size < size;
      try {
        await execute('curl', [
          '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
          '--connect-timeout', '30', '--max-time', '1200', '--speed-time', '90', '--speed-limit', '2048',
          ...(resume ? ['--continue-at', '-'] : []),
          '--output', file, base + encodeURIComponent(name),
        ]);
      } catch (error) {
        console.warn('下载中断，保留已写入的内容以便复核 ' + name + ' (curl ' + error.code + ')');
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
}

async function matches(file, asset) {
  const info = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return false;
  if (!info.isFile()) throw new Error('同步文件路径异常 ' + asset.name);
  if (info.size !== asset.size) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return 'sha256:' + hash.digest('hex') === asset.digest;
}

// Actions 下载中途结束时可能没有报错，连校验表也可能缺失。以已公开的 GitHub 附件为准。
export async function prepareAssets(directory, tag, release, download, pause = delay) {
  if (release.tag_name !== tag || release.draft !== false) throw new Error('GitHub 版本未发布或标签不符');
  const assets = release.assets.filter(asset => asset.name !== 'latest.json');
  if (!assets.length || new Set(assets.map(a => a.name)).size !== assets.length) throw new Error('发布附件为空或重名');
  for (const { name, size, digest, state } of assets) {
    if (!name || basename(name) !== name || /^[.-]/.test(name) || /[\\*?[\]\r\n]/.test(name)
      || state !== 'uploaded' || !Number.isSafeInteger(size) || size <= 0 || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
      throw new Error('GitHub 附件名称、状态、大小或摘要无效 ' + name);
    }
  }
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) throw new Error('同步目录异常');
  let pending = assets;
  for (let attempt = 0; ; attempt++) {
    const missing = [];
    for (const asset of pending) {
      if (!await matches(join(directory, asset.name), asset)) missing.push(asset);
    }
    if (!missing.length) break;
    const names = missing.map(a => a.name);
    if (attempt === 5) throw new Error('GitHub 附件仍缺失或校验失败 ' + names.join(', '));
    if (attempt) await pause(attempt * 5000);
    console.log('从 GitHub 下载并校验 ' + names.join(', '));
    try {
      await download(names);
    } catch (error) {
      console.warn('下载中断，将检查已完成的文件。' + (error.code || error.status || ''));
    }
    pending = missing;
  }
  console.log('已核对 GitHub 附件大小和 SHA-256，共 ' + assets.length + ' 个');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repo, TAG_NAME: tag } = process.env;
  if (!repo || !tag) throw new Error('缺少发布仓库或标签');
  const release = JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/releases/tags/' + encodeURIComponent(tag)]));
  const directory = 'release-assets';
  await prepareAssets(directory, tag, release, names => downloadFiles(directory, repo, release, names));
}
