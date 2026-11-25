export type FactorySectionId = 'factory-tasks' | 'factory-templates' | 'factory-review' | 'factory-archive';

export type SectionId =
  | FactorySectionId
  | 'factory-resources'
  | 'factory-chat'
  | 'factory-workspace'
  | 'factory-documents'
  | 'factory-document-templates'
  | 'factory-document-review'
  | 'factory-document-archive'
  | 'home'
  | 'presales-projects'
  | 'presales-workbench'
  | 'technical-plan'
  | 'existing-plan-expansion'
  | 'feasibility-report'
  | 'bid-template-management'
  | 'project-management'
  | 'project-types'
  | 'project-history'
  | 'official-document-drafting'
  | 'official-document-check'
  | 'official-document-polish'
  | 'official-document-templates'
  | 'grant-projects'
  | 'grant-diagnosis'
  | 'grant-topic-policy'
  | 'grant-proposal'
  | 'grant-review-defense'
  | 'thesis-diagnosis'
  | 'thesis-topic'
  | 'thesis-literature'
  | 'thesis-methodology'
  | 'thesis-data'
  | 'thesis-charts'
  | 'thesis-drafting'
  | 'thesis-writing'
  | 'thesis-review'
  | 'thesis-format'
  | 'code-generation'
  | 'software-copyright'
  | 'patent-projects'
  | 'patent-mining'
  | 'patent-disclosure'
  | 'patent-prior-art'
  | 'patent-iteration'
  | 'knowledge-base'
  | 'credential-library'
  | 'image-knowledge-base'
  | 'duplicate-check'
  | 'rejection-check'
  | 'blind-check'
  | 'bid-opportunity'
  | 'developer-test'
  | 'settings';

export interface AppMenuItem {
  id: SectionId;
  label: string;
  description: string;
}

export interface AppMenuGroup {
  id: string;
  label: string;
  items: AppMenuItem[];
}
