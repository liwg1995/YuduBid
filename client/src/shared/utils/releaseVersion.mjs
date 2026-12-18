import parse from 'semver/functions/parse.js';
import { normalizeVersion } from './releaseChannel.mjs';

export function parseReleaseVersion(value) {
  const version = normalizeVersion(value);
  return /^\d/.test(version) ? parse(version) : null;
}

export function compareReleaseVersions(left, right) {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  // 版本尚未读取或格式不合法时，不推断存在更新。
  return a && b ? a.compare(b) : 0;
}
