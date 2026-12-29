import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isPrerelease } from '../../client/src/shared/utils/releaseChannel.mjs';
import { checksumPlatforms } from './update-manifest.mjs';

export function gitcodeReleaseStatus(githubRelease, preserveStatus, previousStatus) {
  if (githubRelease.draft) throw new Error('不能同步尚未公开的 GitHub 草稿');
  if (isPrerelease(githubRelease)) return 'pre';
  // 只改说明或修补附件时保留已有状态。接口未给出状态时省略该字段。
  return preserveStatus ? previousStatus : 'latest';
}

export function publishGithubRelease(tag, assets, run) {
  if (!tag || !assets.length) throw new Error('缺少发布标签或附件');
  checksumPlatforms(tag, assets.map(file => basename(file)));
  let existing;
  try {
    existing = JSON.parse(run(['view', tag, '--json', 'isDraft,isPrerelease']));
  } catch (error) {
    // 只有确认版本不存在时才可创建。网络错误、权限不足时直接失败。
    if (!/release not found/i.test(String(error.stderr))) throw error;
  }
  if (existing && existing.isDraft !== true) throw new Error('Release 已公开发布，拒绝覆盖附件。');
  const flags = isPrerelease({ tag_name: tag, prerelease: existing?.isPrerelease })
    ? ['--prerelease', '--latest=false'] : [];
  const details = ['--title', tag, '--notes-file', 'release_notes.md', ...flags];
  if (existing) run(['edit', tag, ...details]);
  else run(['create', tag, '--draft', ...details]);
  run(['upload', tag, ...assets, '--clobber']);
  run(['edit', tag, '--draft=false', ...flags]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  publishGithubRelease(process.env.TAG_NAME, process.argv.slice(2), (args) =>
    execFileSync('gh', ['release', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}
