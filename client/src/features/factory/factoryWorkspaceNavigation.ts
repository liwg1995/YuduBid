import type { SectionId } from '../../shared/types/navigation';

type WorkspaceOrigin = 'factory-chat' | 'factory-tasks';
type Navigate = (section: SectionId) => void;

export function openFactoryWorkspace(origin: WorkspaceOrigin, sourceId: string, projectId: string, navigate: Navigate, name?: string) {
  localStorage.setItem('factory-active-project', projectId);
  localStorage.setItem('factory-workspace-origin', origin);
  localStorage.setItem('factory-workspace-source-id', sourceId);
  if (name) localStorage.setItem('factory-workspace-source-name', name.slice(0,120)); else localStorage.removeItem('factory-workspace-source-name');
  navigate('factory-workspace');
}

export function returnFromFactoryWorkspace(navigate: Navigate) {
  const origin = localStorage.getItem('factory-workspace-origin') === 'factory-chat' ? 'factory-chat' : 'factory-tasks';
  const sourceId = localStorage.getItem('factory-workspace-source-id');
  if (sourceId) {
    localStorage.setItem(origin === 'factory-chat' ? 'factory-active-conversation' : 'factory-active-requirement', sourceId);
  }
  console.debug('[factory-workspace-return]', { origin, sourceId });
  navigate(origin);
}
