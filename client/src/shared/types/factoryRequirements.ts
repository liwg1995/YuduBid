import type { FactoryCodingExecutor, FactoryProject } from './factoryProjects';
export interface FactoryRequirementNode { id: string; name: string; type: string; artifact?: string; rejectTo?: string }
export interface FactoryRequirementWorkflow { id: string; name: string; version: number; source: { repository: string; path: string; sha: string }; nodes: FactoryRequirementNode[] }
export interface FactoryRequirementSummary { id: string; title: string; status: string; updatedAt: string; workflowName: string; stage?: string }
export interface FactoryRequirement extends FactoryRequirementSummary {
  repositoryDelivery?: FactoryRepositoryDelivery;
  description: string; sourceMode: 'new' | 'existing'; sourceProjectId?: string; executor: FactoryCodingExecutor; model?: string; runtime?: 'native' | 'docker'; dockerImage?: string; dockerImageId?: string; dockerEndpoint?: string; cursor: number; error?: string;
  workflow: { id: string; name: string }; nodes: FactoryRequirementNode[]; workspace?: FactoryProject;
  artifacts: { id: string; nodeId: string; path: string; content: string; hash: string; at: string; runId?: string }[];
  attempts: { nodeId: string; runId: string; at: string; round: number }[];
}
export interface FactoryRequirementInput { title: string; description: string; workflowId: string; sourceMode: 'new' | 'existing'; sourceProjectId?: string; executor?: FactoryCodingExecutor; model?: string; runtime?: 'native' | 'docker'; dockerImage?: string }

export interface FactoryRepositoryBinding { projectId: string; baseBranch: string; baseCommit: string; remote: string; github?: string; authorName: string; authorEmail: string; branch: string }
export interface FactoryRepositoryDelivery extends Partial<FactoryRepositoryBinding> { id: string; status: string; previewId?: string; commit?: string; sourceHash?: string; stat?: string; diff?: string; preparedAt?: string; pushedAt?: string; pullRequestUrl?: string; error?: string }
