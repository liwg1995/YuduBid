import { useEffect, useMemo, useRef, useState } from 'react';
import type { SoftwareCopyrightAiIllustration, SoftwareCopyrightManualScreenshot } from '../types';

export interface ManualSection {
  title: string;
  body: string;
  placeholders: string[];
}

export interface ManualStructure {
  preamble: string;
  sections: ManualSection[];
  placeholders: string[];
}

function extractPlaceholders(value: string) {
  return Array.from(value.matchAll(/【截图预留：([^】]+)】/gu), (match) => match[1].trim()).filter(Boolean);
}

export function parseManualStructure(markdown: string): ManualStructure {
  const lines = String(markdown || '').split(/\r?\n/u);
  const headingIndexes = lines.map((line, index) => (/^##\s+\S/u.test(line) ? index : -1)).filter((index) => index >= 0);
  if (!headingIndexes.length) {
    return { preamble: markdown, sections: [], placeholders: extractPlaceholders(markdown) };
  }
  const preamble = lines.slice(0, headingIndexes[0]).join('\n').trimEnd();
  const sections = headingIndexes.map((start, index) => {
    const end = headingIndexes[index + 1] ?? lines.length;
    const title = lines[start].replace(/^##\s+/u, '').trim();
    const body = lines.slice(start + 1, end).join('\n').replace(/^\n+/u, '').trimEnd();
    return { title, body, placeholders: extractPlaceholders(body) };
  });
  return {
    preamble,
    sections,
    placeholders: Array.from(new Set(sections.flatMap((section) => section.placeholders))),
  };
}

function buildManualMarkdown(structure: ManualStructure) {
  const blocks = [
    structure.preamble.trimEnd(),
    ...structure.sections.map((section) => `## ${section.title.trim() || '未命名章节'}\n\n${section.body}`),
  ].filter(Boolean);
  return `${blocks.join('\n\n')}\n`;
}

interface ManualStructureEditorProps {
  markdown: string;
  assets: Array<SoftwareCopyrightManualScreenshot | SoftwareCopyrightAiIllustration>;
  expectedDocumentTitle?: string;
  focusDocumentTitleRequest?: number;
  disabled?: boolean;
  onChange: (markdown: string) => void;
}

export function ManualStructureEditor({ markdown, assets, expectedDocumentTitle, focusDocumentTitleRequest = 0, disabled, onChange }: ManualStructureEditorProps) {
  // Keep the editable section intact while typing. Re-parsing the whole manual
  // on each keypress also strips the newline that the user just inserted.
  const [edit, setEdit] = useState<{ value: string; structure: ManualStructure }>();
  const structure = useMemo(() => edit && edit.value === markdown ? edit.structure : parseManualStructure(markdown), [edit, markdown]);
  const [activeIndex, setActiveIndex] = useState(0);
  const documentTitleInputRef = useRef<HTMLInputElement>(null);
  const activeSection = structure.sections[activeIndex];
  const documentTitle = structure.preamble.match(/^#[\t ](.*)$/mu)?.[1] || '';

  useEffect(() => {
    if (activeIndex >= structure.sections.length) setActiveIndex(Math.max(0, structure.sections.length - 1));
  }, [activeIndex, structure.sections.length]);

  useEffect(() => {
    if (!focusDocumentTitleRequest) return;
    const input = documentTitleInputRef.current;
    if (!input) return;
    input.scrollIntoView({ behavior: 'instant', block: 'center' });
    input.focus({ preventScroll: true });
    input.select();
  }, [focusDocumentTitleRequest]);

  const linkedPlacements = useMemo(() => new Set(assets.map((item) => item.placement).filter(Boolean)), [assets]);
  const linkedCount = structure.placeholders.filter((placeholder) => linkedPlacements.has(placeholder)).length;

  function publish(next: ManualStructure) {
    const value = buildManualMarkdown(next);
    setEdit({ value, structure: next });
    onChange(value);
  }

  function updateSection(patch: Partial<ManualSection>) {
    if (!activeSection) return;
    const sections = [...structure.sections];
    sections[activeIndex] = { ...activeSection, ...patch,
      placeholders: patch.body === undefined ? activeSection.placeholders : extractPlaceholders(patch.body) };
    const placeholders = Array.from(new Set(sections.flatMap(section => section.placeholders)));
    publish({ ...structure, sections, placeholders });
  }

  function updateDocumentTitle(title: string) {
    const nextHeading = `# ${title}`;
    const preamble = /^#(?:[\t ]+.*)?$/mu.test(structure.preamble)
      ? structure.preamble.replace(/^#(?:[\t ]+.*)?$/mu, () => nextHeading)
      : `${nextHeading}\n\n${structure.preamble}`.trimEnd();
    publish({ ...structure, preamble });
  }

  function move(direction: -1 | 1) {
    const target = activeIndex + direction;
    if (target < 0 || target >= structure.sections.length) return;
    const sections = [...structure.sections];
    const [moved] = sections.splice(activeIndex, 1);
    sections.splice(target, 0, moved);
    setActiveIndex(target);
    publish({ ...structure, sections });
  }

  function addSection() {
    const sections = [...structure.sections, { title: '新增章节', body: '请填写本章节的操作说明。', placeholders: [] }];
    setActiveIndex(sections.length - 1);
    publish({ ...structure, sections });
  }

  if (!structure.sections.length) {
    return (
      <div className="software-copyright-structure-empty">
        <strong>未识别到二级章节</strong>
        <span>可新增章节，或在“编辑”中用“## 章节标题”拆分正文。</span>
        <button type="button" onClick={addSection} disabled={disabled}>新增章节</button>
      </div>
    );
  }

  return (
    <div className="software-copyright-structure-editor">
      <div className="software-copyright-document-title">
        <label>
          <span>文档总标题</span>
          <input
            ref={documentTitleInputRef}
            value={documentTitle}
            maxLength={100}
            disabled={disabled}
            onChange={(event) => updateDocumentTitle(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={disabled || !expectedDocumentTitle || documentTitle === expectedDocumentTitle}
          onClick={() => updateDocumentTitle(expectedDocumentTitle || '')}
        >
          按登记信息同步
        </button>
        <small>应为“软件全称 + 操作手册”，并与登记信息中的软件全称一致。</small>
      </div>
      <div className="software-copyright-structure-summary">
        <span><strong className="yb-figure">{structure.sections.length}</strong> 个章节</span>
        <span><strong className="yb-figure">{structure.placeholders.length}</strong> 个截图预留位</span>
        <span><strong className="yb-figure" data-tone={linkedCount ? 'success' : 'neutral'}>{linkedCount}</strong> 个已关联</span>
        <button type="button" onClick={addSection} disabled={disabled}>新增章节</button>
      </div>
      <div className="software-copyright-structure-layout">
        <nav className="software-copyright-structure-nav" aria-label="操作手册章节">
          {structure.sections.map((section, index) => {
            const linked = section.placeholders.filter((placeholder) => linkedPlacements.has(placeholder)).length;
            return (
              <button
                type="button"
                className={index === activeIndex ? 'is-active' : ''}
                onClick={() => setActiveIndex(index)}
                key={`${index}-${section.title}`}
              >
                <span>{section.title || '未命名章节'}</span>
                <em>{section.placeholders.length ? <span className="yb-figure" data-tone={linked === section.placeholders.length ? 'success' : 'warning'}>
                  {linked}/{section.placeholders.length} 图片</span> : '无预留位'}</em>
              </button>
            );
          })}
        </nav>
        {activeSection && (
          <div className="software-copyright-structure-content">
            <div className="software-copyright-structure-content-head">
              <label>
                <span>章节标题</span>
                <input
                  value={activeSection.title}
                  maxLength={80}
                  disabled={disabled}
                  onChange={(event) => updateSection({ title: event.target.value })}
                />
              </label>
              <div>
                <button type="button" onClick={() => move(-1)} disabled={disabled || activeIndex === 0}>上移</button>
                <button type="button" onClick={() => move(1)} disabled={disabled || activeIndex === structure.sections.length - 1}>下移</button>
              </div>
            </div>
            <label className="software-copyright-structure-body">
              <span>章节内容</span>
              <textarea
                value={activeSection.body}
                disabled={disabled}
                onChange={(event) => updateSection({ body: event.target.value })}
              />
            </label>
            <div className="software-copyright-structure-placeholders">
              <strong>本章截图预留位</strong>
              {activeSection.placeholders.length ? activeSection.placeholders.map((placeholder) => (
                <span className={linkedPlacements.has(placeholder) ? 'is-linked' : ''} key={placeholder}>
                  {placeholder}
                  <em>{linkedPlacements.has(placeholder) ? '已关联' : '待关联'}</em>
                </span>
              )) : <p>本章没有截图预留位，可在内容中加入“【截图预留：名称】”。</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
