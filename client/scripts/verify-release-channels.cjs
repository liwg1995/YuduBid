'use strict';

const assert = require('node:assert/strict');
const { compareReleaseVersions: compare } = require('../src/shared/utils/releaseVersion.mjs');
const { releaseHistory, selectSynchronizedReleases, shouldIncludePrerelease } = require('../electron/services/releaseMetadataService.cjs');
const { publishGithubRelease, gitcodeReleaseStatus } = require('../../.github/scripts/publish-release.mjs');

function checkVersions() {
  const ordered = ['1.2.3-alpha', '1.2.3-alpha.2', '1.2.3-beta', 'v1.2.3-rc.2', 'V1.2.3-rc.10', '1.2.3', '1.10.0'];
  for (let i = 1; i < ordered.length; i++) {
    assert(compare(ordered[i - 1], ordered[i]) < 0);
    assert(compare(ordered[i], ordered[i - 1]) > 0);
  }
  assert.equal(compare('v1.2.3+daily-x64', '1.2.3'), 0);
  for (const invalid of ['', 'v1.2.3oops', '01.2.3', '1.2.3-rc.01', 'vv1.2.3']) {
    assert.equal(compare(invalid, '1.0.0'), 0);
  }
  const allow = version => shouldIncludePrerelease({ getVersion: () => version });
  const old = process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE;
  try {
    delete process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE;
    assert(!allow('1.2.0+desktop-x64'));
    assert(!allow('not-semver'));
    assert(allow('1.2.0-rc.2'));
    process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE = '1';
    assert(allow('1.2.0'));
  } finally {
    if (old === undefined) delete process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE;
    else process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE = old;
  }
}

async function checkChannels() {
  const releases = [
    { tag_name: 'v1.1.0-rc.2' }, { tag_name: 'V1.1.0-rc.10', prerelease: false },
    { tag_name: 'v1.0.0+ci-arm64' }, { tag_name: 'v5.0.0', prerelease: true },
    { tag_name: 'v6.0.0', release_status: 'pre' }, { tag_name: 'v7.0.0', draft: true },
    { tag_name: 'v8.0.0', release_status: 'draft' }, { tag_name: '9.0.0oops' }, {}, null,
  ];
  assert.deepEqual(releaseHistory(releases, false).map(r => r.version), ['1.0.0+ci-arm64']);
  assert.deepEqual(releaseHistory(releases, true).map(r => r.version),
    ['6.0.0', '5.0.0', '1.1.0-rc.10', '1.1.0-rc.2', '1.0.0+ci-arm64']);
  const mirror = releases.slice(0, 3);
  const verified = [];
  const select = (requests, includePrerelease) => selectSynchronizedReleases(requests, {
    includePrerelease, verify: async (github, gitcode) => {
      assert.equal(github.tag_name, gitcode.tag_name);
      verified.push(github.tag_name);
      return github.tag_name === 'v1.2.0' ? null : new Map();
    },
  });
  const ready = (await select([releases, mirror], false)).synchronized;
  assert.equal(ready[0].githubRelease.tag_name, 'v1.0.0+ci-arm64');
  assert.deepEqual(verified, ['v1.0.0+ci-arm64']);
  assert.equal((await select([releases, mirror], true)).synchronized[0].githubRelease.tag_name, 'V1.1.0-rc.10');
  const candidates = [...mirror, { tag_name: 'v1.1.0' }, { tag_name: 'v1.2.0' }];
  assert.equal((await select([candidates, candidates], true)).synchronized[0].githubRelease.tag_name, 'v1.1.0');
  const github = [{ tag_name: 'v6.0.0' }];
  assert.deepEqual((await select([github, releases], false)).synchronized, []);
  const limited = () => Promise.reject(Object.assign(Error('429'), { status: 429, retryAt: Date.now() + 60000 }));
  for (const requests of [[limited(), releases], [releases, limited()]]) {
    const { pending } = await select(requests, false);
    assert.equal(pending.version, '1.0.0+ci-arm64');
    assert(pending.syncPending && !pending.download_url && !pending.assets);
  }
}

function checkPublication() {
  function simulate(tag, draft, failUpload = false) {
    const calls = [];
    const linux = ['linux-amd64.deb', 'linux-arm64.deb', 'linux-x86_64.rpm', 'linux-aarch64.rpm', 'Linux-sha256.txt']
      .map(file => 'release-assets/YuDuBid-' + tag.slice(1) + '-' + file);
    const files = ['release-assets/setup.exe', ...linux];
    publishGithubRelease(tag, files, args => {
      if (args[0] === 'view') {
        if (draft) return JSON.stringify(draft);
        throw Object.assign(Error(), { stderr: 'release not found' });
      }
      if (failUpload && args[0] === 'upload') throw Error('upload failed');
      calls.push(args);
    });
    assert.deepEqual(calls[1], ['upload', tag, ...files, '--clobber']);
    return calls;
  }
  assert.throws(() => publishGithubRelease('v1.0.0', ['setup.exe'], assert.fail), /Linux/);
  for (const existing of [undefined, { isDraft: true, isPrerelease: false }]) {
    const calls = simulate('v1.3.0-rc.10', existing);
    assert.deepEqual(calls.map(args => args[0]), [existing ? 'edit' : 'create', 'upload', 'edit']);
    for (const args of [calls[0], calls[2]]) assert(args.includes('--prerelease') && args.includes('--latest=false'));
    assert(calls[2].includes('--draft=false'));
  }
  assert(simulate('v1.0.0', { isDraft: true, isPrerelease: true })[2].includes('--prerelease'));
  assert(!simulate('v1.0.0+ci-arm64')[2].includes('--prerelease'));
  assert.throws(() => simulate('v1.0.0', { isDraft: false }), /拒绝覆盖/);
  assert.throws(() => simulate('v1.0.0', undefined, true), /upload failed/);
  const stable = { tag_name: 'v1.2.3' };
  for (const partial of [true, false]) {
    assert.equal(gitcodeReleaseStatus({ tag_name: 'v1.2.3-rc.2' }, partial, 'latest'), 'pre');
    assert.equal(gitcodeReleaseStatus({ ...stable, prerelease: true }, partial, 'latest'), 'pre');
    assert.equal(gitcodeReleaseStatus(stable, partial, 'pre'), partial ? 'pre' : 'latest');
  }
  assert.throws(() => gitcodeReleaseStatus({ ...stable, draft: true }), /草稿/);
}

async function main() {
  checkVersions();
  await checkChannels();
  checkPublication();
  console.log('[release-channels] 版本排序、正式版隔离、双渠道校验、限流与发布参数通过');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
