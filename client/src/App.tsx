import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRightIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import UpdateEmblem from './shared/ui/UpdateEmblem';
import AppRouter from './app/AppRouter';
import StartupSplash from './app/StartupSplash';
import ModernWelcomePage from './app/ModernWelcomePage';
import { isSectionVisible } from './app/menuConfig';
import AppShell from './components/AppShell';
import type { FeatureModuleId, FeatureModuleSettings } from './shared/types';
import type { LatestReleaseInfo, UpdateSource } from './shared/types';
import type { SectionId } from './shared/types/navigation';
import type { PluginNavigationTarget } from './shared/types/plugin';
import { canNavigateToSection } from './shared/navigationBlocker';
import { shouldReduceMotion } from './shared/motionPreference';
import { getStoredUiAppearance, UI_APPEARANCE_CHANGE_EVENT, type UiAppearance } from './shared/uiAppearance';
import { DISMISS_STARTUP_UPDATE_EVENT, dismissStartupUpdate, getStoredUpdateSource } from './shared/updateSource';
import { compareReleaseVersions } from './shared/utils/releaseVersion.mjs';
import './styles/startupUpdateNotice.css';

const MODERN_WELCOME_STORAGE_KEY = 'yudubid-modern-welcome-v2';

const sectionIds = new Set<SectionId>([
  'factory-chat', 'factory-workspace', 'factory-resources',
  'factory-documents',
  'factory-document-templates',
  'factory-document-review',
  'factory-document-archive',
  'factory-tasks',
  'factory-templates',
  'factory-review',
  'factory-archive',
  'home',
  'presales-projects',
  'presales-workbench',
  'technical-plan',
  'existing-plan-expansion',
  'feasibility-report',
  'bid-template-management',
  'project-types',
  'project-management',
  'project-history',
  'official-document-drafting',
  'official-document-check',
  'official-document-polish',
  'official-document-templates',
  'grant-projects',
  'grant-diagnosis',
  'grant-topic-policy',
  'grant-proposal',
  'grant-review-defense',
  'thesis-diagnosis',
  'thesis-topic',
  'thesis-literature',
  'thesis-methodology',
  'thesis-data',
  'thesis-charts',
  'thesis-drafting',
  'thesis-writing',
  'thesis-review',
  'thesis-format',
  'code-generation',
  'software-copyright',
  'patent-projects',
  'patent-mining',
  'patent-disclosure',
  'patent-prior-art',
  'patent-iteration',
  'knowledge-base',
  'image-knowledge-base',
  'credential-library',
  'duplicate-check',
  'rejection-check',
  'blind-check',
  'bid-opportunity',
  'developer-test',
  'settings',
]);

function resolveSection(section: SectionId): SectionId {
  return section;
}

// 同一工作区的阶段共用数据和订阅，外部刷新仍需重新加载整个工作区。
function workspaceKey(section: SectionId) {
  if (section.startsWith('factory-document')) return 'factory-documents';
  if (section.startsWith('patent-')) return 'patent-generation';
  if (section.startsWith('official-document-')) return 'official-document';
  if (section.startsWith('grant-') && section !== 'grant-projects') return 'grant-application';
  return section.startsWith('thesis-') ? 'thesis-tutor' : section;
}

function initialSectionFromUrl(): SectionId {
  const section = new URLSearchParams(window.location.search).get('section') as SectionId | null;
  const destination = section && resolveSection(section);
  return destination && sectionIds.has(destination) ? destination : 'home';
}

function App() {
  const [uiAppearance, setUiAppearance] = useState<UiAppearance>(getStoredUiAppearance);
  const [modernWelcomeOpen, setModernWelcomeOpen] = useState(() => window.localStorage.getItem(MODERN_WELCOME_STORAGE_KEY) !== 'seen');
  const [modernWelcomeExiting, setModernWelcomeExiting] = useState(false);
  const welcomeExitTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const syncAppearance = (event: Event) => setUiAppearance((event as CustomEvent<UiAppearance>).detail);
    window.addEventListener(UI_APPEARANCE_CHANGE_EVENT, syncAppearance);
    return () => window.removeEventListener(UI_APPEARANCE_CHANGE_EVENT, syncAppearance);
  }, []);
  const [moduleReveal, setModuleReveal] = useState<{ moduleId: FeatureModuleId | 'factory'; opener?: HTMLButtonElement } | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>(initialSectionFromUrl);
  const [developerMode, setDeveloperMode] = useState(false);
  const [featureModuleSettings, setFeatureModuleSettings] = useState<FeatureModuleSettings | null>(null);
  const [assistantPluginEnabled, setAssistantPluginEnabled] = useState(false);
  const [sectionRefreshKeys, setSectionRefreshKeys] = useState<Partial<Record<ReturnType<typeof workspaceKey>, number>>>({});
  const activeWorkspace = workspaceKey(activeSection);
  const [pluginNavigationTarget, setPluginNavigationTarget] = useState<PluginNavigationTarget | null>(null);
  const [startupProgress, setStartupProgress] = useState(6);
  const [startupMessage, setStartupMessage] = useState('正在初始化本地配置...');
  const [startupDone, setStartupDone] = useState(false);
  const [updateReminder, setUpdateReminder] = useState<{ currentVersion: string; release: LatestReleaseInfo } | null>(null);
  const updateNotice = useRef<HTMLElement>(null);
  const startupUpdateSource = useRef<UpdateSource | null>(null);
  const [updateDialogRequest, setUpdateDialogRequest] = useState<{ id: number; release: LatestReleaseInfo } | null>(null);
  const sectionVisibilityRef = useRef({ developerMode, featureModuleSettings });

  useEffect(() => {
    sectionVisibilityRef.current = { developerMode, featureModuleSettings };
  }, [developerMode, featureModuleSettings]);

  useEffect(() => {
    if (!startupDone || !window.yibiao) return;
    let canceled = false;
    const source = getStoredUpdateSource();
    startupUpdateSource.current = source;
    // 手动检测或切换渠道后，即使切回原渠道也不再接受这次启动检查。
    const dismiss = () => {
      startupUpdateSource.current = null;
      setUpdateReminder(null);
      setUpdateDialogRequest(null);
    };
    window.addEventListener(DISMISS_STARTUP_UPDATE_EVENT, dismiss);
    void Promise.all([window.yibiao.getVersion(), window.yibiao.getLatestVersion(source)])
      .then(([currentVersion, release]) => {
        if (canceled || startupUpdateSource.current !== source || getStoredUpdateSource() !== source) return;
        if (release?.version && !release.syncPending && compareReleaseVersions(release.version, currentVersion) > 0) {
          setUpdateReminder({ currentVersion, release });
        }
      })
      .catch(() => undefined);
    return () => {
      canceled = true;
      window.removeEventListener(DISMISS_STARTUP_UPDATE_EVENT, dismiss);
    };
  }, [startupDone]);

  useEffect(() => {
    let alive = true;
    let configReady = false;
    let minimumReady = false;
    let finishTimer: number | undefined;
    let progressTimer: number | undefined;
    let messageTimer: number | undefined;
    const startedAt = Date.now();
    const stages = [
      { at: 18, message: '正在加载模型与解析配置...' },
      { at: 36, message: '正在准备本地工作区...' },
      { at: 58, message: '正在恢复页面状态...' },
      { at: 78, message: '正在装载功能模块...' },
      { at: 92, message: '即将进入应用界面...' },
    ];

    progressTimer = window.setInterval(() => {
      if (!alive) return;
      setStartupProgress((current) => {
        if (configReady && minimumReady) {
          return Math.min(100, current + Math.max(2, Math.round((100 - current) * 0.32)));
        }
        const elapsed = Date.now() - startedAt;
        const target = Math.min(92, 8 + Math.floor(elapsed / 65));
        return current < target ? current + 1 : current;
      });
    }, 45);

    messageTimer = window.setInterval(() => {
      if (!alive) return;
      setStartupProgress((current) => {
        let stage: { at: number; message: string } | undefined;
        for (let index = stages.length - 1; index >= 0; index -= 1) {
          if (current >= stages[index].at) {
            stage = stages[index];
            break;
          }
        }
        if (stage) setStartupMessage(stage.message);
        return current;
      });
    }, 120);

    const tryFinish = () => {
      if (!alive || !configReady || !minimumReady) return;
      if (progressTimer) window.clearInterval(progressTimer);
      if (messageTimer) window.clearInterval(messageTimer);
      setStartupMessage('加载完成，正在进入应用界面...');
      setStartupProgress(100);
      finishTimer = window.setTimeout(() => {
        if (alive) setStartupDone(true);
      }, 260);
    };

    const configPromise = window.yibiao?.config.load?.() ?? Promise.resolve(null);

    void configPromise
      .then((config) => {
        if (!alive) return;
        setDeveloperMode(Boolean(config?.developer_mode));
        setFeatureModuleSettings(config?.feature_module_settings || null);
      })
      .catch((error) => console.warn('读取启动配置失败', error))
      .finally(() => {
        configReady = true;
        tryFinish();
      });

    const minimumTimer = window.setTimeout(() => {
      minimumReady = true;
      tryFinish();
    }, 1250);

    return () => {
      alive = false;
      if (progressTimer) window.clearInterval(progressTimer);
      if (messageTimer) window.clearInterval(messageTimer);
      window.clearTimeout(minimumTimer);
      if (finishTimer) window.clearTimeout(finishTimer);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const refreshPluginState = async () => {
      try {
        const plugins = await window.yibiao?.plugins.list() || [];
        if (alive) setAssistantPluginEnabled(Boolean(plugins.find((plugin) => plugin.id === 'com.yudu.assistant' && plugin.enabled)));
      } catch (error) {
        console.warn('读取 Assistant 插件状态失败', error);
        if (alive) setAssistantPluginEnabled(false);
      }
    };
    void refreshPluginState();
    const unsubscribe = window.yibiao?.plugins.onEvent((event) => {
      if (event.type === 'navigation-requested' && event.sectionId) {
        const section = resolveSection(event.sectionId as SectionId);
        const visibility = sectionVisibilityRef.current;
        if (sectionIds.has(section) && isSectionVisible(section, visibility.developerMode, visibility.featureModuleSettings)) {
          void canNavigateToSection(section).then((allowed) => {
            if (!alive || !allowed) return;
            setPluginNavigationTarget({
              requestId: Date.now(),
              sectionId: section,
              workflowKind: event.workflowKind || (event.sectionId === 'existing-plan-expansion' ? 'existing-plan-expansion' : undefined),
              ...(event.projectId ? { projectId: event.projectId } : {}),
              ...(event.viewId ? { viewId: event.viewId } : {}),
              ...(event.panelId ? { panelId: event.panelId } : {}),
            });
            setActiveSection(section);
          });
        }
        return;
      }
      if (event.type === 'workspace-changed' && event.sectionId) {
        const section = resolveSection(event.sectionId as SectionId);
        if (sectionIds.has(section)) {
          const key = workspaceKey(section);
          setSectionRefreshKeys((current) => ({ ...current, [key]: (current[key] || 0) + 1 }));
        }
        return;
      }
      void refreshPluginState();
    });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  const changeSection = useCallback((section: SectionId, technicalProjectId?: string) => {
    const resolved = resolveSection(section);
    const destination = isSectionVisible(resolved, developerMode, featureModuleSettings) ? resolved : 'home';
    void canNavigateToSection(destination).then((allowed) => {
      if (!allowed) return;
      setPluginNavigationTarget(destination === 'technical-plan' && technicalProjectId ? {
        sectionId: destination, projectId: technicalProjectId, workflowKind: 'technical-plan', requestId: Date.now(),
      } : null);
      setActiveSection(destination);
    });
  }, [developerMode, featureModuleSettings]);

  const chooseUpdate = async (action: 'details' | 'later') => {
    const card = updateNotice.current;
    if (!updateReminder || !card || card.inert) return;
    card.inert = true;
    if (action === 'details' && !await canNavigateToSection('settings')) {
      card.inert = false;
      return;
    }
    if (card !== updateNotice.current) return;
    if (!shouldReduceMotion()) {
      // 只等待卡片本身的退出，星轨和扫光会无限循环。途中关闭动效也要完成操作。
      card.dataset.exit = action;
      const exit = card.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'startup-update-' + action);
      await exit?.finished.catch(() => undefined);
    }
    if (card !== updateNotice.current || startupUpdateSource.current !== getStoredUpdateSource()) return;
    if (action === 'later') {
      dismissStartupUpdate();
      return;
    }
    startupUpdateSource.current = null;
    setUpdateDialogRequest({ id: Date.now(), release: updateReminder.release });
    setActiveSection('settings');
    setUpdateReminder(null);
  };

  const startExploring = () => {
    if (modernWelcomeExiting) return;
    window.localStorage.setItem(MODERN_WELCOME_STORAGE_KEY, 'seen');
    setPluginNavigationTarget(null);
    setActiveSection('home');
    if (shouldReduceMotion()) {
      setModernWelcomeOpen(false);
      return;
    }
    setModernWelcomeExiting(true);
    welcomeExitTimerRef.current = window.setTimeout(() => {
      setModernWelcomeOpen(false);
      setModernWelcomeExiting(false);
      welcomeExitTimerRef.current = null;
    }, 560);
  };

  useEffect(() => () => {
    if (welcomeExitTimerRef.current !== null) window.clearTimeout(welcomeExitTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isSectionVisible(activeSection, developerMode, featureModuleSettings)) {
      setActiveSection('home');
    }
  }, [activeSection, developerMode, featureModuleSettings, uiAppearance]);

  if (!startupDone) return <StartupSplash progress={startupProgress} message={startupMessage} />;
  const showModernWelcome = uiAppearance === 'modern' && modernWelcomeOpen;

  return (
    <>
      {(!showModernWelcome || modernWelcomeExiting) && (
        <AppShell
          appearance={uiAppearance}
          activeSection={activeSection}
          developerMode={developerMode}
          featureModuleSettings={featureModuleSettings}
          assistantPluginEnabled={assistantPluginEnabled}
          moduleReveal={activeSection === 'home' ? moduleReveal : null}
          onModuleRevealHandled={() => setModuleReveal(null)}
          onSectionChange={changeSection}
        >
          <AppRouter
            key={`${uiAppearance}:${activeWorkspace}:${sectionRefreshKeys[activeWorkspace] || 0}:${pluginNavigationTarget?.requestId || 0}`}
            activeSection={activeSection}
            developerMode={developerMode}
            featureModuleSettings={featureModuleSettings}
            pluginNavigationTarget={pluginNavigationTarget?.sectionId === activeSection ? pluginNavigationTarget : null}
            onSectionChange={changeSection}
            onRevealModule={(moduleId, opener) => setModuleReveal({ moduleId, opener })}
            onDeveloperModeChange={setDeveloperMode}
            onFeatureModuleSettingsChange={setFeatureModuleSettings}
            updateDialogRequest={updateDialogRequest}
            onUpdateDialogRequestConsumed={() => setUpdateDialogRequest(null)}
          />
        </AppShell>
      )}
      {updateReminder && !showModernWelcome && (
        <aside ref={updateNotice} className="startup-update-notice" role="status" aria-label="发现新版本"
          onKeyDown={event => { if (event.key === 'Escape') void chooseUpdate('later'); }}>
          <UpdateEmblem />
          <div className="startup-update-notice-copy">
            <strong>新版本已发布</strong>
            <div className="startup-update-versions">
              <span title="当前版本">v{updateReminder.currentVersion.trim().replace(/^v/i, '')}</span>
              <ArrowRightIcon aria-label="升级至" />
              <b title="最新版本">v{updateReminder.release.version.trim().replace(/^v/i, '')}</b>
            </div>
            <div className="startup-update-notice-actions">
              <button type="button" className="is-now" onClick={() => void chooseUpdate('details')}>查看详情<ChevronRightIcon /></button>
              <button type="button" className="is-later" onClick={() => void chooseUpdate('later')}>稍后更新</button>
            </div>
          </div>
        </aside>
      )}
      {showModernWelcome && <ModernWelcomePage exiting={modernWelcomeExiting} onStart={startExploring} />}
    </>
  );
}

export default App;
