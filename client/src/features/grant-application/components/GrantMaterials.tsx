import { EyeOpenIcon, FileTextIcon, Pencil1Icon } from '@radix-ui/react-icons';
import { useEffect, useRef, type ReactNode } from 'react';
import { AppDialog, MarkdownEditor, MarkdownPreview } from '../../../shared/ui';
import { grantDocumentMarkdown, panelCopy } from '../grantPanels';
import type { GrantApplicationPanel, GrantApplicationState } from '../types';

export type MaterialView = 'material' | 'edit' | GrantApplicationPanel;

function previewMaterial(text: string, state: GrantApplicationState) {
  const proposal = state.outputs.proposal.trim();
  // 旧版材料里可能已拼入完整的申报书，只对精确匹配的部分使用同一份章节预览。
  if (proposal && text.includes(proposal)) {
    return text.replace(proposal, () => grantDocumentMarkdown(proposal, state.proposalModules));
  }
  return grantDocumentMarkdown(text);
}

interface MaterialProps {
  status: ReactNode;
  value: string;
  hint: string;
  view: MaterialView;
  references: GrantApplicationPanel[];
  state: GrantApplicationState;
  disabled: boolean;
  onChange: (value: string) => void;
  onSelect: (view: MaterialView) => void;
  onClose: () => void;
  onReturnFocus: () => void;
}

export default function GrantMaterials({ status, value, hint, view, references, state, disabled, onChange, onSelect, onClose, onReturnFocus }: MaterialProps) {
  const editor = useRef<HTMLDivElement>(null);
  const editing = view === 'edit';
  const reference = view !== 'material' && view !== 'edit' ? view : undefined;
  const text = reference ? state.outputs[reference] : value;
  // 文件名来自导入时添加的标题，仅在阅读区挪到工具栏，编辑和保存仍使用完整原文。
  const file = view === 'material' && !/\n## 导入材料：/.test(text)
    ? /^## 导入材料：([^\r\n]+)\r?\n(?:\r?\n)?/.exec(text) : null;
  const title = reference ? panelCopy[reference].result : '参考材料';

  useEffect(() => {
    if (editing && !disabled) editor.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [editing, disabled]);

  return <AppDialog open title="参考材料" cardClassName="ga-dialog ga-material"
    onOpenChange={open => { if (!open) onClose(); }}
    onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(); }}
    actions={editing && <>{status}<button type="button" className="primary-action" onClick={onClose}>完成</button></>}>
    <div className="ga-material-controls">
      {references.length > 0 && <div className="ga-references" role="group" aria-label="查看材料或前序成果">
        <button className="ga-tool" type="button" aria-pressed={!reference} onClick={() => {
          if (reference) onSelect(value.trim() ? 'material' : 'edit');
        }}>我的材料</button>
        {references.map(key => <button className="ga-tool" type="button" key={key} aria-pressed={view === key}
          onClick={() => onSelect(key)}>{panelCopy[key].result}</button>)}
      </div>}
      <div className="ga-line ga-material-meta">
        {file && <span className="ga-material-file" title={file[1]}><FileTextIcon aria-hidden /><span>{file[1]}</span></span>}
        {reference && <span>生成时自动引用</span>}
        <span className="ga-muted">
          <span className="yb-figure" data-tone={editing && text.length >= 90000 ? 'warning' : 'neutral'}>{text.length.toLocaleString('zh-CN')}</span>
          {editing ? ' / 90,000' : ''} 字
        </span>
        {!reference && <button type="button" className="ga-tool ga-auto ga-accent"
          disabled={editing ? !value.trim() : disabled} onClick={() => onSelect(editing ? 'material' : 'edit')}>
          {editing ? <><EyeOpenIcon aria-hidden />预览</> : <><Pencil1Icon aria-hidden />编辑</>}
        </button>}
      </div>
    </div>
    {editing
      ? <div className="ga-editor-body" ref={editor}><MarkdownEditor className="ga-material-edit" deferLayout ariaLabel="参考材料"
        value={value} onChange={onChange} disabled={disabled} placeholder={`粘贴${hint}，或导入文件。`} /></div>
      : <div key={view} className="ga-prose ga-material-reader" role="region" aria-label={title} tabIndex={0}>
        <MarkdownPreview>{reference
          ? grantDocumentMarkdown(text, reference === 'proposal' ? state.proposalModules : undefined)
          : previewMaterial(file ? text.slice(file[0].length) : text, state)}</MarkdownPreview>
      </div>}
  </AppDialog>;
}
