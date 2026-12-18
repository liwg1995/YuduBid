'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppLogger } = require('../electron/utils/appLogger.cjs');
const { fetchLatestReleaseInfo } = require('../electron/services/releaseCatalogService.cjs');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '更新限流日志-'));
  const fetch = global.fetch;
  try {
    const logger = createAppLogger({ getPath: () => root });
    const original = Object.assign(Error('更新服务暂时不可用'), { status: 503 });
    global.fetch = async () => { throw original; };
    await assert.rejects(fetchLatestReleaseInfo({ logger }), error => error === original);
    global.fetch = async () => new Response('', { status: 429, headers: { 'Retry-After': '60' } });
    const pending = await fetchLatestReleaseInfo({ logger });
    assert(pending.syncPending && pending.retryAt > Date.now() && !pending.download_url);
    assert.match(pending.syncMessage, /429/);
    const logs = fs.readdirSync(logger.directory, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .flatMap(entry => fs.readdirSync(path.join(logger.directory, entry.name)).filter(name => name.endsWith('.log'))
        .map(name => fs.readFileSync(path.join(logger.directory, entry.name, name), 'utf8'))).join('\n');
    assert.match(logs, /update-check-failed/);
    assert.match(logs, /503/);
    assert.match(logs, /warning/);
    assert.match(logs, /update-check-rate-limited/);
    assert(logs.includes(String(pending.retryAt)));
    console.log('[update-logging] 真实更新服务保留 503 错误，记录 429 冷却时间');
  } finally {
    global.fetch = fetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
