import { useEffect, useMemo, useState } from 'react';
import type { KnowledgeBaseIndex } from '../../knowledge-base/types';

export default function OutlineReferencePicker({ selectedIds, onChange, disabled }: { selectedIds: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
  const [index, setIndex] = useState<KnowledgeBaseIndex>({ folders: [], documents: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let disposed = false; setLoading(true); setError('');
    void (async () => {
      try {
        if (!window.yibiao?.knowledgeBase) throw new Error('知识库服务尚未就绪');
        const next = await window.yibiao.knowledgeBase.list();
        if (!disposed) setIndex(next);
      } catch (cause) { if (!disposed) setError(cause instanceof Error ? cause.message : String(cause)); }
      finally { if (!disposed) setLoading(false); }
    })();
    return () => { disposed = true; };
  }, [revision]);
  const available = useMemo(() => new Map(index.documents.filter(doc => doc.status === 'success').map(doc => [doc.id, doc])), [index]);
  const selected = new Set(selectedIds);
  const missing = selectedIds.filter(id => !available.has(id));
  const keyword = query.trim().toLocaleLowerCase('zh-CN');
  const groups = useMemo(() => {
    type Folder = { id: string; name: string; documents: KnowledgeBaseIndex['documents'] };
    const byFolder = new Map<string, Folder>(index.folders.map(folder => [folder.id, { id: folder.id, name: folder.name, documents: [] }]));
    const other: Folder = { id: '', name: '未分类文档', documents: [] };
    for (const doc of available.values()) {
      const folder = byFolder.get(doc.folder_id) || other;
      if (!keyword || `${folder.name} ${doc.file_name}`.toLocaleLowerCase('zh-CN').includes(keyword)) folder.documents.push(doc);
    }
    return [...byFolder.values(), other].filter(group => group.documents.length);
  }, [index.folders, available, keyword]);
  const remove = (id: string) => onChange(selectedIds.filter(item => item !== id));
  return <section className="feasibility-outline-references" aria-label="知识库参考文档">
    <div className="feasibility-outline-reference-head">
      <strong>知识库参考（可选）</strong><span role="status">已选 <b className="yb-figure" data-tone="accent">{selectedIds.length}</b> 份</span>
      <button type="button" className="secondary-action" disabled={disabled || !selectedIds.length} onClick={() => onChange([])}>清空选择</button>
    </div>
    {loading ? <p role="status">正在读取知识库…</p> : error ? (
      <div role="alert" className="feasibility-reader-feedback">
        <strong>知识库读取失败，已保留原选择。</strong><p>{error}</p>
        <button type="button" className="secondary-action" disabled={disabled} onClick={() => setRevision(value => value + 1)}>重新读取知识库</button>
      </div>
    ) : <>
      {missing.length > 0 && <div className="feasibility-outline-reference-warning" role="status">
        <span>{missing.length} 份已选文档当前不可用，生成时可能无法引用。</span>
        <button type="button" className="secondary-action" disabled={disabled}
          onClick={() => onChange(selectedIds.filter(id => available.has(id)))}>移除不可用选择</button>
      </div>}
      {!available.size ? <p>暂无处理完成的知识库文档，可直接生成目录。</p> : <>
        <input type="search" aria-label="搜索参考文档" placeholder="搜索文件夹或文档" value={query}
          onChange={event => setQuery(event.target.value)} />
        <div className="feasibility-outline-reference-list">
          {groups.length ? groups.map(group => {
            const ids = new Set(group.documents.map(doc => doc.id));
            const count = group.documents.filter(doc => selected.has(doc.id)).length;
            return <fieldset key={group.id} disabled={disabled}>
              <legend>{group.name}</legend>
              <div className="feasibility-outline-reference-group-actions">
                <span><b className="yb-figure">{count} / {ids.size}</b> 份</span>
                <button type="button" className="secondary-action" disabled={disabled || count === ids.size}
                  onClick={() => onChange([...new Set([...selectedIds, ...ids])])}>{keyword ? '选中匹配项' : '选中本组'}</button>
                <button type="button" className="secondary-action" disabled={disabled || !count}
                  onClick={() => onChange(selectedIds.filter(id => !ids.has(id)))}>{keyword ? '取消匹配项' : '取消本组'}</button>
              </div>
              {group.documents.map(doc => <label key={doc.id}>
                <input type="checkbox" checked={selected.has(doc.id)}
                  onChange={() => selected.has(doc.id) ? remove(doc.id) : onChange([...selectedIds, doc.id])} />
                <span>{doc.file_name}</span><small>{doc.item_count || 0} 条</small>
              </label>)}
            </fieldset>;
          }) : <p>没有匹配的文档，已保留原选择。</p>}
        </div>
      </>}
      {selectedIds.length > 0 && <details className="feasibility-outline-reference-selected">
        <summary>查看已选参考（{selectedIds.length}）</summary>
        {selectedIds.map((id, position) => {
          const name = available.get(id)?.file_name || `不可用文档 ${position + 1}`;
          return <div key={id}>
            <span>{name}</span>
            <button type="button" className="secondary-action" aria-label={`移除参考 ${name}`}
              disabled={disabled} onClick={() => remove(id)}>移除</button>
          </div>;
        })}
      </details>}
    </>}
  </section>;
}
