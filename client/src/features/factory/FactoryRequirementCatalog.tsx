import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useState } from 'react';
import { ArrowRightIcon, CodeIcon, MagnifyingGlassIcon, DesktopIcon, FileTextIcon, RocketIcon, GearIcon, ChevronDownIcon, EyeOpenIcon, Pencil2Icon, TrashIcon } from '@radix-ui/react-icons';
import type { FactoryRequirementNode, FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';
import { factoryDisplayName } from './factoryDisplayName';
import { workflowHint } from './factoryRequirementOptions';
import { factorySopStageName } from './factorySopOrder';

const icons: Record<string, typeof CodeIcon> = {
  'generic-frontend-delivery': DesktopIcon, 'generic-product-delivery': FileTextIcon,
  'personal-full-delivery': RocketIcon, 'issue-fix-production': GearIcon,
};

function stepDetail(node: FactoryRequirementNode, nodes: FactoryRequirementNode[]) {
  if (node.artifact) return node.artifact;
  if (node.type === 'approval') {
    const target = nodes.find(item => item.id === node.rejectTo);
    return '可退回至 ' + (target ? factorySopStageName(target) : '上游');
  }
  return node.roleName || (node.type === 'script' ? '本机脚本' : node.type === 'preview' ? '应用预览' : node.type === 'sop' ? '执行子流程' : '自动处理');
}

export default function FactoryRequirementCatalog({ workflows, onCreate, onPreview, onEdit, onDelete, busy }: {
  workflows: FactoryRequirementWorkflow[];
  onCreate: (id: string) => void;
  onPreview: (id: string) => void;
  onDelete: (workflow: FactoryRequirementWorkflow) => void;
  onEdit: (workflow: FactoryRequirementWorkflow) => void;
  busy: boolean;
}) {
  const [search, setSearch] = useState('');
  const [personal, setPersonal] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const query = search.trim().toLowerCase();
  const visible = workflows.filter(workflow => (!personal || workflow.builtin === false) &&
    (!query || [factoryDisplayName(workflow.name), workflowHint(workflow), workflow.description].join(' ').toLowerCase().includes(query)));
  const page = useCollectionPage(visible, { label: '流程模板', pageSize: 6, resetKey: JSON.stringify([query, personal]) });
  return <>
    <div className="factory-flow-catalog-tools">
      <div className="factory-template-switch" role="group" aria-label="筛选流程模板">
        <button aria-pressed={!personal} onClick={() => setPersonal(false)}>全部模板</button>
        <button aria-pressed={personal} onClick={() => setPersonal(true)}>我的流程</button>
      </div>
      <label className="factory-req-search"><MagnifyingGlassIcon />
        <input type="search" aria-label="搜索模板" placeholder="搜索名称或用途" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </div>
    <div className="factory-req-catalog factory-catalog-list">
      {page.items.map(workflow => {
        const Icon = icons[workflow.id] || CodeIcon;
        const open = expanded === workflow.id;
        const approval = workflow.nodes.filter(node => node.type === 'approval').length;
        const draft = workflow.published === false;
        const description = workflowHint(workflow);
        return <article className="factory-req-template factory-catalog-item" key={workflow.id}>
          <span className="factory-catalog-symbol" aria-hidden="true"><Icon /></span>
          <div className="factory-catalog-info">
            <div className="factory-req-template-title">
              <h2>{factoryDisplayName(workflow.name)}</h2>
            </div>
            <p title={description}>
              {draft && <strong id={'draft-' + workflow.id}>发布后可使用。 </strong>}
              {description}
            </p>
          </div>
          <small className="factory-catalog-version yb-indicator" data-tone="accent">
            {workflow.builtin === false ? '个人' : '内置'} · {draft ? '草稿' : 'v' + workflow.version}
          </small>
          <button type="button" className="factory-catalog-steps" aria-expanded={open} aria-controls={open ? 'steps-'+workflow.id : undefined}
            title={open ? '收起流程步骤' : '展开流程步骤'}
            onClick={() => setExpanded(open ? undefined : workflow.id)}>
            <span><strong className="factory-catalog-count yb-figure" data-tone="success">{workflow.nodes.length}</strong> 步</span>
            {' · '}
            <span><strong className="factory-catalog-approvals yb-figure" data-tone="warning">{approval}</strong> 次复核</span>
            <ChevronDownIcon aria-hidden="true" />
          </button>
          <div className="factory-actions">
            <button className="factory-template-preview-link" onClick={() => onPreview(workflow.id)}><EyeOpenIcon aria-hidden="true" />预览模板</button>
            <button className="factory-template-edit" disabled={busy} onClick={() => onEdit(workflow)}><Pencil2Icon aria-hidden="true" />{workflow.builtin === false ? '编辑流程' : '编辑个人副本'}</button>
            {workflow.builtin === false && <button type="button" className="factory-template-delete" disabled={busy}
              title="删除个人流程" aria-label={'删除个人流程 · ' + factoryDisplayName(workflow.name)} onClick={() => onDelete(workflow)}><TrashIcon /></button>}
            <button className="factory-primary" disabled={busy || draft} aria-describedby={draft ? 'draft-' + workflow.id : undefined}
              onClick={() => onCreate(workflow.id)}>使用此流程<ArrowRightIcon aria-hidden="true" /></button>
          </div>
          {open && <ol className="factory-catalog-outline" id={'steps-'+workflow.id} aria-label="流程步骤">
            {/* workflows() 的摘要已按成功连线排序，直接沿用执行顺序。 */}
            {workflow.nodes.map(node => <li key={node.id} data-review={node.type === 'approval' || undefined}>
              <strong>{factorySopStageName(node)}{node.parallelGroup && ' · 并行'}</strong>
              <span>{stepDetail(node, workflow.nodes)}</span>
            </li>)}
          </ol>}
        </article>;
      })}
    </div>
    {page.pagination}
    {!visible.length && <div className="factory-req-empty">
      <p>{personal && !query ? '从内置模板创建个人副本后，可在这里继续编辑和发布。' : '没有匹配的模板'}</p>
      <button onClick={() => { setPersonal(false); setSearch(''); }}>查看全部模板</button>
    </div>}
  </>;
}
