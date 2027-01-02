import { CopyIcon, FilePlusIcon } from '@radix-ui/react-icons';
import { useState, type ReactNode } from 'react';
import { AppDialog, MarkdownPreview } from '../../../shared/ui';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { templateStatusLabel, type Progress } from '../grantExports';
import { panelCopy, panelOrder } from '../grantPanels';
import type { GrantApplicationPanel, GrantApplicationState, GrantFormFieldMapping, GrantProposalVisualSettings } from '../types';

interface DialogProps {
  close: () => void;
  progress?: Progress;
}

function ProgressLine({ progress }: { progress?: Progress }) {
  return progress && <BusinessTaskProgress label={progress.label} status="active" percent={progress.percent} />;
}

export function GrantGuide({ panel, close }: { panel: GrantApplicationPanel; close: () => void }) {
  return <AppDialog open title="申报流程与预检" description="可以直接打开需要的阶段，生成时会引用已有的前序成果。"
    cardClassName="ga-dialog" onOpenChange={open => { if (!open) close(); }}
    actions={<button type="button" className="primary-action" onClick={close}>知道了</button>}>
    <ol className="ga-guide">
      {panelOrder.map(key => <li key={key} aria-current={key === panel ? 'step' : undefined}>
        <strong>{panelCopy[key].label}</strong><span>{panelCopy[key].check}</span>
      </li>)}
    </ol>
    <details className="ga-note">
      <summary>写作与导出说明</summary>
      <p>打开“参考材料”可粘贴文本、查看导入的文档和前序成果。已有正文时，从“调整要求”返回材料区。</p>
      <p>从空白开始分章撰写时会自动汇成整稿。已有独立整稿时，可按标题提取空白章节，确认合并后才会替换原稿。</p>
      <p>在分章页可单独导出当前章节。返回整稿后，可导出整份申报书。</p>
      <p>提交前请核对申报通知、署名、引用与字数限制，检查导出的 Word 文件版式。</p>
    </details>
  </AppDialog>;
}

export function GrantVisualDialog({ settings, progress, close, onSave }: DialogProps & {
  settings: GrantProposalVisualSettings; onSave: (value: GrantProposalVisualSettings) => void;
}) {
  const [value, setValue] = useState(settings);
  const items: [keyof GrantProposalVisualSettings, string, string][] = [
    ['useMermaid', '流程图', '在适合的章节生成可预览的 Mermaid 图。'],
    ['useTechnicalDiagram', '技术路线建议', '给出图名、节点、图注和插入位置。'],
    ['useAiImage', '配图提示词', '仅生成文字提示，供后续绘图使用。'],
  ];
  return <AppDialog open title="分章插图设置" description="修改后保留正文，章节和整稿需要重新检查。" cardClassName="ga-dialog"
    preventClose={!!progress} onOpenChange={open => { if (!open) close(); }}
    actions={<>
      <button type="button" className="secondary-action" disabled={!!progress} onClick={close}>取消</button>
      <button type="button" className="primary-action" disabled={!!progress} onClick={() => onSave(value)}>保存设置</button>
    </>}>
    <div className="ga-choices">
      {items.map(([key, title, hint]) => <label key={key}>
        <input type="checkbox" checked={value[key]} disabled={!!progress} onChange={event => setValue({ ...value, [key]: event.target.checked })} />
        <span><strong>{title}</strong><small>{hint}</small></span>
      </label>)}
    </div>
  </AppDialog>;
}

export function GrantReport({ title, text, progress, close, onCopy, children }: DialogProps & {
  title: string; text: string; onCopy: () => void; children?: ReactNode;
}) {
  return <AppDialog open cardClassName="ga-dialog ga-large" title={title} description="请结合申报通知和单位要求复核。"
    preventClose={!!progress} onOpenChange={open => { if (!open) close(); }}
    actions={<>
      <button type="button" className="ga-tool ga-start" onClick={onCopy} disabled={!!progress}><CopyIcon aria-hidden />复制</button>
      {children}
      <button type="button" className="primary-action" disabled={!!progress} onClick={close}>完成</button>
    </>}>
    <div className="ga-prose ga-report" tabIndex={0} role="region" aria-label={title}>
      <MarkdownPreview>{unwrapMarkdownDocument(text)}</MarkdownPreview>
    </div>
    <ProgressLine progress={progress} />
  </AppDialog>;
}

export type FillAction = 'import' | 'filled' | 'template' | 'fields' | 'summary';

export function GrantFillDialog({ state, fields, progress, close, onAction, onCopy }: DialogProps & {
  state: GrantApplicationState; fields: GrantFormFieldMapping;
  onAction: (action: FillAction) => void; onCopy: (text: string) => void;
}) {
  const template = state.proposalTemplateMapping;
  const report = state.proposalTemplateFillReport;
  const [mode, setMode] = useState<'fields' | 'template'>(template?.fileName ? 'template' : 'fields');
  const [index, setIndex] = useState(0);
  const custom = mode === 'template';
  const hasTemplate = !!template?.sections.length;
  const docx = /\.docx$/i.test(template?.fileName || '');
  const entries = custom ? (template?.sections || []).map(section => ({
    ...section, label: section.title, statusText: templateStatusLabel(section.status),
  })) : fields.fields.map(field => ({
    ...field, instruction: '', matchedFieldLabel: '',
    statusText: { ready: '已填写', missing: '缺失', verify: '待核验', too_long: '过长' }[field.status],
  }));
  const selected = entries[index] || entries[0];
  const missing = !selected || selected.status === 'missing' || selected.status === 'unmatched';
  const busy = !!progress;
  return <AppDialog open title="模板填报" cardClassName="ga-dialog ga-large ga-fill"
    preventClose={busy} onOpenChange={open => { if (!open) close(); }}
    description="从整稿提取内容，按栏目核对后再导出。"
    actions={custom ? <>
      {hasTemplate && <button type="button" className="secondary-action" disabled={busy} onClick={() => onAction('template')}>导出栏目稿</button>}
      {hasTemplate && docx && <button type="button" className="primary-action" disabled={busy} onClick={() => onAction('filled')}>填入 Word 副本</button>}
      {(!hasTemplate || !docx) && <button type="button" className="primary-action" disabled={busy} onClick={close}>完成</button>}
    </> : <>
      <button type="button" className="secondary-action" disabled={busy} onClick={() => onAction('summary')}>导出文本摘要</button>
      <button type="button" className="primary-action" disabled={busy} onClick={() => onAction('fields')}>导出填报包 Word</button>
    </>}>
    <div className="ga-line ga-fill-tools">
      <WorkspaceViewControl label="填报方式" value={mode} options={[
        { value: 'fields', label: '通用字段', disabled: busy }, { value: 'template', label: '申报模板', disabled: busy },
      ]} onChange={value => { setMode(value); setIndex(0); }} />
      {custom && hasTemplate && <><span className="ga-file" title={template?.fileName}>{template?.fileName}</span>
        <button type="button" className="ga-tool ga-auto" disabled={busy} onClick={() => { setIndex(0); onAction('import'); }}>更换模板</button>
      </>}
      {!custom && <span className="ga-muted ga-auto">已填写 <span className="yb-figure"
        data-tone={fields.summary.ready === fields.summary.total ? 'success' : 'accent'}>{fields.summary.ready} / {fields.summary.total}</span></span>}
    </div>
    {selected ? <div className="ga-fill-body" key={mode + template?.fileName}>
      <nav aria-label="填报栏目">
        {entries.map((entry, i) => <button key={i} type="button" aria-current={selected === entry ? 'true' : undefined}
          onClick={() => setIndex(i)}><span>{entry.label}</span><small data-status={entry.status}>{entry.statusText}</small></button>)}
      </nav>
      <div className="ga-fill-detail" key={index} tabIndex={0}>
        <div className="ga-line">
          <strong>{selected.label}</strong>
          <button className="ga-tool ga-auto" type="button" disabled={missing || !selected.content.trim()} onClick={() => onCopy(selected.content)}>
            <CopyIcon aria-hidden />复制
          </button>
        </div>
        <p className="ga-muted">{selected.matchedFieldLabel && `来自${selected.matchedFieldLabel} · `}<span className="yb-figure">{selected.length}</span> 字 · {selected.note}</p>
        {selected.instruction && <details><summary>模板说明</summary><p>{selected.instruction}</p></details>}
        {selected.content && <div className="ga-plain">{selected.content}</div>}
      </div>
    </div> : <div className="ga-template-empty">
      <button type="button" className="primary-action" disabled={busy} onClick={() => onAction('import')}><FilePlusIcon aria-hidden />导入模板</button>
      <p>支持 Word、PDF、Markdown 和文本。填入原表格请使用 .docx 文件。</p>
    </div>}
    {custom && hasTemplate && !docx && <span className="ga-muted">需要填入原表格时，请导入 .docx 模板。</span>}
    {custom && !!report?.items.length && <details className="ga-fill-report">
      <summary>已写入 <span className="yb-figure" data-tone="success">{report.filled}</span> 项，
        跳过 <span className="yb-figure" data-tone={report.skipped ? 'warning' : 'neutral'}>{report.skipped}</span> 项</summary>
      <p>{report.filePath}</p>
      {report.items.map((item, i) => <p key={i}>{item.title} · {item.message}</p>)}
    </details>}
    <ProgressLine progress={progress} />
  </AppDialog>;
}
