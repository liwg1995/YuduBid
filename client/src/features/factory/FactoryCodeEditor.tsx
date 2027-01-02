import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { highlightFactoryCode } from './FactoryCodePreview';

// Keep the user's input layer responsive even for large generated or minified files.
const highlightLimit = 60000;

export default memo(function FactoryCodeEditor({ file, value, onChange, readOnly = false, onSave }: {
  file: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  onSave: () => void;
}) {
  const preview = useRef<HTMLPreElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const html = useMemo(() => value.length <= highlightLimit ? highlightFactoryCode(file, value) : undefined, [file, value]);
  function syncScroll() {
    if (!preview.current || !editor.current) return;
    preview.current.scrollTop = editor.current.scrollTop;
    preview.current.scrollLeft = editor.current.scrollLeft;
  }
  useLayoutEffect(syncScroll, [html]);

  return <div className="factory-highlight-editor" data-plain={html === undefined}>
    {html !== undefined && <pre ref={preview} aria-hidden="true" className="hljs"><code dangerouslySetInnerHTML={{ __html: html + '\n' }}/></pre>}
    <textarea ref={editor} aria-label="代码内容" spellCheck={false} readOnly={readOnly} value={value}
      onChange={event => onChange(event.target.value)} onScroll={syncScroll}
      onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          if (!readOnly && !event.repeat) onSave();
        }
      }} />
  </div>;
})
