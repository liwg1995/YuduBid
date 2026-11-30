const fs = require('node:fs');
const path = require('node:path');
const { getConfigFilePath } = require('../utils/paths.cjs');

const CONFIG_SCHEMA_VERSION = 2;
const ENCRYPTED_PREFIX = 'safeStorage:v1:';
const SECRET_FIELDS = [
  ['api_key'],
  ['file_parser', 'mineru_token'],
  ['image_model', 'api_key'],
];

function visitSecretFields(config, visitor) {
  for (const pathParts of SECRET_FIELDS) {
    let parent = config;
    for (const key of pathParts.slice(0, -1)) parent = parent?.[key];
    const key = pathParts.at(-1);
    if (parent && typeof parent === 'object' && typeof parent[key] === 'string') visitor(parent, key);
  }
  for (const group of ['text_model_profiles', 'image_model_profiles']) {
    for (const profile of Object.values(config?.[group] || {})) {
      if (profile && typeof profile === 'object' && typeof profile.api_key === 'string') visitor(profile, 'api_key');
    }
  }
}

function cloneConfig(config) {
  return JSON.parse(JSON.stringify(config));
}

const textModelProviders = ['agnes-ai-cn', 'agnes-ai-global', 'sensenova', 'ollama', 'volcengine', 'xiaomi', 'deepseek', 'longcat', 'custom'];
const imageModelProviders = ['agnes-ai-cn', 'agnes-ai-global', 'sensenova', 'ollama', 'comfyui', 'volcengine', 'google-ai-studio', 'custom'];
const featureModuleIds = ['presales', 'bid', 'official-document', 'project-management', 'thesis-tutor', 'copyright', 'patent'];
const oldXiaomiBaseUrl = 'https://api.xiaomimimo.com/v1';
const agnesAiCnBaseUrl = 'https://api.agnes-ai.cn/v1';
const agnesAiGlobalBaseUrl = 'https://apihub.agnes-ai.com/v1';

const textProviderBaseUrls = {
  'agnes-ai-cn': agnesAiCnBaseUrl,
  'agnes-ai-global': agnesAiGlobalBaseUrl,
  sensenova: 'https://token.sensenova.cn/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  volcengine: 'https://ark.cn-beijing.volces.com/api/v3',
  xiaomi: 'https://token-plan-cn.xiaomimimo.com/v1',
  deepseek: 'https://api.deepseek.com',
  longcat: 'https://api.longcat.chat/openai/v1',
  custom: '',
};

const defaultTextModelProfiles = {
  'agnes-ai-cn': {
    api_key: '',
    base_url: textProviderBaseUrls['agnes-ai-cn'],
    model_name: 'agnes-2.5-flash',
  },
  'agnes-ai-global': {
    api_key: '',
    base_url: textProviderBaseUrls['agnes-ai-global'],
    model_name: 'agnes-2.5-flash',
  },
  sensenova: {
    api_key: '',
    base_url: textProviderBaseUrls.sensenova,
    model_name: 'sensenova-6.8-flash-lite',
  },
  ollama: {
    api_key: '',
    base_url: textProviderBaseUrls.ollama,
    model_name: '',
  },
  volcengine: {
    api_key: '',
    base_url: textProviderBaseUrls.volcengine,
    model_name: '',
  },
  xiaomi: {
    api_key: '',
    base_url: textProviderBaseUrls.xiaomi,
    model_name: '',
  },
  deepseek: {
    api_key: '',
    base_url: textProviderBaseUrls.deepseek,
    model_name: 'deepseek-v4-flash',
  },
  longcat: {
    api_key: '',
    base_url: textProviderBaseUrls.longcat,
    model_name: 'LongCat-2.0',
  },
  custom: {
    api_key: '',
    base_url: '',
    model_name: '',
  },
};

const defaultImageModelProfiles = {
  'agnes-ai-cn': {
    provider: 'agnes-ai-cn',
    base_url: agnesAiCnBaseUrl,
    api_key: '',
    model_name: 'agnes-image-2.5-flash',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  sensenova: {
    provider: 'sensenova',
    base_url: textProviderBaseUrls.sensenova,
    api_key: '',
    model_name: 'sensenova-u1.5-lite',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  comfyui: {
    provider: 'comfyui',
    base_url: 'http://127.0.0.1:8188',
    api_key: '',
    model_name: '',
    comfyui_workflow: '',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  'agnes-ai-global': {
    provider: 'agnes-ai-global',
    base_url: agnesAiGlobalBaseUrl,
    api_key: '',
    model_name: 'agnes-image-2.5-flash',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  ollama: {
    provider: 'ollama',
    base_url: 'http://127.0.0.1:11434',
    api_key: '',
    model_name: 'x/z-image-turbo',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  volcengine: {
    provider: 'volcengine',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    api_key: '',
    model_name: '',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  'google-ai-studio': {
    provider: 'google-ai-studio',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    api_key: '',
    model_name: 'gemini-3.1-flash-image-preview',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  custom: {
    provider: 'custom',
    base_url: '',
    api_key: '',
    model_name: '',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
};

const defaultConfig = {
  schema_version: CONFIG_SCHEMA_VERSION,
  text_model_provider: 'agnes-ai-cn',
  text_model_profiles: defaultTextModelProfiles,
  api_key: '',
  base_url: textProviderBaseUrls['agnes-ai-cn'],
  model_name: defaultTextModelProfiles['agnes-ai-cn'].model_name,
  text_model_options: {
    thinking_enabled: false,
    thinking_budget_tokens: 2048,
    thinking_effort: 'high',
  },
  image_model: {
    ...defaultImageModelProfiles['agnes-ai-cn'],
  },
  image_model_profiles: defaultImageModelProfiles,
  file_parser: {
    provider: 'local',
    mineru_token: '',
  },
  skill_settings: {
    skills: {
      'word-optimization': {
        id: 'word-optimization',
        enabled: true,
      },
      'technical-diagram': {
        id: 'technical-diagram',
        enabled: false,
      },
    },
  },
  feature_module_settings: {
    modules: featureModuleIds.reduce((modules, id) => ({
      ...modules,
      [id]: { id, enabled: true },
    }), {}),
  },
  agent_settings: {
    schema_version: 1,
    enabled: false,
    experimental_writes_enabled: false,
  },
  developer_mode: false,
  model_capabilities_cache: {},
  model_list_cache: { text: {}, image: {} },
};

function normalizeModelListCache(sourceCache) {
  const source = sourceCache && typeof sourceCache === 'object' ? sourceCache : {};
  const normalizeGroup = (group, providers) => Object.fromEntries(
    providers.flatMap((provider) => {
      const models = Array.isArray(group?.[provider])
        ? [...new Set(group[provider].map((model) => String(model || '').trim()).filter(Boolean))].slice(0, 500)
        : [];
      return models.length > 0 ? [[provider, models]] : [];
    }),
  );
  return {
    text: normalizeGroup(source.text, textModelProviders),
    image: normalizeGroup(source.image, imageModelProviders),
  };
}

function isTextModelProvider(value) {
  return textModelProviders.includes(value);
}

function normalizeTextProviderId(value) {
  return value === 'agnes-ai' ? 'agnes-ai-cn' : value;
}

function isImageModelProvider(value) {
  return imageModelProviders.includes(value);
}

function normalizeImageProviderId(value) {
  return value === 'agnes-ai' ? 'agnes-ai-cn' : value;
}

function normalizeTextModelProfile(provider, profile) {
  const defaults = defaultTextModelProfiles[provider];
  const source = profile || {};
  const sourceBaseUrl = provider === 'custom' || provider === 'ollama'
    ? source.base_url !== undefined ? source.base_url : defaults.base_url
    : defaults.base_url;
  const senseNovaOutputLimits = {
    'sensenova-6.8-flash-lite': 65536,
    'deepseek-v4-flash': 131072,
    'deepseek-flash': 393216,
    'glm-5.2': 131072,
    'kimi-k3': 131072,
  };
  const modelName = source.model_name || defaults.model_name;
  const configuredOutputLimit = Number.isFinite(Number(source.output_token_limit)) ? Math.max(0, Math.floor(Number(source.output_token_limit))) : 0;
  return {
    api_key: source.api_key !== undefined ? source.api_key : defaults.api_key,
    base_url: provider === 'xiaomi' && sourceBaseUrl === oldXiaomiBaseUrl ? defaults.base_url : sourceBaseUrl,
    model_name: (provider.startsWith('agnes-ai-') || provider === 'sensenova' || provider === 'deepseek' || provider === 'longcat') && !source.model_name
      ? defaults.model_name
      : source.model_name !== undefined ? source.model_name : defaults.model_name,
    multimodal_enabled: source.multimodal_enabled === true,
    reasoning_effort: String(source.reasoning_effort || '').trim().slice(0, 40),
    context_length_limit: Number.isFinite(Number(source.context_length_limit)) ? Math.max(0, Math.floor(Number(source.context_length_limit))) : 0,
    output_token_limit: provider === 'sensenova' && senseNovaOutputLimits[modelName]
      ? Math.min(configuredOutputLimit, senseNovaOutputLimits[modelName])
      : configuredOutputLimit,
    concurrency_limit: Number.isFinite(Number(source.concurrency_limit)) ? Math.max(1, Math.min(100, Math.floor(Number(source.concurrency_limit)))) : 10,
    temperature_enabled: source.temperature_enabled === true,
    temperature: Number.isFinite(Number(source.temperature)) ? Math.max(0, Math.min(2, Number(source.temperature))) : 0.7,
    api_protocol: ['chat','responses'].includes(source.api_protocol)?source.api_protocol:'auto',
    request_mode: source.request_mode === 'stream' ? 'stream' : 'normal',
  };
}

function normalizeTextModelProfiles(sourceProfiles) {
  const profiles = {};
  textModelProviders.forEach((provider) => {
    profiles[provider] = normalizeTextModelProfile(
      provider,
      sourceProfiles && typeof sourceProfiles === 'object'
        ? sourceProfiles[provider] || (provider === 'agnes-ai-cn' ? sourceProfiles['agnes-ai'] : null)
        : null,
    );
  });
  return profiles;
}

function textProfileFromFlatConfig(source, fallback, provider) {
  const sourceBaseUrl = provider === 'custom' || provider === 'ollama'
    ? source.base_url !== undefined ? source.base_url : fallback.base_url
    : fallback.base_url;
  return {
    ...fallback,
    api_key: source.api_key !== undefined ? source.api_key : fallback.api_key,
    base_url: provider === 'xiaomi' && sourceBaseUrl === oldXiaomiBaseUrl ? fallback.base_url : sourceBaseUrl,
    model_name: (provider.startsWith('agnes-ai-') || provider === 'sensenova') && !source.model_name
      ? fallback.model_name
      : source.model_name !== undefined ? source.model_name : fallback.model_name,
  };
}

function normalizeImageModelProfile(provider, profile) {
  const defaults = defaultImageModelProfiles[provider];
  const source = profile || {};
  return {
    provider,
    base_url: provider === 'custom' || provider === 'ollama' || provider === 'comfyui'
      ? source.base_url !== undefined ? source.base_url : defaults.base_url
      : defaults.base_url,
    api_key: source.api_key !== undefined ? source.api_key : defaults.api_key,
    model_name: (provider.startsWith('agnes-ai-') || provider === 'sensenova') && !source.model_name
      ? defaults.model_name
      : source.model_name !== undefined ? source.model_name : defaults.model_name,
    comfyui_workflow: source.comfyui_workflow !== undefined ? String(source.comfyui_workflow) : (defaults.comfyui_workflow || ''),
    size: source.size !== undefined ? source.size : defaults.size,
    ratio: source.ratio !== undefined ? source.ratio : defaults.ratio,
    status: source.status !== undefined ? source.status : defaults.status,
    tested_at: source.tested_at !== undefined ? source.tested_at : defaults.tested_at,
    last_error: source.last_error !== undefined ? source.last_error : defaults.last_error,
  };
}

function normalizeImageModelProfiles(sourceProfiles) {
  const profiles = {};
  imageModelProviders.forEach((provider) => {
    profiles[provider] = normalizeImageModelProfile(
      provider,
      sourceProfiles && typeof sourceProfiles === 'object'
        ? sourceProfiles[provider] || (provider === 'agnes-ai-cn' ? sourceProfiles['agnes-ai'] : null)
        : null,
    );
  });
  return profiles;
}

function normalizeSkillSettings(sourceSettings) {
  const sourceSkills = sourceSettings && typeof sourceSettings === 'object' && sourceSettings.skills && typeof sourceSettings.skills === 'object'
    ? sourceSettings.skills
    : {};
  const wordOptimization = sourceSkills['word-optimization'] && typeof sourceSkills['word-optimization'] === 'object'
    ? sourceSkills['word-optimization']
    : {};
  const technicalDiagram = sourceSkills['technical-diagram'] && typeof sourceSkills['technical-diagram'] === 'object'
    ? sourceSkills['technical-diagram']
    : {};

  return {
    skills: {
      'word-optimization': {
        id: 'word-optimization',
        enabled: wordOptimization.enabled === undefined ? true : Boolean(wordOptimization.enabled),
      },
      'technical-diagram': {
        id: 'technical-diagram',
        enabled: technicalDiagram.enabled === undefined ? false : Boolean(technicalDiagram.enabled),
      },
    },
  };
}

function normalizeFeatureModuleSettings(sourceSettings) {
  const sourceModules = sourceSettings && typeof sourceSettings === 'object' && sourceSettings.modules && typeof sourceSettings.modules === 'object'
    ? sourceSettings.modules
    : {};

  const modules = {};
  featureModuleIds.forEach((id) => {
    const sourceModule = sourceModules[id] && typeof sourceModules[id] === 'object' ? sourceModules[id] : {};
    modules[id] = {
      id,
      enabled: sourceModule.enabled === undefined ? true : Boolean(sourceModule.enabled),
    };
  });
  return { modules };
}

function normalizeAgentSettings(sourceSettings) {
  const source = sourceSettings && typeof sourceSettings === 'object' && !Array.isArray(sourceSettings)
    ? sourceSettings
    : {};
  const enabled = source.enabled === true;
  return {
    schema_version: 1,
    enabled,
    experimental_writes_enabled: enabled && source.experimental_writes_enabled === true,
  };
}

function normalizeConfig(config) {
  const source = config || {};
  const fileParser = source.file_parser ? source.file_parser : {};
  const hasTextProvider = Object.prototype.hasOwnProperty.call(source, 'text_model_provider');
  const normalizedSourceTextProvider = normalizeTextProviderId(source.text_model_provider);
  const sourceTextProvider = isTextModelProvider(normalizedSourceTextProvider)
    ? normalizedSourceTextProvider
    : '';
  const textModelProvider = sourceTextProvider || (hasTextProvider || config ? 'custom' : defaultConfig.text_model_provider);
  const textModelProfiles = normalizeTextModelProfiles(source.text_model_profiles);
  textModelProfiles[textModelProvider] = textProfileFromFlatConfig(source, textModelProfiles[textModelProvider], textModelProvider);
  const activeTextProfile = textModelProfiles[textModelProvider];
  const sourceImageModel = source.image_model && typeof source.image_model === 'object' ? source.image_model : {};
  const sourceCapabilityCache = source.model_capabilities_cache && typeof source.model_capabilities_cache === 'object'
    ? source.model_capabilities_cache
    : {};
  const sourceTextModelOptions = source.text_model_options && typeof source.text_model_options === 'object'
    ? source.text_model_options
    : {};
  const normalizedSourceImageProvider = normalizeImageProviderId(sourceImageModel.provider);
  const imageModelProvider = isImageModelProvider(normalizedSourceImageProvider) ? normalizedSourceImageProvider : defaultConfig.image_model.provider;
  const imageModelProfiles = normalizeImageModelProfiles(source.image_model_profiles);
  imageModelProfiles[imageModelProvider] = normalizeImageModelProfile(imageModelProvider, sourceImageModel);
  const activeImageProfile = imageModelProfiles[imageModelProvider];

  return {
    ...defaultConfig,
    text_model_provider: textModelProvider,
    text_model_profiles: textModelProfiles,
    api_key: activeTextProfile.api_key,
    base_url: activeTextProfile.base_url,
    model_name: activeTextProfile.model_name,
    text_model_options: {
      thinking_enabled: Boolean(sourceTextModelOptions.thinking_enabled),
      thinking_budget_tokens: Number.isFinite(Number(sourceTextModelOptions.thinking_budget_tokens))
        && Number(sourceTextModelOptions.thinking_budget_tokens) >= 256
        ? Math.min(65536, Math.floor(Number(sourceTextModelOptions.thinking_budget_tokens)))
        : defaultConfig.text_model_options.thinking_budget_tokens,
      thinking_effort: sourceTextModelOptions.thinking_effort === 'max' ? 'max' : 'high',
    },
    image_model: activeImageProfile,
    image_model_profiles: imageModelProfiles,
    file_parser: {
      provider: fileParser.provider || defaultConfig.file_parser.provider,
      mineru_token: fileParser.mineru_token || defaultConfig.file_parser.mineru_token,
    },
    skill_settings: normalizeSkillSettings(source.skill_settings),
    feature_module_settings: normalizeFeatureModuleSettings(source.feature_module_settings),
    agent_settings: normalizeAgentSettings(source.agent_settings),
    developer_mode: source.developer_mode === undefined ? defaultConfig.developer_mode : Boolean(source.developer_mode),
    model_capabilities_cache: Object.fromEntries(Object.entries(sourceCapabilityCache).slice(-50)),
    model_list_cache: normalizeModelListCache(source.model_list_cache),
  };
}

function createConfigStore(app, options = {}) {
  const configFile = getConfigFilePath(app);
  const storage = options.safeStorage === undefined ? require('electron').safeStorage : options.safeStorage;
  let cachedRaw = null;
  let cachedConfig = null;

  function canEncryptSecrets() {
    try {
      return Boolean(storage?.isEncryptionAvailable?.())
        && (process.platform !== 'linux' || storage.getSelectedStorageBackend?.() !== 'basic_text');
    } catch {
      return false;
    }
  }

  function decryptSecretFields(config, { requirePrefix = false } = {}) {
    let needsMigration = false;
    visitSecretFields(config, (parent, key) => {
      let value = parent[key];
      if (!value) return;
      if (requirePrefix && !value.startsWith(ENCRYPTED_PREFIX)) throw new Error('加密配置格式无效；原文件未修改');
      let depth = 0;
      while (value.startsWith(ENCRYPTED_PREFIX)) {
        if (!canEncryptSecrets()) throw new Error('系统密钥服务不可用，无法解密现有配置；原文件未修改');
        if (depth >= 4) throw new Error('配置中的凭据加密层数异常；原文件未修改');
        const encoded = value.slice(ENCRYPTED_PREFIX.length);
        const ciphertext = Buffer.from(encoded, 'base64');
        if (!encoded || !ciphertext.length || ciphertext.toString('base64') !== encoded) {
          throw new Error('加密配置格式无效；原文件未修改');
        }
        value = storage.decryptString(ciphertext);
        depth += 1;
      }
      if (depth > 1 || (depth && !requirePrefix)) needsMigration = true;
      parent[key] = value;
    });
    return needsMigration;
  }

  function readConfigFile(raw = fs.readFileSync(configFile, 'utf-8')) {
    const stored = JSON.parse(raw);
    const config = cloneConfig(stored);
    delete config.secrets_encrypted;
    const needsSecretMigration = decryptSecretFields(config, { requirePrefix: Boolean(stored.secrets_encrypted) });
    return { stored, config, needsSecretMigration };
  }

  function persist(config) {
    const directory = path.dirname(configFile);
    fs.mkdirSync(directory, { recursive: true });
    const temporaryFile = `${configFile}.${process.pid}.${Date.now()}.tmp`;
    const diskConfig = cloneConfig(config);
    diskConfig.schema_version = CONFIG_SCHEMA_VERSION;
    const encrypted = canEncryptSecrets();
    diskConfig.secrets_encrypted = encrypted;
    if (encrypted) {
      visitSecretFields(diskConfig, (parent, key) => {
        if (parent[key]) parent[key] = `${ENCRYPTED_PREFIX}${storage.encryptString(parent[key]).toString('base64')}`;
      });
    }
    const content = `${JSON.stringify(diskConfig, null, 2)}\n`;
    try {
      fs.writeFileSync(temporaryFile, content, { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(temporaryFile, configFile);
    } catch (error) {
      // Windows may not replace an existing file with renameSync. Keep the
      // fallback narrowly scoped to this exact configuration file.
      if (error?.code === 'EEXIST' || error?.code === 'EPERM' || error?.code === 'ENOTEMPTY') {
        fs.copyFileSync(temporaryFile, configFile);
        fs.rmSync(temporaryFile, { force: true });
      } else {
        if (fs.existsSync(temporaryFile)) fs.rmSync(temporaryFile, { force: true });
        throw error;
      }
    }
    cachedRaw = content;
    cachedConfig = cloneConfig(config);
  }

  return {
    getConfigFilePath() {
      return configFile;
    },

    load() {
      if (!fs.existsSync(configFile)) {
        const config = normalizeConfig();
        persist(config);
        return config;
      }

      try {
        const raw = fs.readFileSync(configFile, 'utf-8');
        if (cachedRaw === raw && cachedConfig) return cloneConfig(cachedConfig);
        const { stored, config: hydrated, needsSecretMigration } = readConfigFile(raw);
        const config = normalizeConfig(hydrated);
        let plaintextSecrets = false;
        visitSecretFields(hydrated, (parent, key) => { if (parent[key]) plaintextSecrets = true; });
        if (needsSecretMigration || JSON.stringify(hydrated) !== JSON.stringify(config)
          || stored.schema_version !== CONFIG_SCHEMA_VERSION
          || (canEncryptSecrets() && !stored.secrets_encrypted && plaintextSecrets)) {
          persist(config);
        } else {
          cachedRaw = raw;
          cachedConfig = cloneConfig(config);
        }
        return config;
      } catch (error) {
        throw new Error(`配置文件读取失败：${error.message}`);
      }
    },

    save(config) {
      try {
        const incoming = cloneConfig(config || {});
        decryptSecretFields(incoming);
        const currentConfig = fs.existsSync(configFile)
          ? normalizeConfig(readConfigFile().config)
          : normalizeConfig();
        const nextConfig = normalizeConfig({
          ...currentConfig,
          ...incoming,
          text_model_profiles: {
            ...currentConfig.text_model_profiles,
            ...(incoming.text_model_profiles || {}),
          },
          image_model_profiles: {
            ...currentConfig.image_model_profiles,
            ...(incoming.image_model_profiles || {}),
          },
        });
        persist(nextConfig);
        return { success: true, message: '配置已保存', config_path: configFile };
      } catch (error) {
        throw new Error(`配置文件保存失败：${error.message}`);
      }
    },
  };
}

module.exports = {
  createConfigStore,
};
