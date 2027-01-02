import { PersonIcon, PlusIcon } from '@radix-ui/react-icons';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { FactoryConversationReference as Reference } from '../../shared/types/factoryConversations';
import AppDialog from '../../shared/ui/AppDialog';
import FactoryReferencePreview from './FactoryReferencePreview';
import { factoryDisplayName, factoryReferenceDescription } from './factoryDisplayName';

const kinds: Record<string, string> = { role: '角色', skill: '技能', requirement: '需求', sop: '标准流程', repository: '仓库／Git连接' };

interface Props {
  value: Reference[];
  onChange: (refs: Reference[]) => void;
  disabled: boolean;
  openRequest?: number;
  materialsOnly?: boolean;
  onCreateWorkflow?: (id: string) => void;
  renderTrigger?: (open: () => void) => ReactNode;
}

export default function FactoryConversationReferences({
  value, onChange, disabled, openRequest = 0, materialsOnly = false, onCreateWorkflow, renderTrigger,
}: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Reference[]>();
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('all');
  const [preview, setPreview] = useState<Reference>();
  const [error, setError] = useState('');
  const closePreview = useCallback(() => setPreview(undefined), []);
  useEffect(() => { if (openRequest) setOpen(true); }, [openRequest]);
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    setError('');
    setPreview(undefined);
    setItems(undefined);
    void window.yibiao!.factory.conversationReferenceCatalog().then(result => {
      if (!disposed) setItems(materialsOnly ? result.filter(item => item.kind !== 'role') : result);
    }).catch(reason => { if (!disposed) setError(String(reason)); });
    return () => { disposed = true; };
  }, [open, materialsOnly]);

  function openMaterials() {
    setKind('all');
    if (materialsOnly) setFilter('');
    setOpen(true);
  }
  function remove(ref: Reference) {
    onChange(value.filter(item => item.kind !== ref.kind || item.id !== ref.id));
  }
  const selected = value.filter(ref => ref.kind !== 'attachment');
  const visible = items?.filter(item => (kind === 'all' ? item.kind !== 'role' : item.kind === kind)
    && (!filter || item.name?.includes(filter)));
  const description = kind === 'role'
    ? '角色用于本轮独立分析或开发协作，不会自动启动完整交付流程。开发角色仍需单独开启本轮开发委派。'
    : materialsOnly ? '选中的公共资料会用于后续消息。引用标准流程不会启动任务。'
      : '发送消息时，助手会读取所选资料。你可以依据已有需求编写测试用例，或按照技能规范检查方案。选择会随当前对话保存。';

  return <div className="factory-chat-references">
    {renderTrigger ? renderTrigger(openMaterials) : <>
      <button className="factory-reference-tool" type="button" disabled={disabled} onClick={openMaterials}
        title={materialsOnly ? '添加项目公共资料，用于后续消息。' : '添加本轮参考资料，引用流程只提供背景。'}>
        <PlusIcon aria-hidden="true" />添加参考 · {selected.length ? `已选 ${selected.length} 项` : '可选'}
      </button>
      {!materialsOnly && <button className="factory-reference-tool" type="button" disabled={disabled}
        title="选择本轮协作角色，开发角色需要单独授权。" onClick={() => { setKind('role'); setOpen(true); }}>
        <PersonIcon aria-hidden="true" />协作角色 · 按需
      </button>}
      <small className="factory-reference-help">
        {materialsOnly ? '项目公共资料用于后续消息。引用标准流程不会自动启动任务。' : '参考用于本轮消息。引用标准流程不会自动启动任务，开发角色需单独授权。'}
      </small>
    </>}
    <div className="factory-reference-chips" aria-label={materialsOnly ? '项目公共资料' : '本轮已选参考'}>
      {selected.map(ref => <button className="factory-reference-chip" type="button" key={ref.kind + ref.id}
        disabled={disabled} title={'移除参考：' + ref.name} aria-label={'移除参考：' + ref.name} onClick={() => remove(ref)}>
        <span>{ref.kind === 'role' ? '参与协作' : ref.kind === 'skill' ? '技能' : ref.kind === 'sop' ? '流程参考' : '业务参考'} · {factoryDisplayName(ref.name)}</span>
        <span aria-hidden="true">×</span>
      </button>)}
    </div>
    <AppDialog open={open} onOpenChange={setOpen} title={kind === 'role' ? '选择协作角色' : '选择参考资料'}
      description={description} cardClassName="factory-page factory-req-dialog"
      actions={<button type="button" onClick={() => setOpen(false)}>完成选择</button>}>
      <div className="factory-template-preview-body">
        <p className="factory-field-hint">需求提供业务依据，技能提供工作方法，标准流程提供阶段与产物规范。选好后，在消息中说明希望助手据此完成什么。需要逐阶段产出并复核时，请从对话创建流程任务。</p>
        <div className="factory-reference-filters">
          <label>资源类型<select aria-label="引用资源类型" value={kind} onChange={event => setKind(event.target.value)}>
            <option value="all">全部资料</option>
            {Object.entries(kinds).filter(([key]) => !materialsOnly || key !== 'role').map(([key, name]) =>
              <option key={key} value={key}>{name}</option>)}
          </select></label>
          <label>查找资源<input aria-label="查找引用资源" value={filter} onChange={event => setFilter(event.target.value)} /></label>
        </div>
        {error && <p role="alert">{error}</p>}
        {!error && !visible?.length && <p role="status" className="factory-field-hint">
          {!visible ? '正在读取资料…' : filter ? '找不到匹配的资料，请换个关键词。' : '暂无可选资料。'}
        </p>}
        <div className="factory-reference-list">
          {visible?.map(item => {
            const checked = value.some(ref => ref.kind === item.kind && ref.id === item.id);
            return <div key={item.kind + item.id}>
              <label>
                <input type="checkbox" checked={checked} disabled={disabled}
                  onChange={() => checked ? remove(item) : onChange([...value, item])} />
                <span><strong>{kinds[item.kind]} · {factoryDisplayName(item.name)}{item.revision ? ' · v' + item.revision : ''}</strong>
                  <small>{factoryReferenceDescription(item)}</small></span>
              </label>
              <button type="button" onClick={() => void window.yibiao!.factory.conversationReferencePreview(item)
                .then(setPreview).catch(reason => setError(String(reason)))}>查看内容</button>
              {item.kind === 'sop' && onCreateWorkflow && <button type="button" onClick={() => {
                setOpen(false);
                setPreview(undefined);
                onCreateWorkflow(item.id);
              }}>创建流程任务</button>}
            </div>;
          })}
        </div>
      </div>
    </AppDialog>
    {preview && <FactoryReferencePreview value={preview} onClose={closePreview} />}
  </div>;
}
