import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';
import { factoryDisplayName } from './factoryDisplayName';
import { useCallback, useEffect, useState, useId } from 'react';
import ModelConnectionStatus from '../../shared/ui/ModelConnectionStatus';
import FactoryResourceSurface from './FactoryResourceSurface';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import type { FactoryExecutionResource, FactoryExecutionDefaults } from '../../shared/types/factoryRequirements';
import type { FactoryCodingExecutor, FactoryCliExecutor } from '../../shared/types/factoryProjects';
import FactoryCodingModelSettings from './FactoryCodingModelSettings';
const api = () => window.yibiao!.factory;
export default function FactoryExecutionSettings({onClose,onDirty,inline=false,backLabel}:{onClose:()=>void;onDirty?:(dirty:boolean)=>void;inline?:boolean;backLabel?:string}) {
  const cliFormId=useId();
  const {confirm}=useAppDialog();const {showToast}=useToast();
  const [resources,setResources]=useState<FactoryExecutionResource[]>([]),[executors,setExecutors]=useState<FactoryCliExecutor[]>([]);
  const [defaults,setDefaults]=useState<FactoryExecutionDefaults>(),[saved,setSaved]=useState<FactoryExecutionDefaults>();
  const [scope,setScope]=useState<string>(),[modelDirty,setModelDirty]=useState(false),[acting,setBusy]=useState(false);
  const [modelBusy,setModelBusy] = useState(false);
  const [testingModelId, setTestingModelId] = useState<string>();
  const [modelTests, setModelTests] = useState<Record<string, { revision: number; status: 'available' | 'unavailable' }>>({});
  const [cli,setCli]=useState<{id?:string;name:string;executor:FactoryCodingExecutor;model:string;revision:number;runtime?:'native'|'docker';dockerImage?:string}>();
  const defaultsDirty=Boolean(defaults&&saved&&JSON.stringify(defaults)!==JSON.stringify(saved));
  const dirty=modelDirty||Boolean(cli)||defaultsDirty;
  useEffect(()=>{onDirty?.(dirty);return()=>onDirty?.(false);},[dirty,onDirty]);
  const read = useCallback(() => Promise.all([api().executionResources(), api().executionDefaults(), api().projectExecutors()]), []);
  const load = useFactoryResourceLoad(read, ([items, value, programs]) => {
    setResources(items);
    setDefaults(value);
    setSaved(value);
    setExecutors(programs);
  });
  const { refresh } = load;
  const busy = acting || modelBusy || load.loading;
  async function close(){if(!busy&&(!dirty||await confirm({title:'还有未保存设置',description:'放弃未保存的输入？已保存的模型与执行器配置仍保留。',confirmLabel:'放弃输入'})))onClose();}
  async function back(){if((modelDirty||cli)&&!await confirm({title:'放弃未保存配置输入？',description:'已保存的配置仍保留。',confirmLabel:'放弃输入'}))return;setScope(undefined);setCli(undefined);setModelDirty(false);await refresh();}
  async function act(action:()=>Promise<unknown>){setBusy(true);try{await action();}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
  async function remove(item:FactoryExecutionResource){if(!await confirm({title:'删除“'+item.name+'”？',description:'默认项将自动重置。已有任务保留原配置快照。',confirmLabel:'删除',danger:true}))return;await act(async()=>{await api().executionResourceRemove({id:item.id,expectedRevision:item.revision});await refresh();showToast('配置已删除','success');});}
  async function detectModel(item: FactoryExecutionResource) {
    await act(async () => {
      setTestingModelId(item.id);
      try {
        const result = await api().codingModelTest(item.id);
        if (!result.success) throw new Error(result.message);
        setModelTests((previous) => ({ ...previous, [item.id]: { revision: item.revision, status: 'available' } }));
      } catch (error) {
        setModelTests((previous) => ({ ...previous, [item.id]: { revision: item.revision, status: 'unavailable' } }));
        throw error;
      } finally {
        setTestingModelId(undefined);
      }
      await refresh();
      showToast('模型连接检测通过。', 'success');
    });
  }

  return <FactoryResourceSurface inline={inline} inlineClassName={scope?'factory-resource-model-editor':undefined} open title="模型与开发执行器" description="选择默认模型。开发任务也可以交给本机 CLI 执行。" cardClassName={'factory-page factory-req-dialog factory-execution-dialog'+(scope?' factory-req-model-dialog':'')} preventClose={busy} onOpenChange={open=>{if(!open)void close();}} actions={<>{scope||cli?<><button disabled={busy} onClick={()=>void back()}>返回配置列表</button>{cli&&<button type="submit" form={cliFormId} className="factory-primary" disabled={busy}>保存开发CLI</button>}</>:<><small className="factory-req-foot-note">已有任务和已发布标准流程保留原配置快照</small>{(!inline||backLabel)&&<button disabled={busy} onClick={()=>void close()}>{backLabel||'完成'}</button>}<button className="factory-primary" disabled={busy||!defaultsDirty} onClick={()=>void act(async()=>{const value=await api().executionDefaultsSave(defaults!);setDefaults(value);setSaved(value);showToast('软件工厂默认配置已保存。','success');})}>保存默认配置</button></>}</>}>
    {scope?<FactoryCodingModelSettings key={scope} expanded scope={scope} onDirty={setModelDirty} onBusy={setModelBusy}/>:load.loading || load.error ? <FactoryReadState label="执行配置" {...load}/>:<div className="factory-execution-body">
      {cli?<form id={cliFormId} className="factory-execution-form" onSubmit={event=>{event.preventDefault();void act(async()=>{await api().executionCliSave({id:cli.id,expectedRevision:cli.revision,name:cli.name,executor:cli.executor,model:cli.model,runtime:cli.runtime,dockerImage:cli.dockerImage});setCli(undefined);await refresh();showToast('开发CLI配置已保存，请检测程序。','success');});}}><h3>{cli.id?'编辑开发CLI':'添加开发CLI'}</h3><label>配置名称<input disabled={busy} aria-label="开发CLI配置名称" required maxLength={80} value={cli.name} onChange={event=>setCli({...cli,name:event.target.value})}/></label><label>本地程序<select disabled={busy} aria-label="开发CLI程序" value={cli.executor} onChange={event=>setCli({...cli,executor:event.target.value as FactoryCodingExecutor,runtime:'native',dockerImage:undefined})}>{executors.map(item=><option key={item.id} value={item.id}>{factoryDisplayName(item.name)}</option>)}</select></label><label>CLI模型（可选）<input disabled={busy} aria-label="开发CLI模型" value={cli.model} onChange={event=>setCli({...cli,model:event.target.value})} placeholder="留空使用本地CLI默认模型"/></label>{cli.executor==='codex'&&<><label>开发运行环境<select disabled={busy} aria-label="开发CLI运行环境" value={cli.runtime||'native'} onChange={event=>setCli({...cli,runtime:event.target.value as 'native'|'docker'})}><option value="native">本机执行（默认）</option><option value="docker">Docker容器（可选，仅开发实现）</option></select></label>{cli.runtime==='docker'&&<label>本地Docker镜像<input disabled={busy} aria-label="开发CLI Docker镜像" required value={cli.dockerImage||''} onChange={event=>setCli({...cli,dockerImage:event.target.value})}/></label>}</>}<p className="factory-field-hint">沿用本机程序的登录状态；保存后检测安装情况，模型权限仍以实际开发任务为准。</p><p className="factory-field-hint">{cli.executor==='opencode'?'角色MCP需要OpenCode 2，并使用当前模型配置和环境变量中的API Key；不会复制账号会话库。':'本机Codex、Claude、Gemini与Qwen均可绑定角色MCP，保存后需通过程序和MCP参数检测。Docker的角色MCP支持Codex。'}</p></form>:<>
      {defaults&&<section className="factory-execution-defaults"><h3>软件工厂默认配置</h3><label>默认文本模型<select disabled={busy} aria-label="默认文本模型" value={defaults.textResourceId} onChange={event=>setDefaults({...defaults,textResourceId:event.target.value})}><option value="global">沿用全局文本模型</option>{resources.filter(item=>item.kind==='model').map(item=><option key={item.id} value={item.id} disabled={!item.tested}>{factoryDisplayName(item.name)}{item.tested?'':'（待检测）'}</option>)}</select></label><label>默认开发执行器<select disabled={busy} aria-label="默认开发执行器" value={defaults.developmentResourceId} onChange={event=>setDefaults({...defaults,developmentResourceId:event.target.value})}><option value="">使用默认文本模型</option>{resources.map(item=><option key={item.id} value={item.id} disabled={!item.tested}>{factoryDisplayName(item.name)} · {item.kind==='cli'?'CLI':'文本模型'}{item.tested?'':'（待检测）'}</option>)}</select></label><p className="factory-field-hint">新配置通过检测后即可选择。单个角色可以另选模型。</p></section>}
      <section className="factory-execution-list">
        <header><h3>文本模型</h3><button disabled={busy || defaultsDirty} onClick={() => setScope(crypto.randomUUID())}>添加文本模型</button></header>
        {resources.filter((item) => item.kind === 'model').map((item) => {
          const test = modelTests[item.id];
          const status = test?.revision === item.revision ? test.status : item.tested ? 'available' : 'untested';
          return (
            <article key={item.id}>
              <div>
                <strong className="factory-resource-model-name">{factoryDisplayName(item.name)}{defaults?.textResourceId===item.id&&<span className="yb-indicator" data-tone="accent">默认文本</span>}{defaults?.developmentResourceId===item.id&&<span className="yb-indicator" data-tone="accent">默认开发</span>}</strong>
                <small>{item.modelName} · {item.baseUrl}</small>
                <small className="factory-model-connection-meta">
                  <ModelConnectionStatus status={testingModelId === item.id ? 'testing' : status} />
                  <span>v{item.revision}</span>
                </small>
              </div>
              <div className="factory-execution-row-actions">
                <button disabled={busy || defaultsDirty} onClick={() => setScope(item.id)}>编辑模型</button>
                <button disabled={busy || defaultsDirty} onClick={() => { void detectModel(item); }}>{testingModelId === item.id ? '检测中…' : '检测模型'}</button>
                <button aria-label={`删除配置：${item.name}`} disabled={busy || defaultsDirty} onClick={() => { void remove(item); }}>删除</button>
              </div>
            </article>
          );
        })}
        {!resources.some((item) => item.kind === 'model') && <p className="factory-field-hint">尚无独立模型配置。可以添加模型，也可以沿用全局文本模型。</p>}
      </section>
      <section className="factory-execution-list"><header><h3>开发CLI</h3><button disabled={busy||defaultsDirty} onClick={()=>setCli({name:'',executor:'codex',model:'',revision:0})}>添加开发CLI</button></header>{resources.filter(item=>item.kind==='cli').map(item=><article key={item.id}><div><strong className="factory-resource-model-name">{factoryDisplayName(item.name)}{defaults?.textResourceId===item.id&&<span className="yb-indicator" data-tone="accent">默认文本</span>}{defaults?.developmentResourceId===item.id&&<span className="yb-indicator" data-tone="accent">默认开发</span>}</strong><small>{item.executor} · {item.model||'CLI默认模型'}</small><small><span className="yb-indicator" data-tone={item.tested?'success':'neutral'}>{item.tested?'程序检测通过':'尚未检测'}</span>{item.message?' · '+item.message:''}</small><small>{item.mcp?.available?'角色MCP参数检测通过':item.mcp?.reason||'角色MCP尚未检测，可重新检测CLI'}</small>{!item.tested&&executors.find(program=>program.id===item.executor)?.installUrl&&<a href={executors.find(program=>program.id===item.executor)!.installUrl} target="_blank" rel="noreferrer">查看官方安装说明</a>}</div><div className="factory-execution-row-actions"><button disabled={busy||defaultsDirty} onClick={()=>setCli({id:item.id,name:item.name,executor:item.executor,model:item.model||'',revision:item.revision,runtime:item.runtime,dockerImage:item.dockerImage})}>编辑执行器</button><button disabled={busy||defaultsDirty} onClick={()=>void act(async()=>{const value=await api().executionCliTest(item.id);await refresh();showToast(value.tested?'CLI程序检测通过。':value.message||'CLI未安装，请先安装。',value.tested?'success':'error');})}>检测CLI</button><button aria-label={'删除配置：'+item.name} disabled={busy||defaultsDirty} onClick={()=>void remove(item)}>删除</button></div></article>)}{!resources.some(item=>item.kind==='cli')&&<p className="factory-field-hint">本地CLI为开发角色的可选执行方式，无需安装即可使用文本模型开发。</p>}</section>
      </>}
    </div>}
  </FactoryResourceSurface>;
}
