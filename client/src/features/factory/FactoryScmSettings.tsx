import { useEffect, useState } from 'react';
import type { FactoryRepositoryDelivery, FactoryScmProvider, FactoryScmSavedConnection } from '../../shared/types/factoryRequirements';
import GitPlatformIcon from '../../shared/ui/GitPlatformIcon';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryPlatformSelect from './FactoryPlatformSelect';
const scmNames: Record<FactoryScmProvider, string> = { git: '通用Git（仅推送分支）', github: 'GitHub / GitHub Enterprise', gitlab: 'GitLab（含私有部署）', gitcode: 'GitCode', gitee: 'Gitee', gitea: 'Gitea / Forgejo兼容服务' };
export default function FactoryScmSettings({ id, targetId, delivery, disabled, onBusyChange }: { targetId?: string; onBusyChange: (busy: boolean) => void; id: string; delivery: FactoryRepositoryDelivery; disabled: boolean }) {
  const { showToast } = useToast();
  const savedProvider = delivery.scm?.provider || delivery.platform || 'git';
  const [provider, setProvider] = useState<FactoryScmProvider>(savedProvider);
  const [webUrl, setWebUrl] = useState(delivery.scm?.webUrl || delivery.webUrl || '');
  const [repository, setRepository] = useState(delivery.scm?.repository || delivery.repository || '');
  const [token, setToken] = useState(''); const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const [connections, setConnections] = useState<FactoryScmSavedConnection[]>([]);
  const [selectedConnection, setSelectedConnection] = useState('');
  const locked = Boolean(delivery.pullRequestUrl);
  const reusable = connections.filter(item => !locked || item.provider === delivery.scm?.provider && item.apiBaseUrl === delivery.scm?.apiBaseUrl && item.repository === delivery.scm?.repository);
  const selected = reusable.find(item => item.id === selectedConnection);
  useEffect(() => {
    let cancelled = false;
    void window.yibiao!.factory.repositoryConnections({ id, targetId }).then(values => { if (!cancelled) setConnections(values); }).catch(error => { if (!cancelled) showToast(String(error), 'error'); });
    return () => { cancelled = true; };
  }, [id, targetId, showToast]);
  async function reuse() {
    setBusy(true); onBusyChange(true);
    try {
      const result = await window.yibiao!.factory.repositoryUseConnection({ id, targetId, connectionId: selectedConnection });
      setProvider(result.scm!.provider); setWebUrl(result.scm!.webUrl || ''); setRepository(result.scm!.repository); setToken('');
      setMessage('已应用此仓库的已保存连接。可检测访问权限后继续。');
    } catch (error) { showToast(String(error), 'error'); }
    finally { setBusy(false); onBusyChange(false); }
  }
  async function save() { setBusy(true); onBusyChange(true); try { await window.yibiao!.factory.repositoryConfigure({ id, targetId, provider, webUrl, repository, token: token || undefined }); setConnections(await window.yibiao!.factory.repositoryConnections({ id, targetId })); setSelectedConnection(''); setToken(''); setMessage('连接已保存。可检测仓库访问，再选择是否创建PR/MR。'); } catch (error) { showToast(String(error), 'error'); } finally { setBusy(false); onBusyChange(false); } }
  async function test() { setBusy(true); onBusyChange(true); try { setMessage((await window.yibiao!.factory.repositoryTestConnection({ id, targetId })).message); } catch (error) { showToast(String(error), 'error'); } finally { setBusy(false); onBusyChange(false); } }
  return <details className="factory-scm-settings"><summary>平台连接 · <GitPlatformIcon provider={savedProvider} size={14} />{scmNames[savedProvider]} · {delivery.scm ? '已保存' : delivery.github ? '可沿用gh登录' : delivery.platform === 'git' ? '仅Git推送，可选平台API' : '尚未配置API'}</summary><div>
    {connections.length > 0 && <div className="factory-scm-reuse">
      <label>复用此仓库连接
        <FactoryPlatformSelect aria-label="已保存仓库连接" provider={selected?.projectId ? undefined : selected?.provider}
          value={selectedConnection} disabled={disabled || busy} onChange={event => setSelectedConnection(event.target.value)}>
          <option value="">选择已保存连接</option>
          {reusable.map(item => <option key={item.id} value={item.id}>{scmNames[item.provider]} · {item.repository || '本地仓库'}{item.savedAt ? ' · ' + new Date(item.savedAt).toLocaleDateString() : ''}</option>)}
        </FactoryPlatformSelect>
      </label>
      <button type="button" disabled={disabled || busy || !selectedConnection} onClick={() => void reuse()}>应用连接</button>
    </div>}
    {locked && <p className="factory-field-hint">此交付已关联PR/MR，平台和仓库固定；令牌失效时可在此更新，其他交付保留原连接。</p>}
    <p className="factory-field-hint">Git推送沿用本机Git认证；创建PR/MR需配置对应平台API。私有服务可填写域名、端口和部署子路径。</p>
    <label>仓库平台
      <FactoryPlatformSelect aria-label="仓库平台" provider={provider} value={provider} disabled={disabled || busy || locked}
        onChange={event => { setProvider(event.target.value as FactoryScmProvider); setToken(''); setMessage(''); }}>
        {Object.entries(scmNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </FactoryPlatformSelect>
    </label>
    {provider !== 'git' && <><div className="factory-setup-fields" data-paired="true"><label>服务地址<input aria-label="仓库服务地址" disabled={disabled || busy || locked} value={webUrl} placeholder="https://git.example.com" onChange={event => setWebUrl(event.target.value)} /></label><label>仓库路径<input aria-label="仓库API路径" disabled={disabled || busy || locked} value={repository} placeholder="group/repo" onChange={event => setRepository(event.target.value)} /></label></div><label>访问令牌<input type="password" autoComplete="new-password" aria-label="仓库访问令牌" disabled={disabled || busy} value={token} placeholder={delivery.scm?.hasToken ? '留空保留当前连接令牌' : '仅用于此仓库的平台API'} onChange={event => setToken(event.target.value)} /></label>{webUrl.startsWith('http:') && <p className="factory-field-hint">当前地址使用HTTP，令牌会通过明文连接传输。</p>}<p className="factory-field-hint">令牌由系统密钥服务加密保存，不回显。Gitea等服务的草稿能力取决于部署版本；提交结果会标明实际状态。</p></>}
    <div className="factory-repository-actions"><small role="status">{message || '保存配置不会推送代码或创建合并请求。'}</small><div><button type="button" disabled={disabled || busy || !delivery.scm} onClick={() => void test()}>检测已保存连接</button><button type="button" disabled={disabled || busy} onClick={() => void save()}>保存连接</button></div></div>
  </div></details>;
}
