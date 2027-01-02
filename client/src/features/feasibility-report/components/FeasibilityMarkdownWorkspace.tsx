import { useState, type ReactNode } from 'react';
import { AppDialog, MarkdownEditor, MarkdownPreview } from '../../../shared/ui';
import './feasibilityStagePanels.css';

type View = 'preview' | 'markdown' | 'compare';
const views: { id: View; label: string }[] = [
  { id: 'preview', label: '阅读' }, { id: 'markdown', label: '源码' }, { id: 'compare', label: '对照' },
];
interface Props {
  title: string;
  content: string;
  editing: boolean;
  disabled: boolean;
  status: string;
  statusTone: string;
  note: string;
  empty: ReactNode;
  actions: ReactNode;
  generate?: ReactNode;
  onChange: (value: string) => void;
}

/** 资料分析、关键参数和正文共用同一套阅读、编辑和预览操作。 */
export default function FeasibilityMarkdownWorkspace({
  title, content, editing, disabled, status, statusTone, note, empty, actions, generate, onChange,
}: Props) {
  const [view, setView] = useState<View>('preview');
  const [previewOpen, setPreviewOpen] = useState(false);
  const hasContent = Boolean(content.trim());
  const initial = !editing && !hasContent;
  // 草稿清空时也要保留输入框，阅读模式下则不显示无内容的源码和预览操作。
  const currentView = initial ? 'preview' : editing && view === 'preview' ? 'markdown' : view;
  const generateAction = generate && <div className="feasibility-analysis-actions">{generate}</div>;
  return <section className="feasibility-analysis-document" aria-label={title}>
    <header>
      <div><strong>{title}</strong><span className="yb-indicator" data-tone={statusTone} role="status">{status}</span></div>
      {(!initial || !generate) && <div className="feasibility-analysis-document-actions">
        {!initial && generateAction}
        {actions}
        <button type="button" className="secondary-action" disabled={!hasContent} onClick={() => setPreviewOpen(true)}>全屏预览</button>
      </div>}
    </header>
    {!initial && <div className="feasibility-analysis-viewbar">
      <fieldset className="feasibility-analysis-views">
        <legend className="sr-only">{title}视图</legend>
        {views.filter(item => !editing || item.id !== 'preview').map(item => <label key={item.id}>
          <input type="radio" name={title === '分析底稿' ? 'feasibility-analysis-view' : 'feasibility-' + title + '-view'}
            value={item.id} checked={currentView === item.id} onChange={() => setView(item.id)} />
          <span>{item.label}</span>
        </label>)}
      </fieldset>
      <span>{note}</span>
    </div>}
    <div className={`feasibility-analysis-reading is-${currentView}`}>
      {currentView !== 'preview' && <div className="feasibility-analysis-markdown" aria-label={`${title}源码`}>
        {editing ? <MarkdownEditor ariaLabel={title} value={content} disabled={disabled}
          onChange={onChange} placeholder={`在此校正${title}…`} /> : <pre>{content}</pre>}
      </div>}
      {currentView !== 'markdown' && <div className="feasibility-analysis-preview markdown-viewer" aria-label={`${title}阅读`}>
        {hasContent ? <MarkdownPreview>{content}</MarkdownPreview> : editing ? <p>输入内容后可在这里预览。</p>
          : <div className="feasibility-document-empty">{empty}{generateAction}</div>}
      </div>}
    </div>
    <AppDialog open={previewOpen} onOpenChange={setPreviewOpen} title={editing ? `${title}草稿预览` : `${title}预览`}
      description={editing ? '包含尚未保存的修改。' : '已保存的' + title + '。'}
      cardClassName="feasibility-analysis-full-preview"
      actions={<button type="button" className="secondary-action" onClick={() => setPreviewOpen(false)}>关闭预览</button>}>
      <div className="markdown-viewer"><MarkdownPreview>{content}</MarkdownPreview></div>
    </AppDialog>
  </section>;
}
