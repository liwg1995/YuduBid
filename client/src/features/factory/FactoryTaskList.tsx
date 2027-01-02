import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useState } from 'react';
import type { FactoryStatus, FactoryTaskSummary } from '../../shared/types/factory';
import type { FactorySectionId } from '../../shared/types/navigation';

const statusNames: Record<FactoryStatus, string> = {
  ready: '待运行', running: '运行中', pausing: '正在暂停', paused: '已暂停',
  waiting: '待确认', failed: '运行中断', completed: '已验收',
};

export default function FactoryTaskList({ tasks, section, onOpen }: {
  tasks: FactoryTaskSummary[];
  section: FactorySectionId;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('updated');
  const [bundledOnly, setBundledOnly] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const visible = tasks.filter((task) => (!term || task.title.toLocaleLowerCase().includes(term))
    && (status === 'all' || task.status === status || (status === 'running' && task.status === 'pausing')) && (!bundledOnly || Boolean(task.bundleExportCount))).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt));
  const page = useCollectionPage(visible, { label: '文档任务', pageSize: 10, resetKey: JSON.stringify([section, term, status, sort, bundledOnly]) });
  return (
    <section className="factory-run-list">
      {section === 'factory-tasks' && <div className="factory-task-summary" aria-label="任务状态概览">{[['all', '全部任务'], ['waiting', '待我复核'], ['running', '运行中'], ['failed', '需要处理'], ['completed', '已验收']].map(([value, label]) => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}><span>{label}</span><strong className="yb-indicator" data-tone={status === value ? 'selected' : value === 'failed' ? 'danger' : value === 'waiting' ? 'warning' : 'neutral'}>{tasks.filter((task) => value === 'all' || task.status === value || (value === 'running' && task.status === 'pausing')).length}</strong></button>)}</div>}
      <div className="factory-catalog-toolbar">
        <div className="factory-run-filters">
          <label><span className="sr-only">搜索任务</span><input placeholder="搜索任务名称" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          {section === 'factory-tasks' && <label><span className="sr-only">运行状态</span><select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="all">全部状态</option>
            {Object.entries(statusNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>}
          {section === 'factory-archive' && <label><input type="checkbox" checked={bundledOnly} onChange={(event) => setBundledOnly(event.target.checked)} />仅已导出交付包</label>}
        </div>
        <label>排序<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="updated">最近更新</option><option value="title">任务名称</option></select></label>
        <span className="factory-field-hint">{visible.length} 项{section === 'factory-review' ? '待确认' : '任务'}</span>
      </div>
      <div className="factory-run-table-scroll">
        <table className="factory-run-table">
          <thead><tr><th>任务</th><th>状态</th><th>{section === 'factory-review' ? '待确认步骤' : '当前步骤'}</th><th>最近更新</th><th><span className="sr-only">操作</span></th></tr></thead>
          <tbody>{page.items.map((task) => (
            <tr key={task.id}>
              <td><button type="button" className="factory-task-link" onClick={() => onOpen(task.id)}><strong>{task.title}</strong></button></td>
              <td><span className="factory-status" data-status={task.status}>{statusNames[task.status]}</span></td>
              <td>{task.stage || (task.status === 'completed' ? '流程已完成' : '等待启动')}</td>
              <td><time dateTime={task.updatedAt}>{new Date(task.updatedAt).toLocaleString('zh-CN', { hour12: false })}</time></td>
              <td><button type="button" onClick={() => onOpen(task.id)}>{task.status === 'waiting' ? '查看并复核' : task.status === 'completed' ? '查看交付物' : task.status === 'ready' ? '准备并启动' : task.status === 'failed' ? '查看并重试' : task.status === 'paused' ? '查看并继续' : '查看运行'}</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {page.pagination}
      {!visible.length && <div className="factory-catalog-empty"><h2>没有匹配的任务</h2><p>调整名称或状态筛选后重试。</p>
        <button type="button" onClick={() => { setQuery(''); setStatus('all'); setBundledOnly(false); }}>清空筛选</button></div>}
    </section>
  );
}
