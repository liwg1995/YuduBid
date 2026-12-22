import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useAppDialog, useToast } from '../../../shared/ui';
import type { BackgroundTaskState } from '../types';
import './documentOutline.css';

type Question = NonNullable<NonNullable<BackgroundTaskState['stats']>['outlineQuestion']>;

export function DocumentOutlineDialog({taskId,question,replacing}:{taskId:string;question:Question;replacing:boolean}) {
  const { confirm } = useAppDialog();
  const [open,setOpen] = useState(true);
  const [items,setItems] = useState(question.items || []);
  const [checked,setChecked] = useState(()=>new Set(items.map(item=>item.id)));
  const [activeId,setActiveId] = useState(items[0]?.id);
  const [query,setQuery] = useState('');
  const [instructions,setInstructions] = useState('');
  const [saving,setSaving] = useState(false);
  const {showToast} = useToast();
  const review = question.documentStage === 'review';
  const keyword = query.trim().toLowerCase();
  const visible = items.filter(item=>[item.id,item.title,item.source_requirement_title,item.description].join(' ').toLowerCase().includes(keyword));
  if (import.meta.env.DEV && !items.length) console.debug("[outline:empty]",{source:question.items?.length,draft:items.length,queryLength:query.length});
  const active = visible.find(item=>item.id===activeId) || visible[0];
  const indicators = question.indicators?.filter(rule=>active?.indicatorIds?.includes(rule.id)) || [];
  const invalid = items.find(item=>checked.has(item.id) && !(review ? item.description : item.title)?.trim());

  function toggle(id:string, value:boolean) {
    const next = new Set(checked);
    for (const row of items) {
      if (row.id===id || row.id.startsWith(id+'.')) {
        if (value) next.add(row.id);
        else next.delete(row.id);
      } else if (value && id.startsWith(row.id+'.')) next.add(row.id);
    }
    setChecked(next);
  }

  async function submit(cancel=false) {
    setSaving(true);
    try {
      if (review && replacing && !cancel && !await confirm({
        title: '用文档目录替换当前目录？',
        description: '应用后将清空事实大纲、全部正文（含手动修改）和生成进度，需要重新生成。取消可继续核对。',
        confirmLabel: '确认替换并清空', danger: true,
      })) return;
      await window.yibiao!.tasks.answerOutlineQuestion({
        taskId,questionId:question.id,
        answer:{items,selectedIds:[...checked],instructions,action:cancel?'stop':review?'apply':'generate'},
      });
    } catch(error) {
      showToast(error instanceof Error ? error.message : '提交目录失败','error');
    } finally { setSaving(false); }
  }

  return <>
    <button type="button" className="secondary-action" onClick={()=>setOpen(true)}>
      {review?'核对生成提示词':'核对文档目录'}
    </button>
    <Dialog.Root open={open} onOpenChange={value=>{if(!saving)setOpen(value);}}><Dialog.Portal>
      <Dialog.Overlay className="content-regenerate-modal"/>
      <Dialog.Content className="outline-question-dialog document-outline-dialog">
        <header>
          <Dialog.Title>{review?'核对章节生成提示词':'确认文档目录'}</Dialog.Title>
          <Dialog.Description>{question.message}</Dialog.Description>
        </header>
        {!!question.unmatched?.length && <details className="document-outline-unmatched">
          <summary>还有 {question.unmatched.length} 个评分项未关联，点击查看</summary>
          <p>{question.unmatched.join('、')}</p>
        </details>}
        <div className="document-outline-panels">
          <section className="document-outline-browser">
            <div>
              <strong>{review?'目录结构':`已选 ${checked.size} / ${items.length} 项`}</strong>
              {!review && <button type="button" disabled={saving} onClick={()=>setChecked(new Set(checked.size===items.length ? [] : items.map(row=>row.id)))}>
                {checked.size===items.length?'清空选择':'全部选择'}
              </button>}
            </div>
            <input type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label="搜索识别目录" placeholder={review?'搜索编号、标题、提示词或指标':'搜索编号或标题'}/>
            <div className="document-outline-list">
              {visible.map(row=><div key={row.id} className={row.id===active?.id?'is-active':''}
                style={{paddingInlineStart:8+Math.min(5,row.id.split('.').length-1)*14}}>
                {!review && <input type="checkbox" checked={checked.has(row.id)} aria-label={`选中 ${row.id} ${row.title}`}
                  disabled={saving} onChange={e=>toggle(row.id,e.target.checked)}/>}
                <button type="button" aria-current={row.id===active?.id} onClick={()=>setActiveId(row.id)}>
                  <small>{row.id}</small><span>{row.title||'未填写标题'}</span>
                </button>
              </div>)}
              {!visible.length && <p>没有找到匹配的目录项</p>}
            </div>
          </section>
          <section className="document-outline-editor">
            {active && (review ? <>
              <strong>{active.id} {active.title}</strong>
              <div key={active.id}>
                <small>正文生成依据 · {indicators.length} 项</small>
                {indicators.length ? indicators.map(rule=><details key={rule.id} className="document-outline-rule">
                  <summary><span>{rule.id.startsWith('R')?'评分项':'技术与交付要求'}</span>{rule.title}</summary>
                  <p>{rule.standard || '请查阅招标文件中的具体要求。'}</p>
                </details>) : <p>本节未匹配到具体指标，请结合项目要求核对提示词。</p>}
              </div>
              <label>正文生成提示词
                <textarea key={active.id} maxLength={4000} disabled={saving} value={active.description || ''}
                  onChange={e=>setItems(items.map(row=>row.id===active.id?{...row,description:e.target.value}:row))}/>
              </label>
            </> : <>
              <label>目录标题 · {active.id}
                <input maxLength={200} disabled={saving} value={active.title}
                  onChange={e=>{setQuery('');setActiveId(active.id);setItems(items.map(row=>row.id===active.id?{...row,title:e.target.value}:row));}}/>
              </label>
              <small>勾选上级会同时选择下级。取消勾选后，保留的目录会按原顺序重新编号。</small>
            </>)}
            {!review && <label>补充生成方向（可选）
              <textarea maxLength={4000} disabled={saving} value={instructions} onChange={e=>setInstructions(e.target.value)}
                placeholder="例如，实施方案重点回应评分标准中的部署步骤和验收依据。"/>
            </label>}
          </section>
        </div>
        <div className="outline-question-actions">
          <button type="button" className="secondary-action" disabled={saving} onClick={()=>void submit(true)}>取消导入</button>
          {invalid && <small role="alert">请补充 {invalid.id} 的{review?'提示词':'标题'}</small>}
          <Dialog.Close className="secondary-action" disabled={saving}>稍后处理</Dialog.Close>
          <button type="button" className="primary-action" disabled={!!invalid || !checked.size || saving} onClick={()=>void submit()}>
            {review?'应用目录':'AI 结合指标生成提示词'}
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}
