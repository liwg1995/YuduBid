import { useState } from 'react';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import type { FactorySopDraft, FactorySopNode, FactorySopTemplate } from '../../shared/types/factoryRequirements';
import { factorySopDiff } from './factorySopDiff';
import { factorySopSequence, factorySopStageName } from './factorySopOrder';
import { nodeTypeLabel } from './FactorySopEditorCanvas';
import { factoryDisplayName } from './factoryDisplayName';

function describeNode(node: FactorySopNode, draft: FactorySopDraft) {
  const target = draft.workflow.nodes.find(item => item.id === node.rejectTo);
  if (target) return '退回至 ' + factorySopStageName(target);
  const role = draft.roles.find(item => item.id === node.agentId);
  const config = node.script, preview = node.preview, flow = node.subflow;
  return [
    node.artifactOutputs?.[0]?.path,
    config && [config.runner, config.mode === 'inline' ? config.code : config.file, ...config.args].join(' '),
    preview && (preview.kind === 'development' ? 'npm run ' + preview.script : preview.directory + '/' + preview.entry),
    flow && [(flow.name || flow.workflowId) + ' · v' + flow.version, flow.output, flow.input].filter(Boolean).join('\n'),
    role?.prompt,
  ].filter(Boolean).join('\n\n') || '系统节点';
}

export default function FactorySopVersionCompare({ record, draft, dirty, release = false }: {
  release?: boolean; record: FactorySopTemplate; draft: FactorySopDraft; dirty: boolean;
}) {
  const versions = record.versions.filter(version => version.workflow && version.roles);
  const [from, setFrom] = useState(String((release ? versions.at(-1)?.version : versions.at(-2)?.version) || versions[0]?.version || ''));
  const [to, setTo] = useState('draft');
  const resolve = (value: string): FactorySopDraft | undefined => {
    if (value === 'draft') return draft;
    const version = versions.find(item => String(item.version) === value);
    return version?.workflow && version.roles ? { workflow: version.workflow, roles: version.roles } : undefined;
  };
  const before = resolve(from), after = resolve(to);
  const changes = before && after ? factorySopDiff(before, after) : [];
  const layout = changes.filter(item => item.layout).length;
  const label = (value: string) => value === 'draft' ? dirty ? '当前草稿（含未保存修改）' : '当前草稿' : 'v' + value;
  return <section className="factory-sop-compare" aria-label="标准流程版本比较">
    {!release && versions.length > 0 && <div className="factory-sop-compare-selectors">
      {[{ title: '原版本', value: from, change: setFrom }, { title: '目标版本', value: to, change: setTo }].map(select =>
        <label key={select.title}>{select.title}
          <select aria-label={'比较' + select.title} value={select.value} onChange={event => select.change(event.target.value)}>
            <option value="">选择版本</option>
            {versions.map(version => <option key={version.version} value={version.version}>v{version.version} · {new Date(version.publishedAt).toLocaleString('zh-CN')}</option>)}
            <option value="draft">{label('draft')}</option>
          </select>
        </label>)}
    </div>}
    {before && after ? <>
      <p role="status">{label(from)} → {label(to)} · {changes.length ? <>
        <strong className="yb-figure" data-tone="accent">{changes.length - layout}</strong> 项内容变化，
        <strong className="yb-figure" data-tone="success">{layout}</strong> 项布局变化
      </> : '所选版本没有内容或布局差异。'}</p>
      {changes.map((change, index) => <DeferredDetails className="factory-sop-change" key={[from, to, index].join('-')}
        summary={<><ChevronDownIcon />{factoryDisplayName(change.node)} · {change.field}{change.layout && <small>仅布局</small>}</>}>
        <div>
          <section><h3>原版本</h3><pre>{change.before || '（无）'}</pre></section>
          <section><h3>目标版本</h3><pre>{change.after || '（无）'}</pre></section>
        </div>
      </DeferredDetails>)}
    </> : release ? <>
      <p role="status">首次发布 · {factoryDisplayName(draft.workflow.name)} · 共 {draft.workflow.nodes.length} 个节点</p>
      {factorySopSequence(draft).map((node, index) => <DeferredDetails className="factory-sop-change" key={node.id}
        summary={<><ChevronDownIcon /><span className="yb-figure" data-tone={node.type === 'approval' ? 'warning' : 'success'}>{String(index + 1).padStart(2, '0')}</span>{factorySopStageName(node)}<small>{nodeTypeLabel(node)}</small></>}>
        <pre>{describeNode(node, draft)}</pre>
      </DeferredDetails>)}
    </> : <p>{versions.length ? '选择原版本和目标版本后即可比较。' : '发布至少一个版本后，即可与当前草稿比较。'}</p>}
  </section>;
}
