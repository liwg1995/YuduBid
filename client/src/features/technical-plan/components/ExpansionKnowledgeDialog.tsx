import { knowledgeFolders } from '../services/knowledgeFolders';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { useEffect, useRef, useState } from 'react';
import type { KnowledgeBaseIndex, KnowledgeItem } from '../../knowledge-base/types';
import { AppDialog, useToast } from '../../../shared/ui';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedIds: string[];
  onSave: (ids: string[]) => Promise<void>;
}

export default function ExpansionKnowledgeDialog({ open, onOpenChange, selectedIds, onSave }: Props) {
  const { showToast } = useToast();
  const [index, setIndex] = useState<KnowledgeBaseIndex>();
  const [draft, setDraft] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [collapsed,setCollapsed] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const previewRequest = useRef(0);
  const [preview, setPreview] = useState<KnowledgeItem[]>([]);
  const [previewName, setPreviewName] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    previewRequest.current += 1;
    setCollapsed([]); setDraft(selectedIds); setQuery(''); setPreview([]); setPreviewName(''); setPreviewLoading(false); setError(''); setLoading(true);
    window.yibiao?.knowledgeBase.list().then(value => { if (active) setIndex(value); })
      .catch(reason => { if (active) setError(String(reason.message || reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open]);
  const documents = index?.documents.filter(item => item.status === 'success') || [];
  const available = new Set(documents.map(item => item.id));
  const groups = knowledgeFolders(index?.folders || [],documents,query);
  const view = async (id: string, name: string) => {
    const request = ++previewRequest.current;
    setPreviewName(name); setPreview([]); setPreviewLoading(true);
    try { const items=await window.yibiao!.knowledgeBase.readItems(id); if(request===previewRequest.current)setPreview(items); }
    catch (reason) { if (request === previewRequest.current) showToast(reason instanceof Error ? reason.message : '读取知识内容失败', 'error'); }
    finally { if (request === previewRequest.current) setPreviewLoading(false); }
  };
  const save = async () => {
    setSaving(true);
    try { await onSave(draft.filter(id => available.has(id))); onOpenChange(false); }
    catch (reason) { showToast(reason instanceof Error ? reason.message : '保存参考资料失败', 'error'); }
    finally { setSaving(false); }
  };
  return <AppDialog open={open} onOpenChange={onOpenChange} preventClose={saving}
    title="选择参考知识库" description="已处理文档中的知识条目将用作事实大纲和章节扩写的参考。"
    cardClassName="expansion-knowledge-dialog" actions={<>
      <button type="button" className="secondary-action" disabled={saving} onClick={() => onOpenChange(false)}>取消</button>
      <button type="button" className="primary-action" disabled={loading || saving || Boolean(error)} onClick={() => void save()}>{saving ? '正在保存…' : '应用参考资料'}</button>
    </>}>
    <div className="expansion-knowledge-tools">
      <label className="expansion-knowledge-search">
        <MagnifyingGlassIcon aria-hidden="true" />
        <input type="search" aria-label="搜索文件夹或文档" value={query} onChange={event => {setQuery(event.target.value);setCollapsed([]);}} placeholder="搜索文件夹或文档" />
      </label>
      <div className="expansion-knowledge-selection">
        <span aria-live="polite">已选 {draft.filter(id => available.has(id)).length} 个文档</span>
        <button type="button" className="secondary-action" disabled={saving || !draft.length} onClick={() => setDraft([])}>清空选择</button>
      </div>
    </div>
    {error ? <p role="alert">读取知识库失败：{error}。请关闭后重试。</p>
      : loading ? <p role="status">正在读取知识库…</p>
      : !documents.length ? <p>暂无已处理文档，请先到知识库导入并处理资料。</p>
      : <div className={`expansion-knowledge-results${previewName ? ' has-preview' : ''}`}>
        <div className="expansion-knowledge-list">
          {groups.length ? groups.map(({folder,documents:items})=>{
            const ids = new Set(items.map(item=>item.id));
            const count = draft.filter(id=>ids.has(id)).length;
            const expanded = !collapsed.includes(folder.id);
            return <section key={folder.id} className="expansion-reference-folder">
              <header>
                <button type="button" aria-expanded={expanded} onClick={()=>setCollapsed(prev=>expanded ? [...prev,folder.id] : prev.filter(id=>id!==folder.id))}>
                  <span aria-hidden="true">{expanded?'▾':'▸'}</span> {folder.name}
                </button>
                <small>已选 {count} / {items.length}</small>
                <button type="button" disabled={saving} onClick={()=>setDraft(prev=>count===items.length
                  ? prev.filter(id=>!ids.has(id)) : [...new Set([...prev,...ids])])}>
                  {count===items.length?'取消全选':query.trim()?'全选结果':'全选'}
                </button>
              </header>
              {expanded && items.map(item => <div key={item.id}>
                <label>
                  <input type="checkbox" checked={draft.includes(item.id)} disabled={saving}
                    onChange={event => setDraft(prev => event.target.checked ? [...prev, item.id] : prev.filter(id => id !== item.id))} />
                  <span><strong>{item.file_name}</strong><small>{item.item_count || 0} 条知识</small></span>
                </label>
                <button type="button" className="secondary-action" onClick={() => void view(item.id, item.file_name)}>查看内容</button>
              </div>)}
            </section>;
          }) : <p>没有匹配的文档</p>}
        </div>
        {previewName && <section className="expansion-knowledge-preview" aria-label="知识条目预览" tabIndex={0}>
          <h3>{previewName}</h3>
          {previewLoading ? <p role="status">正在读取知识条目…</p> : preview.length
            ? preview.map(item => <article key={item.id}><strong>{item.title}</strong><p>{item.content}</p></article>)
            : <p>暂无可读条目</p>}
        </section>}
      </div>}
  </AppDialog>;
}
