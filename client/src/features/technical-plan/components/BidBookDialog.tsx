import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import type { BidBookQuestion, BookMode } from '../../../shared/types/outline';
import { bookModeLabels } from '../../../shared/utils/planChapters.mjs';
import { useAppDialog, useToast } from '../../../shared/ui';
import './documentOutline.css';

const tips = {
  form: '请按招标原件填写，保留表格、签字和盖章位置。可在商务模板中处理原表。',
  respond: '请在逐条应答中核对每条要求、响应和证明材料。',
  manual: '请手动补入所需内容或附件，并在导出前核实。',
  group: '保留目录层级。下级条目分别按各自的处理方式编制。',
  write: '仅根据确认的技术要求生成本节正文。',
};
type Props = {taskId:string; questionId:string; message:string; book:BidBookQuestion; replacing:boolean};

export function BidBookDialog({taskId,questionId,message,book,replacing}:Props) {
  const [open,setOpen] = useState(true);
  const [rows,setRows] = useState(book.rows);
  const available = rows.filter(item=>!item.excluded);
  const [checked,setChecked] = useState(()=>new Set(available.map(item=>item.id)));
  const [activeId,setActiveId] = useState(rows[0]?.id);
  const [query,setQuery] = useState('');
  const [saving,setSaving] = useState(false);
  const {showToast} = useToast();
  const {confirm} = useAppDialog();
  const keyword = query.trim().toLowerCase();
  const visible = rows.filter(row=>[row.id,row.title,row.citation,row.excluded,bookModeLabels[row.mode]].join(' ').toLowerCase().includes(keyword));
  const active = visible.find(row=>row.id===activeId) || visible[0];
  const selected = rows.filter(row=>checked.has(row.id));
  const writing = selected.filter(row=>row.mode==='write');
  const invalid = writing.find(row=>!row.description.trim());
  const parentAllowsWriting = active && !rows.some(row=>active.id.startsWith(row.id+'.') && !['group','write'].includes(row.mode));

  function toggle(id:string,value:boolean) {
    const next = new Set(checked);
    for (const row of available) {
      if (row.id===id || row.id.startsWith(id+'.')) {
        if (value) next.add(row.id);
        else next.delete(row.id);
      } else if (value && id.startsWith(row.id+'.')) next.add(row.id);
    }
    setChecked(next);
  }
  function chooseMode(mode:BookMode) {
    setRows(rows.map(row=>{
      if (row.id===active.id) return {...row,mode};
      if (row.id.startsWith(active.id+'.') && !['group','write'].includes(mode) && row.mode==='write') {
        return {...row,mode:'manual'};
      }
      return row;
    }));
  }
  async function submit(cancel=false) {
    setSaving(true);
    try {
      if (replacing && !cancel && !await confirm({
        title:'用整册目录替换当前目录？',description:'应用后将清空旧事实、全部正文（含手填内容）和生成进度。取消可继续核对。',
        confirmLabel:'确认替换并清空',danger:true,
      })) return;
      const bookDecisions = selected.map(({id,mode,description})=>({id,mode,description}));
      await window.yibiao!.tasks.answerOutlineQuestion({taskId,questionId,answer:cancel?{action:'stop'}:{action:'apply',bookDecisions}});
    } catch (error) {
      showToast(error instanceof Error ? error.message : '提交整册目录失败','error');
    } finally { setSaving(false); }
  }
  return <>
    <button className="secondary-action" onClick={()=>setOpen(true)}>核对整册目录</button>
    <Dialog.Root open={open} onOpenChange={value=>{if(!saving)setOpen(value);}}><Dialog.Portal>
      <Dialog.Overlay className="content-regenerate-modal"/>
      <Dialog.Content className="outline-question-dialog document-outline-dialog bid-book-dialog">
        <header>
          <Dialog.Title>确认整册目录 · {book.scope==='business'?'商务标':'完整投标文件'}</Dialog.Title>
          <Dialog.Description>{message}</Dialog.Description>
        </header>
        <div className="document-outline-panels">
          <section className="document-outline-browser">
            <div><strong>已选 {checked.size} 项 · 排除 {rows.length-available.length} 项</strong>
              <button type="button" disabled={saving || !available.length} onClick={()=>setChecked(new Set(checked.size===available.length?[]:available.map(row=>row.id)))}>
                {checked.size===available.length?'清空选择':'选择本册全部'}
              </button>
            </div>
            <input type="search" aria-label="搜索整册目录" placeholder="搜索标题、文件或处理方式" value={query} onChange={e=>setQuery(e.target.value)}/>
            <div className="document-outline-list">
              {visible.map(row=><div key={row.id} className={row.id===active?.id?'is-active':''}
                style={{paddingInlineStart:8+Math.min(5,row.id.split('.').length-1)*14}}>
                <input type="checkbox" checked={checked.has(row.id)} disabled={!!row.excluded || saving}
                  aria-label={`选中 ${row.id} ${row.title}`} onChange={e=>toggle(row.id,e.target.checked)}/>
                <button type="button" aria-current={row.id===active?.id} onClick={()=>setActiveId(row.id)}>
                  <small>{row.id}</small><span>{row.title}<small>{row.excluded || bookModeLabels[row.mode]}{!row.citation && ' · 拟定'}</small></span>
                </button>
              </div>)}
              {!visible.length && <p>没有匹配的条目</p>}
            </div>
          </section>
          <section className="document-outline-editor">
            {active && <>
              <strong>{active.id} {active.title}</strong>
              {active.citation ? <div className="bid-book-evidence">
                <small>{active.citation}</small><p>{active.quote}</p></div>
                : <p>按响应文件要求拟定，未定位到原文标题。</p>}
              {!active.citation && book.requirements && <details className="document-outline-rule">
                <summary>查看响应文件要求摘录</summary><p>{book.requirements}</p>
              </details>}
              {active.excluded ? <>
                <strong>{active.excluded}，不纳入本册</strong>
                {active.excluded==='报价单独成册' && <p>{book.priceRule}</p>}
              </> : <>
                {active.source_requirement_title && <small>关联指标 · {active.source_requirement_title}</small>}
                <label>处理方式
                  <select value={active.mode} disabled={saving} onChange={e=>chooseMode(e.target.value as BookMode)}>
                    {(Object.keys(bookModeLabels) as BookMode[]).filter(mode=>mode!=='write' ||
                      (book.scope==='complete' && active.purpose==='technical' && !active.locked && parentAllowsWriting))
                      .map(mode=><option key={mode} value={mode}>{bookModeLabels[mode]}</option>)}
                  </select>
                </label>
                <p>{tips[active.mode]}{active.mode!=='write' && ' 本节不会自动生成正文。'}</p>
                {active.mode==='write' && <label>技术撰写要点
                  <textarea key={active.id} disabled={saving} maxLength={4000} value={active.description}
                    onChange={e=>setRows(rows.map(row=>row.id===active.id?{...row,description:e.target.value}:row))}/>
                </label>}
              </>}
            </>}
          </section>
        </div>
        <div className="outline-question-actions">
          <button className="secondary-action" disabled={saving} onClick={()=>void submit(true)}>取消生成</button>
          <small>{invalid?`请补充 ${invalid.id} 的撰写要点`:`自动撰写 ${writing.length} 项`}</small>
          <button className="primary-action" disabled={!checked.size || !!invalid || saving} onClick={()=>void submit()}>确认应用整册目录</button>
        </div>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}
