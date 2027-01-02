import type { SectionId } from '../../../shared/types/navigation';
import type { PatentApplicationType, PatentGenerationState, PatentTaskState } from '../types';

export type PatentSection = Extract<SectionId, `patent-${string}`>;
export type WorkSection = Exclude<PatentSection, 'patent-projects'>;
export type Navigate = (section: PatentSection) => void;
export type PatentApi = NonNullable<typeof window.yibiao>['patentGeneration'];

export const applicationLabels: Record<PatentApplicationType, string> = {
  invention: '发明', 'utility-model': '实用新型', design: '外观设计', unknown: '待确认',
};

export function patentApi(): PatentApi {
  const api = window.yibiao?.patentGeneration;
  if (!api) throw new Error('专利服务尚未就绪，请重新打开客户端。');
  return api;
}

export function errorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

export function taskInProgress(task?: PatentTaskState) {
  return !!task && ['running', 'pausing', 'stopping'].includes(task.status);
}

export function resumeSection(state: PatentGenerationState): WorkSection {
  if (state.task?.type === 'patent-mining' && (taskInProgress(state.task) || state.task.status === 'paused')) return 'patent-mining';
  if (state.stage === 'prior-art') return 'patent-prior-art';
  if (state.stage === 'iteration' && (state.revisionInstruction || taskInProgress(state.task))) return 'patent-iteration';
  if (state.activeDraftId || state.selectedPatentPointId) return 'patent-disclosure';
  return 'patent-mining';
}

export function selectedPoint(state: PatentGenerationState) {
  return state.miningResult.find(point => point.id === state.selectedPatentPointId);
}

export function currentDraft(state: PatentGenerationState) {
  return state.disclosureDrafts.find(item => item.id === state.activeDraftId);
}

export function hasUnrelatedAnalysis(state: PatentGenerationState) {
  return !!state.priorArtMarkdown && !!state.priorArtPointId && state.priorArtPointId !== state.selectedPatentPointId;
}

export function scanCounts(state: PatentGenerationState) {
  const total = Number(state.scanSummary.match(/可扫描文件[：:]\s*(\d+)/)?.[1]);
  const included = state.materials.length || Number(state.scanSummary.match(/纳入分析文件[：:]\s*(\d+)/)?.[1]);
  return { total: total || 0, included: included || 0 };
}
