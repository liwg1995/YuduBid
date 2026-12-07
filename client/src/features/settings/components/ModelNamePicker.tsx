import * as Popover from '@radix-ui/react-popover';
import { CheckIcon, ChevronDownIcon } from '@radix-ui/react-icons';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

interface Props {
  value: string;
  models: string[];
  editable: boolean;
  placeholder: string;
  badgeFor?: (model: string) => string | undefined;
  onChange: (name: string) => void;
}

export default function ModelNamePicker({ value, models, editable, placeholder, badgeFor, onChange }: Props) {
  const listId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(-1);
  const hasModels = models.length > 0;
  const expanded = open && hasModels;
  const options = [...new Set(editable ? models : [value, ...models])].filter(Boolean);
  const matching = expanded ? options.filter((model) => model.toLowerCase().includes(query.toLowerCase())) : [];
  const activeId = expanded && matching[highlighted] !== undefined ? `${listId}-${highlighted}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  function changeOpen(next: boolean) {
    setOpen(next);
    setQuery('');
    setHighlighted(next ? options.indexOf(value) : -1);
  }

  function select(name: string) {
    if (name !== value) onChange(name);
    changeOpen(false);
    input.current?.focus({ preventScroll: true });
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!hasModels || event.nativeEvent.isComposing) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      if (!expanded) {
        changeOpen(true);
        setHighlighted(value && options.includes(value) ? options.indexOf(value) : down ? 0 : options.length - 1);
      } else if (matching.length) {
        const next = highlighted < 0 ? down ? 0 : matching.length - 1 : highlighted + (down ? 1 : -1);
        setHighlighted(Math.max(0, Math.min(matching.length - 1, next)));
      }
    } else if (!expanded && !editable && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      changeOpen(true);
    } else if (expanded && !editable && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      setHighlighted(event.key === 'Home' ? 0 : matching.length - 1);
    } else if (expanded && event.key === 'Enter' && matching[highlighted] !== undefined) {
      event.preventDefault();
      select(matching[highlighted]);
    }
  }

  return (
    <Popover.Root open={expanded} onOpenChange={changeOpen}>
      <Popover.Anchor asChild>
        <div className="settings-model-name-picker" ref={anchor}>
          <input
            ref={input}
            type="text"
            aria-label="模型名称"
            role={hasModels ? 'combobox' : undefined}
            aria-expanded={hasModels ? expanded : undefined}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={activeId}
            aria-autocomplete={hasModels && editable ? 'list' : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            readOnly={hasModels && !editable}
            value={value}
            placeholder={placeholder}
            onClick={() => { if (hasModels && !open) changeOpen(true); }}
            onChange={(event) => {
              const name = event.target.value;
              onChange(name);
              if (hasModels) {
                setQuery(name.trim());
                setHighlighted(-1);
                setOpen(true);
              }
            }}
            onKeyDown={handleKey}
          />
          {hasModels && (
            <Popover.Trigger
              type="button"
              className="settings-model-name-toggle"
              aria-label={expanded ? '收起模型列表' : '展开模型列表'}
              aria-haspopup="listbox"
              aria-controls={expanded ? listId : undefined}
              tabIndex={-1}
            >
              <ChevronDownIcon aria-hidden="true" />
            </Popover.Trigger>
          )}
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="settings-model-name-dropdown"
          role="presentation"
          align="start"
          sideOffset={5}
          collisionBoundary={anchor.current?.closest('.settings-model-editor-body') ?? undefined}
          collisionPadding={10}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (anchor.current?.contains(event.target as Node)) event.preventDefault();
          }}
        >
          <ul id={listId} role="listbox" aria-label="可用模型">
            {matching.map((name, index) => {
              const badge = badgeFor?.(name);
              return (
                <li
                  key={name}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={name === value}
                  data-highlighted={index === highlighted || undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(name)}
                >
                  <span className="settings-model-name-option-label">{name}</span>
                  {badge && <span className="settings-model-name-option-badge">{badge}</span>}
                  {name === value && <CheckIcon aria-hidden="true" />}
                </li>
              );
            })}
          </ul>
          {!matching.length && <p className="settings-model-name-empty" role="status">没有匹配的模型，可继续手动输入。</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
