import type { FactorySopDraft } from '../../shared/types/factoryRequirements';
import { factorySopStageName } from './factorySopOrder';
export interface SopChange { node: string; field: string; before: string; after: string; layout?: boolean }
export function factorySopDiff(before: FactorySopDraft, after: FactorySopDraft): SopChange[] {
  const changes: SopChange[] = [];
  const add = (node: string, field: string, a: unknown, b: unknown, layout = false) => {
    const text = (value: unknown) => typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2);
    if (text(a) !== text(b)) changes.push({ node, field, before: text(a), after: text(b), layout });
  };
  add('流程', '名称', before.workflow.name, after.workflow.name);
  add('流程', '用途说明', before.workflow.description, after.workflow.description);
  const ids = new Set([...before.workflow.nodes, ...after.workflow.nodes].map(node => node.id));
  for (const id of ids) {
    const a = before.workflow.nodes.find(node => node.id === id), b = after.workflow.nodes.find(node => node.id === id);
    const name = factorySopStageName((b || a)!) + ' · ' + id;
    if (!a || !b) { add(name, a ? '移除节点' : '新增节点', a ? { ...a, prompt: before.roles.find(role => role.id === a.agentId)?.prompt } : undefined, b ? { ...b, prompt: after.roles.find(role => role.id === b.agentId)?.prompt } : undefined); continue; }
    add(name, '并行组', a.parallelGroup, b.parallelGroup);
    add(name, '节点名称', a.name, b.name); add(name, '节点类型', a.type, b.type);
    add(name,'应用预览配置',a.preview,b.preview);
    add(name,'子流程引用',a.subflow,b.subflow);
    add(name, '脚本执行配置', a.script, b.script);
    add(name, '阶段产物', a.artifactOutputs, b.artifactOutputs);
    add(name, '最多执行次数', a.maxAttempts, b.maxAttempts);
    add(name, '复核返工目标', a.rejectTo, b.rejectTo);
    const oldRole=before.roles.find(role=>role.id===a.agentId),newRole=after.roles.find(role=>role.id===b.agentId);add(name,'角色来源',{id:oldRole?.libraryId,revision:oldRole?.libraryRevision,name:oldRole?.name},{id:newRole?.libraryId,revision:newRole?.libraryRevision,name:newRole?.name});add(name,'角色执行配置',{executor:oldRole?.executor||'inherit',model:oldRole?.model,resourceName:oldRole?.resourceName,resourceRevision:oldRole?.resourceRevision,runtime:oldRole?.runtime,dockerImage:oldRole?.dockerImage,dockerImageId:oldRole?.dockerImageId,textModelSelection:oldRole?.textModelSelection,textModelName:oldRole?.textModelName},{executor:newRole?.executor||'inherit',model:newRole?.model,resourceName:newRole?.resourceName,resourceRevision:newRole?.resourceRevision,runtime:newRole?.runtime,dockerImage:newRole?.dockerImage,dockerImageId:newRole?.dockerImageId,textModelSelection:newRole?.textModelSelection,textModelName:newRole?.textModelName});
    add(name, '角色技能', oldRole?.skills || [], newRole?.skills || []);
    add(name, '角色 MCP 工具', oldRole?.mcpBindings || [], newRole?.mcpBindings || []);
    add(name, '角色指令', before.roles.find(role => role.id === a.agentId)?.prompt, after.roles.find(role => role.id === b.agentId)?.prompt);
    add(name, '画布位置', a.position, b.position, true);
  }
  const edges = (draft: FactorySopDraft) => draft.workflow.edges.map(edge => `${edge.source} → ${edge.target} (${edge.when})`).sort().join('\n');
  add('流程', '执行连线', edges(before), edges(after));
  return changes;
}
