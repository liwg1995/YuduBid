import { getAppMenuGroups, getSectionModuleId } from '../../../app/menuConfig';
import type { FeatureModuleId, FeatureModuleSettings } from '../../../shared/types';
import type { SectionId } from '../../../shared/types/navigation';
import { featureCards } from './HomePage';
import { navigationIcons } from '../../../components/Sidebar';
import WorkspaceArtwork from './WorkspaceArtwork';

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

export default function ModernHomePage({ featureModuleSettings, onRevealModule, onSectionChange }: Props) {
  const groups = getAppMenuGroups(false, featureModuleSettings, true);
  const entries = featureCards.map(({ title, section }) => ({ title, section }));
  entries.splice(entries.findIndex(item => item.section === 'technical-plan') + 1, 0, { title: '软件工厂', section: 'factory-tasks' });
  const cards = entries.flatMap(item => {
    const moduleId = getSectionModuleId(item.section);
    const group = groups.find(group => group.id === moduleId);
    if (!moduleId || !group) return [];
    const { description, shortcuts } = workspaces[moduleId];
    const actions = shortcuts.flatMap(id => group.items.filter(entry => entry.id === id));
    return [{ ...item, moduleId, description, actions }];
  });

  return (
    <div className="modern-home">
      <section className="modern-hero">
        <div className="modern-hero-copy">
          <span className="modern-eyebrow">工作台首页 <span aria-hidden="true">/</span> {cards.length} 个业务空间</span>
          <h1>从这里开始，<br /><em>继续手头的工作。</em></h1>
          <p>{cards.length ? '点击卡片查看全部功能，或从卡片底部直达常用工具。' : '在设置的「功能管理」中开启需要的工作空间。'}</p>
        </div>
        <div className="modern-hero-art" aria-hidden="true">
          <div className="modern-hero-flow">
            <div className="modern-hero-flow-step"><span>01</span><strong>资料输入</strong><small>整理与解析</small><i /></div>
            <div className="modern-hero-flow-step"><span>02</span><strong>智能处理</strong><small>生成与检查</small><i /></div>
            <div className="modern-hero-flow-step"><span>03</span><strong>成果交付</strong><small>编辑与导出</small><i /></div>
          </div>
        </div>
      </section>
      <section className="modern-workspaces" aria-labelledby="modern-workspaces-heading">
        <div className="modern-section-heading">
          <h2 id="modern-workspaces-heading">业务工作空间</h2>
        </div>
        {!cards.length && (
          <div className="modern-workspaces-empty">
            <p>尚未启用业务模块</p>
            <button type="button" className="primary-action" onClick={() => onSectionChange('settings')}>打开设置</button>
          </div>
        )}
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
      </section>
    </div>
  );
}
