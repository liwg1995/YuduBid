import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { normalizeVersion } from '../../client/src/shared/utils/releaseChannel.mjs';
import linux from '../../client/electron/utils/linuxPackage.cjs';

// 使用原生构建机生成的摘要。正式上传和 GitCode 同步前分别用合并表复核实际文件。
export function mergeLinuxChecksums(tag, read) {
  const version = normalizeVersion(tag);
  if (!/^\d[\w.+-]*$/.test(version)) throw new Error('Linux 发布标签无效');
  const lines = [];
  for (const arch of ['x64', 'arm64']) {
    const checksums = read(arch).trimEnd().split(/\r?\n/);
    if (checksums.length !== 2) throw new Error(`Linux ${arch} 应有两条校验记录`);
    for (const type of ['deb', 'rpm']) {
      const line = checksums.find(item => /^([a-f0-9]{64})  /.test(item)
        && linux.isLinuxPackageName(item.slice(66), version, arch, type));
      if (!line) throw new Error(`Linux ${arch} ${type} 包名、版本或校验值不匹配`);
      lines.push(line);
    }
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.env.TAG_NAME;
  const sums = mergeLinuxChecksums(tag, arch => readFileSync(`linux-digests/linux-digest-${arch}/SHA256SUMS`, 'utf8'));
  writeFileSync(`release-assets/YuDuBid-${normalizeVersion(tag)}-Linux-sha256.txt`, sums, 'utf8');
}
