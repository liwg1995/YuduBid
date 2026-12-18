import { useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import type { ExpansionDraft } from '../types';
import { overviewWords } from '../../../shared/utils/expansionChapterLabels.mjs';

export interface ExpansionIssue {
  id: string;
  title: string;
  detail: string;
  kind: '配图' | '待生成' | '待核验' | '失败' | '重复' | '目录';
}

export function ExpansionReview({ issues, logs, disabled, open, onClose, onPreview, onAccept, onDismissFigures }: {
  issues: ExpansionIssue[]; logs: string[]; disabled: boolean; open: boolean;
  onClose: () => void; onPreview: (id:string) => void; onAccept: (id:string) => void;
  onDismissFigures: (id:string) => void;
}) {
  const [dismissing,setDismissing] = useState('');
  const close = () => { setDismissing(''); onClose(); };
  return <AppDialog open={open} onOpenChange={next => { if (!next) close(); }}
    title="扩写检查与任务日志" description="检查待生成目录、任务失败、事实冲突及跨节重复的长段落。"
    actions={<button type="button" className="secondary-action" onClick={close}>关闭</button>}>
    <div className="expansion-review-body">
      {!issues.length && <p>暂无待处理项。</p>}
      {issues.map(issue => <section key={issue.kind + issue.id}>
        <strong>{issue.kind} · {issue.title}</strong>
        <p>{issue.detail}</p>
        <div className="expansion-inline-tools">
          <button className="secondary-action" onClick={() => { setDismissing(''); onPreview(issue.id); }}>预览章节</button>
          {issue.kind === '配图' && (dismissing===issue.id ? <>
            <button type="button" className="danger-action" disabled={disabled} onClick={()=>{setDismissing('');onDismissFigures(issue.id);}}>确认放弃本节重试</button>
            <button type="button" className="secondary-action" onClick={()=>setDismissing('')}>取消</button>
          </> : <button type="button" className="secondary-action" disabled={disabled} onClick={()=>setDismissing(issue.id)}>放弃重试</button>)}
          {issue.kind === '待核验' && <button className="secondary-action" disabled={disabled} onClick={() => onAccept(issue.id)}>确认保留</button>}
        </div>
      </section>)}
      <details open={!issues.length}><summary>最近任务日志（{logs.length}）</summary>
        {logs.slice().reverse().map((line,i)=><p key={i}>{line.replace(/<(?:!doctype html|html\b)[\s\S]*/i,'模型服务返回网页')}</p>)}
      </details>
    </div>
  </AppDialog>;
}

export function SectionTargets({ selected, titles, options, overviews, disabled, onChange }: {
  overviews: Set<string>;
  selected:string[]; titles:Map<string,string>; options:ExpansionDraft['sectionOptions']; disabled:boolean;
  onChange:(next:ExpansionDraft['sectionOptions'])=>void;
}) {
  const [current,setCurrent] = useState('');
  const id = selected.includes(current) ? current : selected[0];
  if (!id) return <p>先勾选小节，再指定各节新增字数。</p>;
  const defaults = (key:string) => overviews.has(key) ? overviewWords : 600;
  const value = options[id] || {words:defaults(id),direction:''};
  return <div className="modern-expand-setting-group expansion-direction">
    <h4>逐节设置</h4>
    <select aria-label="指定小节" value={id} disabled={disabled} onChange={event=>setCurrent(event.target.value)}>
      {selected.map(key=><option key={key} value={key}>{titles.get(key)} · {options[key]?.words ?? defaults(key)} 字</option>)}
    </select>
    <label><span>{overviews.has(id) ? '概述字数' : '本节新增字数'}</span><input type="number" min={100} max={5000} step={1} disabled={disabled}
      value={value.words || ''} onChange={event=>onChange({...options,[id]:{...value,words:Number(event.target.value)}})} /></label>
    <textarea aria-label="本节扩写方向" rows={2} placeholder="本节扩写方向（可选）" maxLength={3000} disabled={disabled}
      value={value.direction} onChange={event=>onChange({...options,[id]:{...value,direction:event.target.value}})} />
  </div>;
}
