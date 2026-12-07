import FactorySkillPackageDetails from './FactorySkillPackageDetails';
import type {FactorySkillFile} from '../../shared/types/factoryRoleAssets';
import type {FactoryConversationReference as Reference} from '../../shared/types/factoryConversations';
import type {FactorySopDraft} from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import FactorySopDiagram from './FactorySopDiagram';
import {memo} from 'react';
import {factoryDisplayName} from './factoryDisplayName';
function FactoryReferencePreview({value,onClose}:{value:Reference;onClose:()=>void}){
 const data=(value.data||{}) as Record<string,unknown>;
 const draft=value.kind==='sop'?data as unknown as FactorySopDraft:undefined;
 return <AppDialog open onOpenChange={open=>{if(!open)onClose();}} title={factoryDisplayName(value.name)} description={value.kind==='sop'?'流程图展示真实执行顺序、阶段产物及复核返工路径。引用这个流程仅提供背景，不会启动执行。':'查看实际提供给助手的参考内容。'} cardClassName="factory-page factory-req-dialog factory-flow-preview-dialog" actions={<button type="button" onClick={onClose}>关闭预览</button>}><div className="factory-reference-preview factory-chat-content">{draft?.workflow?.nodes?.length?<><FactorySopDiagram draft={draft}/><p className="factory-field-hint">实线表示执行顺序，虚线表示复核退回。节点下方显示阶段产物。</p></>:value.kind==='role'||value.kind==='skill'?<MarkdownRenderer allowRawHtml={false}>{String(value.kind==='role'?data.prompt||'暂无角色说明':data.content||'暂无技能正文')}</MarkdownRenderer>:value.kind==='requirement'?<><h3>{String(data.title||'需求资料')}</h3><MarkdownRenderer allowRawHtml={false}>{String(data.description||'暂无需求说明')}</MarkdownRenderer>{Array.isArray(data.artifacts)&&data.artifacts.map((item:{path:string;content:string})=><details key={item.path}><summary>{item.path}</summary><MarkdownRenderer allowRawHtml={false}>{item.content}</MarkdownRenderer></details>)}</>:<><h3>仓库资料</h3><dl>{['name','provider','repository','remote','webUrl'].filter(key=>data[key]).map(key=><div key={key}><dt>{({name:'名称',provider:'平台',repository:'仓库地址',remote:'远端地址',webUrl:'访问地址'} as Record<string,string>)[key]}</dt><dd>{String(data[key])}</dd></div>)}</dl>{Array.isArray(data.readme)&&data.readme.map((item:{file?:string;content:string},index)=><section key={index}><h3>{item.file||'仓库说明'}</h3><MarkdownRenderer allowRawHtml={false}>{item.content}</MarkdownRenderer></section>)}{data.localOnly===true&&<p>仅使用本地 Git，不需要远端账号。</p>}</>}{value.kind==='skill'&&<FactorySkillPackageDetails id={value.id} revision={value.revision||1} files={(data.files||[]) as FactorySkillFile[]}/>}<details className="factory-execution-raw"><summary>查看原始配置</summary><pre>{JSON.stringify(value.data,null,2)}</pre></details></div></AppDialog>;
}

export default memo(FactoryReferencePreview);
