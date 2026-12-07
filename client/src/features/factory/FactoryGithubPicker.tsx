import {useEffect,useState} from 'react';
import type {FactoryGithubFlow} from '../../shared/types/factoryRequirements';
import {useToast} from '../../shared/ui/ToastProvider';
type GithubRepository = { name: string; private: boolean; url: string };

export default function FactoryGithubPicker({ disabled, single, onSelect }: {
 disabled: boolean;
 single: boolean;
 onSelect: (repositories: GithubRepository[]) => Promise<boolean>;
}) {
 const api=window.yibiao!.factory,{showToast}=useToast();
 const [account,setAccount]=useState<{connected:boolean;login?:string;message?:string}>(),[flow,setFlow]=useState<FactoryGithubFlow>(),[repos,setRepos]=useState<GithubRepository[]>([]),[page,setPage]=useState(0),[more,setMore]=useState(false),[query,setQuery]=useState(''),[busy,setBusy]=useState(false);
 const [selected, setSelected] = useState<GithubRepository[]>([]);
 const [applying, setApplying] = useState(false);
 const matching = repos.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));

 async function applySelection() {
  setApplying(true);
  try {
   if (await onSelect(selected)) {
    setSelected([]);
    setPage(0);
    setQuery('');
   }
  } finally {
   setApplying(false);
  }
 }

 useEffect(() => {
  let disposed = false;
  void Promise.all([api.githubStatus(), api.githubFlow()]).then(([account, currentFlow]) => {
   if (disposed) return;
   setAccount(account);
   if (currentFlow.status === 'pending') setFlow(previous => previous ?? currentFlow);
  }).catch(error => { if (!disposed) showToast(String(error), 'error'); });
  return () => { disposed = true; };
 }, [api, showToast]);
 useEffect(()=>{if(flow?.status!=='pending')return;let disposed=false;const timer=setInterval(()=>{void api.githubFlow().then(async value=>{if(disposed)return;setFlow(value);if(value.status==='connected')setAccount(await api.githubStatus());}).catch(error=>{if(!disposed)showToast(String(error),'error');});},1500);return()=>{disposed=true;clearInterval(timer);};},[api,flow?.status,showToast]);
 async function load(next:number){setBusy(true);try{const result=await api.githubRepositories({page:next});setRepos(values=>next===1?result.repositories:[...new Map([...values,...result.repositories].map(item=>[item.name,item])).values()]);setPage(next);setMore(result.hasMore);}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 return <section className="factory-github-picker" aria-label="连接GitHub并选择仓库"><div><strong>{account?.connected?'已连接 GitHub · '+account.login:'连接 GitHub'}</strong>{account?.connected?<button type="button" data-step-focus disabled={busy||disabled} onClick={()=>void load(1)}>{busy?'正在读取…':'选择我的仓库'}</button>:<button type="button" data-step-focus disabled={disabled||flow?.status==='pending'} onClick={()=>void api.githubConnect().then(setFlow).catch(error=>showToast(String(error),'error'))}>浏览器授权连接</button>}</div><small>{account?.connected?'从已授权账号中选择要添加的仓库。':'使用本机 GitHub CLI 授权。'}</small>
 {flow?.status==='pending'&&<div role="status"><span>在 GitHub 输入授权码：{flow.userCode?<code className="factory-github-device-code" aria-label="GitHub授权码">{flow.userCode}</code>:<span>正在获取…</span>}</span>{flow.userCode&&<><button type="button" onClick={()=>void navigator.clipboard.writeText(flow.userCode!).then(()=>showToast('授权码已复制。','success')).catch(()=>showToast('请手动复制上方授权码。','info'))}>复制授权码</button><button type="button" onClick={()=>void window.yibiao!.openExternal('https://github.com/login/device')}>打开授权页</button></>}<button type="button" onClick={()=>void api.githubCancel({id:flow.id!}).then(setFlow)}>取消授权</button></div>}
 {flow?.message&&<p role="status">{flow.message}</p>}{account?.message&&!account.connected&&flow?.status!=='pending'&&<small>{account.message}</small>}
 {page > 0 && <>
  <label>搜索已加载的仓库
   <input aria-label="搜索GitHub仓库" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="仓库名或组织名"/>
  </label>
  <div className="factory-github-repositories" aria-label="GitHub 仓库列表">
   {matching.map(item => <label key={item.name}>
    <input type={single ? 'radio' : 'checkbox'} name={single ? 'github-repository' : undefined}
      checked={selected.some(repo => repo.name === item.name)} disabled={disabled || applying}
      onChange={event => {
        const checked = event.target.checked;
        setSelected(current => checked ? (single ? [item] : [...current, item]) : current.filter(repo => repo.name !== item.name));
      }}/>
    <span>{item.name}{item.private && <small>私有</small>}</span>
   </label>)}
   {!matching.length && <small>{repos.length ? '没有符合搜索条件的仓库。' : '当前账号没有可访问的仓库。'}</small>}
  </div>
  <div className="factory-git-list-tools">
   {more && <button type="button" disabled={disabled || busy || applying} onClick={() => void load(page + 1)}>加载更多仓库</button>}
   <button type="button" disabled={disabled || applying || !selected.length} onClick={() => void applySelection()}>使用所选仓库{selected.length > 0 && `（${selected.length}）`}</button>
  </div>
 </>}
 </section>;
}
