'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfigStore } = require('../electron/services/configStore.cjs');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yudubid-config-secrets-'));
const file = path.join(directory, 'user_config.json');
const app = { getPath: (name) => name === 'userData' ? directory : '' };
const storage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptString: (buffer) => {
    const value = buffer.toString('utf8');
    if (!value.startsWith('encrypted:')) throw new Error('密钥不匹配');
    return value.slice('encrypted:'.length);
  },
};

try {
  fs.writeFileSync(file, JSON.stringify({
    text_model_provider: 'custom', api_key: 'TEST_TEXT_KEY',
    text_model_profiles: {
      custom: { api_key: 'TEST_TEXT_KEY', base_url: 'https://example.com', model_name: 'test' },
      deepseek: { api_key: 'TEST_DEEPSEEK_KEY' },
    },
    image_model: { provider: 'custom', api_key: 'TEST_IMAGE_KEY' },
    image_model_profiles: {
      custom: { provider: 'custom', api_key: 'TEST_IMAGE_KEY' },
      ollama: { base_url: 'http://127.0.0.1:1234', model_name: 'local-image' },
    },
    file_parser: { provider: 'local', mineru_token: 'TEST_MINERU_TOKEN' },
  }), 'utf8');

  const store = createConfigStore(app, { safeStorage: storage });
  const loaded = store.load();
  assert.equal(loaded.api_key, 'TEST_TEXT_KEY');
  assert.equal(loaded.image_model.api_key, 'TEST_IMAGE_KEY');
  assert.equal(loaded.file_parser.mineru_token, 'TEST_MINERU_TOKEN');
  let disk = fs.readFileSync(file, 'utf8');
  for (const value of ['TEST_TEXT_KEY', 'TEST_IMAGE_KEY', 'TEST_MINERU_TOKEN']) assert.equal(disk.includes(value), false);
  assert.equal(JSON.parse(disk).schema_version, 2);
  assert.equal(JSON.parse(disk).secrets_encrypted, true);
  const firstDisk = disk;
  store.load();
  assert.equal(fs.readFileSync(file, 'utf8'), firstDisk, '重复读取不应反复加密写盘');

  store.save({ developer_mode: true });
  assert.equal(store.load().api_key, 'TEST_TEXT_KEY');
  assert.equal(store.load().file_parser.mineru_token, 'TEST_MINERU_TOKEN');
  disk = fs.readFileSync(file, 'utf8');
  assert.equal(disk.includes('TEST_TEXT_KEY'), false);

  assert.equal(loaded.text_model_presets.active_id, 'legacy-custom');
  assert.equal(loaded.text_model_presets.entries.find((entry) => entry.id === 'legacy-deepseek').config.api_key, 'TEST_DEEPSEEK_KEY');
  assert.equal(loaded.image_model_presets.entries.find((entry) => entry.id === 'legacy-ollama').config.model_name, 'local-image');
  const textPreset = {
    id: 'backup-text',
    name: '备用模型',
    config: { ...loaded.text_model_presets.entries.find((entry) => entry.id === 'legacy-custom').config,
      api_key: 'TEST_ALT_TEXT_KEY', model_name: 'custom-2', output_token_limit: 16384 },
    models: ['custom-2'],
  };
  const imagePreset = {
    id: 'backup-image',
    name: '备用生图',
    config: { ...loaded.image_model, api_key: 'TEST_ALT_IMAGE_KEY', model_name: 'custom-image-2',
      status: 'available', tested_at: '2026-12-03T10:00:00.000Z' },
    models: ['custom-image-2'],
  };
  store.save({
    text_model_presets: { ...loaded.text_model_presets, entries: [...loaded.text_model_presets.entries, textPreset] },
    image_model_presets: { ...loaded.image_model_presets, entries: [...loaded.image_model_presets.entries, imagePreset] },
  });
  const reloadedStore = createConfigStore(app, { safeStorage: storage });
  const withBackups = reloadedStore.load();
  assert.equal(withBackups.api_key, 'TEST_TEXT_KEY');
  assert.equal(withBackups.image_model.api_key, 'TEST_IMAGE_KEY');
  assert.equal(withBackups.text_model_presets.entries.at(-1).config.api_key, 'TEST_ALT_TEXT_KEY');
  assert.equal(withBackups.image_model_presets.entries.at(-1).config.status, 'available');
  reloadedStore.save({
    api_key: textPreset.config.api_key,
    model_name: textPreset.config.model_name,
    text_model_profiles: { custom: textPreset.config },
    text_model_presets: { ...withBackups.text_model_presets, active_id: textPreset.id },
    image_model: imagePreset.config,
    image_model_presets: { ...withBackups.image_model_presets, active_id: imagePreset.id },
  });
  reloadedStore.save({ developer_mode: false });
  const switched = createConfigStore(app, { safeStorage: storage }).load();
  assert.equal(switched.api_key, 'TEST_ALT_TEXT_KEY');
  assert.equal(switched.text_model_profiles.custom.output_token_limit, 16384);
  assert.deepEqual(switched.text_model_presets.entries.at(-1).models, ['custom-2']);
  assert.equal(switched.image_model.api_key, 'TEST_ALT_IMAGE_KEY');
  assert.equal(switched.image_model.status, 'available');
  assert.equal(switched.image_model_presets.entries.find((entry) => entry.id === 'legacy-custom').config.api_key, 'TEST_IMAGE_KEY');
  assert.equal(switched.text_model_presets.entries.find((entry) => entry.id === 'legacy-custom').config.api_key, 'TEST_TEXT_KEY');
  const checkedAt = '2026-12-03T11:00:00.000Z';
  const backupTest = { kind: 'text', id: textPreset.id, config: textPreset.config, status: 'available', tested_at: checkedAt };
  assert.equal(reloadedStore.recordModelConnectionResult(backupTest).status, 'available');
  reloadedStore.save(switched); // A save based on a snapshot taken before detection must preserve the newer result.
  const checked = createConfigStore(app, { safeStorage: storage }).load();
  assert.equal(checked.text_model_presets.entries.at(-1).config.tested_at, checkedAt);
  assert.equal(checked.text_model_profiles.custom.status, 'available');
  assert.equal(checked.text_model_presets.entries.find((entry) => entry.id === 'legacy-custom').config.status, 'untested');
  assert.equal(reloadedStore.recordModelConnectionResult({
    kind: 'image', id: imagePreset.id, config: imagePreset.config, status: 'unavailable',
    tested_at: checkedAt, last_error: 'Request echoed TEST_ALT_IMAGE_KEY',
  }).last_error, 'Request echoed [凭据已隐藏]');
  assert.equal(reloadedStore.load().image_model.status, 'unavailable');
  assert.equal(reloadedStore.recordModelConnectionResult({ ...backupTest, tested_at: '2026-12-03T10:59:59.000Z' }), null);
  reloadedStore.save({ model_name: 'different-model' });
  assert.equal(reloadedStore.load().text_model_presets.entries.at(-1).config.status, 'untested');
  assert.equal(reloadedStore.recordModelConnectionResult({ ...backupTest, tested_at: '2026-12-03T12:00:00.000Z' }), null);
  assert.equal(reloadedStore.load().model_name, 'different-model');
  disk = fs.readFileSync(file, 'utf8');
  for (const value of ['TEST_DEEPSEEK_KEY', 'TEST_ALT_TEXT_KEY', 'TEST_ALT_IMAGE_KEY']) assert.equal(disk.includes(value), false);

  const unavailable = createConfigStore(app, { safeStorage: { isEncryptionAvailable: () => false } });
  assert.throws(() => unavailable.load(), /原文件未修改/);
  assert.equal(fs.readFileSync(file, 'utf8'), disk);
  console.log('[config-secrets-verify] passed');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
