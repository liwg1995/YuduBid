const crypto = require('node:crypto');
const fs = require('node:fs');
const { copyWorkspaceFileSync } = require('../utils/workspaceCopy.cjs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { dialog } = require('electron');
const { normalizeBidExportTemplate } = require('./bidTemplateFormat.cjs');
const { SYSTEM_EXPORT_TEMPLATES } = require('./systemExportTemplates.cjs');

const PORTABLE_TEMPLATE_KIND = 'yudubid-bid-template';
const PORTABLE_TEMPLATE_VERSION = 2;
const MAX_PORTABLE_TEMPLATE_BYTES = 44 * 1024 * 1024;
const MAX_COVER_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_WORD_SOURCE_BYTES = 20 * 1024 * 1024;

function extractWordTemplateInWorker(filePath) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'wordTemplateWorker.cjs'), {
      workerData: { filePath, fileName: path.basename(filePath) },
    });
    const timeout = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Word 模板提取超时'));
    }, 60_000);
    worker.once('message', (message) => {
      clearTimeout(timeout);
      if (message.error) reject(new Error(message.error));
      else resolve(message.result);
    });
    worker.once('error', (error) => { clearTimeout(timeout); reject(error); });
    worker.once('exit', (code) => { if (code !== 0) { clearTimeout(timeout); reject(new Error('Word 模板提取进程异常退出')); } });
  });
}

function templateFromRow(row) {
  if (!row) return null;
  const source = JSON.parse(row.config_json);
  const sourceManifest = source.source_manifest ? { ...source.source_manifest } : null;
  if (sourceManifest) delete sourceManifest.source_path;
  return {
    templateId: row.template_id,
    templateName: row.template_name,
    config: normalizeBidExportTemplate(source),
    source_manifest: sourceManifest,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    template_id: row.template_id,
    template_name: row.template_name,
    created_at: row.created_at,
    updated_at: row.updated_at,
    is_system: false,
  };
}

function systemTemplate(templateId) {
  const preset = SYSTEM_EXPORT_TEMPLATES.find((item) => item.template_id === templateId);
  if (!preset) return null;
  const config = normalizeBidExportTemplate(preset.config);
  return {
    templateId: templateId, templateName: config.template_name, config,
    source_manifest: null, createdAt: '', updatedAt: '',
    template_id: templateId, template_name: config.template_name,
    created_at: '', updated_at: '', is_system: true,
  };
}

function createTemplateStore({ app, db, configStore }) {
  function defaultId() {
    const id = configStore?.load().bid_default_template_id;
    return id && get(id) ? id : '';
  }

  function setDefault(id) {
    if (typeof id !== 'string' || (id && !get(id))) throw new Error('模板不存在或已被删除');
    configStore.save({ bid_default_template_id: id });
    return list();
  }

  const assetDir = path.join(app.getPath('userData'), 'workspace', 'template-assets');

  function isManagedAsset(filePath) {
    const target = path.resolve(String(filePath || ''));
    const root = `${path.resolve(assetDir)}${path.sep}`;
    return target.startsWith(root);
  }

  function imageDataUrl(filePath) {
    if (!isManagedAsset(filePath) || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 10 * 1024 * 1024) return '';
    const extension = path.extname(filePath).toLowerCase();
    const mime = extension === '.png' ? 'image/png' : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : '';
    return mime ? `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}` : '';
  }

  function portableCoverAsset(filePath) {
    if (!isManagedAsset(filePath) || !fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_COVER_ASSET_BYTES) return null;
    const extension = path.extname(filePath).toLowerCase();
    const mimeType = extension === '.png' ? 'image/png' : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : '';
    if (!mimeType) return null;
    const buffer = fs.readFileSync(filePath);
    return {
      file_name: path.basename(filePath),
      mime_type: mimeType,
      size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      data_base64: buffer.toString('base64'),
    };
  }

  function portableWordSource(filePath) {
    if (!isManagedAsset(filePath) || !fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_WORD_SOURCE_BYTES || path.extname(filePath).toLowerCase() !== '.docx') return null;
    const buffer = fs.readFileSync(filePath);
    if (!buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return null;
    return {
      file_name: path.basename(filePath),
      mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      data_base64: buffer.toString('base64'),
    };
  }

  function safeTemplateFileName(value) {
    const name = String(value || '招投标模板')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .replace(/[. ]+$/g, '')
      .trim();
    return (name || '招投标模板').slice(0, 80);
  }

  function buildPortableTemplate(templateId, includeSource = false) {
    const template = get(templateId);
    if (!template) throw new Error('模板不存在或已被删除');
    const config = normalizeBidExportTemplate(template.config);
    const coverLogo = portableCoverAsset(config.cover?.logo_path);
    const stored = db.prepare('SELECT config_json FROM bid_export_templates WHERE template_id = ?').get(String(templateId));
    const sourceManifest = includeSource === true && stored ? JSON.parse(stored.config_json).source_manifest : null;
    const wordSource = sourceManifest?.source_path ? portableWordSource(sourceManifest.source_path) : null;
    if (sourceManifest && !wordSource) throw Error('原始 DOCX 已不可用，请选择仅保留版式。');
    config.cover.logo_path = '';
    return {
      kind: PORTABLE_TEMPLATE_KIND,
      version: PORTABLE_TEMPLATE_VERSION,
      exported_at: new Date().toISOString(),
      product: 'yudubid',
      template: {
        name: template.template_name,
        config,
        source_manifest: sourceManifest ? { ...sourceManifest, source_path: undefined } : undefined,
      },
      assets: {
        ...(coverLogo ? { cover_logo: coverLogo } : {}),
        ...(wordSource ? { word_source: wordSource } : {}),
      },
    };
  }

  function parsePortableTemplate(input) {
    let source = input;
    if (typeof input === 'string') {
      try {
        source = JSON.parse(input);
      } catch {
        throw new Error('模板文件不是有效的 JSON 格式');
      }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('模板文件内容无效');

    if (source.kind === PORTABLE_TEMPLATE_KIND) {
      if (Number(source.version) > PORTABLE_TEMPLATE_VERSION) throw new Error('模板文件版本过高，请升级 YuduBid 后再导入');
      if (!source.template?.config || typeof source.template.config !== 'object') throw new Error('模板文件缺少配置内容');
      return {
        config: source.template.config,
        templateName: source.template.name,
        coverAsset: source.assets?.cover_logo || null,
        sourceAsset: source.assets?.word_source || null,
        sourceManifest: source.template.source_manifest || null,
      };
    }

    // 兼容早期导出的记录对象和用户手动保存的纯配置 JSON。
    const config = source.config && typeof source.config === 'object' ? source.config : source;
    if (!config.page && !config.body_text && !config.template_name && !config.templateName) throw new Error('不是可识别的招投标模板文件');
    return { config, templateName: source.template_name || source.templateName || config.template_name || config.templateName, coverAsset: null, sourceAsset: null, sourceManifest: null };
  }

  function uniqueImportedName(value) {
    const base = String(value || '导入模板').trim().slice(0, 70) || '导入模板';
    const exists = db.prepare('SELECT 1 FROM bid_export_templates WHERE template_name = ? LIMIT 1');
    if (!exists.get(base)) return { name: base, renamed: false };
    for (let index = 1; index < 1000; index += 1) {
      const suffix = index === 1 ? '（导入）' : `（导入 ${index}）`;
      const candidate = `${base.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
      if (!exists.get(candidate)) return { name: candidate, renamed: true };
    }
    throw new Error('同名模板过多，请先重命名已有模板');
  }

  function restorePortableCoverAsset(asset) {
    if (!asset) return '';
    const mimeType = String(asset.mime_type || '');
    const extension = mimeType === 'image/png' ? '.png' : mimeType === 'image/jpeg' ? '.jpg' : '';
    if (!extension || typeof asset.data_base64 !== 'string') throw new Error('封面 Logo 数据格式不受支持');
    if (!/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(asset.data_base64)) throw new Error('封面 Logo 数据已损坏');
    const buffer = Buffer.from(asset.data_base64, 'base64');
    if (!buffer.length || buffer.length > MAX_COVER_ASSET_BYTES) throw new Error('封面 Logo 为空或超过 10MB');
    const isPng = extension === '.png' && buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = extension === '.jpg' && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (!isPng && !isJpeg) throw new Error('封面 Logo 实际内容与声明格式不一致');
    if (Number(asset.size) && Number(asset.size) !== buffer.length) throw new Error('封面 Logo 文件大小校验失败');
    if (asset.sha256 && crypto.createHash('sha256').update(buffer).digest('hex') !== String(asset.sha256)) throw new Error('封面 Logo 完整性校验失败');
    fs.mkdirSync(assetDir, { recursive: true });
    const targetPath = path.join(assetDir, `imported-cover-logo-${Date.now()}-${crypto.randomUUID()}${extension}`);
    fs.writeFileSync(targetPath, buffer);
    return targetPath;
  }

  function restorePortableWordSource(asset) {
    if (!asset) return '';
    if (asset.mime_type !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      || typeof asset.data_base64 !== 'string'
      || !/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(asset.data_base64)) throw new Error('Word 来源文件数据格式无效');
    const buffer = Buffer.from(asset.data_base64, 'base64');
    if (!buffer.length || buffer.length > MAX_WORD_SOURCE_BYTES
      || !buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw new Error('Word 来源文件无效或超过 20MB');
    if (Number(asset.size) !== buffer.length
      || crypto.createHash('sha256').update(buffer).digest('hex') !== String(asset.sha256 || '')) throw new Error('Word 来源文件完整性校验失败');
    const sourceDir = path.join(assetDir, 'word-sources');
    fs.mkdirSync(sourceDir, { recursive: true });
    const targetPath = path.join(sourceDir, `${crypto.randomUUID()}.docx`);
    fs.writeFileSync(targetPath, buffer);
    return targetPath;
  }

  function importPortableTemplate(input) {
    const parsed = parsePortableTemplate(input);
    const normalized = normalizeBidExportTemplate(parsed.config);
    const resolvedName = uniqueImportedName(parsed.templateName || normalized.template_name);
    normalized.template_name = resolvedName.name;
    let coverPath = '';
    let sourcePath = '';
    let template;
    try {
      coverPath = restorePortableCoverAsset(parsed.coverAsset);
      sourcePath = restorePortableWordSource(parsed.sourceAsset);
      normalized.cover.logo_path = coverPath;
      const { source_path: _ignoredSourcePath, ...safeSourceManifest } = parsed.sourceManifest || {};
      template = create({
        ...normalized,
        ...(parsed.sourceManifest ? { source_manifest: { ...safeSourceManifest, ...(sourcePath ? { source_path: sourcePath } : {}) } } : {}),
      });
    } catch (error) {
      if (coverPath) fs.rmSync(coverPath, { force: true });
      if (sourcePath) fs.rmSync(sourcePath, { force: true });
      throw error;
    }
    return {
      success: true,
      renamed: resolvedName.renamed,
      template,
      message: resolvedName.renamed ? `模板已导入，并因重名保存为“${resolvedName.name}”` : `模板“${resolvedName.name}”已导入`,
    };
  }

  async function exportTemplate(templateId, includeSource = false) {
    const portable = buildPortableTemplate(templateId, includeSource);
    const defaultPath = `${safeTemplateFileName(portable.template.name)}.yudubid-template`;
    const result = await dialog.showSaveDialog({
      title: portable.assets.word_source ? '导出模板（含完整原始 DOCX）' : '导出模板版式',
      defaultPath,
      filters: [{ name: 'YuduBid 模板', extensions: ['yudubid-template'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    const filePath = result.filePath.toLowerCase().endsWith('.yudubid-template') ? result.filePath : `${result.filePath}.yudubid-template`;
    fs.writeFileSync(filePath, `${JSON.stringify(portable, null, 2)}\n`, 'utf8');
    return { success: true, canceled: false, path: filePath, message: `模板已导出到 ${filePath}` };
  }

  async function importTemplate() {
    const result = await dialog.showOpenDialog({
      title: '导入招投标模板',
      properties: ['openFile'],
      filters: [
        { name: 'YuduBid 模板', extensions: ['yudubid-template', 'json'] },
      ],
    });
    if (result.canceled || !result.filePaths?.[0]) return { success: false, canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_PORTABLE_TEMPLATE_BYTES) throw new Error('模板文件无效或超过 44MB');
    const imported = importPortableTemplate(fs.readFileSync(filePath, 'utf8'));
    return { ...imported, canceled: false, path: filePath };
  }

  async function importWordTemplate() {
    const result = await dialog.showOpenDialog({
      title: '从 Word 提取招投标模板',
      properties: ['openFile'],
      filters: [{ name: 'Word 文档', extensions: ['docx'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return { success: false, canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_WORD_SOURCE_BYTES || path.extname(filePath).toLowerCase() !== '.docx') {
      throw new Error('请选择不超过 20MB 的 DOCX 文档');
    }
    const { config, manifest } = await extractWordTemplateInWorker(filePath);
    const resolvedName = uniqueImportedName(config.template_name);
    config.template_name = resolvedName.name;
    const sourceDir = path.join(assetDir, 'word-sources');
    fs.mkdirSync(sourceDir, { recursive: true });
    const savedPath = path.join(sourceDir, `${crypto.randomUUID()}.docx`);
    copyWorkspaceFileSync(filePath, savedPath);
    let template;
    try {
      template = create({ ...config, source_manifest: { ...manifest, source_path: savedPath } });
    } catch (error) {
      fs.rmSync(savedPath, { force: true });
      throw error;
    }
    return {
      success: true,
      canceled: false,
      template,
      message: `已从 Word 提取 ${manifest.chapters.length} 个标题、${manifest.fields.length} 个待填位置；请核对模板样式和字段。`,
    };
  }

  async function selectCoverLogo() {
    const result = await dialog.showOpenDialog({
      title: '选择封面 Logo',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true };

    const sourcePath = result.filePaths[0];
    const extension = path.extname(sourcePath).toLowerCase();
    if (!['.png', '.jpg', '.jpeg'].includes(extension)) throw new Error('封面 Logo 仅支持 PNG、JPG 和 JPEG 图片');
    const stat = fs.statSync(sourcePath);
    if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error('封面 Logo 文件不能超过 10MB');

    fs.mkdirSync(assetDir, { recursive: true });
    const targetPath = path.join(assetDir, `cover-logo-${Date.now()}-${crypto.randomUUID()}${extension}`);
    copyWorkspaceFileSync(sourcePath, targetPath);
    return { canceled: false, path: targetPath, dataUrl: imageDataUrl(targetPath) };
  }

  function getCoverLogoPreview(filePath) {
    return { dataUrl: imageDataUrl(filePath) };
  }
  function list() {
    const preferred = defaultId();
    return [...SYSTEM_EXPORT_TEMPLATES.map((item) => systemTemplate(item.template_id)), ...db.prepare(`
      SELECT template_id, template_name, config_json, created_at, updated_at
      FROM bid_export_templates
      ORDER BY updated_at DESC, created_at DESC
    `).all().map(templateFromRow)].map(item => ({ ...item, isDefault: item.template_id === preferred }));
  }

  function get(templateId) {
    return systemTemplate(String(templateId || '')) || templateFromRow(db.prepare(`
      SELECT template_id, template_name, config_json, created_at, updated_at
      FROM bid_export_templates WHERE template_id = ?
    `).get(String(templateId || '')));
  }

  function duplicate(templateId, includeSource = true) {
    const source = get(templateId);
    if (!source) throw new Error('模板不存在或已被删除');
    const name = source.template_name.slice(0, 76) + ' 副本';
    if (!source.source_manifest || includeSource !== true) {
      return create({ ...source.config, template_name: name });
    }
    // 完整副本独立托管原件，删除任一模板都不会破坏另一份。
    const copy = buildPortableTemplate(templateId, true);
    copy.template.name = name;
    return importPortableTemplate(copy).template;
  }

  function create(config) {
    const normalized = normalizeBidExportTemplate(config);
    if (config?.source_manifest) normalized.source_manifest = config.source_manifest;
    const timestamp = new Date().toISOString();
    const templateId = `bid-template-${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO bid_export_templates (template_id, template_name, config_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(templateId, normalized.template_name, JSON.stringify(normalized), timestamp, timestamp);
    return get(templateId);
  }

  function update(templateId, config) {
    if (systemTemplate(String(templateId || ''))) throw new Error('系统预设模板不可编辑，请先复制');
    const normalized = normalizeBidExportTemplate(config);
    const previous = db.prepare('SELECT config_json FROM bid_export_templates WHERE template_id = ?').get(String(templateId || ''));
    if (previous) {
      const sourceManifest = JSON.parse(previous.config_json).source_manifest;
      if (sourceManifest) normalized.source_manifest = sourceManifest;
    }
    const result = db.prepare(`
      UPDATE bid_export_templates
      SET template_name = ?, config_json = ?, updated_at = ?
      WHERE template_id = ?
    `).run(normalized.template_name, JSON.stringify(normalized), new Date().toISOString(), String(templateId || ''));
    if (!result.changes) throw new Error('模板不存在或已被删除');
    return get(templateId);
  }

  function remove(templateId) {
    if (systemTemplate(String(templateId || ''))) return { success: false, message: '系统预设模板不可删除' };
    const previous = db.prepare('SELECT config_json FROM bid_export_templates WHERE template_id = ?').get(String(templateId || ''));
    const result = db.prepare('DELETE FROM bid_export_templates WHERE template_id = ?').run(String(templateId || ''));
    if (result.changes && previous) {
      const sourcePath = JSON.parse(previous.config_json).source_manifest?.source_path;
      if (sourcePath && isManagedAsset(sourcePath)) fs.rmSync(sourcePath, { force: true });
    }
    return { success: result.changes > 0, message: result.changes ? '模板已删除' : '模板不存在或已被删除' };
  }

  return {
    list,
    setDefault,
    defaultId,
    get,
    create,
    duplicate,
    update,
    remove,
    selectCoverLogo,
    getCoverLogoPreview,
    buildPortableTemplate,
    importPortableTemplate,
    exportTemplate,
    importTemplate,
    importWordTemplate,
  };
}

module.exports = { PORTABLE_TEMPLATE_KIND, PORTABLE_TEMPLATE_VERSION, createTemplateStore };
