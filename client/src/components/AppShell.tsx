import * as Tooltip from '@radix-ui/react-tooltip';
import { useMemo, type ReactNode } from 'react';
import type { FeatureModuleId, FeatureModuleSettings } from '../shared/types';
import type { SectionId } from '../shared/types/navigation';
import Sidebar from './Sidebar';
import ThemeSwitcher from './ThemeSwitcher';
import TaskMonitor from './TaskMonitor';
import ModernShell from './ModernShell';
import type { UiAppearance } from '../shared/uiAppearance';
import AssistantWidget from '../features/plugin-host/components/AssistantWidget';
import { getAppMenuGroups, getSectionDescriptor } from '../app/menuConfig';

interface AppShellProps {
  appearance: UiAppearance;
  activeSection: SectionId;
  children: ReactNode;
  developerMode: boolean;
  featureModuleSettings?: FeatureModuleSettings | null;
  assistantPluginEnabled?: boolean;
  moduleReveal: { moduleId: FeatureModuleId | 'factory'; opener?: HTMLButtonElement } | null;
  onModuleRevealHandled: () => void;
  onSectionChange: (section: SectionId) => void;
}

function AppShell({ appearance, activeSection, children, developerMode, featureModuleSettings, assistantPluginEnabled = false, moduleReveal, onModuleRevealHandled, onSectionChange }: AppShellProps) {
  const isMac = window.yibiao?.platform === 'darwin'
    || window.yibiaoClient?.platform === 'darwin'
    || /Mac/i.test(navigator.platform || navigator.userAgent);
  const assistantSection = getSectionDescriptor(activeSection, developerMode, featureModuleSettings);
  const assistantNavigationGroups = useMemo(() => [
    ...getAppMenuGroups(developerMode, featureModuleSettings)
      .filter((group) => group.id !== 'developer')
      .map((group) => ({
        ...group,
        ...(group.id === 'workspace' ? { label: '首页' } : {}),
        items: group.items.filter((item) => item.id !== 'bid-template-management'),
      }))
      .filter((group) => group.items.length > 0),
    { id: 'system', label: '系统', items: [{ id: 'settings' as const, label: '设置', description: '应用配置与功能管理' }] },
  ], [developerMode, featureModuleSettings]);

  if (appearance === 'modern') {
    return (
      <Tooltip.Provider delayDuration={120} skipDelayDuration={80}>
        <ModernShell moduleReveal={moduleReveal} onModuleRevealHandled={onModuleRevealHandled} activeSection={activeSection} developerMode={developerMode} featureModuleSettings={featureModuleSettings} assistantPluginEnabled={assistantPluginEnabled} onSectionChange={onSectionChange}>
          {children}
        </ModernShell>
      </Tooltip.Provider>
    );
  }

  return (
    <Tooltip.Provider delayDuration={120} skipDelayDuration={80}>
      <div className={`app-shell${isMac ? ' is-mac' : ''}`}>
        {isMac && <div className="window-drag-region" aria-hidden="true" />}
        <Sidebar moduleReveal={moduleReveal} onModuleRevealHandled={onModuleRevealHandled} activeSection={activeSection} developerMode={developerMode} featureModuleSettings={featureModuleSettings} onSectionChange={onSectionChange} />

        <main className="main-area">
          <div className="main-topbar">
            <TaskMonitor />
            <ThemeSwitcher />
          </div>
          <section className="content-shell" aria-label="主内容">
            {children}
          </section>
          {assistantPluginEnabled && (
            <AssistantWidget
              context={{
                sectionId: assistantSection.id,
                title: assistantSection.label,
                description: assistantSection.description,
              }}
              navigationGroups={assistantNavigationGroups}
            />
          )}
          <div className="app-copyright" aria-label="版权信息">Copyright © {new Date().getFullYear()} 禹都一只猫</div>
        </main>
      </div>
    </Tooltip.Provider>
  );
}

export default AppShell;
