import { factoryDisplayName } from './factoryDisplayName';
import { useEffect, useState } from 'react';
import type { FactorySopNode, FactorySopTemplate, FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';

export default function FactorySubSopFields({ node, parentId, busy, update }: {
  node: FactorySopNode; parentId: string; busy: boolean; update: (action: (node: FactorySopNode) => void) => void;
}) {
  const [choices,setChoices]=useState<FactoryRequirementWorkflow[]>([]);
  const [record,setRecord]=useState<FactorySopTemplate>();
  const [error,setError]=useState('');
  const value=node.subflow!;
  useEffect(()=>{let disposed=false;void window.yibiao!.factory.requirementWorkflows().then(items=>{if(!disposed)setChoices(items.filter(item=>item.published&&item.id!==parentId));}).catch(reason=>{if(!disposed)setError(String(reason));});return()=>{disposed=true;};},[parentId]);
  useEffect(()=>{let disposed=false;setRecord(undefined);setError('');if(value.workflowId)void window.yibiao!.factory.sopGet(value.workflowId).then(item=>{if(!disposed)setRecord(item);}).catch(reason=>{if(!disposed)setError(String(reason));});return()=>{disposed=true;};},[value.workflowId]);
  const version=record?.versions.find(item=>item.version===value.version);
  const workflow=version?.workflow||record?.builtin&&record.draft.workflow||undefined;
  const outputs=workflow?.nodes.flatMap(item=>(item.artifactOutputs||[]).map(output=>({...output,name:item.name})))||[];
  return <div className="factory-sop-script-fields">
    <p className="factory-field-hint">复用已发布流程，父流程等待其完成。子流程共享当前源码，保留独立进度和个人复核。</p>
    {error&&<p role="alert">{error}</p>}
    <label>子流程<select aria-label="子流程模板" disabled={busy} value={value.workflowId} onChange={event=>{const selected=choices.find(item=>item.id===event.target.value);update(item=>{item.subflow={workflowId:event.target.value,name:selected?.name,version:selected?.version||1,input:value.input,output:selected?.nodes.filter(entry=>entry.artifact).at(-1)?.artifact||''};});}}><option value="">选择已发布流程</option>{choices.map(item=><option key={item.id} value={item.id}>{factoryDisplayName(item.name)}</option>)}</select></label>
    <label>固定版本<select aria-label="子流程版本" disabled={busy||!record} value={value.version} onChange={event=>update(item=>{item.subflow!.version=Number(event.target.value);item.subflow!.output='';})}>{record?.versions.map(item=><option key={item.version} value={item.version}>v{item.version}</option>)}</select><small className="factory-field-hint">固定引用该版本，子模板发布新版后不自动切换。</small></label>
    <label>交接产物<select aria-label="子流程交接产物" disabled={busy||!record} value={value.output} onChange={event=>update(item=>{item.subflow!.output=event.target.value;})}><option value="">选择子流程产物</option>{outputs.map(item=><option key={item.path} value={item.path}>{factoryDisplayName(item.name)} · {item.path}</option>)}</select></label>
    <label>补充要求<textarea aria-label="子流程补充要求" maxLength={2000} rows={4} disabled={busy} value={value.input} placeholder="父流程需求和前序产物会自动传入，可在这里补充本次要求" onChange={event=>update(item=>{item.subflow!.input=event.target.value;})}/></label>
    <p className="factory-field-hint">子流程成功后，将所选产物交接为当前节点的阶段产物。失败需从父流程明确重试；停止父流程会同时停止子流程。最多嵌套 6 层，不允许循环引用。</p>
  </div>;
}
