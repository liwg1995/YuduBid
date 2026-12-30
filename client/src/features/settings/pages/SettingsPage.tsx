import TextModelRoutingSettings from '../components/TextModelRoutingSettings';
import ModelPresetSettings, { modelPresetName } from '../components/ModelPresetSettings';
import TextModelAdvancedSettings from '../components/TextModelAdvancedSettings';
import { compareReleaseVersions } from '../../../shared/utils/releaseVersion.mjs';
import { dismissStartupUpdate, getStoredUpdateSource, setStoredUpdateSource } from '../../../shared/updateSource';
import ModelConnectionStatus from '../../../shared/ui/ModelConnectionStatus';
import ModelNamePicker from '../components/ModelNamePicker';
import ModelPresetEditor from '../components/ModelPresetEditor';
import SettingsDisclosure from '../components/SettingsDisclosure';
import StorageSpaceDialog from '../components/StorageSpaceDialog';
import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState } from 'react';
import { PRODUCT_NAME, SOFTWARE_NAME } from '../../../shared/productName';
import AppIcon from '../../../shared/ui/AppIcon';
import { ModernThemeOptions } from '../../../shared/ui/ModernThemeControls';
import brandProducerLogo from '../../../assets/brand-producer-logo.svg';
import { configurableFeatureModules } from '../../../app/menuConfig';
import { FloatingToolbar, InputWithAction, MarkdownRenderer, useToast } from '../../../shared/ui';
import type { FloatingToolbarGroup } from '../../../shared/ui';
import { usageAmount } from '../../../shared/utils/usageAmount';
import type { AiConfig, ClientConfig, FeatureModuleId, FeatureModuleSettings, FileParserProvider, ImageModelConfig, ImageModelProfiles, ImageModelProvider, ImageModelStatus, LatestReleaseInfo, SkillSettings, TextModelConfig, TextModelProfiles, TextModelProvider, UpdateProgressEvent, UpdateSource, UsageStatsSummary, UsageTrendRange } from '../../../shared/types';
import type { SectionId } from '../../../shared/types/navigation';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import type { ModelConnectionResult, ModelPreset, ModelPresets, SavedModelConnectionResult, TextModelPresetConfig } from '../../../shared/types/config';
import type { ModelPresetDraft, SettingsPageState } from '../types';
import { getStoredModernThemePreference, getStoredUiThemePreference, setStoredUiThemePreference, UI_THEME_CHANGE_EVENT, type UiThemePreference } from '../../../shared/uiTheme';
import { getStoredUiAppearance, setStoredUiAppearance, UI_APPEARANCE_CHANGE_EVENT, type UiAppearance } from '../../../shared/uiAppearance';
import { getStoredReduceMotion, setStoredReduceMotion, REDUCE_MOTION_CHANGE_EVENT } from '../../../shared/motionPreference';
import PluginManagementPanel from '../plugin-management/PluginManagementPanel';
import SettingsLayout from '../components/SettingsLayout';
import '../settingsAppearance.css';
import '../settingsDesignSystem.css';
import '../modernThemePreview.css';

type SettingsTab = 'appearance' | 'general' | 'features' | 'text-model' | 'image-model' | 'file-parser' | 'skills' | 'plugins' | 'usage' | 'about';
type ModelPresetCollection = 'textPresets' | 'imagePresets';
type ModelEditor = {
  [Kind in ModelPresetCollection]: { kind: Kind; previous: SettingsPageState[Kind]; returnFocus: HTMLElement | null };
}[ModelPresetCollection];
type ModelPresetChanges = Partial<Pick<SettingsPageState, ModelPresetCollection>>;

type ReleaseDownloadStatus = 'idle' | 'downloading' | 'downloaded' | 'installing' | 'error';
type ReleaseHistoryItem = Pick<LatestReleaseInfo, 'version' | 'name' | 'body' | 'published_at'>;
type LocalModelHelpKind = 'ollama-text' | 'ollama-image' | 'comfyui';

interface ReleaseDownloadState {
  status: ReleaseDownloadStatus;
  source?: Exclude<UpdateSource, 'auto'>;
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
  fileName: string;
  filePath: string;
  version: string;
  message: string;
}

const SETTINGS_ACTIVE_TAB_KEY = 'yibiao-settings-active-tab';
const DEFAULT_SETTINGS_TAB: SettingsTab = 'text-model';
const officialReleasePage = 'https://github.com/liwg1995/YuduBid/releases/latest';
const githubReleaseDownloadPattern = /^https:\/\/github\.com\/liwg1995\/YuduBid\/releases\/download\/[^/]+\/[^/?#]+$/i;
const gitcodeReleaseDownloadPattern = /^https:\/\/gitcode\.com\/oleime\/YuduBid\/releases\/download\/[^/]+\/[^/?#]+$/i;

const localModelHelp: Record<LocalModelHelpKind, { title: string; description: string; sections: Array<{ title: string; content: string }> }> = {
  'ollama-text': {
    title: 'Ollama 文本模型使用说明',
    description: '通过本机 Ollama 的 OpenAI 兼容接口运行文本生成任务。',
    sections: [
      { title: '使用前准备', content: '先安装并启动 Ollama，再使用 ollama pull <模型名> 下载文本模型。默认地址为 http://127.0.0.1:11434/v1，不需要 API Key。' },
      { title: '模型名称', content: '填写本机已经安装的模型名称和标签，例如 qwen3:8b。模型不存在时，测试会失败，不会自动下载大模型。' },
      { title: '能力与性能', content: '生成速度、上下文长度、JSON 输出和图片理解能力取决于所选模型及本机内存/显存。长文档任务建议使用上下文较大的模型。' },
      { title: '常见问题', content: '连接失败时确认 Ollama 正在运行；若改为局域网地址，需要自行配置 Ollama 监听地址和网络访问权限。' },
    ],
  },
  'ollama-image': {
    title: 'Ollama 实验生图使用说明',
    description: '调用本机 Ollama CLI 的实验图片生成能力。',
    sections: [
      { title: '平台限制', content: '当前按 Ollama 官方实验能力仅支持 macOS。Windows 和 Linux 暂不启用此调用路径。' },
      { title: '使用前准备', content: '安装并启动 Ollama，提前下载支持图片生成的模型，例如 x/z-image-turbo 或 x/flux2-klein；API Key 留空。' },
      { title: '调用方式', content: '应用会在本机临时目录运行 ollama run，并读取模型生成的 PNG、JPG 或 WebP 文件。生成结束后会清理临时目录。' },
      { title: '注意事项', content: '该能力仍属实验特性，模型输出格式可能随 Ollama 版本变化；正式批量生成前请先点击“测试”。' },
    ],
  },
  comfyui: {
    title: 'ComfyUI 工作流使用说明',
    description: '连接本机或局域网 ComfyUI，并复用 API 格式的文生图工作流。',
    sections: [
      { title: '服务地址', content: '默认地址为 http://127.0.0.1:8188，不需要 API Key。局域网使用时请填写可访问的 ComfyUI 地址，并自行确认防火墙和访问权限。' },
      { title: '推荐方式', content: '在 ComfyUI 中调通文生图流程，然后使用 “Save (API Format)” 导出 JSON，将完整内容粘贴到“工作流 JSON”。不要使用普通界面工作流 JSON。' },
      { title: '提示词注入', content: '应用会定位 KSampler 正向输入连接的 CLIPTextEncode 节点并替换提示词，其余 checkpoint、LoRA、采样器和自定义节点配置保持不变。' },
      { title: '备用方式', content: '工作流 JSON 留空时，可填写 checkpoints 目录中的模型文件名，应用会构建一个标准 1024×1024 工作流。复杂模型建议使用自定义工作流。' },
      { title: '排查方法', content: '先确保同一工作流能在 ComfyUI 中独立运行，并包含 SaveImage 等图片输出节点；随后回到设置点击“测试”。' },
    ],
  },
};

function validateComfyUiWorkflowJson(value: string) {
  const raw = value.trim();
  if (!raw) return { status: 'empty' as const, label: '未填写，将使用标准工作流' };
  try {
    const parsed = JSON.parse(raw);
    const workflow = parsed?.prompt && typeof parsed.prompt === 'object' ? parsed.prompt : parsed;
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || !Object.keys(workflow).length) {
      return { status: 'error' as const, label: 'JSON 中没有有效的工作流节点' };
    }
    return { status: 'valid' as const, label: `JSON 有效，识别到 ${Object.keys(workflow).length} 个节点` };
  } catch {
    return { status: 'error' as const, label: 'JSON 格式错误，请检查括号、引号和逗号' };
  }
}

const settingsTabs: Array<{ id: SettingsTab; label: string }> = [
  { id: 'general', label: '通用' },
  { id: 'appearance', label: '界面与外观' },
  { id: 'text-model', label: '文本模型' },
  { id: 'image-model', label: '生图模型' },
  { id: 'file-parser', label: '文件解析' },
  { id: 'features', label: '功能管理' },
  { id: 'skills', label: '技能管理' },
  { id: 'usage', label: '用量统计' },
  { id: 'about', label: '关于' },
];

const settingsTabDescriptions: Record<SettingsTab, string> = {
  general: '管理应用通用行为与开发选项。',
  appearance: '选择习惯的工作方式。守矩与启象共享相同的功能与数据。',
  'text-model': '配置文本生成服务与模型参数。',
  'image-model': '配置图片生成服务与工作流。',
  'file-parser': '选择本地或在线文件解析方式。',
  features: '管理工作区功能入口。',
  skills: '管理可供工作流使用的技能。',
  plugins: '管理已连接的插件能力。',
  usage: '查看本机记录的用量信息。',
  about: '查看软件信息与版本更新。',
};

const textModelProviders: Array<{ value: TextModelProvider; label: string }> = [
  { value: 'agnes-ai-cn', label: 'agnes-ai【中国大陆】' },
  { value: 'agnes-ai-global', label: 'agnes-ai【国际站】' },
  { value: 'sensenova', label: '商汤日日新 SenseNova' },
  { value: 'ollama', label: 'Ollama（本地）' },
  { value: 'volcengine', label: '火山方舟' },
  { value: 'xiaomi', label: '小米 token plan' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'longcat', label: '龙猫' },
  { value: '100milionseek', label: '100milionseek' },
  { value: 'custom', label: '自定义' },
];

const oldXiaomiBaseUrl = 'https://api.xiaomimimo.com/v1';
const agnesAiCnRegisterUrl = 'https://platform.agnes-ai.cn';
const agnesAiGlobalRegisterUrl = 'https://platform.agnes-ai.com';
const agnesAiCnBaseUrl = 'https://api.agnes-ai.cn/v1';
const agnesAiGlobalBaseUrl = 'https://apihub.agnes-ai.com/v1';
const hundredMilionSeekInfoUrl = 'https://100milionseek.top/?ref=ymrm5ehy';
const senseNovaDocsUrl = 'https://platform.sensenova.cn/docs';
const agnesAiNotice = `🔔 Agnes AI 国内站与国际站使用公告

⚠️【重要说明】

原国际站注册用户无需前往国内站重新注册，也无需更换原有 API Key。

中国大陆用户如需继续使用原国际站账户及原有 API Key，只需将原接口 Endpoint 修改为以下地址：

https://api.agnes-ai.cn/v1

修改完成后，即可继续使用国际站原有的 API Key。

【国际站】

官网：https://agnes-ai.com
API 平台：https://platform.agnes-ai.com
国际 Base URL：
https://apihub.agnes-ai.com/v1

【国内站】

官网：https://agnes-ai.cn
API 平台：https://platform.agnes-ai.cn
Base URL：https://api.agnes-ai.cn/v1

【账户说明】

1. 原国际站注册用户无需在国内站重新注册，可通过修改 Endpoint，继续使用原有 API Key。
2. 国际站与国内站的账号、API Key 及账户数据不互通。
3. 如需使用国内站的新账户体系，可自行前往国内站注册。
4. 国内站新注册的 API Key 请使用国内站 Base URL，不能与国际站 Endpoint 混用。

【注意事项】

1. 修改 Endpoint 后，请重启应用或服务并重新发起请求。
2. 国内站与国际站的接口文档可能存在差异，请以对应站点的最新文档为准。
3. 如遇连接超时、401、403 或 Load failed 等问题，请首先检查 API Key 与 Endpoint 是否正确对应。`;

const textProviderDefaults: TextModelProfiles = {
  'agnes-ai-cn': { api_key: '', base_url: agnesAiCnBaseUrl, model_name: 'agnes-2.5-flash' },
  'agnes-ai-global': { api_key: '', base_url: agnesAiGlobalBaseUrl, model_name: 'agnes-2.5-flash' },
  sensenova: { api_key: '', base_url: 'https://token.sensenova.cn/v1', model_name: 'sensenova-6.8-flash-lite' },
  ollama: { api_key: '', base_url: 'http://127.0.0.1:11434/v1', model_name: '' },
  volcengine: { api_key: '', base_url: 'https://ark.cn-beijing.volces.com/api/v3', model_name: '' },
  xiaomi: { api_key: '', base_url: 'https://token-plan-cn.xiaomimimo.com/v1', model_name: '' },
  deepseek: { api_key: '', base_url: 'https://api.deepseek.com', model_name: 'deepseek-v4-flash' },
  longcat: { api_key: '', base_url: 'https://api.longcat.chat/openai/v1', model_name: 'LongCat-2.0' },
  '100milionseek': { api_key: '', base_url: 'https://100milionseek.top/v1', model_name: 'deepseek-v4.1-flash-free', context_length_limit: 198000, output_token_limit: 65536, concurrency_limit: 5, api_protocol: 'chat' },
  custom: { api_key: '', base_url: '', model_name: '' },
};

const agnesPaidTextModelNames = new Set(['agnes-2.5-pro', 'agnes-2.5-pro-beta', 'agnes-2.5-pro-alpha']);
const senseNovaTextModelNames = ['sensenova-6.8-flash-lite', 'deepseek-v4-flash', 'deepseek-flash', 'glm-5.2', 'kimi-k3'];
const senseNovaOutputLimits: Record<string, number> = {
  'sensenova-6.8-flash-lite': 65536,
  'deepseek-v4-flash': 131072,
  'deepseek-flash': 393216,
  'glm-5.2': 131072,
  'kimi-k3': 131072,
};

const textProviderApiKeyUrls: Partial<Record<TextModelProvider, string>> = {
  'agnes-ai-cn': agnesAiCnRegisterUrl,
  'agnes-ai-global': agnesAiGlobalRegisterUrl,
  sensenova: senseNovaDocsUrl,
  volcengine: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
  xiaomi: 'https://platform.xiaomimimo.com/console/api-keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  longcat: 'https://longcat.chat/platform/api_keys',
  '100milionseek': hundredMilionSeekInfoUrl,
};

function createDefaultTextModelProfiles(): TextModelProfiles {
  return textModelProviders.reduce((profiles, provider) => ({
    ...profiles,
    [provider.value]: { ...textProviderDefaults[provider.value] },
  }), {} as TextModelProfiles);
}

function getBuiltInTextModels(provider: TextModelProvider): string[] {
  if (provider === 'sensenova') return [...senseNovaTextModelNames];
  if (provider === '100milionseek') return ['deepseek-v4.1-flash-free'];
  return [];
}

function isAgnesPaidTextModel(provider: TextModelProvider, modelName: string): boolean {
  return (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global')
    && agnesPaidTextModelNames.has(modelName.trim().toLowerCase());
}

function filterRemoteTextModels(provider: TextModelProvider, models: string[]): string[] {
  if (provider !== 'agnes-ai-cn' && provider !== 'agnes-ai-global') return models;
  return models.filter((model) => !model.startsWith('agnes-image-') && !model.startsWith('agnes-video-'));
}

function filterRemoteImageModels(provider: ImageModelProvider, models: string[]): string[] {
  if (provider !== 'agnes-ai-cn' && provider !== 'agnes-ai-global') return models;
  return models.filter((model) => model.startsWith('agnes-image-'));
}

function normalizeTextModelProfile(provider: TextModelProvider, profile?: Partial<TextModelConfig>): TextModelConfig {
  const defaults = textProviderDefaults[provider];
  const baseUrl = provider === 'custom' || provider === 'ollama' ? profile?.base_url ?? defaults.base_url : defaults.base_url;
  return {
    api_key: profile?.api_key ?? defaults.api_key,
    base_url: provider === 'xiaomi' && baseUrl === oldXiaomiBaseUrl ? defaults.base_url : baseUrl,
    model_name: profile?.model_name || defaults.model_name,
    multimodal_enabled: profile?.multimodal_enabled === true,
    reasoning_effort: profile?.reasoning_effort || '',
    context_length_limit: profile?.context_length_limit ?? defaults.context_length_limit ?? 0,
    output_token_limit: profile?.output_token_limit ?? defaults.output_token_limit ?? 0,
    concurrency_limit: profile?.concurrency_limit || defaults.concurrency_limit || 10,
    temperature_enabled: profile?.temperature_enabled === true,
    temperature: profile?.temperature ?? 0.7,
    api_protocol: profile?.api_protocol || defaults.api_protocol || 'auto',
    request_mode: profile?.request_mode === 'stream' ? 'stream' : 'normal',
    status: profile?.status || 'untested',
    tested_at: profile?.tested_at || '',
    last_error: profile?.last_error || '',
  };
}

function isDirectReleaseDownloadUrl(url: string | undefined, source: UpdateSource): boolean {
  const value = String(url || '');
  return (source !== 'gitcode' && githubReleaseDownloadPattern.test(value))
    || (source !== 'github' && gitcodeReleaseDownloadPattern.test(value));
}

function formatUpdateRetryTime(retryAt: number): string {
  const retry = new Date(retryAt);
  const time = retry.toLocaleTimeString('zh-CN', { hour12: false });
  return retry.toDateString() === new Date().toDateString()
    ? time
    : `${retry.getMonth() + 1} 月 ${retry.getDate()} 日 ${time}`;
}

function createInitialReleaseDownloadState(partial: Partial<ReleaseDownloadState> = {}): ReleaseDownloadState {
  return {
    status: 'idle',
    percent: 0,
    transferred: 0,
    total: 0,
    bytesPerSecond: 0,
    fileName: '',
    filePath: '',
    version: '',
    message: '',
    ...partial,
  };
}

function formatBytes(value?: number): string {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
}

function findReleaseAssetSize(release: LatestReleaseInfo | null): number {
  if (!release?.assets?.length) return 0;
  const downloadUrl = String(release.download_url || '');
  const downloadName = String(release.download_name || '');
  const asset = release.assets.find((item) => (
    item.browser_download_url === downloadUrl || item.name === downloadName
  ));
  return Number(asset?.size || 0);
}

function textProfileFromState(textModel: TextModelPresetConfig): TextModelConfig {
  return {
    api_key: textModel.api_key,
    base_url: textModel.provider === 'custom' || textModel.provider === 'ollama' ? textModel.base_url : textProviderDefaults[textModel.provider].base_url,
    model_name: textModel.model_name,
    multimodal_enabled: textModel.multimodal_enabled,
    reasoning_effort: textModel.reasoning_effort,
    context_length_limit: textModel.context_length_limit,
    output_token_limit: textModel.output_token_limit,
    concurrency_limit: textModel.concurrency_limit,
    temperature_enabled: textModel.temperature_enabled,
    temperature: textModel.temperature,
    api_protocol: textModel.api_protocol,
    request_mode: textModel.request_mode,
    status: textModel.status || 'untested',
    tested_at: textModel.tested_at || '',
    last_error: textModel.last_error || '',
  };
}

const imageProviders: Array<{ value: ImageModelProvider; label: string }> = [
  { value: 'agnes-ai-cn', label: 'agnes-ai【中国大陆】' },
  { value: 'agnes-ai-global', label: 'agnes-ai【国际站】' },
  { value: 'sensenova', label: '商汤日日新 SenseNova' },
  { value: 'ollama', label: 'Ollama 本地生图（实验）' },
  { value: 'comfyui', label: 'ComfyUI（本地）' },
  { value: 'volcengine', label: '火山方舟' },
  { value: 'google-ai-studio', label: 'Google AI Studio' },
  { value: 'custom', label: '自定义 OpenAI-like' },
];

const imageProviderDefaults: ImageModelProfiles = {
  'agnes-ai-cn': {
    provider: 'agnes-ai-cn',
    base_url: agnesAiCnBaseUrl,
    api_key: '',
    model_name: 'agnes-image-2.5-flash',
    size: '2K',
    ratio: '1:1',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  'agnes-ai-global': {
    provider: 'agnes-ai-global',
    base_url: agnesAiGlobalBaseUrl,
    api_key: '',
    model_name: 'agnes-image-2.5-flash',
    size: '2K',
    ratio: '1:1',
    status: 'untested',
    tested_at: '',
    last_error: '',
  },
  sensenova: {
    provider: 'sensenova',
    base_url: 'https://token.sensenova.cn/v1',
    api_key: '',
    model_name: 'sensenova-u1.5-lite',
    size: '2048x2048',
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

const imageProviderApiKeyUrls: Record<ImageModelProvider, string> = {
  'agnes-ai-cn': agnesAiCnRegisterUrl,
  'agnes-ai-global': agnesAiGlobalRegisterUrl,
  sensenova: senseNovaDocsUrl,
  ollama: 'https://ollama.com/blog/image-generation',
  comfyui: 'https://docs.comfy.org/development/core-concepts/api-services',
  volcengine: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
  'google-ai-studio': 'https://aistudio.google.com/api-keys',
  custom: '',
};

const imageProviderLabels: Record<ImageModelProvider, string> = {
  'agnes-ai-cn': 'agnes-ai【中国大陆】',
  'agnes-ai-global': 'agnes-ai【国际站】',
  sensenova: '商汤日日新 SenseNova',
  ollama: 'Ollama 本地生图',
  comfyui: 'ComfyUI 本地生图',
  volcengine: '火山方舟',
  'google-ai-studio': 'Google AI Studio',
  custom: '自定义生图服务',
};

function getImageBaseUrlDescription(provider: ImageModelProvider) {
  if (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global') return 'agnes-ai OpenAI 兼容接口地址';
  if (provider === 'sensenova') return '日日新 TokenPlan OpenAI 兼容接口地址';
  if (provider === 'volcengine') return '火山方舟 OpenAI 兼容接口地址';
  if (provider === 'ollama') return 'Ollama 本地服务地址；生图调用本机 Ollama CLI（目前仅官方支持 macOS）';
  if (provider === 'comfyui') return '本地 ComfyUI 服务地址，默认 http://127.0.0.1:8188';
  if (provider === 'custom') return '填写兼容 OpenAI /images/generations 的接口地址';
  return 'Google Gemini API REST 地址';
}

function getImageApiKeyDescription(provider: ImageModelProvider) {
  if (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global') return '用于调用 agnes-ai 图片生成 API';
  if (provider === 'sensenova') return '用于调用日日新 U1.5 Lite / U1.5 Fast 图片生成 API';
  if (provider === 'volcengine') return '用于调用火山方舟图片生成 API';
  if (provider === 'ollama') return '本地 Ollama 不需要 API Key，可留空';
  if (provider === 'comfyui') return '本地 ComfyUI 不需要 API Key，可留空';
  if (provider === 'custom') return '用于调用自定义 OpenAI-like 生图接口';
  return '用于调用 Google AI Studio Gemini API';
}

function getImageModelDescription(provider: ImageModelProvider) {
  if (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global') return '填写 agnes-ai 已开通的生图模型名称';
  if (provider === 'sensenova') return '选择日日新图片生成模型；U1.5 Lite 支持生成与编辑，当前应用接入文生图';
  if (provider === 'volcengine') return '填写火山方舟控制台中已开通的模型或推理接入点 ID';
  if (provider === 'ollama') return '填写已安装的实验生图模型，例如 x/z-image-turbo 或 x/flux2-klein';
  if (provider === 'comfyui') return '填写 ComfyUI checkpoints 目录中的模型文件名';
  if (provider === 'custom') return '填写自定义接口支持的生图模型名称';
  return '选择或填写支持图片生成的 Gemini 模型';
}

function getImageModelPlaceholder(provider: ImageModelProvider) {
  if (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global') return '请输入已开通的生图模型名称';
  if (provider === 'sensenova') return 'sensenova-u1.5-lite';
  if (provider === 'volcengine') return '请输入已开通的模型或推理接入点 ID';
  if (provider === 'ollama') return '例如 x/z-image-turbo';
  if (provider === 'comfyui') return '例如 dreamshaper_8.safetensors';
  if (provider === 'custom') return '请输入 OpenAI-like 生图模型名称';
  return 'gemini-3.1-flash-image-preview';
}

function createDefaultImageModelProfiles(): ImageModelProfiles {
  return imageProviders.reduce((profiles, provider) => ({
    ...profiles,
    [provider.value]: { ...imageProviderDefaults[provider.value] },
  }), {} as ImageModelProfiles);
}

function normalizeImageModelProfile(provider: ImageModelProvider, profile?: Partial<ImageModelConfig>): ImageModelConfig {
  const defaults = imageProviderDefaults[provider];
  return {
    provider,
    base_url: provider === 'custom' || provider === 'ollama' || provider === 'comfyui' ? profile?.base_url ?? defaults.base_url : defaults.base_url,
    api_key: profile?.api_key ?? defaults.api_key,
    model_name: (provider.startsWith('agnes-ai-') || provider === 'sensenova') && !profile?.model_name ? defaults.model_name : profile?.model_name ?? defaults.model_name,
    comfyui_workflow: profile?.comfyui_workflow ?? defaults.comfyui_workflow ?? '',
    size: profile?.size ?? defaults.size,
    ratio: profile?.ratio ?? defaults.ratio,
    status: profile?.status ?? defaults.status,
    tested_at: profile?.tested_at ?? defaults.tested_at,
    last_error: profile?.last_error ?? defaults.last_error,
  };
}

function imageProfileFromState(imageModel: ImageModelConfig): ImageModelConfig {
  return {
    provider: imageModel.provider,
    base_url: imageModel.provider === 'custom' || imageModel.provider === 'ollama' || imageModel.provider === 'comfyui'
      ? imageModel.base_url || ''
      : imageProviderDefaults[imageModel.provider].base_url,
    api_key: imageModel.api_key,
    model_name: imageModel.model_name,
    comfyui_workflow: imageModel.comfyui_workflow || '',
    size: imageModel.size,
    ratio: imageModel.ratio,
    status: imageModel.status || 'untested',
    tested_at: imageModel.tested_at || '',
    last_error: imageModel.last_error || '',
  };
}

const imageStatusMeta: Record<ImageModelStatus, { description: string }> = {
  untested: {
    description: '点击测试检查此方案的连接，保存模型可保留测试结果。',
  },
  available: {
    description: '此方案已通过测试。应用使用已保存的默认生图方案自动配图。',
  },
  unavailable: {
    description: '此方案测试失败，请检查服务地址、模型名称或 API Key。',
  },
};

function resetModelTest<Model extends ModelConnectionResult>(config: Model): Model {
  return {
    ...config,
    status: 'untested',
    tested_at: '',
    last_error: '',
  };
}

function formatImageTestTime(value?: string) {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleString('zh-CN', { hour12: false });
}

const fileParserProviders: Array<{ value: FileParserProvider; label: string }> = [
  { value: 'local', label: '本地解析' },
  { value: 'mineru-accurate-api', label: 'MinerU-精准解析 API' },
  { value: 'mineru-agent-api', label: 'MinerU-Agent 轻量解析 API' },
];

const parserOptions = [
  {
    title: '本地解析',
    badge: '推荐默认',
    tone: 'primary',
    summary: '覆盖大多数 Word 和带文字层 PDF，速度快、无调用限制。',
    items: [
      ['Token', '无需'],
      ['解析速度', '快'],
      ['支持格式', 'pdf、jpeg、png、docx、doc、wps、ofd'],
      ['大小/页数', '无限制'],
      ['解析质量', '高'],
      ['扫描件', '不支持'],
    ],
  },
  {
    title: 'MinerU 精准解析 API',
    badge: '扫描件兜底',
    tone: 'accent',
    summary: '解析质量高，适合本地解析失败或扫描件质量要求高的文档。',
    items: [
      ['Token', '需要'],
      ['解析速度', '慢'],
      ['支持格式', 'pdf、jpeg、png、docx'],
      ['大小/页数', '≤ 200MB / ≤ 200 页'],
      ['解析质量', '高'],
      ['扫描件', '支持'],
    ],
  },
  {
    title: 'MinerU-Agent 轻量解析 API',
    badge: '轻量备用',
    tone: 'muted',
    summary: '无需 Token 但存在 IP 限频，适合轻量文档的备用解析。',
    items: [
      ['Token', '无需（IP 限频）'],
      ['解析速度', '中等'],
      ['支持格式', 'pdf、jpeg、png、docx'],
      ['大小/页数', '≤ 10MB / ≤ 20 页'],
      ['解析质量', '中'],
      ['扫描件', '质量差'],
    ],
  },
];

function initialPresetDraft<Model>(config: Model, models: string[] = [], presets?: ModelPresets<Model>): ModelPresetDraft<Model> {
  if (presets) return { ...presets, editingId: presets.active_id };
  const id = 'initial';
  return { active_id: id, editingId: id, entries: [{ id, name: '', config, models }] };
}

function editingPreset<Model>(draft: ModelPresetDraft<Model>): ModelPreset<Model> {
  return draft.entries.find((entry) => entry.id === draft.editingId)!;
}

function findDuplicatePreset<Model extends { base_url?: string; api_key: string }>(
  current: ModelPreset<Model>, previous: ModelPresets<Model>,
) {
  const normalizeAddress = (address?: string) => address?.trim().replace(/\/+$/, '');
  const address = normalizeAddress(current.config.base_url);
  if (!address) return;
  const key = current.config.api_key.trim();
  const matches = (entry: ModelPreset<Model>) =>
    normalizeAddress(entry.config.base_url) === address && entry.config.api_key.trim() === key;
  // 历史重复方案仍可单独修改名称、参数等非连接信息。
  if (previous.entries.some((entry) => entry.id === current.id && matches(entry))) return;
  return previous.entries.find((entry) => entry.id !== current.id && matches(entry));
}

function updatePreset<Model>(draft: ModelPresetDraft<Model>, id: string, update: (entry: ModelPreset<Model>) => ModelPreset<Model>): ModelPresetDraft<Model> {
  return { ...draft, entries: draft.entries.map((entry) => entry.id === id ? update(entry) : entry) };
}

function withModelTest<Model extends ModelConnectionResult>(entry: ModelPreset<Model>, result: ModelConnectionResult): ModelPreset<Model> {
  return { ...entry, config: { ...entry.config, status: result.status, tested_at: result.tested_at, last_error: result.last_error } };
}

function withPresetConnectionResult<Model extends ModelConnectionResult>(presets: ModelPresets<Model>, id: string, result: ModelConnectionResult): ModelPresets<Model> {
  return { ...presets, entries: presets.entries.map((entry) => entry.id === id ? withModelTest(entry, result) : entry) };
}

function savedPresets<Model>(draft: ModelPresetDraft<Model>): ModelPresets<Model> {
  return { active_id: draft.active_id, entries: draft.entries.map((entry) => ({ ...entry, name: entry.name.trim() })) };
}

const initialState: SettingsPageState = {
  textPresets: initialPresetDraft({ provider: 'agnes-ai-cn', ...normalizeTextModelProfile('agnes-ai-cn') }),
  textModelOptions: {
    thinking_enabled: false,
    thinking_budget_tokens: 2048,
    thinking_effort: 'high',
  },
  imagePresets: initialPresetDraft(normalizeImageModelProfile('agnes-ai-cn')),
  fileParser: {
    provider: 'local',
    mineru_token: '',
  },
  skillSettings: {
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
  featureModuleSettings: createDefaultFeatureModuleSettings(),
  general: {
    text_model_routing: { enabled: false, backup_ids: [] },
    developer_mode: false,
    agent_settings: { schema_version: 1, enabled: false, experimental_writes_enabled: false },
  },
};

function createDefaultFeatureModuleSettings(): FeatureModuleSettings {
  return {
    modules: configurableFeatureModules.reduce((modules, module) => ({
      ...modules,
      [module.id]: { id: module.id, enabled: true },
    }), {} as Record<FeatureModuleId, { id: FeatureModuleId; enabled: boolean }>),
  };
}

function normalizeSkillSettings(settings?: Partial<SkillSettings>): SkillSettings {
  return {
    skills: {
      'word-optimization': {
        id: 'word-optimization',
        enabled: settings?.skills?.['word-optimization']?.enabled !== false,
      },
      'technical-diagram': {
        id: 'technical-diagram',
        enabled: Boolean(settings?.skills?.['technical-diagram']?.enabled),
      },
    },
  };
}

function normalizeFeatureModuleSettings(settings?: Partial<FeatureModuleSettings>): FeatureModuleSettings {
  return {
    modules: configurableFeatureModules.reduce((modules, module) => ({
      ...modules,
      [module.id]: {
        id: module.id,
        enabled: settings?.modules?.[module.id]?.enabled !== false,
      },
    }), {} as Record<FeatureModuleId, { id: FeatureModuleId; enabled: boolean }>),
  };
}

interface SettingsPageProps {
  onDeveloperModeChange?: (developerMode: boolean) => void;
  onFeatureModuleSettingsChange?: (settings: FeatureModuleSettings) => void;
  updateDialogRequest?: { id: number; release: LatestReleaseInfo } | null;
  onUpdateDialogRequestConsumed?: () => void;
}

const usageRangeLabels: Record<UsageTrendRange, string> = {
  '1h': '近 1 小时', '6h': '近 6 小时', '1d': '近 1 天', '7d': '近 7 天', '14d': '近 14 天',
};

function usageTrendTime(date: string, compact = false) {
  const [day, time] = date.split('T');
  if (!time) return compact ? day.slice(5) || '—' : day;
  const clock = time.length === 2 ? `${time}:00` : time;
  return compact ? clock : `${day} ${clock}`;
}

function UsageTrendChart({ trend, range }: { trend: UsageStatsSummary['trend']; range: UsageTrendRange }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const points = trend.length ? trend : Array.from({ length: 7 }, (_, index) => ({ date: `--${String(index + 1).padStart(2, '0')}`, requests: 0, prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0, total_tokens: 0 }));
  const width = 760;
  const height = 230;
  const padding = { top: 18, right: 24, bottom: 34, left: 42 };
  const title = `${usageRangeLabels[range]} Token 趋势`;
  const maxValue = Math.max(0, ...points.map((item) => Number(item.total_tokens || 0)));
  // 限制横轴标签密度，保留每个数据点的悬浮提示和键盘焦点。
  const labelStep = Math.ceil(points.length / 9);
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const coordinate = (value: number, index: number) => ({
    x: padding.left + (points.length === 1 ? chartWidth / 2 : (index / (points.length - 1)) * chartWidth),
    y: padding.top + chartHeight - (value / (maxValue || 1)) * chartHeight,
  });
  const line = points.map((item, index) => coordinate(Number(item.total_tokens || 0), index)).map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const hoveredItem = hoveredIndex === null ? null : points[hoveredIndex];
  const hoveredPoint = hoveredItem ? coordinate(Number(hoveredItem.total_tokens || 0), hoveredIndex as number) : null;
  const tooltipWidth = 220;
  const tooltipX = hoveredPoint ? Math.min(width - tooltipWidth - 4, Math.max(4, hoveredPoint.x - tooltipWidth / 2)) : 0;
  const tooltipY = hoveredPoint ? (hoveredPoint.y > 72 ? hoveredPoint.y - 58 : hoveredPoint.y + 14) : 0;
  return (
    <div className="usage-trend-card">
      <div className="usage-trend-head"><div><strong>{title}</strong><span>{range === '1h' ? '按 5 分钟聚合' : range === '6h' || range === '1d' ? '按小时聚合' : '按每日聚合'} · UTC</span></div><em>峰值 {maxValue.toLocaleString()}</em></div>
      <svg className="usage-trend-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        {[0, 0.5, 1].map((ratio) => { const y = padding.top + chartHeight * ratio; return <line key={ratio} x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="usage-trend-grid" />; })}
        <path d={line} className="usage-trend-line" />
        {points.map((item, index) => {
          const point = coordinate(Number(item.total_tokens || 0), index);
          const total = Number(item.total_tokens || 0);
          const timestamp = usageTrendTime(item.date);
          return (
            <g
              key={item.date}
              className="usage-trend-point-group"
              tabIndex={0}
              role="img"
              aria-label={`${timestamp} UTC，消耗 ${total.toLocaleString()} Token`}
              onMouseEnter={() => setHoveredIndex(index)}
              onMouseLeave={() => setHoveredIndex(null)}
              onFocus={() => setHoveredIndex(index)}
              onBlur={() => setHoveredIndex(null)}
            >
              <title>{timestamp} UTC · {total.toLocaleString()} Token</title>
              <circle cx={point.x} cy={point.y} r="13" className="usage-trend-hit" />
              <circle cx={point.x} cy={point.y} r={hoveredIndex === index ? 6 : 4} className="usage-trend-point" />
              {index % labelStep === 0 && <text x={point.x} y={height - 10} textAnchor="middle" className="usage-trend-label">{usageTrendTime(item.date, true)}</text>}
            </g>
          );
        })}
        {hoveredItem && hoveredPoint ? (
          <g className="usage-trend-tooltip" aria-hidden="true">
            <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height="48" rx="9" />
            <text x={tooltipX + 12} y={tooltipY + 19}>{usageTrendTime(hoveredItem.date)} UTC</text>
            <text x={tooltipX + 12} y={tooltipY + 37} className="usage-trend-tooltip-value">消耗 {Number(hoveredItem.total_tokens || 0).toLocaleString()} Token</text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}

function getInitialSettingsTab(): SettingsTab {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS_TAB;
  const storedTab = window.localStorage.getItem(SETTINGS_ACTIVE_TAB_KEY) as SettingsTab | null;
  if (storedTab && settingsTabs.some((tab) => tab.id === storedTab)) return storedTab;
  return DEFAULT_SETTINGS_TAB;
}

function SettingsPage({ onDeveloperModeChange, onFeatureModuleSettingsChange, updateDialogRequest, onUpdateDialogRequestConsumed }: SettingsPageProps) {
  const [state, setState] = useState<SettingsPageState>(initialState);
  const textPreset = editingPreset(state.textPresets);
  const imagePreset = editingPreset(state.imagePresets);
  const { config: textModel, models: textModels } = textPreset;
  const { config: imageModel, models: imageModels } = imagePreset;
  const [uiThemePreference, setUiThemePreference] = useState<UiThemePreference>(getStoredUiThemePreference);
  const [uiAppearance, setUiAppearance] = useState<UiAppearance>(getStoredUiAppearance);
  const [reduceMotion, setReduceMotion] = useState(getStoredReduceMotion);

  useEffect(() => {
    const syncThemePreference = (event: Event) => setUiThemePreference((event as CustomEvent<UiThemePreference>).detail);
    window.addEventListener(UI_THEME_CHANGE_EVENT, syncThemePreference);
    const syncAppearance = (event: Event) => setUiAppearance((event as CustomEvent<UiAppearance>).detail);
    window.addEventListener(UI_APPEARANCE_CHANGE_EVENT, syncAppearance);
    const syncReduceMotion = (event: Event) => setReduceMotion((event as CustomEvent<boolean>).detail);
    window.addEventListener(REDUCE_MOTION_CHANGE_EVENT, syncReduceMotion);
    return () => {
      window.removeEventListener(UI_THEME_CHANGE_EVENT, syncThemePreference);
      window.removeEventListener(UI_APPEARANCE_CHANGE_EVENT, syncAppearance);
      window.removeEventListener(REDUCE_MOTION_CHANGE_EVENT, syncReduceMotion);
    };
  }, []);
  const [storageOpen, setStorageOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsTab>(getInitialSettingsTab);
  const [modelEditor, setModelEditor] = useState<ModelEditor | null>(null);
  const currentSettingsRef = useRef({ activeTab, modelEditor, textPreset, imagePreset, mounted: true });
  currentSettingsRef.current = { activeTab, modelEditor, textPreset, imagePreset, mounted: true };
  useEffect(() => {
    currentSettingsRef.current.mounted = true;
    return () => { currentSettingsRef.current.mounted = false; };
  }, []);
  useEffect(() => {
    if (settingsTabs.some((tab) => tab.id === activeTab)) return;
    window.localStorage.setItem(SETTINGS_ACTIVE_TAB_KEY, DEFAULT_SETTINGS_TAB);
    setActiveTab(DEFAULT_SETTINGS_TAB);
  }, [activeTab]);
  const [pendingTab, setPendingTab] = useState<SettingsTab | null>(null);
  const [pendingSection, setPendingSection] = useState<SectionId | null>(null);
  const pendingSectionResolveRef = useRef<((allowed: boolean) => void) | null>(null);
  const [switchingTab, setSwitchingTab] = useState(false);
  const [configLoading, setConfigLoading] = useState(true);
  const [configLoadError, setConfigLoadError] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const savingConfigRef = useRef(false);
  const [configSaveError, setConfigSaveError] = useState('');
  const [showDuplicateError, setShowDuplicateError] = useState(false);
  const [savedConfig, setSavedConfig] = useState<ClientConfig | null>(null);
  const savedConfigRef = useRef(savedConfig);
  savedConfigRef.current = savedConfig;
  const [loadingModelInfo, setLoadingModelInfo] = useState(false);
  const [reasoningEfforts, setReasoningEfforts] = useState<string[]>([]);
  const [loadingTextModels, setLoadingTextModels] = useState(false);
  const [loadingImageModels, setLoadingImageModels] = useState(false);
  const [testingTextModel, setTestingTextModel] = useState<string | null>(null);
  const [testingImageModel, setTestingImageModel] = useState<string | null>(null);
  const [imageTestPreview, setImageTestPreview] = useState<{ id: string; src: string; title: string } | null>(null);
  useEffect(() => window.yibiao?.config.onModelConnectionResult?.((event) => {
    const { kind, id, ...result } = event;
    const current = currentSettingsRef.current;
    if (kind === 'text') {
      const editor = current.modelEditor?.kind === 'textPresets' && current.textPreset.id === id ? current.modelEditor : null;
      const originalConfig = editor?.previous.entries.find((entry) => entry.id === id)?.config;
      setState((prev) => ({
        ...prev,
        textPresets: updatePreset(prev.textPresets, id, (entry) => !editor || entry.config === originalConfig ? withModelTest(entry, result) : entry),
      }));
      setSavedConfig((prev) => {
        if (!prev?.text_model_presets) return prev;
        const presets = withPresetConnectionResult(prev.text_model_presets, id, result);
        const active = presets.entries.find((entry) => entry.id === id && id === presets.active_id);
        return {
          ...prev,
          text_model_presets: presets,
          text_model_profiles: active ? { ...prev.text_model_profiles, [active.config.provider]: textProfileFromState(active.config) } : prev.text_model_profiles,
        };
      });
    } else {
      const editor = current.modelEditor?.kind === 'imagePresets' && current.imagePreset.id === id ? current.modelEditor : null;
      const originalConfig = editor?.previous.entries.find((entry) => entry.id === id)?.config;
      setState((prev) => ({
        ...prev,
        imagePresets: updatePreset(prev.imagePresets, id, (entry) => !editor || entry.config === originalConfig ? withModelTest(entry, result) : entry),
      }));
      setSavedConfig((prev) => {
        if (!prev?.image_model_presets) return prev;
        const presets = withPresetConnectionResult(prev.image_model_presets, id, result);
        const active = presets.entries.find((entry) => entry.id === id && id === presets.active_id);
        return {
          ...prev,
          image_model_presets: presets,
          image_model: active?.config || prev.image_model,
          image_model_profiles: active ? { ...prev.image_model_profiles, [active.config.provider]: active.config } : prev.image_model_profiles,
        };
      });
    }
  }), []);
  const [appVersion, setAppVersion] = useState('');
  const [updateSource, setUpdateSource] = useState<UpdateSource>(getStoredUpdateSource);
  // 切换后即使又切回原渠道，之前尚未返回的检测结果也不能再覆盖当前状态。
  const updateGeneration = useRef(0);
  useEffect(() => () => { updateGeneration.current++; }, []);
  const [checkingLatestRelease, setCheckingLatestRelease] = useState(false);
  const [updateCooldown, setUpdateCooldown] = useState<{ retryAt: number; version?: string } | null>(null);
  useEffect(() => {
    if (!updateCooldown?.retryAt) return;
    const timer = window.setTimeout(() => setUpdateCooldown(null), Math.max(0, updateCooldown.retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [updateCooldown]);
  const [latestRelease, setLatestRelease] = useState<LatestReleaseInfo | null>(null);
  const [releaseDialogOpen, setReleaseDialogOpen] = useState(false);
  const [releaseHistory, setReleaseHistory] = useState<ReleaseHistoryItem[]>([]);
  const [selectedReleaseVersion, setSelectedReleaseVersion] = useState('');
  const [releaseHistoryLoading, setReleaseHistoryLoading] = useState(false);
  const [releaseHistoryError, setReleaseHistoryError] = useState(false);
  const [agnesNoticeOpen, setAgnesNoticeOpen] = useState(false);
  const [localModelHelpKind, setLocalModelHelpKind] = useState<LocalModelHelpKind | null>(null);
  const [releaseDownloadState, setReleaseDownloadState] = useState<ReleaseDownloadState>(() => createInitialReleaseDownloadState());
  const releaseDownloading = releaseDownloadState.status === 'downloading';
  const releaseInstalling = releaseDownloadState.status === 'installing';
  useEffect(() => {
    if (!updateDialogRequest || modelEditor) return;
    onUpdateDialogRequestConsumed?.();
    if (checkingLatestRelease || updateCooldown || releaseDownloading || releaseInstalling || latestRelease) return;
    setActiveTab('about');
    window.localStorage.setItem(SETTINGS_ACTIVE_TAB_KEY, 'about');
    if (updateSource === 'auto' || updateDialogRequest.release.source === updateSource) {
      setLatestRelease(updateDialogRequest.release);
      setReleaseDialogOpen(true);
    } else {
      // 启动提醒可能来自切换前的渠道，重新检测当前选项。
      void checkLatestRelease();
    }
  }, [updateDialogRequest?.id, modelEditor, updateCooldown, updateSource, checkingLatestRelease, releaseDownloading, releaseInstalling, latestRelease]);
  const [usageStats, setUsageStats] = useState<UsageStatsSummary | null>(null);
  const [usageRange, setUsageRange] = useState<UsageTrendRange>('14d');
  const { showToast } = useToast();
  useEffect(() => {
    if (!releaseDialogOpen || uiAppearance !== 'modern' || !latestRelease?.version || !appVersion) return;
    setSelectedReleaseVersion(latestRelease.version);
    setReleaseHistoryError(false);
    if (latestRelease.manifest) {
      setReleaseHistory(latestRelease.history ?? []);
      setReleaseHistoryLoading(false);
      return;
    }
    const bridge = window.yibiao;
    if (!bridge) return;
    let canceled = false;
    const generation = updateGeneration.current;
    const active = () => !canceled && generation === updateGeneration.current;
    setReleaseHistory([]);
    setReleaseHistoryLoading(true);
    bridge.getReleaseHistory(updateSource === 'github' ? 'github' : latestRelease.source ?? 'github')
      .then((items) => { if (active()) setReleaseHistory(items); })
      .catch(() => { if (active()) setReleaseHistoryError(true); })
      .finally(() => { if (active()) setReleaseHistoryLoading(false); });
    return () => { canceled = true; };
  }, [releaseDialogOpen, uiAppearance, latestRelease?.version, latestRelease?.source, latestRelease?.manifest, latestRelease?.history, appVersion, updateSource]);

  useEffect(() => {
    void loadTextConfig();
    void window.yibiao?.getVersion().then(setAppVersion);
  }, []);

  useEffect(() => {
    void window.yibiao?.usageStats?.getSummary(usageRange).then(setUsageStats).catch(() => undefined);
  }, [usageRange]);

  const clearUsageStats = async () => {
    try {
      await window.yibiao?.usageStats?.clear();
      setUsageStats(await window.yibiao?.usageStats?.getSummary(usageRange) || null);
      showToast('本地用量统计已清空', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '清空用量统计失败', 'error');
    }
  };

  useEffect(() => {
    const unsubscribe = window.yibiao?.onUpdateProgress?.((event: UpdateProgressEvent) => {
      setReleaseDownloadState((prev) => {
        if (prev.status !== 'downloading' || (event.version && event.version !== prev.version)) {
          return prev;
        }
        const percent = Math.max(0, Math.min(100, Number(event.percent || 0)));
        return {
          ...prev,
          // 等主进程返回下载结果后再开放安装入口。
          status: 'downloading',
          percent,
          transferred: Number(event.transferred || prev.transferred || 0),
          total: Number(event.total || prev.total || 0),
          bytesPerSecond: Number(event.bytesPerSecond || 0),
          fileName: event.fileName || prev.fileName,
          version: event.version || prev.version,
          message: percent >= 100 ? '安装包校验通过' : '正在下载安装包',
        };
      });
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  const loadTextConfig = async () => {
    setConfigLoading(true);
    setConfigLoadError('');
    try {
      const config = await window.yibiao?.config.load();
      if (!config) throw new Error('无法读取本机配置，请重试');

      const activeTextProfile: TextModelPresetConfig = {
        provider: config.text_model_provider,
        ...normalizeTextModelProfile(config.text_model_provider, config.text_model_profiles[config.text_model_provider]),
      };
      const activeImageProfile = normalizeImageModelProfile(config.image_model.provider, config.image_model);
      const featureModuleSettings = normalizeFeatureModuleSettings(config.feature_module_settings);
      const textPresets = initialPresetDraft(activeTextProfile, config.model_list_cache?.text[activeTextProfile.provider], config.text_model_presets);
      const imagePresets = initialPresetDraft(activeImageProfile, config.model_list_cache?.image[activeImageProfile.provider], config.image_model_presets);

      setState((prev) => ({
        ...prev,
        textPresets,
        textModelOptions: {
          thinking_enabled: Boolean(config.text_model_options?.thinking_enabled),
          thinking_budget_tokens: Number(config.text_model_options?.thinking_budget_tokens || 2048),
          thinking_effort: config.text_model_options?.thinking_effort === 'max' ? 'max' : 'high',
        },
        imagePresets,
        fileParser: {
          provider: config.file_parser.provider,
          mineru_token: config.file_parser.mineru_token || '',
        },
        skillSettings: normalizeSkillSettings(config.skill_settings),
        featureModuleSettings,
        general: {
          text_model_routing: config.text_model_routing || { enabled: false, backup_ids: [] },
          developer_mode: Boolean(config.developer_mode),
          agent_settings: {
            schema_version: 1,
            enabled: config.agent_settings?.enabled === true,
            experimental_writes_enabled: false,
          },
        },
      }));
      setSavedConfig(config);
      onDeveloperModeChange?.(Boolean(config.developer_mode));
      onFeatureModuleSettingsChange?.(featureModuleSettings);
      return true;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '加载客户端配置失败';
      setConfigLoadError(errorMessage);
      showToast(errorMessage, 'error');
      return false;
    } finally {
      setConfigLoading(false);
    }
  };

  const getTextConnection = (model: TextModelPresetConfig, profiles = createDefaultTextModelProfiles()): AiConfig => {
    const profile = textProfileFromState(model);
    return {
      ...profile,
      text_model_provider: model.provider,
      text_model_profiles: { ...profiles, [model.provider]: profile },
      text_model_options: state.textModelOptions,
    };
  };

  const createClientConfig = (draft = state): ClientConfig => {
    const textPresets = savedPresets(draft.textPresets);
    const imagePresets = savedPresets(draft.imagePresets);
    const textProfiles = createDefaultTextModelProfiles();
    const imageProfiles = createDefaultImageModelProfiles();
    for (const entry of textPresets.entries) textProfiles[entry.config.provider] = textProfileFromState(entry.config);
    for (const entry of imagePresets.entries) imageProfiles[entry.config.provider] = imageProfileFromState(entry.config);
    const activeText = textPresets.entries.find((entry) => entry.id === textPresets.active_id)!;
    const activeImage = imagePresets.entries.find((entry) => entry.id === imagePresets.active_id)!;
    const imageProfile = imageProfileFromState(activeImage.config);

    return {
      ...getTextConnection(activeText.config, textProfiles),
      ...(savedConfig?.text_model_presets && { text_model_presets: textPresets }),
      ...(savedConfig?.image_model_presets && { image_model_presets: imagePresets }),
      image_model: imageProfile,
      image_model_profiles: { ...imageProfiles, [imageProfile.provider]: imageProfile },
      file_parser: {
        provider: draft.fileParser.provider,
        mineru_token: draft.fileParser.mineru_token || '',
      },
      skill_settings: normalizeSkillSettings(draft.skillSettings),
      feature_module_settings: normalizeFeatureModuleSettings(draft.featureModuleSettings),
      text_model_routing: draft.general.text_model_routing,
      developer_mode: draft.general.developer_mode,
      agent_settings: { ...draft.general.agent_settings, schema_version: 1, experimental_writes_enabled: false },
    };
  };

  const clearReleaseSelection = () => {
    setReleaseDialogOpen(false);
    setLatestRelease(null);
    setReleaseHistory([]);
    setSelectedReleaseVersion('');
    setReleaseHistoryLoading(false);
    setReleaseHistoryError(false);
    setReleaseDownloadState(createInitialReleaseDownloadState());
  };

  const changeUpdateSource = (source: UpdateSource) => {
    if (source === updateSource || releaseDownloading || releaseInstalling) return;
    const recheck = checkingLatestRelease || updateCooldown || latestRelease;
    updateGeneration.current++;
    setStoredUpdateSource(source);
    setUpdateSource(source);
    setUpdateCooldown(null);
    clearReleaseSelection();
    if (recheck) void checkLatestRelease(source);
  };

  const showUpdateCooldown = (retryAt: number, version?: string) => {
    setUpdateCooldown({ retryAt, version });
    clearReleaseSelection();
  };

  const checkLatestRelease = async (source = updateSource) => {
    if (releaseDownloading || releaseInstalling) return;
    if (source === updateSource) {
      if (checkingLatestRelease || updateCooldown) return;
      dismissStartupUpdate();
    }

    const generation = updateGeneration.current;
    try {
      setCheckingLatestRelease(true);
      const release = await window.yibiao?.getLatestVersion(source);
      if (generation !== updateGeneration.current) return;
      if (release?.retryAt && release.syncPending) {
        showUpdateCooldown(release.retryAt, release.version);
        return;
      }
      if (!release?.version) {
        showToast('未获取到最新版本号', 'error');
        return;
      }

      setLatestRelease(release);
      setReleaseDownloadState((prev) => {
        const sameDownloadedPackage = prev.status === 'downloaded'
          && !release.syncPending
          && prev.version === release.version
          && prev.fileName === release.download_name
          && Boolean(prev.filePath);
        return createInitialReleaseDownloadState({
          status: sameDownloadedPackage ? 'downloaded' : 'idle',
          source: sameDownloadedPackage ? prev.source : undefined,
          percent: sameDownloadedPackage ? 100 : 0,
          fileName: release.download_name || prev.fileName || '',
          filePath: sameDownloadedPackage ? prev.filePath : '',
          version: release.version,
          total: findReleaseAssetSize(release),
          transferred: sameDownloadedPackage ? prev.transferred : 0,
          message: sameDownloadedPackage ? prev.message || '安装包已下载完成' : '',
        });
      });
      if (release.syncPending) {
        showToast(release.syncMessage || '更新渠道尚未同步完成，请稍后刷新。', 'info');
        return;
      }
      if (compareReleaseVersions(release.version, appVersion) > 0) {
        if (!isDirectReleaseDownloadUrl(release.download_url, source)) {
          showToast(`发现新版本 ${release.version}，安装包仍在构建或上传，请稍后重新检测`, 'info');
          return;
        }
        showToast(`发现新版本 ${release.version}`, 'info', { title: '新版本可用' });
        return;
      }

      showToast('当前已是最新版本', 'success');
    } catch (error) {
      if (generation === updateGeneration.current) showToast(error instanceof Error ? error.message : '检测版本失败', 'error');
    } finally {
      if (generation === updateGeneration.current) setCheckingLatestRelease(false);
    }
  };

  const openReleaseLink = async (url: string) => {
    try {
      const result = await window.yibiao?.openExternal(url);
      if (!result?.success) showToast(result?.message || '打开下载页面失败', 'error');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开下载页面失败', 'error');
    }
  };

  const downloadLatestRelease = async () => {
    if (checkingLatestRelease || updateCooldown || releaseDownloading || releaseInstalling) return;
    if (!latestRelease?.version || !latestDownloadUrl) {
      showToast('当前系统安装包仍在构建或上传，请稍后重新检测版本。', 'info');
      return;
    }

    const generation = updateGeneration.current;
    const size = findReleaseAssetSize(latestRelease);
    setReleaseDownloadState(createInitialReleaseDownloadState({
      status: 'downloading',
      fileName: latestRelease.download_name || '',
      version: latestRelease.version,
      total: size,
      message: '正在核对版本与安装包信息',
    }));

    try {
      const result = await window.yibiao?.downloadReleaseInstaller(updateSource, latestRelease.version);
      if (generation !== updateGeneration.current) return;
      if (result?.canceled) {
        setReleaseDownloadState(createInitialReleaseDownloadState({
          fileName: latestRelease.download_name || '',
          version: latestRelease.version,
          total: size,
        }));
        return;
      }
      if (!result?.success) {
        if (result?.retryAt) {
          showUpdateCooldown(result.retryAt, result.version);
          return;
        }
        const message = result?.message || '下载安装包失败';
        setReleaseDownloadState((prev) => ({ ...prev, status: 'error', message }));
        showToast(message, 'error');
        return;
      }

      setReleaseDownloadState((prev) => ({
        ...prev,
        status: 'downloaded',
        source: result.source,
        percent: 100,
        version: result.version || latestRelease.version,
        fileName: result.fileName || latestRelease.download_name || prev.fileName,
        filePath: result.path || prev.filePath,
        message: result.message || '安装包已下载完成',
      }));
      showToast(`安装包已通过 ${result.source === 'gitcode' ? 'GitCode' : 'GitHub'} 下载完成，可立即安装`, 'success');
    } catch (error) {
      if (generation !== updateGeneration.current) return;
      const message = error instanceof Error ? error.message : '下载安装包失败';
      setReleaseDownloadState((prev) => ({ ...prev, status: 'error', message }));
      showToast(message, 'error');
    }
  };

  const cancelReleaseDownload = async () => {
    if (releaseDownloadState.status !== 'downloading') {
      return;
    }

    const generation = updateGeneration.current;
    try {
      const result = await window.yibiao?.cancelReleaseInstallerDownload();
      if (generation !== updateGeneration.current) return;
      if (result && !result.success) {
        showToast(result.message || '取消更新下载失败', 'error');
        return;
      }
      // 由原下载请求统一收尾，避免取消结果较晚返回时清空已完成或新发起的下载。
      if (!result?.canceled) return;
      showToast(result?.message || '已取消更新下载', 'info');
    } catch (error) {
      if (generation === updateGeneration.current) showToast(error instanceof Error ? error.message : '取消更新下载失败', 'error');
    }
  };

  const installDownloadedRelease = async () => {
    const generation = updateGeneration.current;
    setReleaseDownloadState((prev) => ({ ...prev, status: 'installing', message: window.yibiao?.platform === 'darwin' ? '正在打开安装镜像' : '正在启动安装程序' }));
    try {
      const result = await window.yibiao?.installDownloadedRelease();
      if (generation !== updateGeneration.current) return;
      if (!result?.success) {
        const message = result?.message || '启动安装程序失败';
        setReleaseDownloadState((prev) => result?.redownload ? createInitialReleaseDownloadState() : { ...prev, status: 'downloaded', message });
        showToast(message, 'error');
        return;
      }
      if (window.yibiao?.platform === 'linux'
        || (window.yibiao?.platform === 'darwin' && releaseDownloadState.fileName.toLowerCase().endsWith('.zip'))) {
        setReleaseDownloadState((prev) => ({ ...prev, status: 'downloaded' }));
      }
      showToast(result.message || '安装程序已启动', 'success');
    } catch (error) {
      if (generation !== updateGeneration.current) return;
      const message = error instanceof Error ? error.message : '启动安装程序失败';
      setReleaseDownloadState((prev) => ({ ...prev, status: 'downloaded', message }));
      showToast(message, 'error');
    }
  };

  const showDownloadedRelease = async () => {
    try {
      const result = await window.yibiao?.showDownloadedRelease();
      if (!result?.success) {
        showToast(result?.message || '打开安装包所在文件夹失败', 'error');
        return;
      }
      showToast(result.message || '已打开安装包所在文件夹', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开安装包所在文件夹失败', 'error');
    }
  };

  const updateImageModelConfig = (partial: Partial<Omit<ImageModelConfig, 'provider'>>, options: { clearModels?: boolean } = {}) => {
    setImageTestPreview(null);
    setState((prev) => ({
      ...prev,
      imagePresets: updatePreset(prev.imagePresets, imagePreset.id, (entry) => ({
        ...entry,
        config: resetModelTest({ ...entry.config, ...partial }),
        models: options.clearModels ? [] : entry.models,
      })),
    }));
  };

  const updateImageModelProvider = (provider: ImageModelProvider) => {
    setImageTestPreview(null);
    setState((prev) => ({
      ...prev,
      imagePresets: updatePreset(prev.imagePresets, imagePreset.id, (entry) => ({
        ...entry, config: normalizeImageModelProfile(provider), models: [],
      })),
    }));
  };

  const saveClientConfig = async (config: ClientConfig, successMessage: string | null = '配置已保存') => {
    if (savingConfigRef.current || configLoading || !savedConfig) return false;
    savingConfigRef.current = true;
    setSavingConfig(true);
    setConfigSaveError('');
    try {
      const result = await window.yibiao?.config.save(config);
      if (!result?.success) setConfigSaveError(result?.message || '配置保存失败');
      if (result?.success && successMessage) showToast(successMessage, 'success');
      if (!result?.success) showToast(result?.message || '配置保存失败', 'error');
      if (result?.success) {
        setSavedConfig(config);
        onDeveloperModeChange?.(Boolean(config.developer_mode));
        onFeatureModuleSettingsChange?.(normalizeFeatureModuleSettings(config.feature_module_settings));
      }
      return Boolean(result?.success);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '配置保存失败';
      setConfigSaveError(errorMessage);
      showToast(errorMessage, 'error');
      return false;
    } finally {
      savingConfigRef.current = false;
      setSavingConfig(false);
    }
  };

  const saveModelCatalog = async (changes: ModelPresetChanges, successMessage: string | null) => {
    const saved = savedConfigRef.current;
    if (!saved) return false;
    const config = createClientConfig({ ...state, ...changes });
    const projection = changes.textPresets ? {
      text_model_presets: config.text_model_presets,
      text_model_provider: config.text_model_provider,
      text_model_profiles: config.text_model_profiles,
      model_name: config.model_name,
      base_url: config.base_url,
      api_key: config.api_key,
    } : {
      image_model_presets: config.image_model_presets,
      image_model_profiles: config.image_model_profiles,
      image_model: config.image_model,
    };
    // 模型表单保存时，保留后台请求写入的最新模型能力缓存。
    const { model_capabilities_cache: _capabilities, ...baseConfig } = saved;
    if (!await saveClientConfig({ ...baseConfig, ...projection }, successMessage)) return false;
    setState((prev) => ({ ...prev, ...changes }));
    return true;
  };

  const changeModelCatalog = async (kind: ModelPresetCollection, id: string, remove = false) => {
    if (remove && state[kind].active_id === id) return false;
    const applyChange = <Model,>(draft: ModelPresetDraft<Model>): ModelPresetDraft<Model> => {
      if (!remove) return { ...draft, active_id: id };
      return {
        ...draft,
        editingId: draft.editingId === id ? draft.active_id : draft.editingId,
        entries: draft.entries.filter((entry) => entry.id !== id),
      };
    };
    const changes = kind === 'textPresets'
      ? { textPresets: applyChange(state.textPresets) }
      : { imagePresets: applyChange(state.imagePresets) };
    const saved = await saveModelCatalog(changes, remove ? '模型方案已删除' : '默认模型已切换');
    if (saved && remove && imageTestPreview?.id === id) setImageTestPreview(null);
    return saved;
  };

  const closeModelEditor = () => {
    if (!modelEditor || savingConfigRef.current) return;
    const { kind, previous } = modelEditor;
    const saved = savedConfigRef.current;
    if (kind === 'textPresets') {
      setState((prev) => ({ ...prev, textPresets: { ...previous, ...saved?.text_model_presets } }));
    } else {
      setState((prev) => ({ ...prev, imagePresets: { ...previous, ...saved?.image_model_presets } }));
    }
    setConfigSaveError('');
    setImageTestPreview(null);
    setModelEditor(null);
  };

  const duplicatePreset = !modelEditor ? undefined : modelEditor.kind === 'textPresets'
    ? findDuplicatePreset(textPreset, modelEditor.previous)
    : findDuplicatePreset(imagePreset, modelEditor.previous);
  const duplicateMessage = duplicatePreset
    ? `已创建方案「${modelPresetName(duplicatePreset)}」，服务地址和 API Key 相同，请勿重复添加。`
    : '';
  const modelEditorError = showDuplicateError && duplicateMessage ? duplicateMessage : configSaveError;

  const saveModelEditor = async () => {
    if (!modelEditor) return false;
    if (duplicateMessage) {
      setConfigSaveError('');
      setShowDuplicateError(true);
      showToast(duplicateMessage, 'error');
      return false;
    }
    const saved = await saveModelCatalog(modelEditor.kind === 'textPresets'
      ? { textPresets: state.textPresets }
      : { imagePresets: state.imagePresets }, '模型方案已保存');
    if (saved) {
      setImageTestPreview(null);
      setModelEditor(null);
    }
    return saved;
  };

  const updateDeveloperMode = (developerMode: boolean) => {
    setState((prev) => ({
      ...prev,
      general: { ...prev.general, developer_mode: developerMode },
    }));
    onDeveloperModeChange?.(developerMode);
  };

  const updateAgentEnabled = (enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      general: { ...prev.general, agent_settings: { schema_version: 1, enabled, experimental_writes_enabled: false } },
    }));
  };

  const openModelEditor = (kind: ModelPresetCollection, presetId?: string) => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfigSaveError('');
    setShowDuplicateError(false);
    setImageTestPreview(null);
    if (kind === 'textPresets') {
      const previous = state.textPresets;
      const provider = previous.entries.find((entry) => entry.id === previous.active_id)?.config.provider || 'custom';
      const id = presetId || crypto.randomUUID();
      setModelEditor({ kind, previous, returnFocus });
      setReasoningEfforts([]);
      setState((prev) => ({
        ...prev,
        textPresets: {
          ...previous,
          editingId: id,
          entries: presetId ? previous.entries : [...previous.entries, {
            id, name: '', config: { provider, ...normalizeTextModelProfile(provider) }, models: [],
          }],
        },
      }));
      return;
    }
    const previous = state.imagePresets;
    const provider = previous.entries.find((entry) => entry.id === previous.active_id)?.config.provider || 'custom';
    const id = presetId || crypto.randomUUID();
    setModelEditor({ kind, previous, returnFocus });
    setState((prev) => ({
      ...prev,
      imagePresets: {
        ...previous,
        editingId: id,
        entries: presetId ? previous.entries : [...previous.entries, {
          id, name: '', config: normalizeImageModelProfile(provider), models: [],
        }],
      },
    }));
  };

  const updateTextModelProvider = (provider: TextModelProvider) => {
    setReasoningEfforts([]);
    setState((prev) => ({
      ...prev,
      textPresets: updatePreset(prev.textPresets, textPreset.id, (entry) => ({
        ...entry, config: { provider, ...normalizeTextModelProfile(provider) }, models: [],
      })),
    }));
  };

  const updateTextModelConfig = (partial: Partial<TextModelConfig>, options: { clearModels?: boolean } = {}) => {
    if (partial.base_url !== undefined || partial.api_key !== undefined || partial.model_name !== undefined) {
      setReasoningEfforts([]);
    }

    setState((prev) => ({
      ...prev,
      textPresets: updatePreset(prev.textPresets, textPreset.id, (entry) => {
        const config = { ...entry.config, ...partial };
        const senseNovaLimit = config.provider === 'sensenova' ? senseNovaOutputLimits[config.model_name] : undefined;
        if (senseNovaLimit && Number(config.output_token_limit || 0) > senseNovaLimit) config.output_token_limit = senseNovaLimit;
        return { ...entry, config: resetModelTest(config), models: options.clearModels ? [] : entry.models };
      }),
    }));
  };

  const openTextProviderApiKeyPage = async () => {
    const url = textProviderApiKeyUrls[textModel.provider];
    if (!url) {
      showToast('自定义服务商没有预置 API Key 获取页面', 'info');
      return;
    }

    try {
      const result = await window.yibiao?.openExternal(url);
      if (result && !result.success) {
        showToast(result.message || '打开 API Key 获取页面失败', 'error');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开 API Key 获取页面失败', 'error');
    }
  };

  const openImageProviderApiKeyPage = async () => {
    const url = imageProviderApiKeyUrls[imageModel.provider];
    if (!url) {
      showToast('自定义生图服务没有预置 API Key 获取页面', 'info');
      return;
    }

    try {
      const result = await window.yibiao?.openExternal(url);
      if (result && !result.success) {
        showToast(result.message || '打开生图服务 API Key 获取页面失败', 'error');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开生图服务 API Key 获取页面失败', 'error');
    }
  };

  const openProviderInfoPage = async (url: string) => {
    try {
      const result = await window.yibiao?.openExternal(url);
      if (result && !result.success) {
        showToast(result.message || '打开服务商页面失败', 'error');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开服务商页面失败', 'error');
    }
  };

  const persistConnectionTest = async (kind: SavedModelConnectionResult['kind'], id: string, config: TextModelPresetConfig | ImageModelConfig, result: Omit<SavedModelConnectionResult, 'kind' | 'id'>) => {
    try {
      const bridge = window.yibiao;
      if (!bridge?.config.recordModelConnectionResult) throw new Error('请重新打开客户端后保存检测结果');
      const saved = await bridge.config.recordModelConnectionResult({ kind, id, config, ...result });
      if (!saved) showToast('方案已有更新，本次检测结果未保存。', 'info');
      return Boolean(saved);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '检测结果保存失败', 'error');
      return false;
    }
  };

  const testTextConfig = async (target: ModelPreset<TextModelPresetConfig>) => {
    const { id, config } = target;
    if (testingTextModel) return;
    setTestingTextModel(id);
    const testedAt = new Date().toISOString();
    let reply = '';
    let errorMessage = '';
    try {
      const bridge = window.yibiao;
      if (!bridge?.config.testTextModel) throw new Error('请重新打开客户端后测试文本模型');
      const content = await bridge.config.testTextModel(getTextConnection(config), {
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0,
        timeout_ms: config.provider === 'sensenova' ? 60000 : 30000,
        ...(config.provider === 'sensenova' && config.model_name !== 'kimi-k3' ? { reasoning_effort: 'none' } : {}),
        timeout_message: '文本模型测试超时，请检查 Base URL、API Key 或模型名称',
        logTitle: '文本模型测试',
      });
      reply = (content || '').trim();
      if (config.api_key) reply = reply.replaceAll(config.api_key, '[凭据已隐藏]');
    } catch (error) {
      const message = error instanceof Error ? error.message : '文本模型测试失败';
      errorMessage = config.api_key ? message.replaceAll(config.api_key, '[凭据已隐藏]') : message;
    }
    try {
      const result = { status: errorMessage ? 'unavailable' as const : 'available' as const, tested_at: testedAt, last_error: errorMessage };
      if (modelEditor) {
        const current = currentSettingsRef.current;
        if (!current.mounted || current.modelEditor !== modelEditor || current.textPreset.config !== config) return;
        setState((prev) => ({ ...prev, textPresets: updatePreset(prev.textPresets, id, (entry) => withModelTest(entry, result)) }));
      } else if (!await persistConnectionTest('text', id, config, result)) {
        return;
      }
      showToast(errorMessage || `${modelPresetName(target)}检测通过${reply ? ' · ' + reply.slice(0, 100) : ''}`, errorMessage ? 'error' : 'success');
    } finally {
      setTestingTextModel(null);
    }
  };

  const testImageConfig = async (target: ModelPreset<ImageModelConfig>) => {
    const { id, config } = target;
    if (testingImageModel) return;
    setTestingImageModel(id);
    const testedAt = new Date().toISOString();
    setImageTestPreview(null);
    let errorMessage = '';
    let previewSrc = '';
    try {
      const result = await window.yibiao?.ai.testImageModel({ image_model: imageProfileFromState(config) });
      if (!result?.success) throw new Error(result?.message || '生图模型测试失败');
      previewSrc = result.image_url || (result.image_data ? `data:${result.mime_type || 'image/png'};base64,${result.image_data}` : '');
    } catch (error) {
      const message = error instanceof Error ? error.message : '生图模型测试失败';
      errorMessage = config.api_key ? message.replaceAll(config.api_key, '[凭据已隐藏]') : message;
    }
    try {
      const result = { status: errorMessage ? 'unavailable' as const : 'available' as const, tested_at: testedAt, last_error: errorMessage };
      if (modelEditor) {
        const current = currentSettingsRef.current;
        if (!current.mounted || current.modelEditor !== modelEditor || current.imagePreset.config !== config) return;
        setState((prev) => ({ ...prev, imagePresets: updatePreset(prev.imagePresets, id, (entry) => withModelTest(entry, result)) }));
      } else if (!await persistConnectionTest('image', id, config, result)) {
        return;
      }
      const current = currentSettingsRef.current;
      if (previewSrc && current.mounted && current.activeTab === 'image-model' && current.modelEditor === modelEditor) {
        setImageTestPreview({ id, src: previewSrc, title: `${modelPresetName(target)}的测试图片` });
      }
      showToast(errorMessage || `${modelPresetName(target)}检测通过`, errorMessage ? 'error' : 'success');
    } finally {
      setTestingImageModel(null);
    }
  };

  const saveFileParserConfig = async () => {
    return saveClientConfig(createClientConfig());
  };

  const updateWordOptimizationSkill = (enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      skillSettings: {
        skills: {
          ...prev.skillSettings.skills,
          'word-optimization': {
            id: 'word-optimization',
            enabled,
          },
        },
      },
    }));
  };

  const updateTechnicalDiagramSkill = (enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      skillSettings: {
        skills: {
          ...prev.skillSettings.skills,
          'technical-diagram': {
            id: 'technical-diagram',
            enabled,
          },
        },
      },
    }));
  };

  const updateFeatureModule = (moduleId: FeatureModuleId, enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      featureModuleSettings: {
        modules: {
          ...prev.featureModuleSettings.modules,
          [moduleId]: {
            id: moduleId,
            enabled,
          },
        },
      },
    }));
  };

  const openConfigFolder = async () => {
    try {
      await window.yibiao?.config.openConfigFolder();
      showToast('已打开配置文件夹', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开配置文件夹失败', 'error');
    }
  };

  const openLogDirectory = async () => {
    try {
      const result = await window.yibiao?.openLogDirectory();
      if (!result?.success) {
        showToast(result?.message || '打开日志目录失败', 'error');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '打开日志目录失败', 'error');
    }
  };

  const fetchTextModels = async () => {
    try {
      setLoadingTextModels(true);
      const result = await window.yibiao?.config.listModels(getTextConnection(textModel));
      if (currentSettingsRef.current.modelEditor !== modelEditor) return;
      const builtInModels = getBuiltInTextModels(textModel.provider);
      const remoteModels = filterRemoteTextModels(textModel.provider, [...new Set(result?.models || [])]);
      const availableSenseNovaModels = remoteModels.filter((model) => !model.startsWith('sensenova-u1.'));
      const models = textModel.provider === 'sensenova'
        ? result?.success ? availableSenseNovaModels : builtInModels
        : remoteModels;
      setState((prev) => ({
        ...prev,
        textPresets: updatePreset(prev.textPresets, textPreset.id, (entry) => {
          if (entry.config !== textModel) return entry;
          const modelName = textModel.model_name && (textModel.provider === 'custom' || models.includes(textModel.model_name))
            ? textModel.model_name : models[0] || textModel.model_name;
          return { ...entry, models, config: modelName === textModel.model_name ? textModel : resetModelTest({ ...textModel, model_name: modelName }) };
        }),
      }));
      if (currentSettingsRef.current.textPreset.config === textModel) setReasoningEfforts([]);
      showToast(result?.message || `获取到 ${result?.models.length || 0} 个文本模型`, result?.success ? 'success' : 'error');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '获取文本模型失败', 'error');
    } finally {
      setLoadingTextModels(false);
    }
  };

  const fillTextModelParameters = async () => {
    const modelName = textModel.model_name.trim();
    if (!modelName) {
      showToast('请先填写文本模型名称', 'info');
      return;
    }
    try {
      setLoadingModelInfo(true);
      const result = await window.yibiao?.config.getModelInfo(modelName);
      if (!result?.success || !result.model) {
        showToast(result?.message || '未获取到模型信息', 'info');
        return;
      }
      if (currentSettingsRef.current.modelEditor !== modelEditor || currentSettingsRef.current.textPreset.config !== textModel) return;
      const model = result.model;
      const partial: Partial<TextModelConfig> = {
        output_token_limit: model.output,
        concurrency_limit: model.concurrencyLimit,
        request_mode: model.requestMode,
      };
      if (model.context > 0) partial.context_length_limit = model.context;
      if (model.imageInputStatus === 'supported' || model.imageInputStatus === 'mixed') partial.multimodal_enabled = true;
      if (model.imageInputStatus === 'unsupported') partial.multimodal_enabled = false;
      if (model.temperatureStatus === 'unsupported') partial.temperature_enabled = false;
      if (textModel.reasoning_effort && model.reasoningEfforts.length && !model.reasoningEfforts.includes(textModel.reasoning_effort)) partial.reasoning_effort = '';
      setReasoningEfforts(model.reasoningEfforts);
      updateTextModelConfig(partial);
      showToast('已获取并填写模型高级参数，请检查后保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '获取模型参数失败', 'error');
    } finally {
      setLoadingModelInfo(false);
    }
  };

  const applyImageModelList = (models: string[]) => {
    if (models.length && !models.includes(imageModel.model_name) && imageModel.provider !== 'custom') setImageTestPreview(null);
    setState((prev) => ({
      ...prev,
      imagePresets: updatePreset(prev.imagePresets, imagePreset.id, (entry) => {
        if (entry.config !== imageModel) return entry;
        const modelName = imageModel.model_name && (imageModel.provider === 'custom' || models.includes(imageModel.model_name))
          ? imageModel.model_name : models[0] || imageModel.model_name;
        return {
          ...entry,
          models,
          config: modelName === imageModel.model_name ? imageModel : resetModelTest({ ...imageModel, model_name: modelName }),
        };
      }),
    }));
  };

  const fetchImageModels = async () => {
    const { provider, api_key, base_url, model_name } = imageModel;
    try {
      setLoadingImageModels(true);
      if (provider === 'agnes-ai-cn' || provider === 'agnes-ai-global' || provider === 'sensenova' || provider === 'ollama' || provider === 'custom') {
        const providerLabel = imageProviderLabels[provider];

        if (provider !== 'ollama' && !api_key.trim()) {
          showToast(`请先填写${providerLabel} API Key`, 'info');
          return;
        }

        if (!base_url?.trim()) {
          showToast(`请先填写${providerLabel} Base URL`, 'info');
          return;
        }

        const result = await window.yibiao?.config.listModels({ text_model_provider: provider, api_key, base_url, model_name });
        if (!result?.success) {
          showToast(result?.message || `获取${providerLabel}模型失败`, 'error');
          return;
        }

        if (currentSettingsRef.current.modelEditor !== modelEditor) return;
        const remoteModels = filterRemoteImageModels(provider, [...new Set(result.models || [])]);
        const models = provider === 'sensenova' ? remoteModels.filter((model) => model.startsWith('sensenova-u1.')) : remoteModels;
        applyImageModelList(models);
        const message = models.length > 0
          ? `获取到 ${models.length} 个${providerLabel}生图模型`
          : `${providerLabel}接口未返回生图模型`;
        showToast(message, models.length > 0 ? 'success' : 'info');
        return;
      }

      if (provider === 'volcengine') {
        showToast('火山方舟请填写控制台中已开通的模型或推理接入点 ID。');
        return;
      }

      if (provider === 'google-ai-studio') {
        applyImageModelList([
          'gemini-3.1-flash-image-preview',
          'gemini-3-pro-image-preview',
          'gemini-2.5-flash-image',
        ]);
        showToast('已载入 Google AI Studio 生图模型', 'success');
        return;
      }

      showToast('该服务商模型列表接口暂未接入。');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '获取生图模型失败', 'error');
    } finally {
      setLoadingImageModels(false);
    }
  };

  const isActiveTabDirty = () => {
    if (!savedConfig) {
      return false;
    }

    if (activeTab === 'text-model') {
      if (!savedConfig.text_model_presets) {
        const provider = savedConfig.text_model_provider;
        return textModel.provider !== provider
          || JSON.stringify(textProfileFromState(textModel)) !== JSON.stringify(normalizeTextModelProfile(provider, savedConfig.text_model_profiles[provider]));
      }
      return JSON.stringify(savedPresets(state.textPresets)) !== JSON.stringify(savedConfig.text_model_presets);
    }

    if (activeTab === 'general') {
      return JSON.stringify(state.general.text_model_routing) !== JSON.stringify(savedConfig.text_model_routing || { enabled: false, backup_ids: [] })
        || Boolean(state.general.developer_mode) !== Boolean(savedConfig.developer_mode)
        || state.general.agent_settings.enabled !== Boolean(savedConfig.agent_settings?.enabled);
    }

    if (activeTab === 'image-model') {
      if (!savedConfig.image_model_presets) {
        return JSON.stringify(imageProfileFromState(imageModel)) !== JSON.stringify(normalizeImageModelProfile(savedConfig.image_model.provider, savedConfig.image_model));
      }
      return JSON.stringify(savedPresets(state.imagePresets)) !== JSON.stringify(savedConfig.image_model_presets);
    }

    if (activeTab === 'file-parser') {
      return JSON.stringify(state.fileParser) !== JSON.stringify(savedConfig.file_parser);
    }

    if (activeTab === 'skills') {
      return JSON.stringify(normalizeSkillSettings(state.skillSettings)) !== JSON.stringify(normalizeSkillSettings(savedConfig.skill_settings));
    }

    if (activeTab === 'features') {
      return JSON.stringify(normalizeFeatureModuleSettings(state.featureModuleSettings)) !== JSON.stringify(normalizeFeatureModuleSettings(savedConfig.feature_module_settings));
    }

    return false;
  };

  const saveActiveTabConfig = async () => {
    if (activeTab === 'general') {
      return saveClientConfig(createClientConfig());
    }
    if (activeTab === 'text-model') {
      return saveModelEditor();
    }
    if (activeTab === 'image-model') {
      return saveModelEditor();
    }
    if (activeTab === 'file-parser') {
      return saveFileParserConfig();
    }
    if (activeTab === 'skills') {
      return saveClientConfig(createClientConfig());
    }
    if (activeTab === 'features') {
      return saveClientConfig(createClientConfig());
    }
    return true;
  };

  const canSaveActiveTab = activeTab === 'general' || activeTab === 'file-parser' || activeTab === 'skills' || activeTab === 'features';
  const activeTabDirty = isActiveTabDirty();
  useEffect(() => {
    if (uiAppearance !== 'modern' || !activeTabDirty) return undefined;
    return registerNavigationBlocker((destination) => {
      if (destination === 'settings') return Promise.resolve(true);
      if (savingConfigRef.current) return Promise.resolve(false);
      if (pendingTab || pendingSectionResolveRef.current) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        pendingSectionResolveRef.current = resolve;
        setPendingSection(destination);
      });
    });
  }, [uiAppearance, activeTabDirty, pendingTab]);
  useEffect(() => () => { pendingSectionResolveRef.current?.(false); pendingSectionResolveRef.current = null; }, []);
  const activateTab = (tab: SettingsTab) => {
    window.localStorage.setItem(SETTINGS_ACTIVE_TAB_KEY, tab);
    setActiveTab(tab);
  };
  const requestTabChange = (tab: SettingsTab) => {
    if (tab === activeTab || modelEditor || pendingSection || savingConfigRef.current || configLoading) return;
    if (getStoredUiAppearance() === 'modern' && activeTabDirty) {
      setPendingTab(tab);
      return;
    }
    activateTab(tab);
  };
  const cancelPendingChange = () => {
    pendingSectionResolveRef.current?.(false);
    pendingSectionResolveRef.current = null;
    setPendingSection(null);
    setPendingTab(null);
  };
  const finishPendingTabChange = async (save: boolean) => {
    if ((!pendingTab && !pendingSection) || switchingTab) return;
    setSwitchingTab(true);
    try {
      const success = save ? await saveActiveTabConfig() : await loadTextConfig();
      if (!success) return;
      if (pendingTab) activateTab(pendingTab);
      pendingSectionResolveRef.current?.(true);
      pendingSectionResolveRef.current = null;
      setPendingSection(null);
      setPendingTab(null);
    } finally {
      setSwitchingTab(false);
    }
  };
  const currentTextProviderDefault = textProviderDefaults[textModel.provider];
  const imageModelStatus: ImageModelStatus = imageModel.status || 'untested';
  const currentImageStatus = imageStatusMeta[imageModelStatus];
  const imageEditorTesting = testingImageModel === imagePreset.id;
  const imageTestTime = formatImageTestTime(imageModel.tested_at);
  const comfyUiWorkflowValidation = validateComfyUiWorkflowJson(imageModel.comfyui_workflow || '');
  const pasteComfyUiWorkflow = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (currentSettingsRef.current.modelEditor !== modelEditor) return;
      if (!value.trim()) {
        showToast('剪贴板中没有可粘贴的内容', 'info');
        return;
      }
      updateImageModelConfig({ comfyui_workflow: value });
      showToast('已粘贴剪贴板中的工作流 JSON', 'success');
    } catch {
      showToast('无法读取剪贴板，请使用 Command/Ctrl + V 粘贴', 'error');
    }
  };
  const formatComfyUiWorkflow = () => {
    const raw = String(imageModel.comfyui_workflow || '').trim();
    if (!raw) return;
    try {
      updateImageModelConfig({ comfyui_workflow: JSON.stringify(JSON.parse(raw), null, 2) });
      showToast('工作流 JSON 已格式化', 'success');
    } catch {
      showToast('JSON 格式错误，修正后才能格式化', 'error');
    }
  };
  const settingsToolbarGroups: FloatingToolbarGroup[] = canSaveActiveTab
    ? [
        {
          id: 'settings-save-state',
          actions: [
            {
              id: 'save-state',
              label: configLoading ? '读取中' : savingConfig ? '保存中' : configSaveError ? '保存失败' : activeTabDirty ? '未保存' : '已保存',
              variant: 'ghost',
              disabled: true,
              onClick: () => undefined,
            },
          ],
        },
        {
          id: 'settings-save-action',
          actions: [
            {
              id: 'save',
              label: '保存',
              variant: 'primary',
              disabled: configLoading || savingConfig || !savedConfig || !activeTabDirty,
              tooltip: activeTabDirty ? '保存当前设置' : '当前设置已保存',
              onClick: () => { void saveActiveTabConfig(); },
            },
          ],
        },
      ]
    : [];

  const hasNewRelease = Boolean(latestRelease?.version && compareReleaseVersions(latestRelease.version, appVersion) > 0);
  const availableReleaseHistory = latestRelease?.version
    ? [...new Map([...releaseHistory, latestRelease].filter((release) => release.version && compareReleaseVersions(release.version, appVersion) > 0 && compareReleaseVersions(release.version, latestRelease.version) <= 0).map((release) => [release.version, release])).values()]
      .sort((left, right) => compareReleaseVersions(left.version, right.version))
    : [];
  const displayedRelease = availableReleaseHistory.find((release) => release.version === selectedReleaseVersion) || latestRelease;
  const latestDownloadUrl = hasNewRelease && !latestRelease?.syncPending && latestRelease?.download_url
    && isDirectReleaseDownloadUrl(latestRelease.download_url, updateSource) ? latestRelease.download_url : '';
  const releaseDownloaded = releaseDownloadState.status === 'downloaded' || releaseDownloadState.status === 'installing';
  const openLinuxPackage = releaseDownloaded && window.yibiao?.platform === 'linux';
  const installTitle = openLinuxPackage ? '交给系统安装器打开，应用不会自动退出'
    : releaseDownloaded && window.yibiao?.platform === 'darwin' ? '打开安装镜像并退出当前应用' : '下载并安装当前系统安装包';
  const releaseProgressText = releaseDownloadState.total > 0
    ? `${formatBytes(releaseDownloadState.transferred)} / ${formatBytes(releaseDownloadState.total)}`
    : formatBytes(releaseDownloadState.transferred);
  const releaseSpeedText = releaseDownloading && releaseDownloadState.bytesPerSecond > 0
    ? `${formatBytes(releaseDownloadState.bytesPerSecond)}/s`
    : '';

  return (
    <div className={`settings-page${activeTab === 'appearance' ? ' is-appearance-page' : ''}`}>
      {storageOpen && <StorageSpaceDialog onClose={() => setStorageOpen(false)} />}
      <SettingsLayout navigationDisabled={configLoading || savingConfig || switchingTab || Boolean(modelEditor)} activeTab={activeTab} tabs={settingsTabs} description={settingsTabDescriptions[activeTab]}
        onTabChange={(id) => requestTabChange(id as SettingsTab)}
        headerAction={uiAppearance === 'modern' && canSaveActiveTab ? (
          <div className="modern-settings-save-control">
            <span className={activeTabDirty ? 'is-dirty' : ''} role="status">{configLoading ? '正在读取配置' : configLoadError ? '读取失败' : savingConfig ? '正在保存' : configSaveError ? '保存失败' : activeTabDirty ? '有未保存修改' : savedConfig ? '已保存' : '尚未读取配置'}</span>
            <button type="button" disabled={configLoading || savingConfig || !savedConfig || !activeTabDirty} onClick={() => { void saveActiveTabConfig(); }}>{savingConfig ? '保存中…' : '保存设置'}</button>
          </div>
        ) : undefined}>

      {!savedConfig ? <div className="settings-config-feedback" role={configLoadError ? 'alert' : 'status'}><strong>{configLoadError ? '配置读取失败' : '正在读取配置…'}</strong><p>{configLoadError || '读取完成后即可查看和修改本机设置。'}</p>{configLoadError && <button type="button" className="secondary-action" disabled={configLoading} onClick={() => void loadTextConfig()}>{configLoading ? '正在重试…' : '重新读取'}</button>}</div> : <>
      {configLoadError && <div className="settings-config-feedback is-error" role="alert"><p>{configLoadError} 本页修改仍保留，请重试。</p><button type="button" className="secondary-action" disabled={configLoading} onClick={() => void loadTextConfig()}>重新读取</button></div>}
      {configSaveError && !modelEditor && <div className="settings-config-feedback is-error" role="alert"><p>{configSaveError} 请重试。</p></div>}
      {activeTab === 'appearance' && (
        <section className="settings-page-section appearance-selection" aria-labelledby="appearance-selection-title">
          <div className="settings-section-title appearance-classic-title"><span /><strong id={uiAppearance === 'modern' ? 'appearance-selection-title' : undefined}>{uiAppearance === 'modern' ? '界面模式' : '界面与外观'}</strong></div>
          {uiAppearance === 'modern' && <p className="modern-settings-effect-note">界面模式和颜色主题立即生效，无需额外保存。</p>}
          <div className="appearance-selection-content">
            {uiAppearance !== 'modern' && <><h2 id="appearance-selection-title">选择界面模式</h2><p>切换后不影响已有项目、资料、后台任务和软件配置。守矩保留现有布局。</p></>}
            <div className="appearance-card-grid" role="radiogroup" aria-label="界面模式">
              {(['modern', 'classic'] as const).map((appearance) => (
                <button
                  className={`appearance-choice${uiAppearance === appearance ? ' is-selected' : ''}`}
                  key={appearance}
                  type="button"
                  role="radio"
                  aria-checked={uiAppearance === appearance}
                  onClick={() => { setUiAppearance(appearance); setStoredUiAppearance(appearance); }}
                >
                  <span className={`appearance-preview is-${appearance}`} data-modern-preview={appearance === 'modern' && uiAppearance === 'classic' ? getStoredModernThemePreference() : undefined} aria-hidden="true">
                    {appearance === 'classic' ? (
                      <>
                        <span className="appearance-classic-nav"><AppIcon variant="shouju" /><em>工作台</em><em className="is-active">技术方案</em><em>知识库</em><em>设置</em></span>
                        <span className="appearance-classic-workspace">
                          <span className="appearance-classic-toolbar">技术方案 <span>项目管理　文档处理</span></span>
                          <span className="appearance-classic-title">项目工作区</span>
                          <span className="appearance-classic-tabs"><i>项目概览</i><i>文件资料</i><i>正文生成</i></span>
                          <span className="appearance-classic-panel"><b>项目资料</b><i /><i /><i /></span>
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="appearance-modern-rail"><AppIcon variant="qixiang" /><i>⌂</i><i className="is-active">▤</i><i>▦</i><i>⚙</i></span>
                        <span className="appearance-modern-nav"><b>{PRODUCT_NAME}</b><small>招投标</small><i className="is-active">方案生成　›</i><i>知识库　›</i></span>
                        <span className="appearance-modern-workspace">
                          <span className="appearance-modern-breadcrumb">工作空间　›　招投标　›　技术方案</span>
                          <span className="appearance-modern-hero"><small>PROJECT WORKSPACE</small><b>项目工作区</b><i>继续处理文件、目录和正文</i></span>
                          <span className="appearance-modern-columns"><span><small>WORKFLOW</small><b>01　上传文件</b><b>02　生成设置</b><b>03　生成正文</b></span><span><small>当前项目</small><b>技术方案工作台</b><i /><i /></span></span>
                        </span>
                      </>
                    )}
                  </span>
                  <span className="appearance-choice-summary">
                    <span className="appearance-choice-name"><span className="appearance-radio-dot" aria-hidden="true" /><strong>{appearance === 'classic' ? '守矩 Classic' : '启象 Modern'}</strong>{appearance === 'modern' && <em>推荐</em>}</span>
                    <span className="appearance-choice-description">{appearance === 'classic' ? '沿用熟悉的页面与操作路径' : '分层导航，聚焦当前项目与任务'}</span>
                  </span>
                </button>
              ))}
            </div>
            {uiAppearance === 'modern' ? <ModernThemeOptions /> : (
              <div className="appearance-theme-setting">
                <div>
                  <strong>守矩颜色主题</strong>
                  <span>仅在守矩界面中生效；切换启象时会保留当前选择。</span>
                </div>
                <select value={uiThemePreference} onChange={(event) => { const preference = event.target.value as UiThemePreference; setUiThemePreference(preference); setStoredUiThemePreference(preference); }}>
                  <option value="classic">经典</option>
                  <option value="aurora">柔光</option>
                  <option value="dark">暗黑</option>
                  <option value="system">跟随系统</option>
                </select>
              </div>
            )}
          </div>
        </section>
      )}

      {activeTab === 'general' && (
        <section className="settings-page-section">
          <div className="settings-section-title">
            <span />
            <strong>通用</strong>
          </div>
          {uiAppearance === 'modern' && <p className="modern-settings-effect-note">减少动态效果立即生效；其他配置修改后，请点击右上角“保存设置”。</p>}
          <div className="settings-list">
            <TextModelRoutingSettings providerLabel={provider => textModelProviders.find(item => item.value === provider)?.label || provider} value={state.general.text_model_routing} models={state.textPresets.entries} activeId={state.textPresets.active_id} onChange={text_model_routing => setState(prev => ({ ...prev, general: { ...prev.general, text_model_routing } }))} />
            <div className="settings-row settings-action-row">
              <div className="settings-row-copy"><strong>存储空间</strong><span>查看占用，预览方案文件，管理历史残留、页面缓存和开发日志</span></div>
              <div className="settings-action-cell"><button type="button" className="inline-action" onClick={() => setStorageOpen(true)}>管理存储空间</button></div>
            </div>
            {uiAppearance === 'modern' && (
              <label className="settings-row">
                <div className="settings-row-copy">
                  <strong>减少动态效果</strong>
                  <span>减少页面过渡、背景动画和逐字显示，适合性能较低的电脑；立即生效，也会遵循系统设置</span>
                </div>
                <span className="settings-switch-control">
                  <input type="checkbox" checked={reduceMotion} onChange={(event) => { setReduceMotion(event.target.checked); setStoredReduceMotion(event.target.checked); }} />
                  <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                </span>
              </label>
            )}
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>开发者模式</strong>
                <span>会打乱既有工作流，生成大量日志占用磁盘空间，<strong>非专业人士请勿开启</strong></span>
              </div>
              <span className="settings-switch-control">
                <input
                  type="checkbox"
                  checked={state.general.developer_mode}
                  onChange={(event) => updateDeveloperMode(event.target.checked)}
                />
                <span className="settings-switch-track" aria-hidden="true">
                  <span className="settings-switch-thumb" />
                </span>
              </span>
            </label>
            {state.general.developer_mode && (
              <label className="settings-row">
                <div className="settings-row-copy">
                  <strong>Agent 工作台（内测）</strong>
                  <span>在 8 个业务工作台显示 Agent 规划入口；保存后立即生效，原功能入口保持不变</span>
                </div>
                <span className="settings-switch-control">
                  <input type="checkbox" checked={state.general.agent_settings.enabled} onChange={(event) => updateAgentEnabled(event.target.checked)} />
                  <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
                </span>
              </label>
            )}
            {state.general.developer_mode && (
              <div className="settings-row settings-action-row">
                <div className="settings-row-copy">
                  <strong>配置文件夹</strong>
                  <span>打开本机配置、工作区缓存和开发者日志所在目录</span>
                </div>
                <div className="settings-action-cell">
                  <button type="button" className="inline-action" onClick={openConfigFolder}>
                    打开配置文件夹
                  </button>
                </div>
              </div>
            )}
            {state.general.developer_mode && (
              <div className="settings-row settings-action-row">
                <div className="settings-row-copy">
                  <strong>应用日志</strong>
                  <span>按日期和级别保存；普通与警告日志保留 3 天，错误日志长期保留</span>
                </div>
                <div className="settings-action-cell">
                  <button type="button" className="inline-action" onClick={() => { void openLogDirectory(); }}>
                    打开日志目录
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {activeTab === 'text-model' && (
        <ModelPresetSettings
          label="文本模型"
          presets={modelEditor?.kind === 'textPresets' ? modelEditor.previous : state.textPresets}
          disabled={configLoading || savingConfig || !savedConfig?.text_model_presets}
          testingId={testingTextModel || undefined}
          providerLabel={(provider) => textModelProviders.find((item) => item.value === provider)?.label || provider}
          getStatus={(entry) => entry.config.status}
          onCreate={() => openModelEditor('textPresets')}
          onEdit={(id) => openModelEditor('textPresets', id)}
          onTest={(entry) => { void testTextConfig(entry); }}
          onMakeDefault={(id) => changeModelCatalog('textPresets', id)}
          onRemove={(id) => changeModelCatalog('textPresets', id, true)}
        />
      )}
      {activeTab === 'text-model' && modelEditor?.kind === 'textPresets' && (
        <ModelPresetEditor
          title={modelEditor.previous.entries.some((entry) => entry.id === textPreset.id) ? '编辑文本模型' : '添加文本模型'}
          description="填写连接信息，可先检测，再保存方案。"
          name={textPreset.name}
          saving={savingConfig}
          canSave={activeTabDirty && !testingTextModel && !loadingTextModels && !loadingModelInfo}
          error={modelEditorError}
          returnFocus={modelEditor.returnFocus}
          onNameChange={(name) => setState((prev) => ({ ...prev, textPresets: updatePreset(prev.textPresets, textPreset.id, (entry) => ({ ...entry, name })) }))}
          onCancel={closeModelEditor}
          onSave={() => { void saveModelEditor(); }}
        >
          <div className="settings-list">
            <label className="settings-row">
              <div className="settings-row-copy">
                <div className="settings-provider-title">
                  <strong>服务提供商</strong>
                  {(textModel.provider === 'agnes-ai-cn' || textModel.provider === 'agnes-ai-global') && (
                    <button type="button" className="settings-notice-link context-help-trigger" onClick={() => setAgnesNoticeOpen(true)}>
                      查看服务公告
                    </button>
                  )}
                  {textModel.provider === 'ollama' && <button type="button" className="settings-notice-link context-help-trigger" onClick={() => setLocalModelHelpKind('ollama-text')}>查看 Ollama 说明</button>}
                </div>
                <span>选择服务商会自动使用预置 Base URL；自定义服务商和 Ollama 允许修改</span>
                {textModel.provider === '100milionseek' && <span>
                  <button type="button" className="inline-action" onClick={(event) => {
                    event.preventDefault(); event.stopPropagation();
                    void openProviderInfoPage(hundredMilionSeekInfoUrl);
                  }}>获取信息</button>
                </span>}
                {(textModel.provider === 'agnes-ai-cn' || textModel.provider === 'agnes-ai-global') && (
                  <span>
                    注册地址：
                    <button
                      type="button"
                      className="settings-inline-link"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void openProviderInfoPage(textModel.provider === 'agnes-ai-cn' ? agnesAiCnRegisterUrl : agnesAiGlobalRegisterUrl);
                      }}
                    >
                      {textModel.provider === 'agnes-ai-cn' ? agnesAiCnRegisterUrl : agnesAiGlobalRegisterUrl}
                    </button>
                  </span>
                )}
              </div>
              <select
                value={textModel.provider}
                onChange={(event) => updateTextModelProvider(event.target.value as TextModelProvider)}
              >
                {textModelProviders.map((provider) => (
                  <option value={provider.value} key={provider.value}>{provider.label}</option>
                ))}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>Base URL</strong>
                <span>模型服务接口地址，用于文本生成和分析任务。</span>
              </div>
              <input
                type="text"
                value={textModel.base_url}
                placeholder={currentTextProviderDefault.base_url || '例如 https://api.openai.com/v1'}
                onChange={(event) => updateTextModelConfig({ base_url: event.target.value }, { clearModels: true })}
                disabled={textModel.provider !== 'custom' && textModel.provider !== 'ollama'}
              />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>API Key</strong>
                <span>仅保存在本机配置中，调用所选服务时使用。</span>
              </div>
              <InputWithAction
                type="password"
                key={textPreset.id}
                aria-label="文本模型 API Key"
                value={textModel.api_key}
                placeholder={textModel.provider === 'ollama' ? '本地 Ollama 无需填写' : '请输入文本模型 API Key'}
                disabled={textModel.provider === 'ollama'}
                onChange={(event) => updateTextModelConfig({ api_key: event.target.value }, { clearModels: true })}
                actionLabel="获取"
                actionTitle="打开当前服务商的 API Key 获取页面"
                actionDisabled={!textProviderApiKeyUrls[textModel.provider]}
                onAction={() => { void openTextProviderApiKeyPage(); }}
              />
            </label>
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>模型名称</strong>
                <span>可手动录入，也可从当前 Base URL 拉取可用模型</span>
              </div>
              <div className="settings-control-with-action">
                <div className="model-select-with-badge">
                  <ModelNamePicker
                    key={textModel.provider}
                    value={textModel.model_name}
                    models={textModels}
                    editable={textModel.provider === 'custom'}
                    placeholder="例如 deepseek-chat"
                    badgeFor={(name) => isAgnesPaidTextModel(textModel.provider, name) ? '付费' : undefined}
                    onChange={(name) => updateTextModelConfig({ model_name: name })}
                  />
                  {isAgnesPaidTextModel(textModel.provider, textModel.model_name) && (
                    <span className="paid-model-badge" title="该模型为计费模型">付费</span>
                  )}
                </div>
                <button
                  type="button"
                  className="inline-action"
                  onClick={fetchTextModels}
                  disabled={loadingTextModels}
                >
                  {loadingTextModels && <span className="inline-spinner" aria-hidden="true" />}
                  {loadingTextModels ? '获取中' : '获取'}
                </button>
                <button type="button" className="inline-action" onClick={() => { void testTextConfig(textPreset); }} disabled={Boolean(testingTextModel)}>
                  {testingTextModel && <span className="inline-spinner" aria-hidden="true" />}
                  {testingTextModel ? '测试中' : '测试'}
                </button>
              </div>
            </div>
            {textPreset.id === testingTextModel || textModel.status && textModel.status !== 'untested' ? (
              <div className="settings-model-editor-test">
                <ModelConnectionStatus status={textPreset.id === testingTextModel ? 'testing' : textModel.status || 'untested'} />
                {textPreset.id !== testingTextModel && textModel.status === 'unavailable' && textModel.last_error && <small>{textModel.last_error}</small>}
              </div>
            ) : null}
            <TextModelAdvancedSettings model={textModel} reasoningEfforts={reasoningEfforts} loading={loadingModelInfo}
              onFill={() => { void fillTextModelParameters(); }} onChange={updateTextModelConfig} />
          </div>
        </ModelPresetEditor>
      )}
      {activeTab === 'image-model' && (
        <>
          <ModelPresetSettings
            label="生图模型"
            presets={modelEditor?.kind === 'imagePresets' ? modelEditor.previous : state.imagePresets}
            disabled={configLoading || savingConfig || !savedConfig?.image_model_presets}
            testingId={testingImageModel || undefined}
            providerLabel={(provider) => imageProviderLabels[provider]}
            getStatus={(entry) => entry.config.status}
            onCreate={() => openModelEditor('imagePresets')}
            onEdit={(id) => openModelEditor('imagePresets', id)}
            onTest={(entry) => { void testImageConfig(entry); }}
            onMakeDefault={(id) => changeModelCatalog('imagePresets', id)}
            onRemove={(id) => changeModelCatalog('imagePresets', id, true)}
          />
          {!modelEditor && imageTestPreview && (
            <div className="image-test-preview settings-model-test-preview">
              <div>
                <strong>{imageTestPreview.title}</strong>
                <button type="button" className="secondary-action" onClick={() => setImageTestPreview(null)}>收起预览</button>
              </div>
              <img src={imageTestPreview.src} alt="生图模型测试结果" />
            </div>
          )}
        </>
      )}
      {activeTab === 'image-model' && modelEditor?.kind === 'imagePresets' && (
        <ModelPresetEditor
          title={modelEditor.previous.entries.some((entry) => entry.id === imagePreset.id) ? '编辑生图模型' : '添加生图模型'}
          description="填写连接信息，可先生成测试图片，再保存方案。"
          name={imagePreset.name}
          saving={savingConfig}
          canSave={activeTabDirty && !testingImageModel && !loadingImageModels}
          error={modelEditorError}
          returnFocus={modelEditor.returnFocus}
          onNameChange={(name) => setState((prev) => ({ ...prev, imagePresets: updatePreset(prev.imagePresets, imagePreset.id, (entry) => ({ ...entry, name })) }))}
          onCancel={closeModelEditor}
          onSave={() => { void saveModelEditor(); }}
        >
          <div className={`image-model-status is-${imageModelStatus}`}>
            <div>
              <strong>接口状态</strong>
              <span>{imageEditorTesting ? '正在请求测试图片。' : currentImageStatus.description}</span>
              {!imageEditorTesting && imageTestTime && <small>最近测试：{imageTestTime}</small>}
              {!imageEditorTesting && imageModelStatus === 'unavailable' && imageModel.last_error && <small>失败原因：{imageModel.last_error}</small>}
            </div>
            <ModelConnectionStatus status={imageEditorTesting ? 'testing' : imageModelStatus} />
          </div>
          <div className="settings-list">
            <label className="settings-row">
              <div className="settings-row-copy">
                <div className="settings-provider-title">
                  <strong>服务提供商</strong>
                  {(imageModel.provider === 'agnes-ai-cn' || imageModel.provider === 'agnes-ai-global') && (
                    <button type="button" className="settings-notice-link context-help-trigger" onClick={() => setAgnesNoticeOpen(true)}>
                      查看服务公告
                    </button>
                  )}
                  {imageModel.provider === 'ollama' && <button type="button" className="settings-notice-link context-help-trigger" onClick={() => setLocalModelHelpKind('ollama-image')}>查看生图说明</button>}
                  {imageModel.provider === 'comfyui' && <button type="button" className="settings-notice-link context-help-trigger" onClick={() => setLocalModelHelpKind('comfyui')}>查看工作流说明</button>}
                </div>
                <span>各家生图接口不统一，先选择服务商再配置模型</span>
                {(imageModel.provider === 'agnes-ai-cn' || imageModel.provider === 'agnes-ai-global') && (
                  <span>
                    注册地址：
                    <button
                      type="button"
                      className="settings-inline-link"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void openProviderInfoPage(imageModel.provider === 'agnes-ai-cn' ? agnesAiCnRegisterUrl : agnesAiGlobalRegisterUrl);
                      }}
                    >
                      {imageModel.provider === 'agnes-ai-cn' ? agnesAiCnRegisterUrl : agnesAiGlobalRegisterUrl}
                    </button>
                  </span>
                )}
              </div>
              <select
                value={imageModel.provider}
                onChange={(event) => {
                  const provider = event.target.value as ImageModelProvider;
                  updateImageModelProvider(provider);
                }}
              >
                {imageProviders.map((provider) => (
                  <option value={provider.value} key={provider.value}>{provider.label}</option>
                ))}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>Base URL</strong>
                <span>{getImageBaseUrlDescription(imageModel.provider)}</span>
              </div>
              <input
                type="text"
                value={imageModel.base_url || ''}
                placeholder={imageModel.provider === 'custom' ? 'https://api.example.com/v1' : imageProviderDefaults[imageModel.provider].base_url}
                onChange={(event) => updateImageModelConfig({ base_url: event.target.value }, { clearModels: true })}
                disabled={imageModel.provider !== 'custom' && imageModel.provider !== 'ollama' && imageModel.provider !== 'comfyui'}
              />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>API Key</strong>
                <span>{getImageApiKeyDescription(imageModel.provider)}</span>
              </div>
              <InputWithAction
                type="password"
                key={imagePreset.id}
                aria-label="生图模型 API Key"
                value={imageModel.api_key}
                placeholder={imageModel.provider === 'ollama' || imageModel.provider === 'comfyui' ? '本地服务无需填写' : '请输入生图服务 API Key'}
                disabled={imageModel.provider === 'ollama' || imageModel.provider === 'comfyui'}
                onChange={(event) => updateImageModelConfig({ api_key: event.target.value }, { clearModels: true })}
                actionLabel="获取"
                actionTitle="打开当前生图服务商的 API Key 获取页面"
                onAction={() => { void openImageProviderApiKeyPage(); }}
              />
            </label>
            {imageModel.provider === 'comfyui' ? <SettingsDisclosure modern={uiAppearance === 'modern'} title="ComfyUI 工作流" hint="可选 · 展开编辑 API 格式 JSON"><div className="comfy-workflow-setting">
              <div className="comfy-workflow-card">
                <header className="comfy-workflow-head">
                  <div>
                    <div className="comfy-workflow-title"><strong>工作流 JSON</strong><span>可选</span></div>
                    <p>粘贴 ComfyUI “Save (API Format)” 导出的完整工作流。留空时使用下方 checkpoint 构建标准工作流。</p>
                  </div>
                  <div className="comfy-workflow-actions">
                    <button type="button" onClick={() => void pasteComfyUiWorkflow()}>粘贴</button>
                    <button type="button" disabled={!imageModel.comfyui_workflow?.trim()} onClick={formatComfyUiWorkflow}>格式化</button>
                    <button type="button" disabled={!imageModel.comfyui_workflow} onClick={() => updateImageModelConfig({ comfyui_workflow: '' })}>清空</button>
                  </div>
                </header>
                <div className="comfy-workflow-editor">
                  <div className="comfy-workflow-editor-bar"><span>workflow.json</span><small>API FORMAT</small></div>
                  <textarea
                    aria-label="工作流 JSON"
                    aria-invalid={comfyUiWorkflowValidation.status === 'error'}
                    aria-describedby="comfy-workflow-validation"
                    spellCheck={false}
                    value={imageModel.comfyui_workflow || ''}
                    placeholder={'{\n  "3": {\n    "class_type": "KSampler",\n    "inputs": { ... }\n  }\n}'}
                    onChange={(event) => updateImageModelConfig({ comfyui_workflow: event.target.value })}
                  />
                </div>
                <footer className={`comfy-workflow-foot is-${comfyUiWorkflowValidation.status}`}><span id="comfy-workflow-validation" role="status">{comfyUiWorkflowValidation.label}</span><small>{(imageModel.comfyui_workflow || '').length.toLocaleString()} 字符</small></footer>
              </div>
            </div></SettingsDisclosure> : null}
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>模型名称</strong>
                <span>{imageModel.provider === 'comfyui' ? '工作流留空时，填写用于标准工作流的 checkpoint 文件名' : getImageModelDescription(imageModel.provider)}</span>
              </div>
              <div className="settings-control-with-action">
                <ModelNamePicker
                  key={imageModel.provider}
                  value={imageModel.model_name}
                  models={imageModels}
                  editable={imageModel.provider === 'custom'}
                  placeholder={getImageModelPlaceholder(imageModel.provider)}
                  onChange={(name) => updateImageModelConfig({ model_name: name })}
                />
                <button
                  type="button"
                  className="inline-action"
                  onClick={fetchImageModels}
                  disabled={loadingImageModels}
                >
                  {loadingImageModels && <span className="inline-spinner" aria-hidden="true" />}
                  {loadingImageModels ? '获取中' : '获取'}
                </button>
                <button type="button" className="inline-action" onClick={() => { void testImageConfig(imagePreset); }} disabled={Boolean(testingImageModel)}>
                  {testingImageModel && <span className="inline-spinner" aria-hidden="true" />}
                  {testingImageModel ? '测试中' : '测试'}
                </button>
              </div>
            </div>
            {(imageModel.provider === 'agnes-ai-cn' || imageModel.provider === 'agnes-ai-global') && (
              <label className="settings-row">
                <div className="settings-row-copy">
                  <strong>输出质量与比例</strong>
                  <span>Agnes Image 2.1 使用质量档位与宽高比；Image 2.0 会继续使用兼容尺寸。</span>
                </div>
                <div className="settings-control-with-action image-generation-options-control">
                  <select
                    value={imageModel.size || '2K'}
                    onChange={(event) => updateImageModelConfig({ size: event.target.value })}
                  >
                    <option value="1K">1K</option>
                    <option value="2K">2K</option>
                    <option value="3K">3K</option>
                    <option value="4K">4K</option>
                  </select>
                  <select
                    value={imageModel.ratio || '1:1'}
                    onChange={(event) => updateImageModelConfig({ ratio: event.target.value })}
                  >
                    {['1:1', '16:9', '9:16', '4:3', '3:4', '2:3', '3:2', '21:9'].map((ratio) => <option value={ratio} key={ratio}>{ratio}</option>)}
                  </select>
                </div>
              </label>
            )}
          </div>
          {imageTestPreview?.id === imagePreset.id && (
            <div className="image-test-preview">
              <div>
                <strong>{imageTestPreview.title}</strong>
                <span>用于确认当前生图配置可用</span>
              </div>
              <img src={imageTestPreview.src} alt="生图模型测试结果" />
            </div>
          )}
        </ModelPresetEditor>
      )}

      {activeTab === 'file-parser' && (
        <section className="settings-page-section">
          <div className="settings-section-title">
            <span />
            <strong>文件解析配置</strong>
          </div>
          <div className="settings-list">
            <label className="settings-row">
              <div className="settings-row-copy">
                <strong>文件解析方式</strong>
                <span>优先使用本地解析，复杂扫描件可尝试 MinerU 精准解析 API</span>
              </div>
              <select
                value={state.fileParser.provider}
                onChange={(event) => setState((prev) => ({
                ...prev,
                fileParser: { ...prev.fileParser, provider: event.target.value as FileParserProvider },
              }))}
            >
              {fileParserProviders.map((provider) => (
                  <option value={provider.value} key={provider.value}>{provider.label}</option>
                ))}
              </select>
            </label>
            {state.fileParser.provider === 'mineru-accurate-api' && (
              <label className="settings-row">
                <div className="settings-row-copy">
                  <strong>MinerU Token</strong>
                  <span>仅精准解析 API 需要 Token；轻量解析和本地解析无需填写</span>
                </div>
                <input
                  type="password"
                  value={state.fileParser.mineru_token || ''}
                  placeholder="请输入 MinerU Token"
                  onChange={(event) => setState((prev) => ({
                    ...prev,
                    fileParser: { ...prev.fileParser, mineru_token: event.target.value },
                  }))}
                />
              </label>
            )}
          </div>

          <div className="parser-compare">
            {parserOptions.map((option) => (
              <article className={`parser-card parser-card-${option.tone}`} key={option.title}>
                <div className="parser-card-head">
                  <div>
                    <strong>{option.title}</strong>
                    <p>{option.summary}</p>
                  </div>
                  <span>{option.badge}</span>
                </div>
                <dl className="parser-metrics">
                  {option.items.map(([label, value]) => (
                    <div key={`${option.title}-${label}`}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </div>
          <div className="parser-note">
            招标文件大多数是 Word 或 Word 导出的带文字层 PDF，本地解析可以适应 95% 以上的情况；如果解析失败，再尝试 MinerU 精准解析 API。
          </div>
        </section>
      )}

      {activeTab === 'features' && (
        <section className="settings-page-section">
          <div className="settings-section-title">
            <span />
            <strong>功能管理</strong>
          </div>
          <div className="feature-manager-note">
            默认显示全部模块。关闭后只隐藏侧边栏入口和首页快捷入口，不删除本机工作区数据，后续可随时重新开启。
          </div>
          <div className="settings-list">
            {configurableFeatureModules.filter(module => uiAppearance === 'modern' || !module.modernOnly).map((module) => {
              const enabled = state.featureModuleSettings.modules[module.id]?.enabled !== false;
              return (
                <label className="settings-row feature-module-row" key={module.id}>
                  <div className="settings-row-copy">
                    <strong>{module.label}</strong>
                    <span>{module.description}</span>
                  </div>
                  <span className="settings-switch-control">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) => updateFeatureModule(module.id, event.target.checked)}
                    />
                    <span className="settings-switch-track" aria-hidden="true">
                      <span className="settings-switch-thumb" />
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {activeTab === 'skills' && (
        <section className="settings-page-section">
          <div className="settings-section-title">
            <span />
            <strong>技能管理</strong>
          </div>
          <div className="skill-manager">
            <article className={`skill-card ${state.skillSettings.skills['word-optimization'].enabled ? 'is-enabled' : ''}`}>
              <div className="skill-card-main">
                <div className="skill-card-head">
                  <div>
                    <strong>word-optimization</strong>
                    <span>优化标书生成完成后的 Word 导出版式</span>
                  </div>
                  <em>{state.skillSettings.skills['word-optimization'].enabled ? '已启用' : '已停用'}</em>
                </div>
                <p>启用后，导出 Word 会统一正文、标题、表格、图片、题注、页码和常见编号缩进，便于后续直接制作目录和交付排版。</p>
                <div className="skill-capability-grid">
                  <span>正文两端对齐、首行缩进、固定 28 磅行距</span>
                  <span>表格黑色边框、表头重复、按窗口自适应</span>
                  <span>图片居中嵌入，并限制在页边距内</span>
                  <span>自动生成图表题注和居中页码</span>
                  <span>常见编号段落应用悬挂缩进</span>
                  <span>标题应用黑体并接入多级编号</span>
                </div>
              </div>
              <label className="skill-toggle">
                <span className="settings-switch-control">
                  <input
                    type="checkbox"
                    aria-label="启用 Word 导出版式优化"
                    checked={state.skillSettings.skills['word-optimization'].enabled}
                    onChange={(event) => updateWordOptimizationSkill(event.target.checked)}
                  />
                  <span className="settings-switch-track" aria-hidden="true">
                    <span className="settings-switch-thumb" />
                  </span>
                </span>
              </label>
            </article>
            <article className={`skill-card ${state.skillSettings.skills['technical-diagram'].enabled ? 'is-enabled' : ''}`}>
              <div className="skill-card-main">
                <div className="skill-card-head">
                  <div>
                    <strong>technical-diagram</strong>
                    <span>为技术方案生成结构化技术图谱</span>
                  </div>
                  <em>{state.skillSettings.skills['technical-diagram'].enabled ? '已启用' : '已停用'}</em>
                </div>
                <p>启用后，正文生成和已有技术方案扩写会为适合的小节生成架构图、部署拓扑、数据流和复杂流程图，默认使用本地 SVG 技术图资产。</p>
                <div className="skill-capability-grid">
                  <span>系统架构、部署拓扑和模块关系图</span>
                  <span>数据流、业务流程和运维流程图</span>
                  <span>结构化节点、分层和箭头语义</span>
                  <span>与 AI 生图、Mermaid 配图自动择优</span>
                  <span>图片资产保存在本地工作区</span>
                  <span>默认关闭，需手动启用后生效</span>
                </div>
              </div>
              <label className="skill-toggle">
                <span className="settings-switch-control">
                  <input
                    type="checkbox"
                    aria-label="启用技术图谱生成"
                    checked={state.skillSettings.skills['technical-diagram'].enabled}
                    onChange={(event) => updateTechnicalDiagramSkill(event.target.checked)}
                  />
                  <span className="settings-switch-track" aria-hidden="true">
                    <span className="settings-switch-thumb" />
                  </span>
                </span>
              </label>
            </article>
          </div>
        </section>
      )}

      {activeTab === 'plugins' && <PluginManagementPanel />}

      {activeTab === 'usage' && (
        <section className="settings-page-section usage-stats-section">
          <div className="settings-section-title usage-section-title">
            <span />
            <strong>本地用量统计</strong>
            <button type="button" className="inline-action usage-clear-action" onClick={() => void clearUsageStats()} disabled={!usageStats?.totals.requests}>清空本地统计</button>
          </div>
          <div className="usage-kpi-grid">
            {[
              ['请求次数', '已完成文本请求', usageStats?.totals.requests || 0],
              ['输入 Token', '提示词和上下文', usageStats?.totals.prompt_tokens || 0],
              ['输出 Token', '模型返回内容', usageStats?.totals.completion_tokens || 0],
              ['总 Token', '输入与输出合计', usageStats?.totals.total_tokens || 0],
            ].map(([label, description, value]) => <article className="usage-kpi-card" key={String(label)}><span>{label}</span><strong>{Number(value).toLocaleString()}</strong><small>{description}</small></article>)}
          </div>
          <div className="usage-detail-layout">
            <div className="usage-chart-column">
              <div className="usage-range-control">
                <label htmlFor="usage-trend-range">趋势范围</label>
                <select id="usage-trend-range" value={usageRange} onChange={(event) => setUsageRange(event.target.value as UsageTrendRange)}>
                  {Object.entries(usageRangeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <UsageTrendChart trend={usageStats?.trend || []} range={usageRange} />
              <div className="usage-thinking-note">Thinking Token：{(usageStats?.totals.reasoning_tokens || 0).toLocaleString()}（仅服务商返回该字段时统计）</div>
              <div className="usage-thinking-note">缓存命中 Token {usageAmount(usageStats?.totals.cached_tokens, usageStats?.totals.cache_reported_requests, usageStats?.totals.requests)}（仅计服务商返回值，部分缺失时显示已知下限）</div>
            </div>
            <div className="usage-model-column">
              {uiAppearance === 'modern' && <div className="usage-model-heading"><strong>模型用量</strong><span>{usageStats?.by_model?.length || 0} 个模型</span></div>}
              {usageStats?.by_model?.length ? (
                <div className="settings-list">
                  {usageStats.by_model.map((item) => <div className="settings-row" key={`${item.provider}-${item.model}`}><div className="settings-row-copy"><strong>{item.model}</strong><span>{item.provider} · {item.requests} 次请求</span></div><strong>{item.total_tokens.toLocaleString()} Token</strong></div>)}
                </div>
              ) : <div className="parser-note">暂无已记录的文本模型用量。</div>}
            </div>
          </div>
        </section>
      )}

      {activeTab === 'about' && (
        <section className="settings-page-section about-section">
          <div className="settings-section-title">
            <span />
            <strong>关于</strong>
          </div>
          <div className="about-app-brand">
            <AppIcon />
            <div>
              <h2>{PRODUCT_NAME}</h2>
              <p>{SOFTWARE_NAME}</p>
            </div>
          </div>
          <div className="about-update-source">
            <label htmlFor="about-update-source">更新渠道</label>
            <select
              id="about-update-source"
              value={updateSource}
              disabled={releaseDownloading || releaseInstalling}
              onChange={(event) => changeUpdateSource(event.target.value as UpdateSource)}
            >
              <option value="auto">自动</option>
              <option value="gitcode">GitCode</option>
              <option value="github">GitHub</option>
            </select>
          </div>
          <div className="about-grid">
            <div className="about-version-card">
              <button
                type="button"
                className="about-version-check"
                disabled={checkingLatestRelease || !!updateCooldown || releaseDownloading || releaseInstalling}
                onClick={() => { void checkLatestRelease(); }}
              >
                {checkingLatestRelease ? '检测中...' : updateCooldown ? '稍后重试' : '检测版本'}
              </button>
              <span>当前版本</span>
              <strong>
                {appVersion || '...'}
                {!updateCooldown && hasNewRelease && (
                  <button
                    type="button"
                    className="version-new-badge"
                    onClick={() => setReleaseDialogOpen(true)}
                    aria-label={latestRelease?.syncPending ? '查看更新渠道同步状态' : '查看新版更新详情'}
                  >
                    {latestRelease?.syncPending ? '等待同步' : '有新版本'}
                  </button>
                )}
              </strong>
              {updateCooldown && (
                <small className="about-update-cooldown" role="status">
                  查询受限，{updateCooldown.version && `版本 ${updateCooldown.version} 待核验，`}{formatUpdateRetryTime(updateCooldown.retryAt)} 后可重试。
                  <button type="button" className="settings-inline-link" onClick={() => { void openReleaseLink(officialReleasePage); }}>
                    前往 GitHub 手动下载
                  </button>
                </small>
              )}
              {!updateCooldown && latestRelease?.version && (
                <small className={`about-version-state ${hasNewRelease ? 'has-update' : 'is-latest'}`}>
                  {latestRelease.syncPending ? (latestRelease.syncMessage || '更新渠道正在同步') : `${hasNewRelease ? `最新版本为：${latestRelease.version}` : '已是最新版'} · 来源：${latestRelease.source === 'gitcode' ? 'GitCode' : 'GitHub'}`}
                </small>
              )}
            </div>
            <div className="about-project-card">
              <span>项目代号</span>
              <strong>YuDuBid</strong>
              <span className="about-brand-producer" aria-label="禹都一只猫出品">
                <span className="about-brand-mark">
                  <img src={brandProducerLogo} alt="禹都一只猫" />
                  <sup className="about-brand-copyright" aria-hidden="true">©</sup>
                </span>
                <b>出品</b>
              </span>
            </div>
          </div>
          <Dialog.Root open={releaseDialogOpen} onOpenChange={setReleaseDialogOpen}>
            <Dialog.Portal>
              <Dialog.Overlay className="content-regenerate-modal" />
              <Dialog.Content className={`release-detail-card${uiAppearance === 'modern' ? ' is-modern' : ''}`}>
                <div className="release-detail-head">
                  <span>{uiAppearance === 'modern' ? '版本更新' : 'NEW'}</span>
                  <Dialog.Title>{latestRelease?.name || `新版 ${latestRelease?.version || ''}`}</Dialog.Title>
                  <Dialog.Description>
                    当前版本 {appVersion || '...'}，最新版本 {latestRelease?.version || '...'} · {releaseDownloaded ? (releaseDownloadState.source === 'gitcode' ? 'GitCode' : 'GitHub') : (latestRelease?.source === 'gitcode' ? 'GitCode' : 'GitHub')}
                  </Dialog.Description>
                  {uiAppearance === 'modern' && <div className="release-version-route" aria-label="版本变化">
                    <span className="release-route-current"><small>当前版本</small><strong>v{appVersion || '...'}</strong></span>
                    {availableReleaseHistory.map((release, index) => <div className="release-route-step" key={release.version}>
                      <i aria-hidden="true">→</i>
                      <button type="button" className={displayedRelease?.version === release.version ? 'is-active' : ''} aria-pressed={displayedRelease?.version === release.version} onClick={() => setSelectedReleaseVersion(release.version)}>
                        <small>{index === availableReleaseHistory.length - 1 ? '最新版本' : '中间版本'}</small><strong>v{release.version}</strong>
                      </button>
                    </div>)}
                    {releaseHistoryLoading && <small className="release-route-note">正在读取版本记录…</small>}
                    {releaseHistoryError && <small className="release-route-note">历史版本暂不可用，仍可查看最新版</small>}
                  </div>}
                  <Dialog.Close className="release-detail-close" type="button" aria-label="关闭更新详情">×</Dialog.Close>
                </div>
                <div className="release-detail-body">
                  {latestRelease?.syncPending ? (
                    <p>{latestRelease.syncMessage || '更新渠道正在同步，请稍后刷新。'}</p>
                  ) : displayedRelease?.body ? (
                    <MarkdownRenderer key={displayedRelease.version} allowRawHtml={false}>{displayedRelease.body}</MarkdownRenderer>
                  ) : (
                    <p>该版本暂未填写更新详情。</p>
                  )}
                </div>
                {latestRelease?.download_name && latestDownloadUrl && !releaseDownloaded && (
                  <div className="release-detail-download-name">已匹配当前系统安装包：{latestRelease.download_name}</div>
                )}
                {latestRelease && !latestDownloadUrl && (
                  <div className="release-detail-download-name release-detail-build-state">
                    <span>{latestRelease.syncPending ? latestRelease.syncMessage : '当前系统安装包正在构建或上传，请稍后刷新状态。'}</span>
                    <button type="button" onClick={() => { void checkLatestRelease(); }} disabled={checkingLatestRelease || !!updateCooldown}>
                      {checkingLatestRelease ? '刷新中...' : '刷新状态'}
                    </button>
                  </div>
                )}
                {releaseDownloadState.status !== 'idle' && latestDownloadUrl && (
                  <div className={`release-download-progress is-${releaseDownloadState.status}`}>
                    <div className="release-download-progress-head">
                      <strong>
                        {releaseDownloaded ? '安装包已准备好' : releaseDownloading ? (releaseDownloadState.transferred ? '正在下载安装包' : '正在准备下载') : releaseDownloadState.status === 'error' ? '下载失败' : '安装包大小'}
                      </strong>
                      {!releaseDownloaded && <span>{Math.round(releaseDownloadState.percent)}%</span>}
                    </div>
                    {!releaseDownloaded && <>
                      <div className="release-download-progress-track" aria-hidden="true">
                        <span style={{ width: `${Math.max(0, Math.min(100, releaseDownloadState.percent))}%` }} />
                      </div>
                      <p>
                        {releaseDownloadState.message || releaseProgressText}
                        {releaseSpeedText ? ` · ${releaseSpeedText}` : ''}
                      </p>
                    </>}
                    {releaseDownloaded && (
                      <div className="release-download-path-row">
                        <span title={releaseDownloadState.filePath || releaseDownloadState.fileName}>
                          {releaseDownloadState.fileName || '安装包已下载完成'}
                        </span>
                        <button type="button" onClick={() => { void showDownloadedRelease(); }}>打开安装包位置</button>
                      </div>
                    )}
                    {releaseDownloaded && window.yibiao?.platform === 'darwin' && releaseDownloadState.fileName.toLowerCase().endsWith('.dmg') && (
                      <p>点击“立即安装”后应用将退出。打开安装镜像后，将应用拖入“应用程序”。</p>
                    )}
                    {openLinuxPackage && (
                      <p>请先保存工作。打开安装包后，退出本应用，再在系统安装器中确认升级。若未自动打开，可点击“打开安装包位置”手动安装。</p>
                    )}
                  </div>
                )}
                <div className="release-detail-actions">
                  <Dialog.Close className="secondary-action" type="button">稍后再说</Dialog.Close>
                  <button
                    type="button"
                    className="secondary-action"
                    disabled={checkingLatestRelease || !!updateCooldown || releaseDownloading || releaseInstalling}
                    title="重新检测当前系统安装包是否已构建完成"
                    onClick={() => { void checkLatestRelease(); }}
                  >
                    {checkingLatestRelease ? '刷新中...' : '刷新状态'}
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    disabled={!latestDownloadUrl || checkingLatestRelease || releaseDownloading || releaseInstalling}
                    title={latestDownloadUrl ? `在浏览器中通过 ${latestRelease?.source === 'gitcode' ? 'GitCode' : 'GitHub'} 下载安装包` : '当前系统安装包仍在构建或上传'}
                    onClick={() => { void openReleaseLink(latestDownloadUrl); }}
                  >
                    浏览器下载
                  </button>
                  {releaseDownloading && (
                    <button
                      type="button"
                      className="secondary-action"
                      title="取消当前安装包下载"
                      onClick={() => { void cancelReleaseDownload(); }}
                    >
                      取消更新
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary-action"
                    disabled={!latestDownloadUrl || checkingLatestRelease || releaseDownloading || releaseInstalling}
                    title={latestDownloadUrl ? installTitle : '当前系统安装包仍在构建或上传'}
                    onClick={() => {
                      if (releaseDownloaded) {
                        void installDownloadedRelease();
                        return;
                      }
                      void downloadLatestRelease();
                    }}
                  >
                    {releaseInstalling ? '启动中...' : openLinuxPackage ? '打开安装包' : releaseDownloaded ? '立即安装' : releaseDownloading ? '下载中...' : '下载更新'}
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <div className="privacy-statement">
            <div className="privacy-statement-head">
              <span>Privacy</span>
              <strong>隐私声明</strong>
              <p>本工具尽量把数据处理留在本机和你自行选择的服务商之间，只保留运行所必需的最少信息。</p>
            </div>
            <div className="privacy-list">
              <article className="privacy-item">
                <span>01</span>
                <strong>你的业务数据不会被我收集</strong>
                <p>应用不会上传、收集或保存你配置的 API Key、导入的招标文件、解析后的文档内容、生成的方案正文、导出文件或其他业务结果。</p>
              </article>
              <article className="privacy-item">
                <span>02</span>
                <strong>线上 AI 请求只发送给你配置的服务商</strong>
                <p>当你使用 OpenAI 兼容接口、MinerU 或其他线上 API 时，应用会把完成任务所需的内容发送给你自行配置的服务商。这是实现文档解析、内容生成、模型测试等功能的必要步骤；这些请求不经过我的服务器，我也不会额外留存任何请求内容或生成结果。</p>
              </article>
              <article className="privacy-item">
                <span>03</span>
                <strong>本地纯净版不做使用上报</strong>
                <p>应用不会生成匿名统计 ID，也不会上报页面访问、功能使用次数或 AI 请求统计。除你主动配置或触发的模型 API、文件解析服务、版本更新检查等业务请求外，软件不连接项目自有统计服务。</p>
              </article>
            </div>
          </div>
        </section>
      )}
      <Dialog.Root open={agnesNoticeOpen} onOpenChange={setAgnesNoticeOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="release-detail-card agnes-notice-card">
            <div className="release-detail-head">
              <span>NOTICE</span>
              <Dialog.Title>Agnes AI 国内站与国际站使用公告</Dialog.Title>
              <Dialog.Description>请选择与账户对应的注册站点和 Base URL。</Dialog.Description>
              <Dialog.Close className="release-detail-close" type="button" aria-label="关闭公告">×</Dialog.Close>
            </div>
            <pre className="agnes-notice-content">{agnesAiNotice}</pre>
            <div className="release-detail-actions">
              <Dialog.Close className="primary-action" type="button">知道了</Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={Boolean(localModelHelpKind)} onOpenChange={(open) => { if (!open) setLocalModelHelpKind(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="release-detail-card local-model-help-card">
            {localModelHelpKind && <>
              <div className="release-detail-head">
                <span>LOCAL MODEL</span>
                <Dialog.Title>{localModelHelp[localModelHelpKind].title}</Dialog.Title>
                <Dialog.Description>{localModelHelp[localModelHelpKind].description}</Dialog.Description>
                <Dialog.Close className="release-detail-close" type="button" aria-label="关闭说明">×</Dialog.Close>
              </div>
              <div className="local-model-help-content">{localModelHelp[localModelHelpKind].sections.map((section) => <section key={section.title}><strong>{section.title}</strong><p>{section.content}</p></section>)}</div>
              <div className="release-detail-actions"><Dialog.Close className="primary-action" type="button">知道了</Dialog.Close></div>
            </>}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      </>}
      </SettingsLayout>
      <Dialog.Root open={pendingTab !== null || pendingSection !== null} onOpenChange={(open) => { if (!open && !switchingTab) cancelPendingChange(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="app-action-dialog-overlay" />
          <Dialog.Content className="app-action-dialog-card" aria-describedby="settings-unsaved-description">
            <div className="app-action-dialog-head">
              <Dialog.Title>当前设置尚未保存</Dialog.Title>
              <Dialog.Description id="settings-unsaved-description">保存修改后继续，或放弃本次修改。保存失败时会留在当前分类。</Dialog.Description>
            </div>
            <div className="app-action-dialog-actions settings-unsaved-actions">
              <button type="button" className="secondary-action" disabled={switchingTab} onClick={cancelPendingChange}>继续编辑</button>
              <button type="button" className="secondary-action" disabled={switchingTab} onClick={() => { void finishPendingTabChange(false); }}>放弃修改</button>
              <button type="button" className="primary-action" disabled={switchingTab} onClick={() => { void finishPendingTabChange(true); }}>{switchingTab ? '处理中…' : '保存并切换'}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {uiAppearance !== 'modern' && <FloatingToolbar groups={settingsToolbarGroups} label="设置保存工具条" />}
    </div>
  );
}

export default SettingsPage;
