import { useCallback, useEffect, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, CodeIcon, DesktopIcon, GridIcon, LayersIcon, MixIcon, PersonIcon, PlusIcon } from '@radix-ui/react-icons';
import type { FactorySopDraft, FactorySopNode, FactorySopTemplate, FactoryRole } from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import { useToast } from '../../shared/ui/ToastProvider';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { factoryDisplayName } from './factoryDisplayName';
import { factorySopSequence, moveFactorySopNode, setFactorySopParallel } from './factorySopOrder';
import FactorySopVersionCompare from './FactorySopVersionCompare';
import FactorySopNodeSettings, { isOriginalNode } from './FactorySopNodeSettings';
import FactorySopEditorCanvas from './FactorySopEditorCanvas';
import './FactorySopEditor.css';

const api = () => window.yibiao!.factory;
const options = [
  { type: 'agent', label: '新增辅助节点', name: '辅助处理', icon: PersonIcon },
  { type: 'script', label: '新增脚本节点', name: '执行脚本', icon: CodeIcon },
  { type: 'sop', label: '新增子流程', name: '子流程', icon: LayersIcon },
  { type: 'preview', label: '新增预览节点', name: '应用预览', icon: DesktopIcon },
] as const;

function arrange(nodes: FactorySopNode[]) {
  nodes.forEach((node, i) => { node.position = { x: 40 + (i % 3) * 250, y: 40 + Math.floor(i / 3) * 140 }; });
}

function reconnect(draft: FactorySopDraft, nodes: FactorySopNode[]) {
  draft.workflow.nodes = nodes;
  draft.workflow.edges = nodes.slice(1).map((item, i) => ({ id: 'e-' + i, source: nodes[i].id, target: item.id, when: 'success' }));
}

export default function FactorySopEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [record, setRecord] = useState<FactorySopTemplate>();
  const [draft, setDraft] = useState<FactorySopDraft>();
  const [selected, setSelected] = useState('clarify');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState('');
  const [library, setLibrary] = useState<FactoryRole[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let disposed = false;
    void api().rolesList().then(value => { if (!disposed) setLibrary(value); })
      .catch(error => { if (!disposed) showToast(String(error), 'error'); });
    return () => { disposed = true; };
  }, [showToast]);

  useEffect(() => {
    let disposed = false;
    setLoadError('');
    void api().sopGet(id).then(value => {
      if (disposed) return;
      setRecord(value);
      setDraft(value.draft);
    }).catch(error => { if (!disposed) setLoadError(String(error)); });
    return () => { disposed = true; };
  }, [id, reload]);

  const nodes = draft ? factorySopSequence(draft) : [];
  const current = nodes.find(node => node.id === selected);
  const role = draft?.roles.find(item => item.id === current?.agentId);
  const snapshots = record?.versions.filter(item => item.workflow && item.roles) || [];
  const editing = !reviewing && !comparing;

  function change(action: (next: FactorySopDraft) => void) {
    setDraft(value => {
      if (!value) return value;
      const next = structuredClone(value);
      action(next);
      return next;
    });
    setDirty(true);
  }

  // Pointer moves and prompt input should never deep-copy the role library and script bodies.
  const move = useCallback((nodeId: string, position: FactorySopNode['position']) => {
    setDraft(value => value && ({ ...value, workflow: { ...value.workflow,
      nodes: value.workflow.nodes.map(node => node.id === nodeId ? { ...node, position } : node) } }));
    setDirty(true);
  }, []);

  function editPrompt(prompt: string) {
    setDraft(value => value && ({ ...value, roles: value.roles.map(item => item.id === current?.agentId ? { ...item, prompt } : item) }));
    setDirty(true);
  }

  function updateNode(action: (node: FactorySopNode) => void) {
    setDraft(value => value && ({ ...value, workflow: { ...value.workflow, nodes: value.workflow.nodes.map(node => {
      if (node.id !== selected) return node;
      const next = structuredClone(node);
      action(next);
      return next;
    }) } }));
    setDirty(true);
  }

  async function close() {
    if (busy) return;
    if (!dirty || await confirm({ title: '草稿尚未保存', description: '关闭会放弃本次未保存的修改。已发布版本不受影响。', confirmLabel: '放弃修改' })) onClose();
  }

  async function save(publish = false) {
    if (!record || !draft || busy) return;
    setBusy(true);
    try {
      let value = record;
      if (dirty) {
        value = await api().sopSave({ id, expectedRevision: record.revision, draft });
        setRecord(value);
        setDraft(value.draft);
        setDirty(false);
      }
      if (publish) {
        value = await api().sopPublish({ id, expectedRevision: value.revision });
        setRecord(value);
        setDraft(value.draft);
        setReviewing(false);
        setComparing(false);
      }
      showToast(publish ? '新标准流程版本已发布，可用于新建需求。' : '标准流程草稿已保存。', 'success');
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function loadVersion() {
    const version = snapshots.find(item => String(item.version) === history);
    if (!version?.workflow || !version.roles || busy) return;
    if (dirty && !await confirm({ title: '替换当前草稿？', description: '载入历史版本会替换未保存修改，已发布版本与已有需求不受影响。', confirmLabel: '载入为草稿' })) return;
    setDraft(structuredClone({ workflow: version.workflow, roles: version.roles }));
    setDirty(true);
    setSelected('clarify');
    setComparing(false);
  }

  function applyRole(item: FactoryRole) {
    if (!current?.agentId) return;
    const { skillIds, mcpToolRefs, skills, mcpBindings, prompt, executor, model, kind, runtime, dockerImage, dockerImageId, dockerEndpoint,
      resourceId, resourceRevision, resourceName, textModelSelection, textModelName, name } = item;
    change(next => {
      const index = next.roles.findIndex(entry => entry.id === current.agentId);
      if (index < 0) return;
      next.roles[index] = { id: next.roles[index].id, skillIds, mcpToolRefs, skills, mcpBindings, prompt, executor, model, kind, runtime,
        dockerImage, dockerImageId, dockerEndpoint, resourceId, resourceRevision, resourceName, textModelSelection, textModelName,
        libraryId: item.id, libraryRevision: item.revision, name };
    });
  }

  function addNode({ type, name }: typeof options[number]) {
    const review = nodes.findIndex(node => node.id === 'review');
    if (!draft || busy || nodes.length >= 30 || review < 1) return;
    let index = Math.min(Math.max(1, nodes.findIndex(node => node.id === selected) + 1), review);
    while (index < review && nodes[index].parallelGroup && nodes[index].parallelGroup === nodes[index - 1].parallelGroup) index++;
    const nodeId = 'step_' + crypto.randomUUID().slice(0, 8);
    change(next => {
      const list = factorySopSequence(next);
      const node: FactorySopNode = {
        id: nodeId, name, type,
        agentId: type === 'agent' ? next.workflow.id + '-' + nodeId : undefined,
        script: type === 'script' ? { mode: 'inline', code: '', runner: 'node', file: 'source/scripts/check.cjs', args: [], timeoutSeconds: 120 } : undefined,
        preview: type === 'preview' ? { directory: 'source/dist', entry: 'index.html' } : undefined,
        subflow: type === 'sop' ? { workflowId: '', version: 1, input: '', output: '' } : undefined,
        maxAttempts: ['sop', 'preview'].includes(type) ? 1 : 2, position: { x: 40, y: 40 },
        artifactOutputs: [{ name: nodeId, path: nodeId + '.md', mediaType: 'text/markdown', required: true }],
      };
      list.splice(index, 0, node);
      reconnect(next, list);
      if (node.agentId) next.roles.push({ id: node.agentId, prompt: '基于已完成的前序阶段产物，完成本节点辅助工作，写入' + nodeId + '.md。不得虚构验证结果。\n任务需求：{{input}}\n仓库上下文：{{repository}}' });
      arrange(list);
    });
    setSelected(nodeId);
  }

  function reorder(action: (draft: FactorySopDraft) => FactorySopDraft) {
    if (!draft) return;
    try {
      setDraft(action(draft));
      setDirty(true);
    } catch (error) { showToast(String(error), 'error'); }
  }

  function removeNode() {
    if (!current || isOriginalNode(current)) return;
    change(next => {
      const list = factorySopSequence(next).filter(node => node.id !== current.id);
      for (const [index, node] of list.entries()) {
        if (node.parallelGroup && list.filter(item => item.parallelGroup === node.parallelGroup).length < 2) delete node.parallelGroup;
        if (node.rejectTo === current.id) node.rejectTo = list.slice(0, index).reverse().find(item => item.type !== 'approval')?.id;
      }
      reconnect(next, list);
      next.roles = next.roles.filter(item => item.id !== current.agentId);
    });
    setSelected(nodes[nodes.indexOf(current) - 1]?.id || 'clarify');
  }

  return <AppDialog open onOpenChange={open => { if (!open) void close(); }} title="编辑个人标准流程"
    description={reviewing ? '确认变更后发布，新版本仅用于新建需求。' : comparing ? '比较不同版本，当前草稿不会被覆盖。' : '选择节点编辑设置，拖动只调整位置。实线表示执行顺序，虚线表示复核退回。'}
    cardClassName="factory-page factory-req-dialog factory-sop-dialog" preventClose={busy}
    actions={<>
      {record && <small className="factory-req-foot-note" role="status" data-dirty={dirty}>
        {busy ? '正在保存…' : dirty ? '有未保存修改' : <><CheckIcon aria-hidden="true" />草稿已保存</>}
        <span>已发布 {record.versions.length} 个版本</span>
      </small>}
      <button disabled={busy} onClick={() => void close()}>关闭</button>
      {reviewing ? <>
        <button disabled={busy} onClick={() => setReviewing(false)}>返回修改</button>
        <button className="factory-primary" disabled={busy || !draft} onClick={() => void save(true)}>确认发布 v{(record?.versions.at(-1)?.version || 0) + 1}</button>
      </> : <>
        <button disabled={busy || !dirty} onClick={() => void save()}>保存草稿</button>
        <button className="factory-primary" disabled={busy || !draft} onClick={() => setReviewing(true)}>发布版本</button>
      </>}
    </>}>
    {draft && record ? <div className="factory-sop-body">
      {editing && <div className="factory-sop-metadata">
        <label>标准流程名称<input aria-label="标准流程名称" maxLength={80} value={factoryDisplayName(draft.workflow.name)}
          disabled={busy} onChange={event => change(next => { next.workflow.name = event.target.value; })} /></label>
        <label>用途说明<input aria-label="标准流程用途说明" maxLength={2000} value={draft.workflow.description}
          disabled={busy} onChange={event => change(next => { next.workflow.description = event.target.value; })} /></label>
      </div>}
      {!reviewing && <div className="factory-sop-toolbar">
        {editing && <div>
          <Popover.Root>
            <Popover.Trigger asChild>
              <button className="factory-sop-add" disabled={busy || nodes.length >= 30} title={nodes.length >= 30 ? '最多 30 个节点' : '在独立评审前插入节点'}>
                <PlusIcon />新增节点<ChevronDownIcon />
              </button>
            </Popover.Trigger>
            <Popover.Content className="factory-sop-add-options" align="start" sideOffset={6} aria-label="选择节点类型">
              {options.map(option => <Popover.Close key={option.type} asChild>
                <button onClick={() => addNode(option)}><option.icon />{option.label}</button>
              </Popover.Close>)}
            </Popover.Content>
          </Popover.Root>
          <button disabled={busy} onClick={() => change(next => arrange(factorySopSequence(next)))}><GridIcon />自动排版</button>
        </div>}
        <div>
          {editing && snapshots.length > 0 && <>
            <select aria-label="标准流程历史版本" value={history} disabled={busy} onChange={event => setHistory(event.target.value)}>
              <option value="">历史发布版本</option>
              {snapshots.map(version => <option key={version.version} value={version.version}>v{version.version} · {new Date(version.publishedAt).toLocaleDateString('zh-CN')}</option>)}
            </select>
            <button disabled={busy || !history} onClick={() => void loadVersion()}>载入为草稿</button>
          </>}
          <button disabled={busy} aria-pressed={comparing} onClick={() => setComparing(value => !value)}>
            {comparing ? <><ArrowLeftIcon />返回流程编辑</> : <><MixIcon />版本比较</>}
          </button>
        </div>
      </div>}
      {editing ? <div className="factory-sop-layout">
        <FactorySopEditorCanvas workflow={draft.workflow} selected={selected} busy={busy} select={setSelected} move={move} />
        {current && <FactorySopNodeSettings parentId={id} current={current} nodes={nodes} role={role} library={library} busy={busy}
          select={setSelected} update={updateNode} applyRole={applyRole} editPrompt={editPrompt} remove={removeNode}
          toggleParallel={enabled => reorder(value => setFactorySopParallel(value, current.id, enabled))}
          setPredecessor={predecessor => reorder(value => moveFactorySopNode(value, current.id, predecessor))} />}
      </div> : <FactorySopVersionCompare key={reviewing ? 'release' : 'compare'} record={record} draft={draft} dirty={dirty} release={reviewing} />}
    </div> : <div className="factory-sop-body factory-sop-loading">
      {loadError ? <><span role="alert">{loadError}</span><button onClick={() => setReload(value => value + 1)}>重新加载</button></> : <span role="status">正在读取标准流程…</span>}
    </div>}
  </AppDialog>;
}
