import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = join(homedir(), '.config', 'yudubid-release');
const privateFile = join(directory, 'update-ed25519.pem');
const publicFile = new URL('../../client/electron/utils/update-public.pem', import.meta.url);
const exportPublic = key => key.export({ type: 'spki', format: 'pem' });

function checkPermissions(path, folder) {
  const stats = lstatSync(path);
  if (!(folder ? stats.isDirectory() : stats.isFile()) || stats.uid !== process.getuid() || (stats.mode & 0o077)) {
    throw new Error('请检查本地更新签名目录和私钥的所有者及访问权限');
  }
}

export function loadSigningKey() {
  checkPermissions(directory, true);
  checkPermissions(privateFile, false);
  const key = createPrivateKey(readFileSync(privateFile));
  if (key.asymmetricKeyType !== 'ed25519' ||
      exportPublic(createPublicKey(key)) !== exportPublic(createPublicKey(readFileSync(publicFile)))) {
    throw new Error('本地更新签名密钥与客户端公钥不匹配');
  }
  return key;
}

// 只允许维护者在同步节点显式初始化。工作流不能生成或替换受信任的密钥。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--init') {
    if (existsSync(publicFile) || existsSync(privateFile)) throw new Error('签名密钥已存在，拒绝覆盖');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkPermissions(directory, true);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    writeFileSync(publicFile, exportPublic(publicKey), { flag: 'wx' });
  }
  loadSigningKey();
  console.log('本地签名密钥与客户端公钥匹配');
}
