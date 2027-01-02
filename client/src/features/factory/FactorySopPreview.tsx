import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon, ChevronRightIcon, ListBulletIcon, Pencil2Icon, Share2Icon } from '@radix-ui/react-icons';
import AppDialog from '../../shared/ui/AppDialog';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import type { FactorySopDraft, FactorySopNode } from '../../shared/types/factoryRequirements';
import { factoryDisplayName, factorySkillDisplayName } from './factoryDisplayName';
import FactorySopDiagram from './FactorySopDiagram';
import { factorySopSequence, factorySopStageName } from './factorySopOrder';

const types = { approval: '个人复核', script: '本机脚本', sop: '子流程', preview: '应用预览', agent: '自动处理' };

function StageDetails({ draft, node }: { draft: FactorySopDraft; node: FactorySopNode }) {
  const role = node.id === 'mr' ? undefined : draft.roles.find(item => item.id === node.agentId);
  const summary = node.id === 'mr'
    ? '系统在本地生成交付说明。如需推送代码或创建 PR/MR，请前往交付预览。'
    : role?.prompt?.match(/^工作领域：[^。\n]+。([^\n]+)/)?.[1];
  const target = draft.workflow.nodes.find(item => item.id === node.rejectTo);
  const { preview, script, subflow } = node;
  return <section className="factory-template-stage" aria-label="阶段说明">
    <header>
      <h3>{factorySopStageName(node)}</h3>
      <span className="yb-indicator" data-tone={node.type === 'approval' ? 'warning' : 'success'}>
        {types[node.type] || '自动处理'}{node.parallelGroup && ' · 并行'}
      </span>
    </header>
    {summary && <p>{summary}</p>}
    <dl>
      {role?.name && <><dt>执行角色</dt><dd>{factoryDisplayName(role.name)}</dd></>}
      {node.rejectTo && <><dt>复核退回</dt><dd>{target ? factorySopStageName(target) : node.rejectTo}</dd></>}
      {preview && (preview.kind === 'development' ? <>
        <dt>本机开发服务</dt><dd>npm run {preview.script} · {preview.preset} · 就绪等待 {preview.startupSeconds} 秒</dd>
      </> : <>
        <dt>静态构建目录</dt><dd>{preview.directory}</dd>
        <dt>入口</dt><dd>{preview.entry} · SPA 入口回退{preview.spaFallback ? '已开启' : '已关闭'}</dd>
      </>)}
      {subflow && <>
        <dt>子流程</dt><dd>{subflow.name || subflow.workflowId} · v{subflow.version}</dd>
        <dt>交接产物</dt><dd>{subflow.output}</dd>
        <dt>补充要求</dt><dd>{subflow.input || '沿用父流程需求与前序资料'}</dd>
      </>}
      {script && <>
        <dt>运行器</dt><dd>{script.runner} · {script.mode === 'inline' ? '标准流程内嵌脚本' : script.file} · 超时 {script.timeoutSeconds} 秒</dd>
        <dt>参数</dt><dd>{JSON.stringify(script.args)}</dd>
      </>}
      {Boolean(node.artifactOutputs?.length) && <>
        <dt>阶段产物</dt>
        <dd>{node.artifactOutputs?.map(output => <div key={output.path}>{output.path}</div>)}</dd>
      </>}
      {Boolean(role?.skills?.length) && <>
        <dt>技能</dt>
        <dd>{role?.skills?.map(skill => <div key={skill.id}>{factorySkillDisplayName(skill.name)} · v{skill.revision}</div>)}</dd>
      </>}
      {Boolean(role?.mcpBindings?.length) && <>
        <dt>MCP</dt>
        <dd>{role?.mcpBindings?.map(server => <div key={server.serverId}>{server.name} · v{server.revision} · {server.tools.map(tool => tool.name).join('、')}</div>)}</dd>
      </>}
    </dl>
    {node.type === 'approval' && <p>复核通过后继续执行。退回时请写明需要修改的内容。</p>}
    {script?.mode === 'inline' && <DeferredDetails summary="查看脚本内容"><pre>{script.code}</pre></DeferredDetails>}
    {role?.prompt && <DeferredDetails summary="查看角色执行指令"><pre>{role.prompt}</pre></DeferredDetails>}
  </section>;
}

function TemplatePreview({ draft, version }: { draft: FactorySopDraft; version: string }) {
  const [diagram, setDiagram] = useState(false);
  const [selected, setSelected] = useState('');
  const nodes = factorySopSequence(draft);
  const current = nodes.find(node => node.id === selected) || nodes[0];
  return <>
    <div className="factory-template-preview-tools">
      <strong>{factoryDisplayName(draft.workflow.name)}</strong>
      <span className="yb-indicator" data-tone="accent">{version}</span>
      <div className="factory-template-switch" role="group" aria-label="模板预览方式">
        <button aria-pressed={!diagram} onClick={() => setDiagram(false)}><ListBulletIcon />阶段与角色</button>
        <button aria-pressed={diagram} onClick={() => setDiagram(true)}><Share2Icon />流程图</button>
      </div>
    </div>
    {draft.workflow.description && <p className="factory-template-summary">{draft.workflow.description}</p>}
    {diagram ? <FactorySopDiagram draft={draft} /> : current ? <div className="factory-sop-stage-details">
      <ol aria-label="流程阶段">
        {nodes.map((node, index) => <li key={node.id}>
          <button aria-current={node === current} onClick={() => setSelected(node.id)}>
            <span className="yb-figure" data-tone={node.type === 'approval' ? 'warning' : 'success'}>{String(index + 1).padStart(2, '0')}</span>
            <strong>{factorySopStageName(node)}</strong>
            <ChevronRightIcon aria-hidden="true" />
          </button>
        </li>)}
      </ol>
      <StageDetails key={current.id} draft={draft} node={current} />
    </div> : <p>此模板尚未添加阶段。</p>}
  </>;
}

export default function FactorySopPreview({ id, onClose, onUse, onEditDraft }: {
  id: string;
  onClose: () => void;
  onUse: () => void;
  onEditDraft: () => void;
}) {
  const [draft, setDraft] = useState<FactorySopDraft>();
  const [version, setVersion] = useState<number>();
  const [error, setError] = useState('');
  const switching = useRef(false);
  useEffect(() => {
    let disposed = false;
    void window.yibiao!.factory.sopGet(id).then(record => {
      if (disposed) return;
      const published = record.versions.at(-1);
      setDraft(published?.workflow && published.roles ? { workflow: published.workflow, roles: published.roles } : record.draft);
      setVersion(published?.version);
    }).catch(reason => { if (!disposed) setError(String(reason)); });
    return () => { disposed = true; };
  }, [id]);
  return <AppDialog open onOpenChange={open => { if (!open) onClose(); }} title="模板预览"
    onCloseAutoFocus={event => { if (switching.current) event.preventDefault(); }}
    cardClassName="factory-page factory-req-dialog factory-flow-preview-dialog factory-sop-preview"
    actions={<>
      <button onClick={onClose}>关闭预览</button>
      {draft && <button className="factory-primary" onClick={() => {
        switching.current = true;
        onClose();
        if (version === undefined) onEditDraft();
        else onUse();
      }}>
        {version === undefined ? <><Pencil2Icon />编辑草稿</> : <>使用此流程<ArrowRightIcon /></>}
      </button>}
    </>}>
    <div className="factory-template-preview-body">
      {error ? <p role="alert" className="factory-error">{error}</p> : !draft ? <p role="status">正在读取模板…</p> :
        <TemplatePreview key={id} draft={draft} version={version === undefined ? '未发布草稿' : '已发布 v' + version} />}
    </div>
  </AppDialog>;
}
