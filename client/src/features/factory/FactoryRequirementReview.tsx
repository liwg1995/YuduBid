import { useState, type ReactNode } from 'react';
import { CheckIcon } from '@radix-ui/react-icons';
import AppDialog from '../../shared/ui/AppDialog';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import './factoryDelivery.css';

export default function FactoryRequirementReview({ snapshot, pendingCases, initialNote, stale, busy, onNote, onClose, onDecision, children }: {
  snapshot: FactoryRequirement;
  pendingCases?:number;
  initialNote: string;
  stale: boolean;
  busy: boolean;
  onNote: (value: string) => void;
  onClose: () => void;
  onDecision: (decision: 'approve' | 'return', note: string) => void;
  children: ReactNode;
}) {
  // Keep typing local. The evidence tree and execution timeline can contain long documents.
  const [note, setNote] = useState(initialNote);
  const node = snapshot.nodes[snapshot.cursor];
  const rejectTo = snapshot.nodes.find(item => item.id === node?.rejectTo)?.name;
  const hasCode = snapshot.nodes.some(item => item.id === 'implement');
  const failures = node?.id==='accept' ? snapshot.criteria?.filter(item=>{
    const receipt=item.history.at(-1);
    return receipt && receipt.reviewId===snapshot.reviewId&&!receipt.passed;
  })||[] : [];
  const description = node?.id !== 'accept' ? '核对当前阶段文档，决定是否继续。' :
    hasCode ? '核对源码、独立评审和测试记录后，决定是否继续交付。' : '核对需求、方案设计和独立评审后，决定是否继续交付。';
  const approve = node?.id === 'accept' ? '复核通过并继续交付' :
    node?.id === 'development_check' ? '用例复核通过，开始开发' : '复核通过，进入下一阶段';

  return <AppDialog open onOpenChange={open => { if (!open) onClose(); }} title={node?.name || '个人复核'}
    description={description} cardClassName="factory-page factory-req-dialog factory-review-decision" preventClose={busy}
    actions={<>
      <button disabled={busy} onClick={onClose}>返回查看产物</button>
      <button disabled={busy || stale || !note.trim()} onClick={() => onDecision('return', note)}>退回修改</button>
      <button className="factory-primary" disabled={busy || stale || Boolean(pendingCases)} onClick={() => onDecision('approve', note)}><CheckIcon />{approve}</button>
    </>}>
    <div className="factory-req-review factory-req-review-dialog-body">
      <div className="factory-review-material">{children}</div>
      <aside className="factory-review-notes">
        {stale && <p role="alert" className="factory-error">复核阶段已变化，请复制原意见后关闭窗口，重新打开当前复核。</p>}
        {Boolean(pendingCases)&&<p className="factory-harness-warning">还有 {pendingCases} 项需要在验收清单中核对并通过。</p>}
        {failures.length>0&&<><button type="button" disabled={busy||stale} onClick={()=>{
          const entries=failures.map(c=>{
            const {actual,plan}=c.history.at(-1)!;
            const steps=plan?['页面 '+plan.route,plan.actions,'预期显示「'+plan.expected+'」']:[];
            return [c.id+' '+c.text,...steps,'实际结果　'+actual,'请修复并补充回归用例。'].filter(Boolean).join('\n');
          });
          const next=[note,...entries.filter(entry=>!note.includes(entry))].join('\n\n').trim().slice(0,4000);
          setNote(next);onNote(next);
        }}>将失败项写入返工意见</button><small>包含验证步骤和预期结果。提交前请核对并移除敏感信息。</small></>}
        <label><strong>复核意见</strong><textarea aria-label="需求复核意见" value={note} maxLength={4000} rows={6} readOnly={busy || stale}
          placeholder="通过时选填。退回时，请写明需要修改的内容。"
          onChange={event => { setNote(event.target.value); onNote(event.target.value); }} /></label>
        <p>退回后将从 <strong>{rejectTo || '模板指定节点'}</strong> 重新执行。</p>
      </aside>
    </div>
  </AppDialog>;
}
