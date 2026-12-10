import type { FeatureModuleSettings, FileParserConfig, ImageModelConfig, SkillSettings, TextModelOptions } from '../../shared/types';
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
