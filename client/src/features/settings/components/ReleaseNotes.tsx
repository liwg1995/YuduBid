import { memo, useMemo, useState, type ReactNode } from 'react';
import { CheckCircledIcon, Component1Icon, ImageIcon, LightningBoltIcon, RocketIcon, SunIcon } from '@radix-ui/react-icons';
import type { Components } from 'react-markdown';
import type { Root, RootContent } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import MarkdownRenderer from '../../../shared/ui/MarkdownRenderer';
import type { ReleaseHistoryItem } from '../types';

const parser = unified().use(remarkParse).use(remarkGfm);

function plainHeading(node?: RootContent) {
  return node?.type === 'heading' && node.children.length === 1 && node.children[0].type === 'text'
    ? node.children[0].value.trim() : '';
}

function notesSection(nodes: RootContent[], fallback: string) {
  const first = nodes[0];
  const title = first?.type === 'heading' && first.depth === 1 ? plainHeading(first) : '';
  const tree: Root = { type: 'root', children: title ? nodes.slice(1) : nodes };
  return { tree, title: (title || fallback).replace(/^v?\d+\.\d+\.\d+\s*[｜|]\s*/i, '') };
}

// 只按成对的语言标题拆分，保留代码块、表格、引用定义及发布流程追加的签名说明。
function parseNotes(release: ReleaseHistoryItem) {
  const { children } = parser.parse(release.body || '');
  const name = release.name?.trim() || '';
  const fallback = /^(?:版本\s*)?v?\d+\.\d+\.\d+(?:[-+].*)?$/i.test(name) ? '' : name;
  const zh = children.findIndex(node => /^(?:🇨🇳\s*)?中文更新说明$/.test(plainHeading(node)));
  const en = children.findIndex(node => /^(?:🇺🇸|🇬🇧)?\s*English Release Notes$/i.test(plainHeading(node)));
  if (zh < 0 || en <= zh) return { primary: notesSection(children, fallback) };

  let split = en;
  const preceding = children[en - 1];
  if (preceding?.type === 'heading' && preceding.depth === 1) split--;
  const end = children[split - 1]?.type === 'thematicBreak' ? split - 1 : split;
  const shared = (node: RootContent) => node.type === 'definition' || node.type === 'footnoteDefinition'
    || (node.type === 'paragraph' && node.children.some(child => child.type === 'link' && child.url.endsWith('#code-signing-policy')));
  const chinese = children.slice(0, end).filter((_, index) => index !== zh);
  const english = children.slice(split).filter((_, index) => index + split !== en);
  return {
    primary: notesSection([...chinese, ...english.filter(shared)], fallback),
    english: notesSection([...english, ...chinese.filter(shared)], 'English Release Notes'),
  };
}

function SectionHeading({ children }: { children: ReactNode }) {
  const text = typeof children === 'string' ? children : '';
  const [Icon, tone] = /修复|fix/i.test(text) ? [CheckCircledIcon, 'success'] as const
    : /性能|performance/i.test(text) ? [LightningBoltIcon, 'warm'] as const
    : /日间|light mode/i.test(text) ? [SunIcon, 'warm'] as const
    : /新增|new feature/i.test(text) ? [RocketIcon, 'accent'] as const
    : [Component1Icon, 'accent'] as const;
  return <><Icon className={`release-note-icon is-${tone}`} aria-hidden="true" />{text.replace(/^\p{Extended_Pictographic}\uFE0F?\s+/u, '') || children}</>;
}

function NoteImage({ src, alt }: { src?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className="release-image-alt"><ImageIcon aria-hidden="true" />{alt || '查看图片'}</span>;
  return <img loading="lazy" referrerPolicy="no-referrer" alt={alt || '版本预览'} src={src} onError={() => setFailed(true)} />;
}

const components: Components = {
  h2: ({ children }) => <h2><SectionHeading>{children}</SectionHeading></h2>,
  h3: ({ children }) => <h3><SectionHeading>{children}</SectionHeading></h3>,
  img: ({ src, alt }) => <NoteImage src={typeof src === 'string' ? src : undefined} alt={alt} />,
  table: ({ children }) => <div className="release-table"><table>{children}</table></div>,
};

export default memo(function ReleaseNotes({ release, historyDate }: { release: ReleaseHistoryItem; historyDate: string }) {
  const notes = useMemo(() => parseNotes(release), [release]);
  const [isEnglish, setEnglish] = useState(false);
  const selected = isEnglish && notes.english ? notes.english : notes.primary;
  return (
    <div className="release-detail-body">
      <div className="release-note-title">
        <div>
          <h3>{selected.title || '更新内容'}</h3>
          {historyDate && <time dateTime={release.published_at}>{historyDate} 发布</time>}
        </div>
        {notes.english && <div role="group" aria-label="更新说明语言" className="release-languages">
          <button type="button" aria-pressed={!isEnglish} onClick={() => setEnglish(false)}>中文</button>
          <button type="button" aria-pressed={isEnglish} onClick={() => setEnglish(true)}>English</button>
        </div>}
      </div>
      <div key={isEnglish ? 'en' : 'zh'} className="release-reading" tabIndex={0} role="region" aria-label="更新内容" lang={isEnglish ? 'en' : undefined}>
        {release.body?.trim()
          ? <MarkdownRenderer parsedTree={selected.tree} components={components} allowRawHtml={false} />
          : <p>该版本暂未提供更新说明。</p>}
      </div>
    </div>
  );
});
