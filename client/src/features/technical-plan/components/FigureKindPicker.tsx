import { useState, type ReactNode } from 'react';
import { StarIcon, StarFilledIcon, ZoomInIcon, ChevronDownIcon, CheckIcon, Cross2Icon, MagicWandIcon, MagnifyingGlassIcon, MixIcon, ViewGridIcon } from '@radix-ui/react-icons';
import { AppDialog } from '../../../shared/ui';
import './figureKindPicker.css';

type Props<T extends string> = {
  label: string;
  format: 'SVG' | 'Visio';
  value: T | 'auto';
  disabled?: boolean;
  manual?: boolean;
  triggerText?: string;
  autoTitle: string;
  autoHint: string;
  categories: readonly { title: string; Icon: typeof MixIcon; kinds: readonly T[] }[];
  name: (kind: T) => string;
  hint: (kind: T) => string;
  aliases: (kind: T) => string;
  sample: (kind: T, view: 'thumbnail' | 'full') => ReactNode;
  onChange: (kind: T | 'auto') => void;
};

function revealSelection(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export default function FigureKindPicker<T extends string>({
  label, format, value: mode, onChange, disabled, manual, triggerText, autoTitle, autoHint,
  categories, name, hint, aliases, sample,
}: Props<T>) {
  const kindCount = categories.reduce((count, group) => count + group.kinds.length, 0);
  const [open, setOpen] = useState(false);
  const key = 'yb.figureKinds.' + format;
  const all = categories.flatMap(c=>[...c.kinds]);
  function read(list:string):T[] {
    try {
      const values = JSON.parse(localStorage.getItem(key+list) || '[]');
      return Array.isArray(values) ? values.filter(k=>all.includes(k)) : [];
    } catch { return []; }
  }
  const [large,setLarge] = useState<T>();
  const [favorites,setFavorites] = useState(()=>read('.favorites'));
  const [recent,setRecent] = useState(()=>read('.recent'));
  const [filter,setFilter] = useState('all');
  function remember(list:string,items:T[]) {
    try { localStorage.setItem(key+list,JSON.stringify(items)); } catch { /* 偏好仅在本次打开生效 */ }
  }
  const [group, setGroup] = useState(0);
  const [search, setSearch] = useState('');
  const normalize = (s: string) => s.toLowerCase().replace(/[\s-]/g, '');
  const query = normalize(search);
  const subset = filter==='favorites' ? favorites : filter==='recent' ? recent :
    filter==='all' ? undefined : all.filter(k=>categories.slice(0,2).some(c=>c.kinds.includes(k))===(filter==='complex'));
  const matches: readonly T[] = query
    ? categories.flatMap(({ title, kinds }) =>
        kinds.filter((kind) =>
          [
            title,
            name(kind),
            hint(kind),
            query.length > 2 || query === kind ? kind : '',
            aliases(kind),
          ].some((term) => normalize(term).includes(query)),
        ),
      )
    : categories[group].kinds;

  const options = subset ? subset.filter(k=>!query || matches.includes(k)) : matches;
  function show() {
    setFavorites(read('.favorites'));
    setRecent(read('.recent'));
    setFilter('all');
    const index = categories.findIndex(({ kinds }) => kinds.some((kind) => kind === mode));
    setGroup(Math.max(0, index));
    setSearch('');
    setOpen(true);
  }
  function choose(kind: T | 'auto') {
    if (kind!=='auto') remember('.recent',[kind,...recent.filter(k=>k!==kind)].slice(0,9));
    setLarge(undefined);
    setOpen(false);
    onChange(kind);
  }

  return (
    <>
      <button
        type="button"
        className="figure-kind-trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={show}
        title={
          triggerText ||
          (mode === 'auto' ? autoHint : [name(mode), hint(mode)].filter(Boolean).join(' · '))
        }
      >
        <span>{triggerText || (mode === 'auto' ? autoTitle : name(mode))}</span>
        <ViewGridIcon aria-hidden="true" />
      </button>
      <AppDialog
        open={open && !disabled}
        onOpenChange={setOpen}
        cardClassName={format === 'Visio' ? 'figure-kind-dialog visio-kind-dialog' : 'figure-kind-dialog'}
        title={
          <>
            选择 {format} 图型
            <small className="figure-kind-total">
              {categories.length} 类 · {kindCount} 种
            </small>
          </>
        }
      >
        <div className="figure-kind-browser">
          <div className="figure-kind-tools">
            <div className="figure-kind-filter-wrap">
              <select className="figure-kind-filter" aria-label="筛选图型" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option value="all">按分类</option><option value="favorites">我的收藏</option><option value="recent">最近使用</option>
                {format==='Visio' && <><option value="simple">基础图型</option><option value="complex">全景与协同</option></>}
              </select>
              <ChevronDownIcon aria-hidden="true" />
            </div>
            <div className="figure-kind-search">
              <MagnifyingGlassIcon aria-hidden="true" />
              <input
                aria-label="搜索图型"
                placeholder="搜索图型或分类"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && options.length === 1) {
                    e.preventDefault();
                    choose(options[0]);
                  }
                }}
              />
              {search && (
                <button type="button" aria-label="清空搜索" onClick={() => setSearch('')}>
                  <Cross2Icon />
                </button>
              )}
            </div>
            {!manual && (
              <button
                type="button"
                className="figure-kind-auto"
                aria-pressed={mode === 'auto'}
                onClick={() => choose('auto')}
              >
                <MagicWandIcon aria-hidden="true" />
                {autoHint}
                {mode === 'auto' && <CheckIcon aria-hidden="true" />}
              </button>
            )}
          </div>
          <div className="figure-kind-groups" role="group" aria-label="图型分类">
            {categories.map(({ title, Icon, kinds }, i) => (
              <button
                type="button"
                key={title}
                aria-label={title}
                aria-pressed={!subset && !query && group === i}
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                  setGroup(i);
                }}
              >
                <Icon aria-hidden="true" />
                {title}
                <small>{kinds.length}</small>
              </button>
            ))}
          </div>
          <div
            className="figure-kind-results"
            data-count={options.length}
            key={query || filter+group}
            role="group"
            aria-label={query ? '搜索结果' : categories[group].title}
          >
            {open && options.map((kind) => (
              <div key={kind} className="figure-kind-card">
              <button
                type="button"
                key={kind}
                value={kind}
                ref={!query && kind === mode ? revealSelection : undefined}
                title={[name(kind), hint(kind)].filter(Boolean).join(' · ')}
                aria-pressed={kind === mode}
                onClick={() => choose(kind)}
              >
                {sample(kind, 'thumbnail')}
                <span>{name(kind)}</span>
                <small>{hint(kind)}</small>
                {kind === mode && <CheckIcon className="figure-kind-check" aria-hidden="true" />}
              </button>
              <div className="figure-kind-actions">
                <button type="button" aria-label={`收藏${name(kind)}`} aria-pressed={favorites.includes(kind)} onClick={()=>{
                  const next = favorites.includes(kind) ? favorites.filter(k=>k!==kind) : [kind,...favorites];
                  setFavorites(next); remember('.favorites',next);
                }}>{favorites.includes(kind)?<StarFilledIcon/>:<StarIcon/>}</button>
                <button type="button" aria-label={`放大查看${name(kind)}`} onClick={()=>setLarge(kind)}><ZoomInIcon/></button>
              </div>
              </div>
            ))}
            {!options.length && <p role="status">未找到匹配的图型，请换个关键词或切换分类。</p>}
          </div>
        </div>
        <AppDialog open={!!large} onOpenChange={show=>!show && setLarge(undefined)} title={large && name(large)}
          description={large && hint(large)} cardClassName="figure-large-dialog"
          actions={<button type="button" className="primary-action" onClick={()=>large && choose(large)}>使用此图型</button>}>
          <div className="figure-large-sample">{large && sample(large, 'full')}</div>
        </AppDialog>
      </AppDialog>
    </>
  );
}
