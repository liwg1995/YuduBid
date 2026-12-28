import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import type { BackgroundTaskState } from '../types';
import { useToast } from '../../../shared/ui';
import { outlineBudget } from '../../../shared/utils/planChapters.mjs';
import './outlineQuestionDialog.css';
import { BidBookDialog } from './BidBookDialog';
import { DocumentOutlineDialog } from './DocumentOutlineDialog';

type TaskStats = NonNullable<BackgroundTaskState['stats']>;
type Question = NonNullable<TaskStats['outlineQuestion']>;

export function OutlineReport({ report }: { report?: TaskStats['outlineReport'] }) {
  if (!report || (!report.points.length && !report.chapters.some(item => item.target))) return null;
  const missing = report.points.filter(point => !point.chapters.length);
  const excluded = missing.filter(point => point.excludedRoot).length;
  const mismatched = missing.filter(point => point.wrongRoot).length;
  return <Dialog.Root>
    <Dialog.Trigger className="secondary-action">目录核对{missing.length ? ` · ${missing.length} 项待${excluded || mismatched ? '核对' : '安排'}` : ''}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="content-regenerate-modal" />
      <Dialog.Content className="outline-question-dialog">
        <Dialog.Title>目录生成时的细项与篇幅</Dialog.Title>
        <Dialog.Description>本次生成时的关联结果。手动修改目录后请重新核对，实际响应情况以正文评分核对为准。</Dialog.Description>
        <div className="outline-question-items">
          {!!report.points.length && <strong>已安排 {report.points.length - missing.length} / {report.points.length} 条细项
            {!!mismatched && ` · 章节不符 ${mismatched} 条`}
            {!!excluded && ` · 所属章未保留 ${excluded} 条`}
          </strong>}
          {[...missing, ...report.points.filter(point => point.chapters.length)].map(point =>
            <div className="outline-report-item" key={point.id}>
              <span>{point.id}　{point.title}</span>{point.source && <small>{point.source}</small>}
              <small>{point.excludedRoot ? `确认目录时未保留「${point.excludedRoot}」，请核对是否仍需响应`
                : point.wrongRoot ? `章节不符，请核对「${point.wrongRoot}」是否已安排此项`
                : point.chapters.join('、') || '未安排章节，请核对'}</small>
            </div>)}
          {report.chapters.some(item => item.target) && <><strong>普通小节与概述</strong>
            {report.chapters.map(item => <div key={item.title}>{item.title}
              <small>建议 {item.target} 节 · 实际 {item.actual} 节 · 概述预计 {item.overviewWords} 字</small>
            </div>)}</>}
        </div>
        <div className="outline-question-actions"><Dialog.Close className="secondary-action">关闭</Dialog.Close></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function OutlineQuestionDialog({ task, replacing }: { task?: BackgroundTaskState; replacing: boolean }) {
  const question = task?.stats?.outlineQuestion;
  if (!question || !task || !['running', 'pausing', 'paused'].includes(task.status)) return null;
  if (question.book) return <BidBookDialog key={question.id} replacing={replacing} taskId={task.task_id}
    questionId={question.id} book={question.book} message={question.message}/>;
  if (question.documentStage) return <DocumentOutlineDialog replacing={replacing} key={question.id} taskId={task.task_id} question={question}/>;
  return <QuestionForm key={question.id} taskId={task.task_id} question={question} />;
}

function QuestionForm({ taskId, question }: { taskId: string; question: Question }) {
  const [open, setOpen] = useState(true);
  const [selectedIds, setSelectedIds] = useState(() =>
    (question.items || question.revisionItems?.filter(item => item.recommended) || []).map(item => item.id));
  const [items, setItems] = useState(question.items || []);
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [instructions, setInstructions] = useState('');
  const [action, setAction] = useState('');
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();
  const budget = outlineBudget(items.filter(item => selectedIds.includes(item.id)), question.budget, targets);
  const revise = action === 'revise' && question.revisionItems;
  const canSubmit = question.items || revise ? selectedIds.length > 0 : !!action;
  const options = [
    ...(question.allowRevise ? [{ value: 'revise', label: '按审核建议重新细化', description: '只更新勾选章的二三级目录。一级标题、顺序和其他章节保持原样。' }] : []),
    { value: 'continue', label: question.retryBranches ? '重试并继续' : question.allowRevise ? '保留本次目录' : '按现有资料继续',
      description: question.retryBranches ? '只请求失败和未完成的章节。' : question.allowRevise ? '记录审核建议，稍后人工核对。' : '按现有技术要求生成，请人工核对。' },
    { value: 'stop', label: '结束任务', description: '不应用本轮生成的目录。' },
  ];
  const check = (id: string) => <input type="checkbox" checked={selectedIds.includes(id)} disabled={saving}
    onChange={event => setSelectedIds(event.target.checked ? [...selectedIds, id] : selectedIds.filter(value => value !== id))} />;
  const submit = async () => {
    setSaving(true);
    try {
      const leafTargets = Object.fromEntries(Object.entries(targets).filter(([id]) => selectedIds.includes(id)));
      await window.yibiao!.tasks.answerOutlineQuestion({ taskId, questionId: question.id,
        answer: { selectedIds, action, instructions, items, leafTargets } });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '提交回答失败', 'error');
    } finally { setSaving(false); }
  };
  return <>
    <button type="button" className="secondary-action" onClick={() => setOpen(true)}>处理目录生成确认</button>
    <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Portal>
      <Dialog.Overlay className="content-regenerate-modal" />
      <Dialog.Content className="outline-question-dialog">
        <Dialog.Title>{question.items ? '确认一级目录' : question.allowRevise ? '目录审核与局部修订' : question.retryBranches ? '部分章节未完成' : '确认生成依据'}</Dialog.Title>
        <div className="outline-question-items">
          <Dialog.Description>{question.message}</Dialog.Description>
          {budget && <small>目标约 {budget.target} 字，暂按每章两段概述预留 {budget.reserved} 字。建议普通小节 {budget.total} 节，当前分配 {Object.values(budget.targets).reduce((a,b) => a+b, 0)} 节。可按材料调整，清空恢复建议值。</small>}
          {question.items ? items.map(item => <div className="outline-root-choice" key={item.id}>
            <label>{check(item.id)}
              <span>{question.editable ? <>
                <input aria-label="一级目录标题" value={item.title} maxLength={200} disabled={saving} onChange={event => setItems(values => values.map(value => value.id === item.id ? { ...value, title: event.target.value } : value))} />
                <textarea aria-label="一级目录描述" value={item.description || ''} maxLength={4000} disabled={saving} onChange={event => setItems(values => values.map(value => value.id === item.id ? { ...value, description: event.target.value } : value))} />
              </> : <><strong>{item.title}</strong><small>{item.description}</small></>}</span>
            </label>
            {budget && selectedIds.includes(item.id) && <label>小节数<input type="number" min={1} max={1000} disabled={saving}
              value={targets[item.id] ?? ''} placeholder={String(budget.targets[item.id])}
              onChange={event => {
                const next = { ...targets };
                if (!event.target.value) delete next[item.id];
                else next[item.id] = Number(event.target.value);
                setTargets(next);
              }} /></label>}
          </div>) : options.map(option => <label key={option.value}>
            <input type="radio" name="outline-answer" checked={action === option.value} disabled={saving} onChange={() => setAction(option.value)} />
            <span><strong>{option.label}</strong><small>{option.description}</small></span>
          </label>)}
          {revise && <>
            <strong>本次将更新 {selectedIds.length} 章，保留 {revise.length - selectedIds.length} 章</strong>
            {!revise.some(item => item.recommended) && <small>审核意见无法唯一定位，请手动选择要修订的章节。</small>}
            {revise.map(item => <label key={item.id}>{check(item.id)}<span>{item.id}　{item.title}<small>{item.reason}</small></span></label>)}
          </>}
          {action !== 'stop' && !question.retryBranches && <div className="outline-question-instructions">补充处理要求（可选）
            <textarea aria-label="补充处理要求" value={instructions} disabled={saving} onChange={event => setInstructions(event.target.value)} placeholder="例如按实施阶段组织章节，展开到三级目录" />
          </div>}
        </div>
        <div className="outline-question-actions">
          <Dialog.Close className="secondary-action" disabled={saving}>稍后处理</Dialog.Close>
          <button type="button" className="primary-action" disabled={saving || !canSubmit} onClick={() => void submit()}>{saving ? '提交中…' : action === 'stop' ? '确认结束' : '确认并继续'}</button>
        </div>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}
