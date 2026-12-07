import type { FeatureModuleSettings, FileParserConfig, ImageModelConfig, SkillSettings, TextModelOptions } from '../../shared/types';
import type { AgentSettings, ModelPresets, TextModelPresetConfig } from '../../shared/types/config';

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
    developer_mode: boolean;
    agent_settings: AgentSettings;
  };
}
