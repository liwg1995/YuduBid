import type { LatestReleaseInfo, UpdateSource, FeatureModuleSettings, FileParserConfig, ImageModelConfig, SkillSettings, TextModelOptions } from '../../shared/types';
import type { AgentSettings, TextModelRouting, ModelPresets, TextModelPresetConfig } from '../../shared/types/config';

export interface ModelPresetDraft<Model> extends ModelPresets<Model> {
  editingId: string;
}

export interface SettingsPageState {
  textPresets: ModelPresetDraft<TextModelPresetConfig>;
  textModelOptions: TextModelOptions;
  imagePresets: ModelPresetDraft<ImageModelConfig>;
  fileParser: FileParserConfig;
  skillSettings: SkillSettings;
  featureModuleSettings: FeatureModuleSettings;
  general: {
    text_model_routing: TextModelRouting;
    developer_mode: boolean;
    agent_settings: AgentSettings;
  };
}

type ReleaseDownloadStatus = 'idle' | 'downloading' | 'downloaded' | 'installing' | 'error';
export type ReleaseHistoryItem = Pick<LatestReleaseInfo, 'version' | 'name' | 'body' | 'published_at'>;

export interface ReleaseDownloadState {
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
