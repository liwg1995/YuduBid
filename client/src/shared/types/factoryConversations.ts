import type { FactoryProject } from './factoryProjects';
export interface FactoryConversationSummary { id: string; title: string; status: string; updatedAt: string }
export interface FactoryConversation extends FactoryConversationSummary {
  messages: { id: string; role: 'user' | 'assistant'; content: string; at: string; runId?: string }[];
  draft: string; error?: string; workspace?: FactoryProject; runId?: string;
}
