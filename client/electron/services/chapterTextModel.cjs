// 章节只持久化预设 ID。每轮任务单独绑定服务，防止并发写作串用配置。
function presetId(value) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw Error('本节文本模型设置无效，请重新选择。');
  }
  return value;
}

function chapterModelIds(items, selections) {
  if (selections === undefined) return {};
  if (!selections || typeof selections !== 'object' || Array.isArray(selections)) {
    throw Error('分节模型设置无效，请重新确认。');
  }
  const entries = [];
  for (const item of items) {
    const key = item.chapterKey || item.id;
    if (Object.hasOwn(selections, key)) {
      const id = presetId(selections[key]);
      if (id) entries.push([key, id]);
    }
  }
  return Object.fromEntries(entries);
}

function createChapterWriters(aiService, configStore) {
  const writers = new Map();
  return value => {
    const id = presetId(value);
    if (!id) return { service:aiService };
    if (writers.has(id)) return writers.get(id);
    const config = configStore?.load();
    const entry = config?.text_model_presets?.entries?.find(row => row.id === id);
    if (!entry?.config) throw Error('本节指定的文本模型已不存在，请重新选择或改为跟随默认。');
    const { provider, ...profile } = entry.config;
    if (!provider || !profile.model_name?.trim() || !profile.base_url?.trim() ||
        (provider !== 'ollama' && !profile.api_key?.trim())) {
      throw Error('本节指定的文本模型配置不完整，请检查设置或重新选择。');
    }
    if (!aiService.withTextConfig) throw Error('当前服务不支持分节模型，请重启客户端。');
    const service = aiService.withTextConfig({
      ...config, ...profile, text_model_provider:provider,
      text_model_profiles:{...config.text_model_profiles,[provider]:profile},
      text_model_routing:{enabled:false,backup_ids:[]},
    });
    const writer = { service, name:profile.model_name };
    writers.set(id, writer);
    return writer;
  };
}

module.exports = { createChapterWriters, chapterModelIds, presetId };
