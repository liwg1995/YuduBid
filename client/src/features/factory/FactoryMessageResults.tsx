import type {FactoryCommandRun} from '../../shared/types/factoryProjects';

type Props = {
  runs: ReadonlyMap<string, FactoryCommandRun>;
  roles?: ReadonlyMap<string, string>;
  runId?: string;
  onOpen: (id: string, trigger: HTMLButtonElement) => void;
};

export default function FactoryMessageResults({runs, roles, runId, onOpen}: Props) {
  if (!runId && !roles?.size) return null;
  const ids = new Set<string>();
  if (runId) ids.add(runId);
  roles?.forEach((_, id) => ids.add(id));
  return <div className="factory-message-results" aria-label="此轮执行成果">
    {[...ids].map(id => {
      const run = runs.get(id);
      if (!run) return <small key={id}>此轮执行记录暂不可用</small>;
      const files = run.writtenFiles || run.events
        ?.filter(item => item.action==='write' && item.phase==='completed' && item.success!==false)
        .map(item => item.path).filter(Boolean);
      const count = new Set(files).size;
      return <button type="button" key={id} data-run-id={id} onClick={event=>onOpen(id,event.currentTarget)}>
        {ids.size > 1 ? (roles?.get(id) || '工作区执行') + ' · ' : ''}
        查看此轮成果{count ? ' · '+count+' 个写入文件' : ''}
      </button>;
    })}
  </div>;
}
