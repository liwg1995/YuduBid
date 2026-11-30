import FactoryMcpReviews from './FactoryMcpReviews';
import {useState} from 'react';
import FactoryRoleLibrary from './FactoryRoleLibrary';
import FactoryRoleAssets from './FactoryRoleAssets';
import FactoryGitManager from './FactoryGitManager';
import FactoryExecutionSettings from './FactoryExecutionSettings';
import './factory.css';
export default function FactoryResourcesPage(){
 const [open,setOpen]=useState('');
 const items=[['roles','角色库','定义需求、设计、开发和评审角色，绑定模型、技能与工具。'],['assets','技能与 MCP','保存可复用的工作规范，连接并检测外部工具。'],['git','Git 仓库','管理本地仓库与远端连接，供项目和交付使用。'],['models','模型与开发执行器','配置文本模型、开发 CLI 和默认执行方式。']];
 return <section className="factory-page factory-resources-page"><header className="factory-header"><div><h1>资源与配置</h1></div><FactoryMcpReviews pendingOnly={false}/></header><div className="factory-resource-grid">{items.map(([id,name,description])=><button key={id} onClick={()=>setOpen(id)}><strong>{name}</strong><p>{description}</p><span>管理配置 →</span></button>)}</div>{open==='roles'&&<FactoryRoleLibrary onClose={()=>setOpen('')}/>} {open==='assets'&&<FactoryRoleAssets onClose={()=>setOpen('')}/>} {open==='git'&&<FactoryGitManager onClose={()=>setOpen('')}/>} {open==='models'&&<FactoryExecutionSettings onClose={()=>setOpen('')} onDirty={()=>{}}/>}</section>;
}
