export interface FactoryProjectSummary { id: string; name: string; root: string }
export interface FactoryCommandRun {
  kind?: 'coding'; request?: string; result?: string;
  id: string; script: string; command: string;
  status: 'running' | 'stopping' | 'passed' | 'failed' | 'stopped' | 'interrupted';
  startedAt: string; finishedAt?: string; exitCode?: number | null; output: string; truncated: boolean; error?: string;
}
export interface FactoryProject extends FactoryProjectSummary {
  createdAt: string; packageHash?: string; scripts: { name: string; command: string }[]; runs: FactoryCommandRun[];
}
export interface FactoryProjectFile { file: string; content: string; hash: string }
export interface FactoryProjectFiles { items: { name: string; path: string; directory: boolean }[]; truncated: boolean }
export interface FactoryProjectGit { available: boolean; reason?: string; status?: string; diff?: string; staged?: string }
