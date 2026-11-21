import type { FactoryProject } from './factoryProjects';
export interface FactoryConversationSummary { id: string; title: string; status: string; updatedAt: string }
export interface FactoryConversation extends FactoryConversationSummary {
  messages: { id: string; role: 'user' | 'assistant'; content: string; at: string; runId?: string }[];
  phase?: 'discussion' | 'workspace';
  runtime?: 'native' | 'docker'; dockerImage?: string;
  executor?: 'model' | 'codex' | 'claude' | 'gemini' | 'qwen' | 'opencode'; model?: string;
  cliTurns?: { mode: string; at: string; isolation: string; resumed: boolean; exitCode: number }[];
  draft: string; error?: string; workspace?: FactoryProject; runId?: string;
}

export interface FactoryConversationCliStatus { executor: string; available: boolean; supported: boolean; version?: string; reason?: string; installUrl?: string; isolation?: { available: boolean; kind?: string; message: string; imageId?: string; endpoint?: string } }
