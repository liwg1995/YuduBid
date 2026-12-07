export function factoryDisplayName(value?: string) { return factorySkillDisplayName(value).replace(/SOP/g, '标准流程'); }

export function factorySkillDisplayName(value?: string) {
  return value === 'backend-development' ? 'Backend Development' : value || '';
}
