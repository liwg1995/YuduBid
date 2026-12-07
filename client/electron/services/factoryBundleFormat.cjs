const { createHash } = require('node:crypto');

const mib = 1024 * 1024;
const limits = {
  archive: 160 * mib,
  total: 150 * mib,
  entry: 48 * mib,
  manifest: 8 * mib,
  entries: 5100,
};

const requiredFiles = {
  '测试方案.docx': 'test-plan',
  '测试执行报告.docx': 'execution-report',
  '需求追踪表.csv': 'traceability',
  '交付说明.txt': 'readme',
};

function hashBytes(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function safeMemberPath(value) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf-8') > 1024
    || /[\\:<>"|?*\u0000-\u001f\u007f]/u.test(value)) return false;
  const parts = value.split('/');
  return parts.length <= 16 && parts.every((part) => (
    part && part !== '.' && part !== '..' && !/[. ]$/.test(part)
    && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:[.]|$)/i.test(part)
    && Buffer.byteLength(part, 'utf-8') <= 255
  ));
}

function memberKey(value) {
  return value.normalize('NFC').toLowerCase();
}

module.exports = { limits, requiredFiles, hashBytes, safeMemberPath, memberKey };
