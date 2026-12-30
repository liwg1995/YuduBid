import type { FactoryConversationReference } from '../../shared/types/factoryConversations';
import { factoryWorkflowStatus } from './factoryWorkflowStatus';

export function factoryDisplayName(value?: string) { return factorySkillDisplayName(value).replace(/SOP/g, '标准流程'); }

export function factoryReferenceDescription({kind, description}: FactoryConversationReference) {
  if (kind === 'requirement' && description && typeof factoryWorkflowStatus[description] === 'string') {
    return factoryWorkflowStatus[description];
  }
  return factoryDisplayName(description);
}

export function factorySkillDisplayName(value?: string) {
  return value === 'backend-development' ? 'Backend Development' : value || '';
}
