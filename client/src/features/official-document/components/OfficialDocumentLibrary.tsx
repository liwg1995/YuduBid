import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRightIcon, MagnifyingGlassIcon, ResetIcon } from '@radix-ui/react-icons';
import type { OfficialDocumentTemplate, OfficialDocumentType } from '../../../shared/prompts/officialDocument';
import MarkdownPreview from '../../../shared/ui/MarkdownPreview';
import { countReadableWords } from '../../../shared/utils/wordCount';
import type { OfficialDocumentState } from '../types';
import './officialDocumentLibrary.css';

interface LibraryListProps {
  label: string;
  items: Array<{ id: string; name: string; detail: string }>;
  selectedId?: string;
  onSelect: (id: string) => void;
}

function LibraryList({ label, items, selectedId, onSelect }: LibraryListProps) {
  const current = useRef<HTMLButtonElement>(null);
  const focusSelection = useRef(false);
  const list = useCollectionPage(items, {
    label, compact: true,
    selection: { index: items.findIndex(item => item.id === selectedId), onSelect: index => onSelect(items[index].id) },
  });
  useEffect(() => {
    if (focusSelection.current) {
      current.current?.focus({ preventScroll: true });
      focusSelection.current = false;
    }
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, list.page]);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destinations: Record<string, number> = {
      ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1,
      Home: 0, End: items.length - 1,
    };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (!items[next]) return;
    if (items[next].id === selectedId) {
      current.current?.focus();
      return;
    }
    focusSelection.current = true;
    onSelect(items[next].id);
  }

  return (
    <>
      <div className="od-library-list" key={list.page} role="group" aria-label={label}>
        {list.items.map(({ id, name, detail }, index) => (
          <button key={id} type="button" ref={id === selectedId ? current : null}
            aria-pressed={id === selectedId} onClick={() => onSelect(id)} onKeyDown={event => move(event, list.offset + index)}>
            <strong>{name}</strong>
            <span>{detail}</span>
          </button>
        ))}
      </div>
      {list.pagination}
    </>
  );
}

interface TemplateLibraryProps {
  templates: OfficialDocumentTemplate[];
  initialType: OfficialDocumentType;
  disabled: boolean;
  onApply: (template: OfficialDocumentTemplate) => void;
}

export function TemplateLibrary({ templates, initialType, disabled, onApply }: TemplateLibraryProps) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(() => templates.find(item => item.documentType === initialType)?.id);
  const keyword = query.trim().toLocaleLowerCase();
  const matches = templates.filter(item =>
    [item.name, item.documentType, item.audienceRelation, item.description].some(text => text.toLocaleLowerCase().includes(keyword)));
  const template = matches.find(item => item.id === selectedId) ?? matches[0];

  return (
    <div className="od-library od-library-templates">
      <div className="od-library-sidebar">
        <label className="od-library-search">
          <MagnifyingGlassIcon aria-hidden />
          <input type="search" aria-label="搜索模板" placeholder="搜索文种或用途"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <LibraryList label="公文模板" selectedId={template?.id} onSelect={setSelectedId}
          items={matches.map(item => ({ id: item.id, name: item.name, detail: [item.audienceRelation, item.input.length].filter(Boolean).join(' · ') }))} />
      </div>
      {template ? (
        <div className="od-library-content">
          <section className="od-library-preview" key={template.id} tabIndex={0} aria-label={template.name}>
            <h2>{template.name}</h2>
            <p className="od-library-description">{template.description}</p>
            <dl className="od-library-fields">
              <dt>使用场景</dt><dd>{template.input.scenario}</dd>
              <dt>建议结构</dt><dd>{template.outline.join(' → ')}</dd>
              <dt>行文语气</dt><dd>{template.input.tone}</dd>
            </dl>
            <h3>材料要点</h3>
            <div className="od-library-facts">{template.input.facts}</div>
            {template.input.specialRequirements && (
              <p className="od-library-note">{template.input.specialRequirements}</p>
            )}
          </section>
          <div className="od-library-actions">
            <span>使用后请在起草页补全〔 〕内的内容</span>
            <button type="button" className="primary-action" disabled={disabled} onClick={() => onApply(template)}>
              使用模板<ArrowRightIcon aria-hidden />
            </button>
          </div>
        </div>
      ) : (
        <div className="od-library-empty" role="status">
          没有匹配的模板
          {query && <button type="button" className="secondary-action" onClick={() => setQuery('')}>清除搜索</button>}
        </div>
      )}
    </div>
  );
}

interface RevisionLibraryProps {
  current: string;
  revisions: OfficialDocumentState['revisions'];
  disabled: boolean;
  onRestore: (content: string) => void;
}

const dateTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function revisionTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : dateTimeFormat.format(date);
}

export function RevisionLibrary({ revisions, current, disabled, onRestore }: RevisionLibraryProps) {
  const [selectedId, setSelectedId] = useState(revisions[0]?.id);
  const revision = revisions.find(item => item.id === selectedId) ?? revisions[0];
  const words = useMemo(() => countReadableWords(revision?.content ?? ''), [revision?.content]);

  if (!revision) {
    return <div className="od-library-empty" role="status">还没有历史版本。生成草稿或保存版本后，可在这里查看。</div>;
  }
  return (
    <div className="od-library od-library-revisions">
      <div className="od-library-sidebar">
        <LibraryList label="历史版本" selectedId={revision.id} onSelect={setSelectedId}
          items={revisions.map(item => ({ id: item.id, name: item.title, detail: revisionTime(item.created_at) }))} />
      </div>
      <div className="od-library-content">
        <section className="od-library-preview" key={revision.id} tabIndex={0} aria-label="版本正文">
          {revision.summary && <div className="od-library-summary">{revision.summary}</div>}
          <MarkdownPreview>{revision.content}</MarkdownPreview>
        </section>
        <div className="od-library-actions">
          <span><b className="yb-figure">{words}</b> 字</span>
          {current === revision.content ? <span className="yb-indicator" data-tone="success">当前版本</span> :
            <button type="button" className="primary-action" disabled={disabled} onClick={() => onRestore(revision.content)}>
              <ResetIcon aria-hidden />恢复此版本
            </button>}
        </div>
      </div>
    </div>
  );
}
