import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import { Pencil1Icon, PlusIcon, TrashIcon } from '@radix-ui/react-icons';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import CollectionPagination from '../../../shared/ui/CollectionPagination';
import EmptyState from '../../../shared/ui/EmptyState';
import { ProjectHeader, ProjectMenu } from '../components/ProjectManagementShell';
import { builtInProjectTypes } from '../model/projectManagementPageModel';
import type { ProjectManagementDictionaries } from '../types';
import '../projectManagement.css';

type Kind = keyof ProjectManagementDictionaries;
const views = [{ value: 'projectTypes', label: '项目类型' }, { value: 'projectGroups', label: '项目分组' }] as const;
const perPage = 30;

export default function ProjectTypesPage() {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [kind, setKind] = useState<Kind>('projectTypes');
  const [data, setData] = useState<ProjectManagementDictionaries>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const search = useDeferredValue(query.trim().toLowerCase());
  const formId = useId();
  const label = kind === 'projectTypes' ? '类型' : '分组';
  const items = data?.[kind];
  const name = draft.trim();
  const duplicate = name !== editing && items?.includes(name);
  const canSave = !busy && name && !duplicate && name !== editing;

  useEffect(() => {
    if (!window.yibiao?.projectManagement) { setError('请在桌面客户端中打开项目协作'); return; }
    let alive = true;
    window.yibiao!.projectManagement.readDictionaries().then(result => {
      if (alive) setData(result);
    }).catch(reason => { if (alive) setError(reason instanceof Error ? reason.message : '读取项目分类失败'); });
    return () => { alive = false; };
  }, [retry]);

  const { custom, builtIn } = useMemo(() => {
    const custom: string[] = [];
    const builtIn: string[] = [];
    for (const item of items || []) {
      if (!item.toLowerCase().includes(search)) continue;
      if (kind === 'projectTypes' && builtInProjectTypes.includes(item)) builtIn.push(item);
      else custom.push(item);
    }
    return { custom, builtIn };
  }, [items, kind, search]);
  const current = Math.min(page, Math.max(1, Math.ceil(custom.length / perPage)));

  function edit(value = '') {
    setDraft(value);
    setEditing(value);
  }

  async function update(values: string[]) {
    setBusy(true);
    try {
      setData(await window.yibiao!.projectManagement.saveDictionary({ kind, items: values }));
      setEditing(null);
      if (name && editing !== null) {
        if (!name.toLowerCase().includes(query.trim().toLowerCase())) setQuery('');
        if (!editing) setPage(1);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败，请重试', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(value: string) {
    if (!items || busy || !await confirm({
      title: `移除${label}？`, description: `“${value}”将从可选项中移除，已保存的项目不受影响。`,
      danger: true, confirmLabel: '确认移除',
    })) return;
    await update(items.filter(item => item !== value));
  }

  if (error) return <WorkspaceLoadError message={error} onRetry={() => { setError(''); setRetry(n => n + 1); }} />;
  if (!items) return <WorkspaceLoading title="正在读取项目分类" />;
  return <div className="pm-index pm-categories">
    <ProjectHeader title={<WorkspaceViewControl label="分类管理" value={kind} options={views}
      onChange={next => { if (!busy) { setKind(next); setQuery(''); setPage(1); } }} />}
      search={query} placeholder={`搜索${label}名称`} onSearch={value => { setQuery(value); setPage(1); }}
      actions={<button type="button" className="primary-action" disabled={busy} onClick={() => edit()}><PlusIcon />新增{label}</button>} />
    <div className="pm-sheet pm-index-body">
      {custom.length || builtIn.length ? <>
        <div className="pm-index-scroll" key={`${kind}-${current}-${search}`}>
          {custom.length > 0 && <h2 className="pm-column-labels">
            {kind === 'projectTypes' ? '自定义类型' : '分组名称'} <span className="yb-figure" data-tone="accent">({custom.length})</span>
          </h2>}
          {custom.slice((current - 1) * perPage, current * perPage).map(item =>
            <div key={item} className="pm-category-row">
              <span>{item}</span>
              <ProjectMenu label={`管理${item}`} disabled={busy} actions={[
                { label: '重命名', icon: <Pencil1Icon />, run: () => edit(item) },
                { label: '移除', danger: true, icon: <TrashIcon />, run: () => void remove(item) },
              ]} />
            </div>)}
          {builtIn.length > 0 && <>
            <h2 className="pm-column-labels">内置类型 <span className="yb-figure" data-tone="accent">({builtIn.length})</span></h2>
            <ul className="pm-built-ins" aria-label="内置类型">{builtIn.map(item => <li key={item}>{item}</li>)}</ul>
          </>}
        </div>
        <CollectionPagination page={current} pageSize={perPage} total={custom.length} onChange={setPage} />
      </> : search ? <EmptyState title={`没有找到匹配的${label}`}>
        <button type="button" className="secondary-action" onClick={() => setQuery('')}>清空搜索</button>
      </EmptyState> : <EmptyState title={`还没有项目${label}`} hint="可按地区或团队建立分组，也可以在项目档案里直接添加。" />}
    </div>
    {editing !== null && <AppDialog open title={`${editing ? '重命名' : '新增'}${label}`} cardClassName="pm-dialog pm-category-dialog"
      description={editing ? '仅修改可选项，已保存的项目保留原名称。' : <span className="pm-visually-hidden">可在项目档案中选择。</span>}
      preventClose={busy} onOpenChange={open => { if (!open) setEditing(null); }} actions={<>
        <button type="button" className="secondary-action" disabled={busy} onClick={() => setEditing(null)}>取消</button>
        <button type="submit" form={formId} className="primary-action" disabled={!canSave}>{editing ? '保存' : '添加'}</button>
      </>}>
      <form className="pm-form" id={formId} onSubmit={event => {
        event.preventDefault();
        if (canSave) void update(editing ? items.map(item => item === editing ? name : item) : [name, ...items]);
      }}>
        <label className="pm-field pm-wide">
          <span>{label}名称</span>
          <input autoFocus required maxLength={80} value={draft} disabled={busy} aria-invalid={Boolean(duplicate)}
            onChange={event => setDraft(event.target.value)} placeholder={kind === 'projectTypes' ? '例如，平台升级' : '例如，华东片区'} />
        </label>
        {duplicate && <span className="pm-wide pm-warning" role="alert">这个{label}名称已存在</span>}
      </form>
    </AppDialog>}
  </div>;
}
