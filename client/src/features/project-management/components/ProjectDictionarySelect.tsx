import * as Popover from '@radix-ui/react-popover';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import './projectDictionarySelect.css';

interface ProjectDictionarySelectProps {
  value: string;
  options: string[];
  placeholder: string;
  addLabel: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  clearable?: boolean;
}

export function ProjectDictionarySelect({ value, options, placeholder, addLabel, onChange, disabled, clearable }: ProjectDictionarySelectProps) {
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [draft, setDraft] = useState('');
  const [keyword, setKeyword] = useState('');
  useEffect(() => {
    if (disabled) {
      setOpen(false);
      setCustomMode(false);
      setDraft('');
      setKeyword('');
    }
  }, [disabled]);
  const normalizedOptions = useMemo(() => Array.from(new Set([...options, value].map((item) => item.trim()).filter(Boolean))), [options, value]);
  const visibleOptions = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return normalizedOptions;
    return normalizedOptions.filter((item) => item.toLowerCase().includes(query));
  }, [keyword, normalizedOptions]);
  const needsSearch = normalizedOptions.length > 8;

  function commitCustom() {
    const nextValue = draft.trim();
    if (disabled || !nextValue) return;
    onChange(nextValue);
    setDraft('');
    setKeyword('');
    setCustomMode(false);
    setOpen(false);
  }

  return (
    <Popover.Root open={open && !disabled} onOpenChange={nextOpen => { if (disabled) return; setOpen(nextOpen); setCustomMode(false); if (!nextOpen) { setKeyword(''); setDraft(''); } }}>
    <div className="project-management-select">
      <Popover.Trigger asChild>
      <button
        type="button"
        className={`project-management-select-trigger${value ? '' : ' is-placeholder'}`}
        aria-label={value ? `${placeholder}，${value}` : placeholder}
        onKeyDown={event => { if (event.key === 'ArrowDown' && !disabled) { event.preventDefault(); setOpen(true); } }}
        disabled={disabled}
      >
        <span>{value || placeholder}</span>
        <ChevronDownIcon aria-hidden="true" />
      </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="project-management-select-menu" aria-label={placeholder} align="start" sideOffset={6} collisionPadding={12}
          onKeyDown={event => { if (event.key === 'Enter') event.stopPropagation(); }}>
          {needsSearch ? (
            <input
              className="project-management-select-search" maxLength={80}
              aria-label="搜索选项"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索选项"
              autoFocus
            />
          ) : null}
          <div className="project-management-select-options">
            {clearable && value && !keyword && <button type="button" onClick={() => { onChange(''); setOpen(false); }}>不分组</button>}
            {visibleOptions.length ? visibleOptions.map((item) => (
              <button
                type="button"
                className={item === value ? 'is-active' : ''}
                key={item}
                onClick={() => {
                  if (disabled) return;
                  onChange(item);
                  setKeyword('');
                  setOpen(false);
                }}
              >
                {item}
              </button>
            )) : <p>没有匹配项，可在下方新增。</p>}
          </div>
          {customMode ? (
            <div className="project-management-select-custom">
              <input aria-label={addLabel} maxLength={80} value={draft} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && draft.trim()) { event.preventDefault(); commitCustom(); } }} onChange={(event) => setDraft(event.target.value)} placeholder={addLabel.replace('新增', '输入新')} autoFocus />
              <div className="project-management-select-custom-actions">
                <button type="button" onClick={() => { setCustomMode(false); setDraft(''); requestAnimationFrame(() => addButtonRef.current?.focus()); }}>取消</button>
                <button type="button" onClick={commitCustom} disabled={!draft.trim()}>确定</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              ref={addButtonRef}
              className="project-management-select-add"
              onClick={() => {
                setDraft(keyword.trim());
                setCustomMode(true);
              }}
            >
              + {addLabel}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </div>
    </Popover.Root>
  );
}
