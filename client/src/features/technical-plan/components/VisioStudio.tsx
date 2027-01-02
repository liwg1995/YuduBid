import { useMemo, useRef, useState } from 'react';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
import type { FigureRequest, FigureResponse, VisioDraft } from '../../../shared/types/figure';
import { rankVisio, visioType, visioExample, type VisioSettings } from '../../../shared/utils/visioCatalog.mjs';
import { layoutVisio, preview } from '../../../shared/utils/visioLayout.mjs';
import type { TechnicalPlanProjectPayload } from '../types';
import { useDeviceIcons } from './VisioDeviceIcons';
import VisioSettingsFields from './VisioSettingsFields';

const fields: Record<string,string> = {
  name:'名称',title:'图题',items:'组件',label:'分组',owner:'职责或成果',rows:'分层与步骤',bands:'保障体系',
  actors:'参与者',messages:'消息',groups:'分组',links:'连线',lanes:'泳道',steps:'步骤',branches:'分支',
  zones:'区域',hosts:'主机及服务',upstream:'上联',downstream:'下联',hub:'核心',tasks:'任务',periods:'周期',
  milestones:'里程碑',dependencies:'依赖关系',goal:'目标',roles:'角色',scenes:'场景',support:'支撑',
  nullable:'允许为空',tables:'数据表',sqlType:'SQL 类型',key:'键类型',references:'引用表.字段',tiers:'网络层级',nodes:'节点',vertices:'节点',data:'数据',entities:'实体',attributes:'属性',fields:'字段',relations:'关系',
  root:'主题',task:'任务',gateway:'网关',event:'事件',action:'操作',output:'输出',page:'页面',menu:'菜单',records:'记录',
  teams:'团队',actions:'功能',causes:'成因',leftOnly:'左侧特有',rightOnly:'右侧特有',common:'共性',
  columns:'列名',system:'系统',cases:'用例',left:'左侧',right:'右侧',both:'共有',effect:'结果',children:'下级',
};

// 记录列表可增删；消息、连线等内部元组固定字段顺序。
function Fields({value,change,tuple=false,limit=10}:{limit?:number;value:unknown;change:(next:unknown)=>void;tuple?:boolean}) {
  if (Array.isArray(value)) return <div className="vs-list">
    {value.map((v,i)=><div key={i} className="vs-row">
      <Fields value={v} tuple={Array.isArray(v)} change={next=>change(value.map((s,j)=>i===j?next:s))}/>
      {!tuple && <button type="button" className="secondary-action" aria-label={`移除第${i+1}项`}
        disabled={value.length<2} onClick={()=>change(value.filter((_,j)=>i!==j))}>−</button>}
    </div>)}
    {!tuple && <button type="button" className="secondary-action" disabled={value.length>=limit}
      onClick={()=>change([...value,structuredClone(value.at(-1) ?? '')])}>＋ 添加一项</button>}
  </div>;
  if (value && typeof value==='object') return <div className="vs-list">
    {Object.entries(value).filter(([key])=>key!=='type' && key!=='nullable' &&
      (key!=='references' || ('key' in value && String(value.key).includes('FK')))).map(([key,v])=><div key={key}>
      <span>{key==='columns' && 'name' in value ? '字段' : fields[key] || key}</span>
      {key==='key' && 'sqlType' in value ? <select value={String(v)} onChange={e=>{
        const kind=e.target.value;
        const col=value as {references?:string;nullable?:boolean};
        change({...value,key:kind,references:kind.includes('FK') ? col.references ?? '' : '',
          nullable:kind.includes('FK') ? col.nullable : undefined});
      }}>
        {['-','PK','FK','UK','PK/FK','FK/UK'].map(k=><option key={k} value={k}>{k==='-'?'普通字段':k}</option>)}
      </select> : key==='event' ? <select value={String(v)} onChange={e=>change({...value,event:e.target.value})}>
          <option value="start">开始</option><option value="end">结束</option>
        </select> : key==='gateway' && (v==='exclusive'||v==='parallel'||v==='decision')
        ? <select value={v} onChange={e=>change({...value,gateway:e.target.value})}><option value="decision">判断</option><option value="exclusive">互斥</option><option value="parallel">并行</option></select>
        : <Fields value={v} limit={key==='tiers'||key==='tables'?6:key==='columns'?8:key==='links' && 'tiers' in value?28:10} change={next=>change({...value,[key]:next})}/>}
    </div>)}
    {'sqlType' in value && 'key' in value && String(value.key).includes('FK') && <div>
      <span>外键可空性</span>
      <select value={String('nullable' in value ? value.nullable : undefined)}
        onChange={e=>change({...value,nullable:e.target.value==='undefined' ? undefined : e.target.value==='true'})}>
        <option value="undefined">未说明</option><option value="true">允许为空</option><option value="false">不能为空</option>
      </select>
    </div>}
  </div>;
  if (typeof value==='boolean') return <input type="checkbox" checked={value} onChange={e=>change(e.target.checked)}/>;
  return <input type={typeof value==='number'?'number':'text'} value={String(value ?? '')}
    onChange={e=>change(typeof value==='number'?Number(e.target.value):e.target.value)}/>;
}

// 仅同步唯一改名的端点。插入、删除和重名保留原始连线，交给布局器提示。
function syncReferences(old:VisioDraft,next:VisioDraft) {
  if (Array.isArray(old.tables) && Array.isArray(next.tables) && old.tables.length===next.tables.length) {
    const before=old.tables, after=next.tables;
    const refs=new Map<string,string>();
    for (const [i,t] of before.entries()) {
      if (t.columns.length!==after[i].columns.length) return next;
      t.columns.forEach((c:{name:string},j:number)=>{
        const from=t.name+'.'+c.name, to=after[i].name+'.'+after[i].columns[j].name;
        if (from!==to) refs.set(from.toLowerCase(),to);
      });
    }
    if (refs.size) return {...next,tables:after.map(t=>({...t,columns:t.columns.map((c:{references:string})=>
      ({...c,references:refs.get(c.references?.toLowerCase())??c.references}))}))};
  }
  if (Array.isArray(old.tiers) && Array.isArray(next.tiers) && Array.isArray(next.links)) {
    const a=old.tiers.flatMap(t=>t.items), b=next.tiers.flatMap(t=>t.items);
    const index=a.findIndex((v,i)=>v!==b[i]);
    if (index>=0 && a.length===b.length && new Set(a).size===a.length && new Set(b).size===b.length)
      return {...next,links:next.links.map((r:string[])=>r.map((v,i)=>i<2 && v===a[index]?b[index]:v))};
  }
  for (const [field,links,count] of [['vertices','links',2],['groups','links',2],['actors','messages',2],['lanes','steps',1]] as const) {
    const a=old[field], b=next[field], rows=next[links];
    if (!Array.isArray(a) || !Array.isArray(b) || a.length!==b.length || !Array.isArray(rows)) continue;
    const name=(v:string|{name:string})=>typeof v==='string'?v:v.name;
    const from=a.map(name),to=b.map(name);
    const index=from.findIndex((v,i)=>v!==to[i]);
    if (index<0 || new Set(from).size!==a.length || new Set(to).size!==b.length) continue;
    return {...next,[links]:rows.map((r:string[])=>r.map((v,i)=>i<count && v===from[index]?to[index]:v))};
  }
  return next;
}

interface Props {
  requestFigure: (payload: TechnicalPlanProjectPayload & FigureRequest) => Promise<FigureResponse>;
  scope: TechnicalPlanProjectPayload & {nodeId:string;expected:string;originalKey?:string};
  source?: FigureResponse['figure'];
  url?: string;
  chapterTitle: string;
  defaults?: VisioSettings;
  disabled: boolean;
  onApply:(res:FigureResponse)=>Promise<void>;
}
export default function VisioStudio({requestFigure,scope,source,url,chapterTitle,defaults,disabled,onApply}:Props) {
  const [open,setOpen] = useState(false);
  const [showContent,setShowContent] = useState(false);
  const [busy,setBusy] = useState(false);
  const [draft,setDraft] = useState<VisioDraft>();
  const [sources] = useState(()=>new WeakMap<VisioDraft,string>());
  const [style,setStyle] = useState<VisioSettings>({});
  const [undo,setUndo] = useState<VisioDraft[]>([]);
  const {showToast} = useToast();
  const { confirm } = useAppDialog();
  const initial = useRef('');
  const match = useMemo(()=>open ? rankVisio(chapterTitle,scope.expected)[0]?.item : undefined,[open,chapterTitle,scope.expected]);
  const library=useDeviceIcons(open && !!style.icons,style.iconSet);
  const changedType = !!draft && !!style.type && style.type !== 'auto' && style.type !== draft.type;
  const result = useMemo(()=>{
    if (!draft) return {};
    try {
      const layout = layoutVisio(draft,{...style,type:draft.type},false,library);
      return {src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(preview(layout)),height:Math.ceil(layout.height)};
    } catch(e) { return {error:e instanceof Error ? e.message : '请核对节点与连线'}; }
  },[draft,style,library]);
  const request = (payload:Omit<FigureRequest,'nodeId'>)=>requestFigure({
    ...scope,format:'vsdx',url:source ? undefined : url,...payload,
  });
  async function run(fn:()=>Promise<void>) {
    setBusy(true);
    try { await fn(); } catch(e) { showToast(e instanceof Error?e.message:'图稿操作失败','error'); }
    finally { setBusy(false); }
  }
  function update(next:VisioDraft, hash=draft && sources.get(draft)) {
    if (hash) sources.set(next,hash);
    if (draft) setUndo(prev=>[...prev.slice(-29),draft]);
    setDraft(next);
  }
  const start = ()=>run(async()=>{
    const original = source || (url ? await request({action:'draft'}) : undefined);
    const initialStyle: VisioSettings = {...original?.visioStyle || defaults,type:original?.visioDraft?.type || 'auto'};
    initial.current = JSON.stringify([original?.visioDraft, initialStyle]);
    setStyle(initialStyle);
    if (original?.visioDraft && original.visioSourceHash) sources.set(original.visioDraft,original.visioSourceHash);
    setDraft(original?.visioDraft);
    setUndo([]);
    setShowContent(!!original);
    setOpen(true);
  });
  const close = async () => {
    if (busy) return;
    if (draft && initial.current !== JSON.stringify([draft, style]) && !await confirm({
      title: '放弃 Visio 图稿修改？', description: '图稿还没有应用到章节，关闭后将丢失本次编辑。',
      confirmLabel: '放弃修改', cancelLabel: '继续编辑', danger: true,
    })) return;
    setOpen(false);
  };
  const save = (action:'export'|'render')=>run(async()=>{
    if (!draft || changedType) return;
    const response = await request({action,visioDraft:draft,visioSourceHash:sources.get(draft),visioStyle:{...style,type:draft.type}});
    if (response.saved) showToast('已导出 Visio 图稿','success');
    if (response.figure) { await onApply(response); setOpen(false); }
  });
  return <>
    <button type="button" className="secondary-action" disabled={disabled || busy} onClick={start}>{url?'编辑 / 导出 Visio':'新增 Visio 配图'}</button>
    <AppDialog open={open} onOpenChange={v=>{ if (!v) void close(); }} preventClose={busy} title="Visio 图稿" cardClassName="vs-dialog"
      description="编辑节点与样式在本地完成。应用后请保存章节修改，也可单独导出 Visio 文件。"
      actions={<>
        <button className="secondary-action" disabled={busy || !undo.length} onClick={()=>{setDraft(undo.at(-1));setStyle({...style,type:undo.at(-1)?.type});setUndo(undo.slice(0,-1));}}>撤销</button>
        <button className="secondary-action" disabled={busy || changedType || !result.src} onClick={()=>save('export')}>导出 .vsdx</button>
        <button className="primary-action" disabled={busy || changedType || !result.src || disabled} onClick={()=>save('render')}>应用图稿</button>
      </>}>
      <div className="vs-body">
        <fieldset className="vs-controls" disabled={busy}>
          <div className="vs-tabs">
            <button type="button" className="secondary-action" aria-pressed={!showContent} onClick={()=>setShowContent(false)}>图型与样式</button>
            <button type="button" className="secondary-action" aria-pressed={showContent} disabled={!draft || changedType} onClick={()=>setShowContent(true)}>内容与连线</button>
          </div>
          {!showContent && <>
          {changedType && <small role="status">预览仍为原图，请按正文生成新图或载入示例。</small>}
          <div className="vs-actions">
            <button type="button" className="secondary-action" onClick={()=>{update(structuredClone(visioExample(visioType(style.type)?.type || match?.type || 'architecture',style.detail)));setShowContent(true);}}>载入示例</button>
            <button type="button" className="secondary-action" onClick={()=>run(async()=>{
              const {visioDraft,visioSourceHash}=await request({action:'draw',draftOnly:true,visioStyle:style});
              if (visioDraft) {update(visioDraft,visioSourceHash);setShowContent(true);}
            })}>{busy?'处理中…':'根据正文生成'}</button>
          </div>
          <VisioSettingsFields disabled={busy} value={style} onChange={setStyle} library={library}
            recommendation={match ? `本节推荐${match.name}` : undefined}/>
          </>}
          {draft && showContent && <>
            {(!!draft.vertices || !!draft.groups) && <small>连线依次填写起点、终点、关系。节点改名时同步更新连线。</small>}
            <Fields value={draft} change={v=>update(syncReferences(draft,v as VisioDraft))}/>
          </>}
        </fieldset>
        <div className="vs-preview">
          {result.src && <><small>{visioType(draft?.type)?.name} · 156 × {result.height} mm</small><img src={result.src} alt="当前 Visio 图稿预览"/></>}
          <p role="status">{result.error || (!draft && '选择图型后载入示例，或使用文本模型根据正文生成。')}</p>
        </div>
      </div>
    </AppDialog>
  </>;
}
