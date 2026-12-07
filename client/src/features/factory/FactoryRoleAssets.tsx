import { factorySkillDisplayName } from './factoryDisplayName';
import {useEffect,useState} from 'react';
import {PlusIcon,ReloadIcon,DrawingPinIcon,CodeIcon,ReaderIcon} from '@radix-ui/react-icons';
import FactoryResourceSurface from './FactoryResourceSurface';
import AppSwitch from '../../shared/ui/AppSwitch';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
import FactoryAssetEditor from './FactoryAssetEditor';
import FactoryConversationMore from './FactoryConversationMore';
import FactorySkillPackageDetails from './FactorySkillPackageDetails';
import type {FactoryRoleAssets as Assets,FactorySkillSummary,FactorySkillSnapshot} from '../../shared/types/factoryRoleAssets';

function SkillIcon({skill}:{skill:FactorySkillSummary}){
 return <span className="factory-skill-icon" data-category={skill.builtin?.key||'custom'} aria-hidden="true">{skill.builtin?.key==='design-taste-frontend'?<ReaderIcon/>:skill.builtin?.key==='backend-development'?<CodeIcon/>:skill.name.slice(0,1).toLocaleUpperCase()}</span>;
}
function SkillPreview({skill,busy,onToggle,onClose,inline}:{inline?:boolean;skill:FactorySkillSnapshot;busy:boolean;onToggle:()=>void;onClose:()=>void}){
 const [source,setSource]=useState(false);
 return <FactoryResourceSurface inline={inline} inlineClassName="factory-skill-preview" open title={<span className="factory-skill-preview-title"><SkillIcon skill={skill}/><span>{factorySkillDisplayName(skill.name)}<small>{skill.builtin?'内置技能':'个人技能'} · v{skill.builtin?.version||skill.revision}</small></span></span>} onOpenChange={open=>{if(!open)onClose();}} cardClassName="factory-page factory-req-dialog factory-skill-preview">
  <div className="factory-skill-preview-bar"><p>{skill.description}</p>{inline&&<button type="button" onClick={onClose}>返回技能列表</button>}<AppSwitch checked={skill.enabled!==false} disabled={busy} aria-label={'启用'+factorySkillDisplayName(skill.name)} onCheckedChange={onToggle}/></div>
  <div className="factory-skill-preview-content"><div className="factory-skill-preview-tabs"><strong>技能指令</strong><button type="button" aria-pressed={source} onClick={()=>setSource(!source)}>{source?'阅读预览':'查看原文'}</button></div>{source?<pre>{skill.content}</pre>:<MarkdownRenderer allowRawHtml={false}>{skill.content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'')}</MarkdownRenderer>}
   <FactorySkillPackageDetails id={skill.id} revision={skill.revision} files={skill.files}/>
   {skill.builtin&&<section className="factory-skill-provenance"><strong>来源与版本</strong><MarkdownRenderer allowRawHtml={false}>{'['+skill.builtin.key+']('+skill.builtin.source+') · '+skill.builtin.license+'\n\n版本 '+skill.builtin.version+' · 提交 `'+skill.builtin.commit.slice(0,12)+'`'}</MarkdownRenderer></section>}
  </div>
 </FactoryResourceSurface>;
}
export default function FactoryRoleAssets({onClose,inline=false,onDirty}:{onClose?:()=>void;inline?:boolean;onDirty?:(dirty:boolean)=>void}){
 const api=window.yibiao!.factory,{showToast}=useToast(),{confirm}=useAppDialog();
 const [assets,setAssets]=useState<Assets>({skills:[],mcpServers:[]}),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[preview,setPreview]=useState<FactorySkillSnapshot>(),[editor,setEditor]=useState<{kind:'skill'|'mcp';id?:string}>();
 async function refresh(){setLoading(true);try{setAssets(await api.roleAssetsList());}catch(error){showToast(String(error),'error');}finally{setLoading(false);}}
 useEffect(()=>{void refresh();},[]);
 async function change(skill:FactorySkillSummary,patch:{enabled?:boolean;pinned?:boolean}){setBusy(true);try{setAssets(await api.roleSkillState({id:skill.id,expectedRevision:skill.revision,...patch}));setPreview(value=>value?.id===skill.id?{...value,...patch}:value);}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 async function open(skill:FactorySkillSummary){setBusy(true);try{setPreview({...await api.roleAssetGet({kind:'skill',id:skill.id}),enabled:skill.enabled});}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 async function remove(skill:FactorySkillSummary){if(!await confirm({title:'卸载“'+factorySkillDisplayName(skill.name)+'”？',description:'新任务将不再使用此技能。已有任务保留原版本。',confirmLabel:'卸载'}))return;setBusy(true);try{await api.roleAssetRemove({kind:'skill',id:skill.id,expectedRevision:skill.revision});await refresh();showToast('技能已卸载','success');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 async function importSkill(folder:boolean){setBusy(true);try{const value=await(folder?api.roleSkillFolderImport():api.roleSkillImport());if(value){await refresh();showToast('技能已导入','success');}}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 const skills=assets.skills.filter(skill=>(skill.name+' '+factorySkillDisplayName(skill.name)+' '+skill.description).toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))||factorySkillDisplayName(a.name).localeCompare(factorySkillDisplayName(b.name)));
 if(editor)return <FactoryAssetEditor inline={inline} onDirty={onDirty} key={editor.kind+':'+editor.id} initialKind={editor.kind} initialId={editor.id} onSkills={()=>{setEditor(undefined);void refresh();}} onClose={()=>{setEditor(undefined);void refresh();}}/>;
 if(inline&&preview)return <SkillPreview inline skill={preview} busy={busy} onToggle={()=>void change(preview,{enabled:preview.enabled===false})} onClose={()=>setPreview(undefined)}/>;
 return <FactoryResourceSurface inline={inline} inlineClassName="factory-skill-library" open title="技能与 MCP" onOpenChange={open=>{if(!open&&!busy)onClose?.();}} preventClose={busy} cardClassName="factory-page factory-req-dialog factory-skill-library" actions={inline&&onClose?<button disabled={busy} onClick={onClose}>返回角色库</button>:undefined}>
  <nav className="factory-asset-tabs" aria-label="角色工具分类"><button aria-pressed="true">技能</button><button onClick={()=>setEditor({kind:'mcp'})}>MCP 服务</button></nav>
  <div className="factory-skill-library-body" aria-busy={busy||loading}>
   <header className="factory-skill-library-tools"><h2>已安装 <small>{assets.skills.length}</small></h2><input type="search" aria-label="搜索技能" placeholder="搜索技能" value={query} onChange={event=>setQuery(event.target.value)}/><button type="button" className="factory-skill-refresh" title="刷新技能" aria-label="刷新技能" disabled={busy||loading} onClick={()=>void refresh()}><ReloadIcon/></button><FactoryConversationMore label="添加技能" trigger={<><PlusIcon/>添加</>}><button disabled={busy} onClick={()=>setEditor({kind:'skill'})}><PlusIcon/>新建技能</button><button disabled={busy} onClick={()=>void importSkill(true)}>导入技能目录</button><button disabled={busy} onClick={()=>void importSkill(false)}>导入 Markdown</button>{assets.availableSkills?.map(skill=><button key={skill.key} disabled={busy} onClick={()=>{setBusy(true);void api.roleSkillRestore({key:skill.key}).then(setAssets).catch(error=>showToast(String(error),'error')).finally(()=>setBusy(false));}}>安装 {factorySkillDisplayName(skill.name)}</button>)}</FactoryConversationMore></header>
   {loading?<p className="factory-reading-label" role="status">正在读取技能…</p>:<div className="factory-skill-grid">{skills.map(skill=><article className="factory-skill-card" data-enabled={skill.enabled!==false} key={skill.id}>
    <button type="button" className="factory-skill-card-open" disabled={busy} onClick={()=>void open(skill)} aria-label={'预览'+factorySkillDisplayName(skill.name)}><SkillIcon skill={skill}/><span><strong title={factorySkillDisplayName(skill.name)}>{factorySkillDisplayName(skill.name)}</strong><small title={skill.description}>{skill.description}</small><em>{skill.pinned&&<DrawingPinIcon/>}{skill.builtin?'内置 · 默认开发技能':'个人技能'}{skill.enabled===false?' · 已停用':''}</em></span></button>
    <div className="factory-skill-card-controls"><FactoryConversationMore label={factorySkillDisplayName(skill.name)+'操作'}><button disabled={busy} onClick={()=>void open(skill)}>预览</button>{!skill.builtin&&<button disabled={busy} onClick={()=>setEditor({kind:'skill',id:skill.id})}>编辑</button>}<button disabled={busy} onClick={()=>void change(skill,{pinned:!skill.pinned})}>{skill.pinned?'取消置顶':'置顶'}</button><button className="factory-skill-uninstall" disabled={busy} onClick={()=>void remove(skill)}>卸载</button></FactoryConversationMore><AppSwitch checked={skill.enabled!==false} disabled={busy} aria-label={'启用'+factorySkillDisplayName(skill.name)} onCheckedChange={enabled=>void change(skill,{enabled})}/></div>
   </article>)}</div>}{!loading&&!skills.length&&<p className="factory-skill-empty">{query?'没有匹配的技能':'还没有安装技能'}</p>}
  </div>{preview&&<SkillPreview skill={preview} busy={busy} onToggle={()=>void change(preview,{enabled:preview.enabled===false})} onClose={()=>setPreview(undefined)}/>}
 </FactoryResourceSurface>;
}
