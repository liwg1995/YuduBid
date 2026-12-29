'use strict';

const assert = require('node:assert/strict');
const { mergeLinuxChecksums } = require('../../.github/scripts/merge-linux-checksums.mjs');

const line = suffix => 'a'.repeat(64) + '  YuDuBid-1.2.3-rc.1-linux-' + suffix + '\n';
const x64 = line('amd64.deb') + line('x86_64.rpm');
const arm64 = line('arm64.deb') + line('aarch64.rpm');
const combine = (left, right) => mergeLinuxChecksums('V1.2.3-rc.1', arch => arch === 'x64' ? left : right);
assert.equal(combine(x64, arm64), x64 + arm64);
assert.throws(() => combine(arm64, x64), /x64/);
for (const invalid of ['', line('arm64.deb'), line('arm64.deb').repeat(2), arm64 + x64,
  arm64.replace('linux-', 'test-linux-'), arm64.replace('1.2.3', '1.2.4'), arm64.slice(1)]) {
  assert.throws(() => combine(x64, invalid), /arm64/);
}
console.log('[linux-checksums] 双架构校验表合并、缺包、测试包、版本和架构检查通过');
