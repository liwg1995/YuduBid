import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRightIcon, FileIcon, Link2Icon, MagnifyingGlassIcon, PlusIcon } from '@radix-ui/react-icons';
import type { FactoryScmProvider, FactoryScmSavedConnection } from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import GitPlatformIcon from '../../shared/ui/GitPlatformIcon';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import FactoryGithubPicker from './FactoryGithubPicker';
import FactoryPlatformSelect from './FactoryPlatformSelect';
import FactoryResourceSurface from './FactoryResourceSurface';

const names: Record<FactoryScmProvider, string> = {
  git: '通用 Git', github: 'GitHub', gitlab: 'GitLab（含私有部署）',
  gitcode: 'GitCode', gitee: 'Gitee', gitea: 'Gitea / Forgejo',
};

type Draft = {
  connectionId?: string;
  kind: 'remote' | 'local';
  remote: string;
  local?: { id: string; root: string };
  provider: FactoryScmProvider;
  web: string;
  repository: string;
  token: string;
  useGithubAccount: boolean;
};

const initialDraft: Draft = {
  kind: 'remote', remote: '', provider: 'git', web: '', repository: '', token: '', useGithubAccount: false,
};

export default function FactoryGitManager({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const api = window.yibiao!.factory;
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [items, setItems] = useState<FactoryScmSavedConnection[]>([]);
  const load = useFactoryResourceLoad(api.gitConnections, setItems);
  const { loading } = load;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState(initialDraft);
  const [original, setOriginal] = useState(initialDraft);
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | 'browse'>();
  const [errors, setErrors] = useState<string[]>([]);
  const [step, setStep] = useState<'source' | 'github' | 'form'>();
  const dialogBody = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!step) return;
    dialogBody.current?.querySelector<HTMLElement>('[data-step-focus]')?.focus({ preventScroll: true });
  }, [step]);
  const { connectionId, kind, remote, local, provider, web, repository, token, useGithubAccount } = draft;
  const dirty = draft !== original;
  const githubImport = !connectionId && useGithubAccount;
  const remotes = [...new Set(remote.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
  const queryText = query.trim().toLowerCase();
  const visibleItems = items.filter(item =>
    [item.remote, item.repository, names[item.provider], item.projectId && '仅本地'].join(' ').toLowerCase().includes(queryText),
  );
  const page = useCollectionPage(visibleItems, {label: '已保存仓库', pageSize: 8, resetKey: queryText, compact: true});

  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  function update(value: Partial<Draft>) {
    setDraft(current => ({ ...current, ...value }));
    setErrors([]);
  }

  function reset() {
    setDraft(initialDraft);
    setOriginal(initialDraft);
    setErrors([]);
  }

  async function confirmDiscard() {
    return !dirty || await confirm({
      title: '仓库连接尚未保存',
      description: '放弃本次填写或选择的仓库？',
      confirmLabel: '放弃输入',
    });
  }

  async function close() {
    if (busy || !await confirmDiscard()) return;
    reset();
    setStep(undefined);
  }

  function chooseSource(source: 'github' | 'local' | 'remote') {
    const value: Draft = { ...initialDraft, kind: source === 'local' ? 'local' : 'remote' };
    setDraft(value);
    setOriginal(value);
    setErrors([]);
    setStep(source === 'github' ? 'github' : 'form');
  }

  async function browseLocal() {
    setBusy('browse');
    try {
      const value = await api.projectOpen();
      if (value) update({ local: { id: value.id, root: value.root } });
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setBusy(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (kind === 'local' ? !local : !remotes.length)) return;
    setBusy('save');
    setErrors([]);
    const values = kind === 'local' ? [undefined] : remotes;
    const failures: string[] = [];
    const failedRemotes: string[] = [];

    try {
      for (const [index, address] of values.entries()) {
        try {
          await api.gitSave({
            connectionId,
            projectId: kind === 'local' ? local?.id : undefined,
            remote: address,
            provider: kind === 'local' ? 'git' : provider,
            webUrl: web.trim() || undefined,
            repository: values.length === 1 ? repository.trim() || undefined : undefined,
            token: token || undefined,
            useGithubAccount,
          });
        } catch (error) {
          failures.push(values.length > 1 ? `第 ${index + 1} 项 · ${String(error)}` : String(error));
          if (address) failedRemotes.push(address);
        }
      }
      const saved = values.length - failures.length;
      if (!failures.length) {
        reset();
        setStep(undefined);
      }
      else {
        if (saved) setDraft(current => ({ ...current, remote: failedRemotes.join('\n'), repository: '' }));
        setErrors(failures);
      }
      if (saved) {
        setSelected(current => current.filter(id => id !== connectionId));
        showToast(failures.length ? `已保存 ${saved} 项，${failures.length} 项需要修改后重试。` : `已保存 ${saved} 项仓库连接。`, failures.length ? 'info' : 'success');
        setItems(await api.gitConnections());
      }
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setBusy(undefined);
    }
  }

  async function edit(item: FactoryScmSavedConnection) {
    if (connectionId === item.id) return;
    if (dirty && !await confirm({
      title: '替换当前输入？', description: '切换仓库会丢弃当前输入。', confirmLabel: '开始编辑',
    })) return;
    const value: Draft = {
      ...initialDraft,
      connectionId: item.id,
      kind: item.projectId ? 'local' : 'remote',
      local: item.projectId ? { id: item.projectId, root: item.remote || '' } : undefined,
      provider: item.provider,
      remote: item.projectId ? '' : item.remote || '',
      web: item.webUrl || '',
      repository: item.repository,
    };
    setDraft(value);
    setOriginal(value);
    setErrors([]);
    setStep('form');
  }

  async function remove() {
    if (!await confirm({
      title: '移出所选连接？',
      description: '所选连接将从配置列表移出，历史交付仍可读取连接快照。',
      confirmLabel: '移出列表',
    })) return;
    setBusy('remove');
    const removed: string[] = [];
    try {
      for (const id of selected) {
        await api.gitRemove({ connectionId: id });
        removed.push(id);
      }
      showToast('所选连接已移出列表。', 'success');
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      if (connectionId && removed.includes(connectionId)) reset();
      setSelected(current => current.filter(id => !removed.includes(id)));
      try { setItems(await api.gitConnections()); }
      catch (error) { showToast(String(error), 'error'); }
      finally { setBusy(undefined); }
    }
  }

  async function test() {
    setBusy('test');
    try {
      for (const connectionId of selected) {
        let message: string;
        try { message = (await api.gitTest({ connectionId })).message; }
        catch (error) { message = String(error); }
        setResults(current => ({ ...current, [connectionId]: message }));
      }
    } finally {
      setBusy(undefined);
    }
  }

  async function fillFromGithub(repositories: { name: string; url: string }[]) {
    if (connectionId && remote.trim() && !await confirm({
      title: '替换已填写的仓库？',
      description: '选择的 GitHub 仓库将替换当前克隆地址及平台凭据。',
      confirmLabel: '选用仓库',
    })) return false;
    const addresses = [...new Set(repositories.map(item => item.url))];
    update({
      provider: 'github', remote: addresses.join('\n'), web: 'https://github.com',
      repository: addresses.length === 1 ? repositories[0].name : '',
      useGithubAccount: true, token: '',
    });
    setStep('form');
    return true;
  }

  const formTitle = connectionId ? '编辑仓库连接'
    : githubImport ? '确认添加 GitHub 仓库'
    : kind === 'local' ? '选用本地 Git 仓库' : '输入远程地址';
  const saveLabel = busy === 'save' ? '正在保存…' : connectionId ? '保存修改'
    : remotes.length > 1 ? `保存 ${remotes.length} 个仓库` : '保存仓库';

  return <FactoryResourceSurface inline open title="Git 仓库" description="添加本地或远程仓库，检测通过后即可在项目中选用。">
    <div className="factory-git-manager-body">
      <section aria-label="已保存仓库">
        <div className="factory-git-list-heading">
          <h3>已保存仓库 <small className="yb-indicator" data-tone="accent">{items.length}</small></h3>
          <button type="button" className="factory-primary" disabled={Boolean(busy) || loading || Boolean(load.error)} onClick={() => setStep('source')}>
            <PlusIcon aria-hidden="true"/>添加仓库
          </button>
        </div>
        <div className="factory-resource-search">
          <MagnifyingGlassIcon aria-hidden="true"/>
          <input aria-label="搜索已保存仓库" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索名称、平台或地址"/>
        </div>
        {Boolean(selected.length) && <div className="factory-git-list-tools">
          <span>已选择 {selected.length} 项</span><button type="button" disabled={Boolean(busy)} onClick={() => setSelected([])}>取消选择</button>
          <div>
            <button type="button" disabled={Boolean(busy) || !selected.length} onClick={() => void test()}>{busy === 'test' ? '检测中…' : '检测连接'}</button>
            <button type="button" disabled={Boolean(busy) || !selected.length} onClick={() => void remove()}>{busy === 'remove' ? '移出中…' : '移出所选'}</button>
          </div>
        </div>}
        <div className="factory-git-managed-list">
          {page.items.map(item => <article className="factory-git-managed-row" data-editing={connectionId === item.id} key={item.id}>
            <input type="checkbox" aria-label={'选择连接 ' + (item.remote || item.repository)} checked={selected.includes(item.id)} disabled={Boolean(busy)} onChange={event => {
              setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id));
            }}/>
            <div>
              <strong>{item.repository || '本地仓库'}</strong>
              <small>{item.projectId ? '仅本地' : <><GitPlatformIcon provider={item.provider} size={14} />{names[item.provider]}</>} · {item.remote}</small>
              {results[item.id] && <small role="status">{results[item.id]}</small>}
            </div>
            <button type="button" disabled={Boolean(busy)} aria-pressed={connectionId === item.id} onClick={() => void edit(item)}>{connectionId === item.id ? '编辑中' : '编辑连接'}</button>
          </article>)}
          {load.error ? <FactoryReadState label="仓库连接" {...load}/> : !visibleItems.length && <p className="factory-resource-empty" role="status">{loading ? '正在读取仓库连接…' : items.length ? '没有符合搜索条件的仓库。' : '还没有保存的仓库。'}</p>}
        </div>
        {page.pagination}
      </section>
    </div>
    <AppDialog open={Boolean(step)} onOpenChange={open => { if (!open) void close(); }}
      title={step === 'source' ? '选择仓库来源' : step === 'github' ? '选择 GitHub 仓库' : formTitle}
      description={step === 'source' ? '选用已有仓库，供项目和交付时选择。' : undefined}
      cardClassName="factory-page factory-req-dialog factory-git-dialog"
      preventClose={Boolean(busy)} actions={<>
        {step !== 'source' && (step === 'github' || !connectionId) && <button type="button" disabled={Boolean(busy)} onClick={async () => {
          if (step === 'github' && connectionId) { setStep('form'); return; }
          if (!await confirmDiscard()) return;
          reset();
          setStep(githubImport ? 'github' : 'source');
        }}>{step === 'github' && connectionId ? '返回编辑' : githubImport ? '重新选择' : '返回选择来源'}</button>}
        <button type="button" disabled={Boolean(busy)} onClick={() => void close()}>取消</button>
        {step === 'form' && <button type="submit" form="factory-git-connection-form" className="factory-primary"
          disabled={Boolean(busy) || (kind === 'local' ? !local : !remotes.length)}>{saveLabel}</button>}
      </>}>
      <div ref={dialogBody} className="factory-git-dialog-body">
        {step === 'source' && <div className="factory-git-sources">
          <button type="button" data-step-focus onClick={() => chooseSource('github')}>
            <GitPlatformIcon provider="github" size={18} /><span><strong>从 GitHub 选择</strong><small>浏览已授权账号中的仓库，支持多选。</small></span><ChevronRightIcon aria-hidden="true"/>
          </button>
          <button type="button" onClick={() => chooseSource('local')}>
            <FileIcon aria-hidden="true"/><span><strong>选择本地 Git 目录</strong><small>选取电脑上已有的仓库。</small></span><ChevronRightIcon aria-hidden="true"/>
          </button>
          <button type="button" onClick={() => chooseSource('remote')}>
            <Link2Icon aria-hidden="true"/><span><strong>手动输入克隆地址</strong><small>适用 GitLab、Gitee、其他平台或私有服务。</small></span><ChevronRightIcon aria-hidden="true"/>
          </button>
        </div>}
        {step === 'github' && <FactoryGithubPicker single={Boolean(connectionId)} disabled={Boolean(busy)} onSelect={fillFromGithub}/>}
        {step === 'form' && <form id="factory-git-connection-form" onSubmit={event => void save(event)}>
        {errors.length > 0 && <div className="factory-git-errors" role="alert">
          <strong>以下连接未保存</strong>
          <ul>{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
        </div>}
        {connectionId && <label>仓库位置
          <select aria-label="仓库位置" disabled={Boolean(busy)} value={kind} onChange={event => {
            update({ ...initialDraft, connectionId, kind: event.target.value as Draft['kind'] });
          }}>
            <option value="remote">远程 Git 仓库</option>
            <option value="local">仅本地 Git 仓库</option>
          </select>
        </label>}
        {githubImport ? <ul className="factory-git-import-review" tabIndex={0} data-step-focus aria-label="选中的 GitHub 仓库">
          {remotes.map(address => <li key={address}>{address.replace('https://github.com/', '').replace(/\.git$/, '')}</li>)}
        </ul> : kind === 'local' ? <div>
          <label htmlFor="factory-git-directory">本地仓库目录</label>
          <div className="factory-git-directory">
            <input id="factory-git-directory" aria-label="本地 Git 目录" readOnly value={local?.root || ''} placeholder="请选择 Git 仓库根目录"/>
            <button type="button" disabled={Boolean(busy)} onClick={() => void browseLocal()} data-step-focus>选择目录</button>
          </div>
        </div> : <>
          <label>Git 克隆地址
            {connectionId
              ? <input data-step-focus aria-label="Git克隆地址" required value={remote} disabled={Boolean(busy)} spellCheck={false} onChange={event => update({ remote: event.target.value })}/>
              : <textarea data-step-focus aria-label="Git克隆地址" required rows={4} value={remote} disabled={Boolean(busy)} spellCheck={false} autoCapitalize="none"
                placeholder={'https://git.example.com/team/repo-a.git\ngit@git.example.com:team/repo-b.git'}
                onChange={event => update({ remote: event.target.value })}/>}
            {!connectionId && <small>支持 HTTPS 和 SSH。每行填写一个地址，可一次保存多个仓库。</small>}
          </label>
          {connectionId && <button className="factory-git-open-picker" type="button" disabled={Boolean(busy)} onClick={() => setStep('github')}><GitPlatformIcon provider="github" size={15} />从 GitHub 选择仓库</button>}
          <label>平台接口
            <FactoryPlatformSelect aria-label="管理仓库平台" provider={provider} disabled={Boolean(busy)} value={provider} onChange={event => update({
              provider: event.target.value as FactoryScmProvider, useGithubAccount: false, token: '', web: '', repository: '',
            })}>
              {Object.entries(names).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </FactoryPlatformSelect>
            <small>{provider === 'git' ? '通用 Git 支持各平台地址。创建 PR 或 MR 时可选择对应平台接口。' : '同一批仓库使用同一个平台服务及访问凭据。'}</small>
          </label>
          {provider !== 'git' && <>
            <label>平台服务地址<input aria-label="平台服务地址" type="url" required disabled={Boolean(busy)} value={web}
              placeholder="https://git.example.com（可含端口和部署子路径）"
              onChange={event => update({ web: event.target.value, useGithubAccount: false })}/></label>
            {remotes.length <= 1 && <label>接口仓库路径<input aria-label="接口仓库路径" disabled={Boolean(busy)} value={repository}
              placeholder="owner/repo 或 group/subgroup/repo" onChange={event => update({ repository: event.target.value })}/>
              <small>留空时从克隆地址解析。</small>
            </label>}
            {provider === 'github' && useGithubAccount
              ? <div className="factory-git-list-tools"><small>使用已连接的 GitHub 账号。</small>
                <button type="button" disabled={Boolean(busy)} onClick={() => update({ useGithubAccount: false })}>改用访问令牌</button>
              </div>
              : <label>访问令牌<input type="password" autoComplete="new-password" aria-label="管理仓库令牌" required={!connectionId}
                disabled={Boolean(busy)} value={token} onChange={event => update({ token: event.target.value })}/>
                <small>{connectionId ? '同平台、同服务地址、同仓库时，可以留空保留原令牌。' : '令牌由系统密钥服务加密保存。'}</small>
              </label>}
          </>}
        </>}
        </form>}
      </div>
    </AppDialog>
  </FactoryResourceSurface>;
}
