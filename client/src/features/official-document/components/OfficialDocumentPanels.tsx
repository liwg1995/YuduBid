import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DotsHorizontalIcon, CopyIcon, Pencil1Icon, EyeOpenIcon } from '@radix-ui/react-icons';
import { AppDialog, MarkdownEditor, MarkdownPreview } from '../../../shared/ui';
import { officialDocumentTemplates, officialDocumentTypeNotes, type OfficialDocumentType } from '../../../shared/prompts/officialDocument';

type Action = { label: string; run: () => void; disabled?: boolean; danger?: boolean };

export function MoreActions({ items, disabled }: { items: Action[]; disabled: boolean }) {
  const selected = useRef<Action | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <Popover.Root>
    <Popover.Trigger ref={trigger} className="od-tool od-more" type="button" aria-label="更多操作" title="更多操作" disabled={disabled}>
      <DotsHorizontalIcon aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="od-menu" aria-label="更多操作" align="end" sideOffset={6} collisionPadding={12}
        onCloseAutoFocus={event => {
          const action = selected.current;
          selected.current = null;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
          action.run();
        }}>
        {items.map(action => <Popover.Close type="button" key={action.label} disabled={action.disabled}
          className={action.danger ? 'od-danger' : undefined} onClick={() => { selected.current = action; }}>
          {action.label}
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function DocumentEditor({ draft, check, review, stale, disabled, change, copy, copyReview }: {
  draft: string; check: boolean; review: string; stale: boolean; disabled: boolean;
  change: (value: string) => void; copy: () => void; copyReview: () => void;
}) {
  const hasText = !!draft.trim();
  const [showPreview, setPreview] = useState(check && hasText);
  const preview = showPreview && hasText;
  const hasReview = check && !!review.trim();
  const [reviewOnly, setReviewOnly] = useState(false);
  // 窄窗口每次只能显示一栏。新结果返回后切到意见，编辑正文时保留用户所选视图。
  useEffect(() => { setReviewOnly(hasReview); }, [hasReview]);
  return <div className={`od-editor${hasReview ? ' has-review' : ''}${hasReview && reviewOnly ? ' show-review' : ''}`}>
    {hasReview && <div className="od-pane-tabs" role="group" aria-label="检查视图">
      <button type="button" aria-pressed={!reviewOnly} onClick={() => setReviewOnly(false)}>正文</button>
      <button type="button" aria-pressed={reviewOnly} onClick={() => setReviewOnly(true)}>检查意见{stale && '（原稿）'}</button>
    </div>}
    <section className="od-pane od-original" aria-label="公文正文">
      {hasText && <div className="od-pane-tools">
        {preview && <strong>正文</strong>}
        <button type="button" className="od-tool" onClick={() => setPreview(!preview)}>
          {preview ? <Pencil1Icon aria-hidden /> : <EyeOpenIcon aria-hidden />}{preview ? '编辑' : '预览'}
        </button>
        <button type="button" className="od-tool" title="复制正文" aria-label="复制正文" onClick={copy}><CopyIcon aria-hidden /></button>
      </div>}
      {preview
        ? <div className="markdown-viewer official-document-draft-preview od-reading is-readonly" tabIndex={0}><MarkdownPreview>{draft}</MarkdownPreview></div>
        : <MarkdownEditor value={draft} ariaLabel="公文草稿" onChange={change} disabled={disabled}
            placeholder={check ? '在这里粘贴公文，或从本地导入草稿。检查意见会与正文对照显示。' : '在这里输入或粘贴公文，也可以导入已有草稿。'} />}
    </section>
    {hasReview && <section className="od-pane od-review" aria-label="检查意见">
      <div className="od-pane-tools">
        <strong className={stale ? 'is-stale' : undefined}>{stale ? '原稿意见 · 修改后请重新检查' : '检查意见'}</strong>
        <button type="button" className="od-tool" aria-label="复制检查意见" title="复制检查意见" onClick={copyReview}><CopyIcon aria-hidden /></button>
      </div>
      <div className="markdown-viewer official-document-draft-preview od-reading" tabIndex={0}>
        <MarkdownPreview>{review}</MarkdownPreview>
      </div>
    </section>}
  </div>;
}

export function RewriteDialog({ close, submit, initial }: { close: () => void; submit: (value: string) => void; initial: string }) {
  const [instruction, setInstruction] = useState(initial);
  return <AppDialog open onOpenChange={close} title="按要求改写" cardClassName="od-dialog"
    description="改写后会更新正文，原稿可从版本历史恢复。"
    actions={<>
      <button type="button" className="secondary-action" onClick={close}>取消</button>
      <button type="button" className="primary-action" disabled={!instruction.trim()} onClick={() => submit(instruction.trim())}>开始改写</button>
    </>}>
    <div className="od-dialog-fields">
      <label className="od-field">改写要求
        <textarea aria-label="改写要求" rows={4} maxLength={3000} value={instruction} placeholder="例如，将全文压缩到 800 字以内，保留关键数据"
          onChange={e => setInstruction(e.target.value)} />
      </label>
      <div className="od-examples" aria-label="添加常用要求">
        {['精简冗余表述', '突出责任和时限', '保留原有小标题'].map(text =>
          <button type="button" className="secondary-action" key={text}
            disabled={instruction.includes(text) || instruction.length + text.length + 1 > 3000}
            onClick={() => setInstruction(current => current.trim() ? current.trim() + '，' + text : text)}>{text}</button>)}
      </div>
    </div>
  </AppDialog>;
}

export function WritingReference({ type, close, actions }: { type: OfficialDocumentType; close: () => void; actions: ReactNode }) {
  const template = officialDocumentTemplates.find(item => item.documentType === type);
  return <AppDialog open onOpenChange={close} title={type + '写作参考'} cardClassName="od-dialog" actions={actions}>
    <div className="od-guide" tabIndex={0}>
      <p>{officialDocumentTypeNotes[type]}</p>
      {template && <><h3>建议结构</h3><p>{template.outline.join(' → ')}</p></>}
      <h3>提交前核对</h3>
      <ul>
        <li>文种、行文关系和主送对象是否一致？</li>
        <li>政策依据、数字、日期和人名能否从原始材料核实？</li>
        <li>任务、责任单位、时限和反馈方式是否明确？</li>
        <li>是否已替换占位符，检查标题、附件、落款和日期？</li>
      </ul>
      <p>格式检查可辅助核对文字和结构。导出后请在 Word 中复核字体、页边距和分页。</p>
    </div>
  </AppDialog>;
}
