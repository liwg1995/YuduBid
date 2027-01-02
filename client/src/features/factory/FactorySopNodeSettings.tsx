import { useState, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, TrashIcon } from '@radix-ui/react-icons';
import type { FactoryRole, FactoryRoleSnapshot, FactorySopNode } from '../../shared/types/factoryRequirements';
import { factoryDisplayName } from './factoryDisplayName';
import { nodeTypeLabel } from './FactorySopEditorCanvas';
import { factorySopStageName as nodeName } from './factorySopOrder';
import FactorySopScriptFields from './FactorySopScriptFields';
import FactorySubSopFields from './FactorySubSopFields';

const core = new Set(['clarify', 'requirements_check', 'design', 'design_check', 'test_design', 'development_check', 'implement', 'review', 'test', 'accept', 'mr', 'deliver']);
export function isOriginalNode(node: FactorySopNode) {
  return core.has(node.id);
}

type NodeProps = {
  nodes: FactorySopNode[];
  current: FactorySopNode;
  role?: FactoryRoleSnapshot;
  library: FactoryRole[];
  busy: boolean;
  parentId: string;
  select: (id: string) => void;
  update: (action: (node: FactorySopNode) => void) => void;
  applyRole: (item: FactoryRole) => void;
  editPrompt: (prompt: string) => void;
  toggleParallel: (enabled: boolean) => void;
  setPredecessor: (id: string) => void;
  remove: () => void;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <details className="factory-sop-section" open>
    <summary><ChevronDownIcon aria-hidden="true" />{title}</summary>
    <div>{children}</div>
  </details>;
}

function PreviewFields({ current, update, busy }: Pick<NodeProps, 'current' | 'update' | 'busy'>) {
  const config = current.preview!;
  const set = (value: Partial<typeof config>) => update(node => { node.preview = { ...node.preview!, ...value }; });
  return <div className="factory-sop-script-fields">
    <label>预览类型<select aria-label="预览类型" value={config.kind || 'static'} disabled={busy}
      onChange={event => set({ kind: event.target.value as typeof config.kind, script: config.script || 'dev', preset: config.preset || 'vite', startupSeconds: config.startupSeconds || 30 })}>
      <option value="static">静态构建快照</option><option value="development">本机开发服务</option>
    </select></label>
    {config.kind === 'development' ? <>
      <label>package.json 启动脚本<input aria-label="开发预览脚本" value={config.script || ''} disabled={busy}
        onChange={event => set({ script: event.target.value })} /></label>
      <label>服务类型<select aria-label="开发服务类型" disabled={busy} value={config.preset || 'vite'}
        onChange={event => set({ preset: event.target.value as typeof config.preset })}>
        <option value="vite">Vite</option><option value="next">Next.js</option><option value="generic">通用脚本（读取 HOST / PORT）</option>
      </select></label>
      <label>就绪等待（秒）<input aria-label="开发服务等待" disabled={busy} type="number" min={1} max={120} value={config.startupSeconds ?? 30}
        onChange={event => set({ startupSeconds: Number(event.target.value) })} /></label>
      <small>待复核或流程结束后手动启动，复核前请停止服务。请先安装 npm 和项目依赖。服务使用本机动态端口，通用脚本需读取 HOST 和 PORT。运行期间锁定工作区，最长 30 分钟。</small>
    </> : <>
      <label>构建目录<input aria-label="静态预览目录" disabled={busy} value={config.directory} onChange={event => set({ directory: event.target.value })} /></label>
      <label>HTML 入口<input aria-label="静态预览入口" disabled={busy} value={config.entry} onChange={event => set({ entry: event.target.value })} /></label>
      <small>请先构建项目。快照来自任务工作区内的相对目录，最多 1,000 个文件、32 MB，可从运行详情打开。</small>
      <label className="factory-repository-checkbox"><input type="checkbox" disabled={busy} aria-label="SPA入口回退" checked={Boolean(config.spaFallback)}
        onChange={event => set({ spaFallback: event.target.checked })} />SPA 入口回退</label>
      <small>使用独立端口。无扩展名的 HTML 路由返回入口页，缺失资源仍返回 404。</small>
    </>}
  </div>;
}

function RoleFields({ current, role, library, busy, applyRole, editPrompt }: Pick<NodeProps, 'current' | 'role' | 'library' | 'busy' | 'applyRole' | 'editPrompt'>) {
  const [selectedRole, setSelectedRole] = useState('');
  const options = library.filter(item =>
    (item.artifactPath === '*' || item.artifactPath === current.artifactOutputs?.[0]?.path) &&
    (['inherit', 'model'].includes(item.executor) || (current.id === 'implement' && item.kind !== 'text' && !current.parallelGroup)));
  const choice = options.find(item => item.id === selectedRole);
  const executor = role?.executor === 'inherit' ? current.id === 'implement' ? '默认开发配置' : '默认文本模型' : role?.executor;
  return <Section title="角色与指令">
    <div className="factory-role-picker">
      <label>应用角色快照<select aria-label="节点角色库" disabled={busy || !options.length} value={choice?.id || ''} onChange={event => setSelectedRole(event.target.value)}>
        <option value="">{options.length ? '选择角色库中的角色' : '暂无匹配的角色'}</option>
        {options.map(item => <option key={item.id} value={item.id}>{factoryDisplayName(item.name)} · {item.builtin ? '内置' : '个人 v' + item.revision}</option>)}
      </select></label>
      <button disabled={busy || !choice} onClick={() => choice && applyRole(choice)}>应用到当前节点</button>
    </div>
    {role?.libraryId && <small>已引用：{factoryDisplayName(role.name)} · v{role.libraryRevision} · {executor} {role.textModelName || role.model} · 技能 {role.skills?.length || 0} / MCP {role.mcpBindings?.length || 0}</small>}
    <label><span className="factory-sop-prompt-label">角色执行指令<small>{(role?.prompt.length || 0).toLocaleString()} / 16,000</small></span>
      <textarea aria-label="标准流程角色指令" rows={8} disabled={busy} maxLength={16000} spellCheck={false}
        value={role?.prompt || ''} onChange={event => editPrompt(event.target.value)} />
    </label>
  </Section>;
}

export default function FactorySopNodeSettings(props: NodeProps) {
  const { current, nodes, busy, select, update, parentId, toggleParallel, setPredecessor, remove } = props;
  const index = nodes.indexOf(current), previous = nodes[index - 1], next = nodes[index + 1];
  const original = isOriginalNode(current);
  const allowParallel = previous?.type === 'agent' && !isOriginalNode(previous);
  const fixedName = current.id === 'mr' || current.id === 'accept';
  const removeLabel = { agent: '辅助节点', script: '脚本节点', sop: '子流程', preview: '预览节点', approval: '复核节点' }[current.type];
  const attempts = current.type === 'agent' || current.type === 'script';
  return <aside className="factory-sop-properties" aria-label="节点属性">
    <header>
      <strong>节点设置</strong>
      <small>{nodeTypeLabel(current)} · {index + 1} / {nodes.length}</small>
      <button aria-label="上一个节点" title="上一个节点" disabled={busy || !previous} onClick={() => select(previous.id)}><ChevronLeftIcon /></button>
      <button aria-label="下一个节点" title="下一个节点" disabled={busy || !next} onClick={() => select(next.id)}><ChevronRightIcon /></button>
    </header>
    <div key={current.id} className="factory-sop-fields">
      <div className={attempts ? 'factory-sop-pair' : undefined}>
        <label>节点名称<input aria-label="标准流程节点名称" maxLength={80} value={fixedName ? nodeName(current) : current.name}
          disabled={busy} readOnly={fixedName} title={fixedName ? '系统交付节点名称固定' : undefined}
          onChange={event => update(node => { node.name = event.target.value; })} /></label>
        {attempts && <label>最多执行次数<select value={current.maxAttempts} disabled={busy}
          onChange={event => update(node => { node.maxAttempts = Number(event.target.value); })}>
          {[1, 2, 3].map(value => <option key={value} value={value}>{value} 次</option>)}
        </select></label>}
      </div>
      {current.type === 'approval' ? <label>复核退回到<select aria-label="标准流程返工目标" value={current.rejectTo} disabled={busy}
        onChange={event => update(node => { node.rejectTo = event.target.value; })}>
        {nodes.slice(0, index).filter(node => node.type !== 'approval').map(node =>
          <option key={node.id} value={node.id}>{nodeName(node)}{node.parallelGroup ? '（整组重跑）' : ''}</option>)}
      </select></label> : <label>阶段产物<input aria-label="标准流程阶段产物" disabled={busy} readOnly={original}
        title={original ? '原始节点的产物路径固定' : '填写唯一的 Markdown 文件名'} value={current.artifactOutputs?.[0]?.path || ''}
        onChange={event => update(node => { node.artifactOutputs![0].path = event.target.value; })} /></label>}
      {current.type === 'preview' && <Section title="预览设置"><PreviewFields current={current} busy={busy} update={update} /></Section>}
      {current.type === 'script' && <Section title="脚本设置"><FactorySopScriptFields node={current} busy={busy} update={update} /></Section>}
      {current.type === 'sop' && <Section title="子流程设置"><FactorySubSopFields node={current} parentId={parentId} busy={busy} update={update} /></Section>}
      {current.type === 'agent' && (current.id === 'mr'
        ? <small>系统会准备本地交付说明。请在交付预览中推送仓库、创建 PR 或 MR。</small>
        : <RoleFields {...props} />)}
      {!original && <Section title="执行顺序">
        <label>执行前置节点<select aria-label="标准流程执行前置节点" disabled={busy || Boolean(current.parallelGroup)} value={previous?.id || ''}
          onChange={event => setPredecessor(event.target.value)}>
          {nodes.slice(0, nodes.findIndex(node => node.id === 'review')).filter(node => node.id !== current.id).map(node =>
            <option key={node.id} value={node.id}>{nodeName(node)}</option>)}
        </select></label>
        {current.type === 'agent' && <label className="factory-repository-checkbox">
          <input aria-label="与前一个辅助节点并行" type="checkbox" disabled={busy || !allowParallel}
            checked={Boolean(current.parallelGroup && current.parallelGroup === previous?.parallelGroup)}
            onChange={event => toggleParallel(event.target.checked)} />与前一个辅助节点并行
        </label>}
        <small>{current.parallelGroup
          ? '当前组共 ' + nodes.filter(node => node.parallelGroup === current.parallelGroup).length + ' 个节点。先取消并行再调整顺序。'
          : '调整顺序会更新连线，点击自动排版可同步位置。'}
          {current.type === 'agent' && '相邻的 2～4 个辅助节点可使用本机文本模型并行处理同一份前序资料，不能相互依赖。'}
        </small>
      </Section>}
      {!original && <button className="factory-sop-remove" disabled={busy} onClick={remove}><TrashIcon />移除{removeLabel}</button>}
    </div>
  </aside>;
}
