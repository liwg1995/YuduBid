// Main 在预览和实际启动时都核对资料。跳过选择只随本次请求传递。
import type { UnavailableReferences } from '../../../shared/types/contracts/technicalPlan';

type GenerationMethod = 'startOutlineGeneration' | 'startGlobalFactsGeneration' | 'startContentGeneration' | 'retryContentGeneration';
export type LaunchGeneration = (method: GenerationMethod, payload: Record<string, unknown>) => Promise<boolean>;

type Accept = (description: string) => Promise<boolean>;

function unavailable(value: unknown): value is UnavailableReferences {
  return !!value && typeof value === 'object' && 'unavailableReferences' in value;
}

export async function withReferenceCheck<T>(
  run: (skipReferenceIds: string[]) => Promise<T | UnavailableReferences>,
  accept: Accept,
  existing: string[] = [],
) {
  let skipReferenceIds = existing;
  let result = await run(skipReferenceIds);
  if (unavailable(result)) {
    const issues = result.unavailableReferences.filter(row => !skipReferenceIds.includes(row.id));
    const rows = issues.map(row => `${row.name}（${row.reason}）`);
    if (!await accept(`${rows.join('、')}。继续后仅在本次任务中跳过这些资料。`)) return null;
    skipReferenceIds = [...existing, ...issues.map(row => row.id)];
    result = await run(skipReferenceIds);
    if (unavailable(result)) throw Error('参考资料又发生了变化，请重新核对。');
  }
  return { result, skipReferenceIds };
}

export async function launchGeneration(method: GenerationMethod, payload: Record<string, unknown>, accept: Accept) {
  const api = window.yibiao?.tasks;
  if (method === 'retryContentGeneration' && !api?.retryContentGeneration) {
    throw Error('当前后台还不支持单独重试。请在正在运行的任务结束后重启客户端。');
  }
  if (!api) throw Error('后台任务服务不可用，请重启客户端。');
  const checked = await withReferenceCheck(
    ids => api[method]({ ...payload, checkReferences: true, skipReferenceIds:ids }),
    accept,
    Array.isArray(payload.skipReferenceIds) ? payload.skipReferenceIds : [],
  );
  return checked !== null && checked.result !== null;
}
