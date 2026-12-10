import { useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import type { RejectionResolutionState } from '../types';
interface Props {
  title: string;
  fields: Array<{ label: string; text?: string }>;
  value: RejectionResolutionState;
  onChange: (patch: Partial<RejectionResolutionState>) => void;
  manualOnly?: boolean;
  noteOnly?: boolean;
  label?: string;
}
export default function CheckResolutionDialog({ title, fields, value, onChange, manualOnly = false, noteOnly = false, label = '记录处理' }: Props) {
  const [open, setOpen] = useState(false);
  const context = fields.filter(field => field.text?.trim()).reduce<Array<{ label: string; text: string }>>((rows, field) => {
    const existing = rows.find(row => row.text === field.text);
    if (existing) existing.label += `、${field.label}`;
    else rows.push({ label: field.label, text: field.text! });
    return rows;
  }, []);
  return <>
    <button type="button" className="rejection-resolution-open" onClick={() => setOpen(true)}>{value.note?.trim() ? '查看记录' : label}</button>
    <AppDialog open={open} onOpenChange={setOpen} title="问题处理记录" description="记录修改位置或人工核验依据；处理记录不能代替重新检查。" cardClassName="rejection-resolution-dialog" actions={<button type="button" className="primary-action" onClick={() => setOpen(false)}>完成</button>}>
      <div className="rejection-resolution-body">
      {!fields.some(field => field.text === title) && <h3 className="rejection-resolution-title">{title}</h3>}
      <div className="rejection-resolution-context">{context.map(field => <section key={field.label}><strong>{field.label}</strong><p>{field.text}</p></section>)}</div>
      {!noteOnly && <label className="rejection-resolution-field"><span>{manualOnly ? '人工核验状态' : '处理状态'}</span><select value={manualOnly ? value.status === 'accepted' ? 'accepted' : 'pending' : value.status || 'pending'} onChange={event => onChange({ status: event.target.value as RejectionResolutionState['status'] })}>{manualOnly ? <><option value="pending">待人工核验</option><option value="accepted">已人工核验</option></> : <><option value="pending">待处理</option><option value="processing">处理中</option><option value="resolved">已修改，需重新检查</option><option value="accepted">接受风险</option></>}</select></label>}
      <label className="rejection-resolution-field"><span>备注（可选）</span><textarea rows={4} aria-label={`${title}处理备注`} placeholder="例如：已在第 3 章补充承诺，待重新检查。" value={value.note || ''} onChange={event => onChange({ note: event.target.value })} /></label>
      </div>
    </AppDialog>
  </>;
}
