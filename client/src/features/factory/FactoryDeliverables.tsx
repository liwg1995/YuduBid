import {OpenInNewWindowIcon,ReloadIcon,ListBulletIcon} from '@radix-ui/react-icons';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {FactoryDeliverable,FactoryDeliverableDocument,FactoryDeliverableSource,FactoryDeliverableExportProgress} from '../../shared/types/factoryDeliverables';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import {useCollectionPage} from '../../shared/ui/CollectionPagination';
import {useToast} from '../../shared/ui/ToastProvider';
const statusLabels:Record<FactoryDeliverable['status'],string>={current:'当前版本',history:'历史版本',invalidated:'需重新生成',pending:'待生成',working:'正在写入',unavailable:'不可读取',snapshot:'提交快照',accepted:'已验收快照'};
const versionLabel=(item:FactoryDeliverable)=>item.version===statusLabels[item.status]?item.version:item.version+' · '+statusLabels[item.status];
// Keep the document type readable when skill filenames include a long project code.
function documentTitle(item:FactoryDeliverable){
 const name=item.name.replace(/\.docx$/i,''),match=name.match(/(?:^|[-_—–])(SRS|SDD|SSS|SSDD|UTP|UTD|UTR|ITP|ITD|ITR|STP|STD|STN|STR)[-_—–](.+)$/i);
 return match&&/[\u3400-\u9fff]/.test(match[2])?match[2]:name;
}
function LoadingLabel(){
 return <span className="factory-reading-label"><ReloadIcon className="factory-loading-spin" aria-hidden="true"/><span>正在读取…</span></span>;
}
function DocumentSkeleton(){
 return <div className="factory-document-skeleton" aria-hidden="true"><i className="factory-skeleton-title"/>{Array.from({length:3},(_,index)=><div key={index}><i/><i/><i className="factory-skeleton-short"/></div>)}</div>;
}
function DeliverablesSkeleton(){
 return <div className="factory-deliverables-body factory-deliverables-loading" role="status" aria-label="正在读取交付文档"><div className="factory-deliverables-index" aria-hidden="true"><div className="factory-skeleton-search"/>{Array.from({length:5},(_,index)=><div className="factory-skeleton-row" key={index}><i/><i/></div>)}</div><div className="factory-deliverables-reader"><DocumentSkeleton/></div></div>;
}
// 主进程单次导出最多接受 40 个不同文档。
const exportLimit=40;
const exportable=(item:FactoryDeliverable)=>Boolean(item.hash)&&!['pending','working','unavailable'].includes(item.status);
export default function FactoryDeliverables({source,initialDocumentId,refreshKey='',embedded=false,listOnly=false}:{embedded?:boolean;listOnly?:boolean;source:FactoryDeliverableSource;initialDocumentId?:string;refreshKey?:string}){
 const api=window.yibiao!.factory,{showToast}=useToast();
 const [items,setItems]=useState<FactoryDeliverable[]>([]),[selected,setSelected]=useState<string[]>([]),[opened,setOpened]=useState(''),[document,setDocument]=useState<FactoryDeliverableDocument>(),[query,setQuery]=useState(''),[loading,setLoading]=useState(true),[reading,setReading]=useState(false),[error,setError]=useState(''),[readError,setReadError]=useState(''),[busy,setBusy]=useState(false),[progress,setProgress]=useState<FactoryDeliverableExportProgress>(),[notice,setNotice]=useState('');
 const [browse,setBrowse]=useState(false),browseButton=useRef<HTMLButtonElement>(null);
 const [storage,setStorage]=useState<{path?:string;kind:string}>();
 const loadedKey=useRef(''),documents=useRef(new Map<string,FactoryDeliverableDocument>());
 const sequence=useRef(0),requestId=useRef(''),alive=useRef(true);
 const {kind,id,submissionId}=source;
 const resolvedLink=useRef('');
 const load=useCallback(async()=>{
   const request=++sequence.current;
   setLoading(true);setError('');
   try {
     const source={kind,id,submissionId};
     void api.deliverablesLocation({source}).then(location=>{if(request===sequence.current)setStorage(location);}).catch(()=>{});
     const next=await api.deliverablesList(source);
     if(request!==sequence.current)return;
     const selectable=new Set(next.filter(exportable).map(item=>item.id));
     setItems(next);
     setSelected(current=>current.filter(id=>selectable.has(id)));
     // 深链接只定位一次，刷新时保留用户随后打开的版本。
     const link=JSON.stringify([kind,id,submissionId,initialDocumentId]);
     const target=initialDocumentId&&next.some(item=>item.id===initialDocumentId)?initialDocumentId:'';
     const follow=Boolean(target&&resolvedLink.current!==link);
     if(follow)setQuery('');
     resolvedLink.current=target?link:'';
     const currentItems=next.filter(item=>exportable(item)&&!['history','invalidated'].includes(item.status));
     const fallback=listOnly?next[0]:currentItems.find(item=>item.format==='docx')||currentItems[0]||next.find(item=>item.hash)||next[0];
     setOpened(current=>follow?target:next.some(item=>item.id===current)?current:fallback?.id||'');
   } catch(error) {
     if(request===sequence.current)setError(String(error));
   } finally {
     if(request===sequence.current)setLoading(false);
   }
 },[kind,id,submissionId,initialDocumentId,listOnly]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{setBrowse(false);setItems([]);setSelected([]);setOpened('');setQuery('');setNotice('');setDocument(undefined);setReadError('');setStorage(undefined);loadedKey.current='';documents.current.clear();},[kind,id,submissionId]);
 useEffect(()=>{void load();return()=>{sequence.current++;};},[load,refreshKey]);
 const item=items.find(item=>item.id===opened);
 useEffect(()=>{let disposed=false;if(listOnly||loading)return;const key=[kind,id,submissionId,item?.id,item?.hash].join('|');if(loadedKey.current!==key){setDocument(undefined);loadedKey.current=key;}setReadError('');setReading(false);if(!item?.hash)return;const cached=documents.current.get(key);if(cached){setDocument(cached);return;}setReading(true);void api.deliverablesRead({source:{kind,id,submissionId},documentId:item.id,expectedHash:item.hash}).then(next=>{if(!disposed){documents.current.set(key,next);if(documents.current.size>8)documents.current.delete(documents.current.keys().next().value!);setDocument(next);}}).catch(error=>{if(!disposed)setReadError(String(error));}).finally(()=>{if(!disposed)setReading(false);});return()=>{disposed=true;};},[kind,id,submissionId,item?.id,item?.hash,loading,listOnly]);
 useEffect(()=>api.onDeliverableExportProgress(value=>{if(value.requestId===requestId.current)setProgress(value);}),[]);
 async function exportDocuments(format:'md'|'docx',ids:string[]){if(!ids.length||busy)return;setBusy(true);setNotice('');setProgress(undefined);requestId.current=crypto.randomUUID();try{const result=await api.deliverablesExport({source:{kind,id,submissionId},documentIds:ids,expectedHashes:Object.fromEntries(items.filter(item=>ids.includes(item.id)).map(item=>[item.id,item.hash!])),format,requestId:requestId.current});if(result.success){showToast(`已导出 ${result.count} 份交付物：${result.fileName}`,'success');if(alive.current)setNotice(result.warnings?.join(' ')||'');}}catch(error){showToast(String(error),'error');}finally{if(alive.current)setBusy(false);requestId.current='';}}
 const currentDocument=loadedKey.current===[kind,id,submissionId,item?.id,item?.hash].join('|')?document:undefined;
 const term=query.trim().toLocaleLowerCase();
 const visible=items.filter(item=>[item.name,item.file,item.stage,versionLabel(item)].join(' ').toLocaleLowerCase().includes(term));
 const page=useCollectionPage(visible,{
   label:'交付物',compact:true,disabled:loading,scrollListIntoView:listOnly,
   selection:{index:visible.findIndex(item=>item.id===opened),onSelect:index=>setOpened(visible[index].id)},
 });
 const listRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   if(loading)return;
   listRef.current?.querySelector(listOnly?'[data-highlight]':'[aria-current="true"]')?.scrollIntoView({block:'nearest'});
 },[loading,listOnly,opened,browse,page.page,term]);
 const checkedItems=visible.filter(item=>exportable(item)&&!['history','invalidated'].includes(item.status));
 const selectedIds=new Set(selected);
 const selectedItems=items.filter(item=>selectedIds.has(item.id));
 const hiddenCount=term?selected.length-visible.filter(item=>selectedIds.has(item.id)).length:0;
 const overLimit=selected.length>exportLimit;
 const exportDisabled=busy||loading||!selected.length||overLimit;
 const checkedCount=checkedItems.filter(item=>selectedIds.has(item.id)).length;
 const selectAll=<label title="全选所有页中符合筛选条件的可导出版本。历史版本与失效版本可逐项勾选。">
   <input type="checkbox" aria-label="选择当前可导出交付物" disabled={busy||loading||!checkedItems.length}
     ref={input=>{if(input)input.indeterminate=checkedCount>0&&checkedCount<checkedItems.length;}}
     checked={checkedCount>0&&checkedCount===checkedItems.length}
     onChange={event=>{
       const ids=new Set(checkedItems.map(item=>item.id));
       const check=event.target.checked;
       setSelected(current=>check?[...new Set([...current,...ids])]:current.filter(id=>!ids.has(id)));
     }}/>
   {term?'全选匹配项':page.items.length<visible.length?'跨页全选':'全选'}
 </label>;
 const searchField = <input type="search" aria-label="筛选交付物" placeholder="搜索文档名称或路径" value={query} onChange={event => setQuery(event.target.value)}/>;
 const folderActions = <div className="factory-deliverables-heading-actions">
   {!embedded && storage?.path && <button className="factory-storage-location" type="button" aria-label="打开文件夹" title="打开文件夹" onClick={() => void api.deliverablesOpenFolder({source:{kind,id,submissionId}}).catch(error => showToast(String(error),'error'))}><OpenInNewWindowIcon/>{!listOnly && '打开文件夹'}</button>}
   <button type="button" aria-label="刷新列表" title="刷新列表" disabled={busy || loading} onClick={() => void load()}><ReloadIcon className={loading ? 'factory-loading-spin' : undefined}/></button>
 </div>;
 const documentList = <><div className="factory-deliverables-list" ref={listRef} key={page.page}>{page.items.map(item => {
   const content = <><strong title={item.name}>{documentTitle(item)}</strong><span title={versionLabel(item)}>{item.format === 'docx' ? 'Word 原件' : 'Markdown'} · {versionLabel(item)}{item.reviewed ? ' · 阶段已复核' : ''}</span><small title={item.file}>{item.file}</small></>;
   const checkbox = <input type="checkbox" aria-label={'选择' + item.name + ' ' + item.version} disabled={busy || loading || !exportable(item)} checked={selectedIds.has(item.id)} onChange={event => setSelected(current => event.target.checked ? [...current,item.id] : current.filter(id => id !== item.id))}/>;
   return listOnly
     ? <label className="factory-deliverable-row" key={item.id} data-status={item.status} data-highlight={item.id === initialDocumentId || undefined}>{checkbox}<span className="factory-deliverable-meta">{content}</span></label>
     : <div className="factory-deliverable-row" key={item.id} data-status={item.status}>{checkbox}<button type="button" aria-current={opened === item.id ? 'true' : undefined} onClick={() => { setOpened(item.id); setBrowse(false); }}>{content}</button></div>;
 })}{!visible.length && !loading && !error && <p>{items.length ? '没有匹配的交付物。' : listOnly ? '尚未生成交付文档。' : '尚未生成交付文档。需求规格、设计、测试用例等保存为文档后，会显示在这里。'}</p>}</div>{page.pagination}</>;
 return <section className="factory-deliverables" data-embedded={embedded} data-list-only={listOnly} data-browse={browse} data-loading={loading&&!items.length} aria-label="交付物列表" aria-busy={loading||busy}>
  {listOnly ? <header className="factory-deliverables-heading">{searchField}{folderActions}</header> : <header className="factory-deliverables-heading"><div><h3>{embedded && kind==='conversation' ? '当前工作区交付物' : '交付物'} <small>{loading?<LoadingLabel/>:error&&!items.length?'读取失败':items.filter(item=>item.hash).length+' 份文档'}</small></h3></div>{folderActions}</header>}
  <div className="factory-deliverables-actions">
    {!listOnly && <><button ref={browseButton} className="factory-deliverables-browse" type="button" aria-label="文档目录" title="搜索与选择文档" aria-expanded={browse} onClick={()=>setBrowse(value=>!value)}><ListBulletIcon/></button><select className="factory-deliverables-select" aria-label="当前交付文档" value={opened} disabled={loading||!items.length} onChange={event=>{setQuery('');setOpened(event.target.value);}}>{items.map(item=><option key={item.id} value={item.id}>{documentTitle(item)} · {item.format==='docx'?'Word':'MD'} · {versionLabel(item)}</option>)}</select></>}
    {selectAll}
    <span className="factory-deliverables-selection" aria-live="polite">
      {selected.length?'已选 '+selected.length+' 份':listOnly?items.filter(item=>item.hash).length+' 份文档':''}
      {hiddenCount>0&&`（${hiddenCount} 份不在筛选结果中）`}
    </span>
    {(overLimit||hiddenCount>0)&&<button type="button" disabled={busy||loading} onClick={()=>setSelected([])}>清空选择</button>}
    <button hidden={!selected.length} disabled={exportDisabled||selectedItems.some(item=>item.format==='docx')}
      onClick={()=>void exportDocuments('md',selected)}>导出 MD{selected.length>1?' 压缩包':''}</button>
    <button hidden={!selected.length} disabled={exportDisabled} onClick={()=>void exportDocuments('docx',selected)}>
      {selectedItems.length>0&&selectedItems.every(item=>item.format==='docx')?'导出 Word 原件':'导出 / 转换 Word'}{selected.length>1?' 压缩包':''}
    </button>
  </div>
  {overLimit&&<p className="factory-field-hint" role="status">每次最多导出 {exportLimit} 份。请取消部分勾选，或清空选择后按名称筛选并分批导出。</p>}
  {busy&&<div className="factory-deliverables-progress" role="status"><progress max={100} value={progress?.percent||0}/><span>{progress?.message||'正在准备导出…'}</span></div>}{notice&&<p className="factory-field-hint" role="status">{notice}</p>}{error&&<p className="factory-error" role="alert">{error}</p>}
  {listOnly ? loading && !items.length ? <div role="status"><LoadingLabel/></div> : documentList : loading&&!items.length?<DeliverablesSkeleton/>:<div className="factory-deliverables-body" onKeyDown={event=>{if(event.key==='Escape'&&browse){event.stopPropagation();setBrowse(false);browseButton.current?.focus();}}}><div className="factory-deliverables-index">{searchField}{documentList}</div>
   <div className="factory-deliverables-reader" onClick={()=>{if(browse)setBrowse(false);}}>{item?<><header><div><strong title={item.name}>{documentTitle(item)}</strong><small>{item.stage} · {versionLabel(item)}</small>{item.at&&<small>{new Date(item.at).toLocaleString('zh-CN')}</small>}</div><div><button hidden={item.format==='docx'} disabled={busy||loading||!exportable(item)||Boolean(readError)||reading||item.format==='docx'} onClick={()=>void exportDocuments('md',[item.id])}>MD</button><button disabled={busy||loading||!exportable(item)||Boolean(readError)||reading} onClick={()=>void exportDocuments('docx',[item.id])}>{item.format==='docx'?'导出 Word 原件':'转换为 Word'}</button></div></header><div className="factory-deliverables-document">{currentDocument&&item.format==='docx'&&<p className="factory-field-hint">文字预览；导出原件保留完整排版。</p>}{currentDocument&&item.format!=='docx'&&<p className="factory-field-hint">Word 转换使用通用排版。技能版式请导出技能生成的 DOCX 原件。</p>}{item.hash&&!currentDocument&&!readError?<div role="status" aria-label="正在读取文档"><LoadingLabel/><DocumentSkeleton/></div>:readError?<p role="alert">{readError}</p>:currentDocument?item.format==='docx'?<div style={{whiteSpace:'pre-wrap'}}>{currentDocument.content}</div>:<MarkdownPreview>{currentDocument.content}</MarkdownPreview>:<p>{item.reason||'此文档尚未生成。完成对应阶段后可在此查看和导出。'}</p>}{item.status==='working'&&<p className="factory-field-hint">任务正在更新文档，结束后刷新列表即可导出。</p>}</div></>:<p>选择一份交付物查看内容。</p>}</div>
  </div>}
 </section>;
}
