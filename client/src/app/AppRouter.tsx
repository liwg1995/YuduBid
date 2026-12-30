import WorkspaceLoading from '../shared/ui/WorkspaceLoading';
import { lazy, Suspense, useDeferredValue, useEffect } from 'react';
import type { SectionId } from '../shared/types/navigation';
import type { FeatureModuleId, FeatureModuleSettings } from '../shared/types';
import type { LatestReleaseInfo } from '../shared/types';
import type { PluginNavigationTarget } from '../shared/types/plugin';
import type { GrantApplicationInitialPanel } from '../features/grant-application/pages/GrantApplicationPage';
import type { ThesisTutorInitialPanel } from '../features/thesis-tutor/pages/ThesisTutorPage';
import HomePage from '../features/home/pages/HomePage';
import ModernHomePage from '../features/home/pages/ModernHomePage';
import { getStoredUiAppearance } from '../shared/uiAppearance';

const FactoryResourcesPage = lazy(() => import('../features/factory/FactoryResourcesPage'));
const FactoryPage = lazy(() => import('../features/factory/FactoryPage'));
const FactoryConversationPage = lazy(() => import('../features/factory/FactoryConversationPage'));
const FactoryRequirementPage = lazy(() => import('../features/factory/FactoryRequirementPage'));
const FactoryProjectPage = lazy(() => import('../features/factory/FactoryProjectPage'));
const BidOpportunityPage = lazy(() => import('../features/bid-opportunity/pages/BidOpportunityPage'));
const BidTemplateManagementPage = lazy(() => import('../features/export-format/pages/BidTemplateManagementPage'));
const CodeGenerationPage = lazy(() => import('../features/code-generation/pages/CodeGenerationPage'));
const DeveloperTestPage = lazy(() => import('../features/developer/pages/DeveloperTestPage'));
const DuplicateCheckPage = lazy(() => import('../features/duplicate-check/pages/DuplicateCheckPage'));
const FeasibilityReportHome = lazy(() => import('../features/feasibility-report/pages/FeasibilityReportHome'));
const GrantApplicationPage = lazy(() => import('../features/grant-application/pages/GrantApplicationPage'));
const GrantApplicationProjectsPage = lazy(() => import('../features/grant-application/pages/GrantApplicationProjectsPage'));
const KnowledgeLibraryPage = lazy(() => import('../features/knowledge-base/pages/KnowledgeLibraryPage'));
const CredentialLibraryPage = lazy(() => import('../features/credential-library/pages/CredentialLibraryPage'));
const OfficialDocumentDraftingPage = lazy(() => import('../features/official-document/pages/OfficialDocumentDraftingPage'));
const PatentDisclosurePage = lazy(() => import('../features/patent-generation/pages/PatentDisclosurePage'));
const PatentIterationPage = lazy(() => import('../features/patent-generation/pages/PatentIterationPage'));
const PatentMiningPage = lazy(() => import('../features/patent-generation/pages/PatentMiningPage'));
const PatentPriorArtPage = lazy(() => import('../features/patent-generation/pages/PatentPriorArtPage'));
const PatentProjectsPage = lazy(() => import('../features/patent-generation/pages/PatentProjectsPage'));
const PresalesProjectsPage = lazy(() => import('../features/presales-workbench/pages/PresalesProjectsPage'));
const PresalesWorkbenchPage = lazy(() => import('../features/presales-workbench/pages/PresalesWorkbenchPage'));
const ProjectHistoryPage = lazy(() => import('../features/project-management/pages/ProjectHistoryPage'));
const ProjectManagementPage = lazy(() => import('../features/project-management/pages/ProjectManagementPage'));
const ProjectTypesPage = lazy(() => import('../features/project-management/pages/ProjectTypesPage'));
const BlindCheckPage = lazy(() => import('../features/blind-check/pages/BlindCheckPage'));
const RejectionCheckPage = lazy(() => import('../features/rejection-check/pages/RejectionCheckPage'));
const SettingsPage = lazy(() => import('../features/settings/pages/SettingsPage'));
const SoftwareCopyrightPage = lazy(() => import('../features/software-copyright/pages/SoftwareCopyrightPage'));
const TechnicalPlanHome = lazy(() => import('../features/technical-plan/pages/TechnicalPlanHome'));
const ThesisTutorPage = lazy(() => import('../features/thesis-tutor/pages/ThesisTutorPage'));

interface AppRouterProps {
  activeSection: SectionId;
  developerMode: boolean;
  featureModuleSettings?: FeatureModuleSettings | null;
  pluginNavigationTarget?: PluginNavigationTarget | null;
  onSectionChange: (section: SectionId) => void;
  onRevealModule: (moduleId: FeatureModuleId | 'factory', opener?: HTMLButtonElement) => void;
  onDeveloperModeChange: (developerMode: boolean) => void;
  onFeatureModuleSettingsChange: (settings: FeatureModuleSettings) => void;
  updateDialogRequest?: { id: number; release: LatestReleaseInfo } | null;
  onUpdateDialogRequestConsumed?: () => void;
}

// 首页是静态导入。其余入口仅在内容实际挂载后标记，不缓存页面、数据或订阅。
const loadedSections = new Set<SectionId>(['home']);

function AppRouteContent({ activeSection, developerMode, featureModuleSettings, pluginNavigationTarget, onSectionChange, onRevealModule, onDeveloperModeChange, onFeatureModuleSettingsChange, updateDialogRequest, onUpdateDialogRequestConsumed }: AppRouterProps) {
  useEffect(() => { loadedSections.add(activeSection); }, [activeSection]);
  switch (activeSection) {
    case 'factory-resources':
      return getStoredUiAppearance() === 'modern' ? <FactoryResourcesPage /> : null;
    case 'factory-chat':
      return getStoredUiAppearance() === 'modern' ? <FactoryConversationPage onNavigate={onSectionChange} /> : null;
    case 'factory-workspace':
      return getStoredUiAppearance() === 'modern' ? <FactoryProjectPage onNavigate={onSectionChange} /> : null;
    case 'factory-documents':
    case 'factory-document-templates':
    case 'factory-document-review':
    case 'factory-document-archive':
      return getStoredUiAppearance() === 'modern' ? <FactoryPage section={activeSection === 'factory-documents' ? 'factory-tasks' : activeSection === 'factory-document-review' ? 'factory-review' : activeSection === 'factory-document-archive' ? 'factory-archive' : 'factory-templates'} onNavigate={(section) => onSectionChange(section === 'factory-tasks' ? 'factory-documents' : section === 'factory-templates' ? 'factory-document-templates' : section === 'factory-review' ? 'factory-document-review' : section === 'factory-archive' ? 'factory-document-archive' : section)} /> : null;
    case 'factory-tasks':
    case 'factory-templates':
    case 'factory-review':
    case 'factory-archive':
      return getStoredUiAppearance() === 'modern' ? <FactoryRequirementPage view={activeSection === 'factory-templates' ? 'templates' : activeSection === 'factory-review' ? 'review' : activeSection === 'factory-archive' ? 'archive' : 'tasks'} onNavigate={onSectionChange} /> : null;
    case 'home':
      return getStoredUiAppearance() === 'modern'
        ? <ModernHomePage featureModuleSettings={featureModuleSettings} onRevealModule={onRevealModule} onSectionChange={onSectionChange} />
        : <HomePage featureModuleSettings={featureModuleSettings} onRevealModule={onRevealModule} />;
    case 'presales-projects':
      return <PresalesProjectsPage onNavigate={onSectionChange} />;
    case 'presales-workbench':
      return <PresalesWorkbenchPage onNavigate={onSectionChange} />;
    case 'existing-plan-expansion':
      return <TechnicalPlanHome key="existing-plan-expansion" workflowKind="existing-plan-expansion" navigationTarget={pluginNavigationTarget} onSectionChange={onSectionChange} />;
    case 'technical-plan':
      return <TechnicalPlanHome key="technical-plan" workflowKind="technical-plan" navigationTarget={pluginNavigationTarget} onSectionChange={onSectionChange} />;
    case 'feasibility-report':
      return <FeasibilityReportHome />;
    case 'bid-template-management':
      return <BidTemplateManagementPage />;
    case 'project-management':
      return <ProjectManagementPage />;
    case 'project-types':
      return <ProjectTypesPage />;
    case 'project-history':
      return <ProjectHistoryPage onNavigate={onSectionChange} />;
    case 'official-document-drafting':
      return <OfficialDocumentDraftingPage initialPanel="drafting" onNavigate={onSectionChange} />;
    case 'official-document-check':
      return <OfficialDocumentDraftingPage initialPanel="check" onNavigate={onSectionChange} />;
    case 'official-document-polish':
      return <OfficialDocumentDraftingPage initialPanel="polish" onNavigate={onSectionChange} />;
    case 'official-document-templates':
      return <OfficialDocumentDraftingPage initialPanel="templates" onNavigate={onSectionChange} />;
    case 'grant-projects':
      return <GrantApplicationProjectsPage onNavigate={onSectionChange} />;
    case 'grant-diagnosis':
    case 'grant-topic-policy':
    case 'grant-proposal':
    case 'grant-review-defense':
      return <GrantApplicationPage initialPanel={activeSection.replace('grant-', '') as GrantApplicationInitialPanel} onNavigate={onSectionChange} />;
    case 'thesis-diagnosis':
    case 'thesis-topic':
    case 'thesis-literature':
    case 'thesis-methodology':
    case 'thesis-data':
    case 'thesis-charts':
    case 'thesis-drafting':
    case 'thesis-writing':
    case 'thesis-review':
    case 'thesis-format':
      return <ThesisTutorPage activePanel={activeSection.replace('thesis-', '') as ThesisTutorInitialPanel} onNavigate={onSectionChange} />;
    case 'code-generation':
      return <CodeGenerationPage onNavigate={onSectionChange} />;
    case 'software-copyright':
      return <SoftwareCopyrightPage />;
    case 'patent-mining':
      return <PatentMiningPage onNavigate={onSectionChange} />;
    case 'patent-projects':
      return <PatentProjectsPage onNavigate={onSectionChange} />;
    case 'patent-disclosure':
      return <PatentDisclosurePage onNavigate={onSectionChange} />;
    case 'patent-prior-art':
      return <PatentPriorArtPage onNavigate={onSectionChange} />;
    case 'patent-iteration':
      return <PatentIterationPage onNavigate={onSectionChange} />;
    case 'knowledge-base':
      return <KnowledgeLibraryPage />;
    case 'credential-library':
      return <CredentialLibraryPage developerMode={developerMode} />;
    case 'image-knowledge-base':
      return <KnowledgeLibraryPage initialType="image" />;
    case 'duplicate-check':
      return <DuplicateCheckPage />;
    case 'blind-check':
      return <BlindCheckPage />;
    case 'rejection-check':
      return <RejectionCheckPage />;
    case 'bid-opportunity':
      return <BidOpportunityPage onNavigate={onSectionChange} />;
    case 'developer-test':
      return <DeveloperTestPage />;
    case 'settings':
      return <SettingsPage onDeveloperModeChange={onDeveloperModeChange} onFeatureModuleSettingsChange={onFeatureModuleSettingsChange} updateDialogRequest={updateDialogRequest} onUpdateDialogRequestConsumed={onUpdateDialogRequestConsumed} />;
    default:
      return null;
  }
}

function AppRouter(props: AppRouterProps) {
  // 首次加载模块时先显示占位，避免 Suspense 提交回退界面后再等待一次切换。
  const ready = useDeferredValue(true, loadedSections.has(props.activeSection));
  const loading = <WorkspaceLoading title="正在加载功能模块" />;
  return (
    <Suspense fallback={loading}>
      {ready ? <AppRouteContent {...props} /> : loading}
    </Suspense>
  );
}

export default AppRouter;
