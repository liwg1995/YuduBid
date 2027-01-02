import { useEffect, useRef } from 'react';
import type { SectionId } from '../shared/types/navigation';
import { thesisSection, thesisTaskGroups } from '../shared/thesisNavigation';

export const thesisLinks = thesisTaskGroups.map(({ label, description, panels }) => ({
  id: thesisSection(panels[0]), label, description, sections: panels.map(thesisSection),
}));

/** 两套界面共用分组。仅记住本次会话中每组最后打开的标签，不改变搜索及直接链接的目标。 */
export function useThesisNavigation(activeSection: SectionId) {
  const current = thesisLinks.find(link => link.sections.includes(activeSection));
  const visited = useRef(new Map<SectionId, SectionId>());
  const latest = useRef<SectionId>('thesis-diagnosis');
  useEffect(() => {
    if (!current) return;
    visited.current.set(current.id, activeSection);
    latest.current = activeSection;
  }, [activeSection, current]);

  return {
    current: current?.id ?? activeSection,
    destination: (id: SectionId) => visited.current.get(id) ?? id,
    resume: () => latest.current,
  };
}
