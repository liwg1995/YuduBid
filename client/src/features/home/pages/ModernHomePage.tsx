import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowRightIcon, Cross2Icon, CubeIcon, FileTextIcon, MagicWandIcon, MagnifyingGlassIcon, MixerHorizontalIcon } from '@radix-ui/react-icons';
import { getAppMenuGroups, getSectionModuleId } from '../../../app/menuConfig';
import type { FeatureModuleId, FeatureModuleSettings } from '../../../shared/types';
import type { SectionId } from '../../../shared/types/navigation';
import { featureCards } from './HomePage';
import { navigationIcons } from '../../../components/Sidebar';
import WorkspaceArtwork from '../../../shared/ui/WorkspaceArtwork';

interface Props {
  featureModuleSettings?: FeatureModuleSettings | null;
  onRevealModule: (moduleId: FeatureModuleId | 'factory', opener: HTMLButtonElement) => void;
  onSectionChange: (section: SectionId) => void;
}

const workspaces: Record<FeatureModuleId, { description: string; shortcuts: SectionId[] }> = {
  presales: {
    description: '根据客户需求设计解决方案，\n编写可研报告和汇报材料。',
    shortcuts: ['presales-projects', 'presales-workbench', 'feasibility-report'],
  },
  bid: {
    description: '解析招标文件并编制标书，\n检查重复内容和废标风险。',
    shortcuts: ['technical-plan', 'duplicate-check', 'rejection-check'],
  },
  factory: {
    description: '通过对话明确开发需求，\n跟进任务并复核交付成果。',
    shortcuts: ['factory-chat', 'factory-tasks', 'factory-review'],
  },
  'thesis-tutor': {
    description: '确定研究方向，梳理文献，\n逐章撰写论文并准备答辩。',
    shortcuts: ['thesis-topic', 'thesis-literature', 'thesis-writing'],
  },
  'official-document': {
    description: '根据材料起草并润色公文，\n检查行文规范和排版格式。',
    shortcuts: ['official-document-drafting', 'official-document-check', 'official-document-polish'],
  },
  'grant-application': {
    description: '对照申报政策评估选题，\n撰写申报书并模拟评审。',
    shortcuts: ['grant-projects', 'grant-topic-policy', 'grant-proposal'],
  },
  'project-management': {
    description: '制定计划，跟踪进度与风险，\n汇总并复盘各阶段成果。',
    shortcuts: ['project-management', 'project-history', 'project-types'],
  },
  copyright: {
    description: '筛选软著登记所需的源代码，\n准备申请表和操作手册。',
    shortcuts: ['software-copyright'],
  },
  patent: {
    description: '从技术资料中挖掘创新点，\n编写交底书，查新并修订。',
    shortcuts: ['patent-projects', 'patent-mining', 'patent-disclosure'],
  },
};

function getWorkspaceCards(featureModuleSettings: Props['featureModuleSettings']) {
  const groups = getAppMenuGroups(false, featureModuleSettings, true);
  const entries = featureCards.map(({ title, section }) => ({ title, section }));
  entries.splice(entries.findIndex(item => item.section === 'technical-plan') + 1, 0, { title: '软件工厂', section: 'factory-tasks' });
  return entries.flatMap(item => {
    const moduleId = getSectionModuleId(item.section);
    const group = groups.find(group => group.id === moduleId);
    if (!moduleId || !group) return [];
    const { description, shortcuts } = workspaces[moduleId];
    const actions = shortcuts.flatMap(id => group.items.filter(entry => entry.id === id));
    return [{ ...item, moduleId, description, actions, group }];
  });
}

export default function ModernHomePage({ featureModuleSettings, onRevealModule, onSectionChange }: Props) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const cards = useMemo(() => getWorkspaceCards(featureModuleSettings), [featureModuleSettings]);
  const term = query.trim().toLowerCase();
  const results = term ? cards.flatMap(({ title, group, moduleId }) => {
    const inWorkspace = title.toLowerCase().includes(term) || group.label.toLowerCase().includes(term);
    return group.items.flatMap(item => {
      const label = item.label.toLowerCase();
      const rank = [label === term, label.includes(term), inWorkspace, item.description.toLowerCase().includes(term)].indexOf(true);
      return rank < 0 ? [] : [{ ...item, title, moduleId, rank }];
    });
  }).sort((a, b) => a.rank - b.rank) : [];

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
        !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      const input = searchRef.current;
      if (!input || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.target instanceof HTMLElement && event.target !== input &&
        (event.target.isContentEditable || event.target.matches('input, textarea, select'))) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  function clearSearch() {
    setQuery('');
    searchRef.current?.focus();
  }

  function manageFeatures() {
    window.localStorage.setItem('yibiao-settings-active-tab', 'features');
    onSectionChange('settings');
  }

  function handleSearchKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!query || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      clearSearch();
    } else if (event.target === searchRef.current && event.key === 'Enter' && results.length) {
      event.preventDefault();
      onSectionChange(results[0].id);
    } else if (resultsRef.current && results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const buttons = Array.from(resultsRef.current.querySelectorAll<HTMLButtonElement>('[data-section]'));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0 && event.target !== searchRef.current) return;
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
      (buttons[next] ?? searchRef.current)?.focus();
    }
  }

  return (
    <div className="modern-home" onKeyDown={handleSearchKey}>
      <section className="modern-hero">
        <div className="modern-hero-copy">
          <h1>{cards.length ? '今天想做什么？' : '开启你的工作空间'}
            <svg viewBox="0 0 28 26" aria-hidden="true">
              <path d="M11 5Q12 15 21 16Q12 17 11 26Q10 17 1 16Q10 15 11 5Z" />
              <path d="M22 0Q22.5 5 28 6Q22.5 7 22 12Q21 7 16 6Q21 5 22 0Z" />
            </svg>
          </h1>
          {cards.length ? (
            <div className="modern-home-search" role="search">
              <MagnifyingGlassIcon aria-hidden="true" />
              <input ref={searchRef} value={query} aria-label="搜索工作空间或功能" aria-keyshortcuts="Meta+K Control+K"
                aria-controls={term ? 'modern-home-results' : undefined}
                placeholder="搜索工作空间或功能" onChange={event => {
                  setQuery(event.target.value);
                  resultsRef.current?.scrollTo(0, 0);
                }} />
              {query
                ? <button type="button" aria-label="清空搜索" onClick={clearSearch}><Cross2Icon /></button>
                : <kbd aria-hidden="true">{window.yibiao?.platform === 'darwin' ? '⌘ K' : 'Ctrl K'}</kbd>}
            </div>
          ) : <p>在功能管理中选择需要的业务模块。</p>}
        </div>
        <div className="modern-hero-art" aria-hidden="true">
          <div className="modern-hero-flow">
            <div className="modern-hero-flow-step"><FileTextIcon /><strong>资料输入</strong><i /></div>
            <div className="modern-hero-flow-step"><MagicWandIcon /><strong>智能处理</strong><i /></div>
            <div className="modern-hero-flow-step"><CubeIcon /><strong>成果交付</strong><i /></div>
          </div>
        </div>
      </section>
      <section className="modern-workspaces" aria-labelledby="modern-workspaces-heading">
        <div className="modern-section-heading">
          <h2 id="modern-workspaces-heading" aria-live="polite">
            {term ? '搜索结果' : '业务工作空间'} <span>{term ? results.length : cards.length}</span>
          </h2>
          {term && results.length > 0 && <span className="modern-home-search-hint">↑ ↓ 选择　回车打开　Esc 清空</span>}
          {!term && cards.length > 0 && (
            <button type="button" onClick={manageFeatures}><MixerHorizontalIcon />功能管理</button>
          )}
        </div>
        {!cards.length ? (
          <div className="modern-workspaces-empty">
            <p>尚未启用业务模块</p>
            <button type="button" className="primary-action" onClick={manageFeatures}>选择工作空间</button>
          </div>
        ) : term ? (
          <div className="modern-home-results" id="modern-home-results" ref={resultsRef}>
            {results.map(item => {
              const Icon = navigationIcons[item.id];
              return (
                <button key={item.id} type="button" data-space={item.moduleId} data-section={item.id}
                  onClick={() => onSectionChange(item.id)}>
                  <Icon aria-hidden="true" />
                  <span><strong>{item.label}</strong><small>{item.description}</small></span>
                  <span>{item.title}</span>
                  <ArrowRightIcon aria-hidden="true" />
                </button>
              );
            })}
            {!results.length && (
              <div className="modern-workspaces-empty">
                <p role="status">没有找到匹配的功能，试试其他关键词。</p>
                <button type="button" className="inline-action" onClick={clearSearch}>返回全部工作空间</button>
              </div>
            )}
          </div>
        ) : (
          <div className="modern-card-grid">
            {cards.map(item => (
              <article key={item.moduleId} className="modern-workspace-card" data-space={item.moduleId} aria-label={item.title}>
                <button className={`modern-card-open module-${item.section}`} type="button"
                  onClick={event => onRevealModule(item.moduleId, event.currentTarget)}>
                  <span className="modern-card-copy">
                    <strong>{item.title}<span className="sr-only">，查看功能</span>
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
                    </strong>
                    <small>{item.description}</small>
                  </span>
                  <WorkspaceArtwork moduleId={item.moduleId} />
                </button>
                <div className="modern-card-shortcuts">
                  {item.actions.map(action => {
                    const Icon = navigationIcons[action.id];
                    return (
                      <button key={action.id} type="button" data-section={action.id} onClick={() => onSectionChange(action.id)}>
                        <Icon aria-hidden="true" />{action.label}
                      </button>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
