export interface FactoryConversationReference {kind:'role'|'skill'|'requirement'|'sop'|'repository';id:string;name?:string;revision?:number;description?:string;data?:unknown}
import type { FactoryProject } from './factoryProjects';
export interface FactoryConversationSummary { id: string; title: string; status: string; updatedAt: string }
export interface FactoryConversation extends FactoryConversationSummary {
  messages: { id: string; role: 'user' | 'assistant'; content: string; references?:FactoryConversationReference[]; at: string; runId?: string }[];
  phase?: 'discussion' | 'workspace' | 'collaboration';
  runtime?: 'native' | 'docker'; dockerImage?: string;
  executor?: 'model' | 'codex' | 'claude' | 'gemini' | 'qwen' | 'opencode'; model?: string;
  cliTurns?: { mode: string; at: string; isolation: string; resumed: boolean; exitCode: number }[];
  draftReferences?:FactoryConversationReference[];roleCalls?:{id:string;messageId:string;roleName:string;revision:number;task:string;status:string;output?:string;error?:string;capability:string}[];
  draft: string; error?: string; workspace?: FactoryProject; runId?: string;
}

export interface FactoryConversationCliStatus { executor: string; available: boolean; supported: boolean; version?: string; reason?: string; installUrl?: string; isolation?: { available: boolean; kind?: string; message: string; imageId?: string; endpoint?: string } }
