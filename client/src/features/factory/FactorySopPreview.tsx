import { factoryDisplayName, factorySkillDisplayName } from './factoryDisplayName';
import { useEffect, useState } from 'react';
import AppDialog from '../../shared/ui/AppDialog';
import type { FactorySopDraft } from '../../shared/types/factoryRequirements';
import FactorySopDiagram from './FactorySopDiagram';
import { factorySopSequence } from './factorySopOrder';

export default function FactorySopPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const [draft, setDraft] = useState<FactorySopDraft>();
  const [version, setVersion] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    void window.yibiao!.factory.sopGet(id).then(record => {
      if (disposed) return;
      const published = record.versions.at(-1);
      setDraft(published?.workflow && published.roles ? { workflow: published.workflow, roles: published.roles } : record.draft);
      setVersion(published ? `已发布 v${published.version}` : '未发布草稿');
    }).catch(reason => { if (!disposed) setError(String(reason)); });
    return () => { disposed = true; };
  }, [id]);
  const nodes = draft ? factorySopSequence(draft) : [];
  return <AppDialog open onOpenChange={open => { if (!open) onClose(); }} title="模板预览" description="查看本地模板的执行阶段、产物与角色指令。" cardClassName="factory-page factory-req-dialog factory-flow-preview-dialog" actions={<button onClick={onClose}>关闭预览</button>}>
    <div className="factory-template-preview-body">
      {error ? <p role="alert">{error}</p> : !draft ? <p role="status">正在读取模板…</p> : <>
        <h3>{factoryDisplayName(draft.workflow.name)} · {version}</h3><p>{draft.workflow.description}</p>
        <FactorySopDiagram draft={draft}/><details className="factory-sop-stage-details"><summary>查看阶段与角色说明</summary><ol>{nodes.map((node, index) => <li key={node.id}>
          <strong>{index + 1}. {node.id === 'accept' ? '交付复核' : node.name}</strong>
          <p>{node.type === 'approval' ? '个人复核' : node.type === 'script' ? '本机脚本' : node.type==='sop'?'子流程':'自动处理'}{node.parallelGroup ? ' · 并行处理' : ''}</p>
          {node.preview?.kind==='development'?<p>本机开发服务：npm run {node.preview.script} · {node.preview.preset} · 就绪等待 {node.preview.startupSeconds} 秒</p>:node.preview&&<p>静态构建目录：{node.preview.directory} · 入口：{node.preview.entry} · SPA入口回退：{node.preview.spaFallback?'开启':'关闭'}</p>}{node.subflow&&<p>子流程：{node.subflow.name||node.subflow.workflowId} · v{node.subflow.version}<br/>交接产物：{node.subflow.output}<br/>补充要求：{node.subflow.input||'沿用父流程需求与前序资料'}</p>}{node.script && <p>运行器：{node.script.runner} · {node.script.mode==='inline'?'标准流程内嵌脚本':node.script.file} · 超时 {node.script.timeoutSeconds} 秒<br/>参数：{JSON.stringify(node.script.args)}</p>}{node.script?.mode==='inline'&&<details><summary>查看脚本内容</summary><pre>{node.script.code}</pre></details>}{node.artifactOutputs?.map(output => <p key={output.path}>阶段产物：{output.path}</p>)}
          {draft.roles.find(role=>role.id===node.agentId)?.skills?.map(skill=><p key={skill.id}>Skill：{factorySkillDisplayName(skill.name)} · v{skill.revision}</p>)}
          {draft.roles.find(role=>role.id===node.agentId)?.mcpBindings?.map(server=><p key={server.serverId}>MCP：{server.name} · v{server.revision} · {server.tools.map(tool=>tool.name).join('、')}</p>)}
          {node.rejectTo && <p>复核退回：{nodes.find(item => item.id === node.rejectTo)?.name || node.rejectTo}</p>}
          {draft.roles.find(role => role.id === node.agentId)?.prompt && <details><summary>查看角色执行指令</summary><pre>{draft.roles.find(role => role.id === node.agentId)?.prompt}</pre></details>}
        </li>)}</ol></details>
      </>}
    </div>
  </AppDialog>;
}
