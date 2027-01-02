import FactorySectionHeading from './FactorySectionHeading';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Component1Icon, GearIcon, PersonIcon, ReaderIcon, Link2Icon } from '@radix-ui/react-icons';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import FactoryRoleLibrary from './FactoryRoleLibrary';
import FactoryRoleAssets from './FactoryRoleAssets';
import FactoryGitManager from './FactoryGitManager';
import FactoryExecutionSettings from './FactoryExecutionSettings';
import FactoryMcpReviews from './FactoryMcpReviews';
import './factory.css';
import './factoryResourceWorkspace.css';

const sections = [
  { id: 'roles', name: '角色库', icon: PersonIcon },
  { id: 'git', name: 'Git 仓库', icon: Link2Icon },
  { id: 'assets', name: '技能与 MCP', icon: Component1Icon },
  { id: 'models', name: '模型与开发执行器', icon: GearIcon },
  { id: 'records', name: '工具调用记录', icon: ReaderIcon },
] as const;

type Section = typeof sections[number]['id'];

export default function FactoryResourcesPage() {
  const [section, setSection] = useState<Section>('roles');
  const dirty = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const { confirm } = useAppDialog();
  const onDirty = useCallback((value: boolean) => { dirty.current = value; }, []);
  const mayLeave = useCallback(async () => !dirty.current || await confirm({
    title: '配置尚未保存',
    description: '切换页面会丢弃当前输入。已保存的配置仍可使用。',
    confirmLabel: '放弃输入',
  }), [confirm]);
  useEffect(() => registerNavigationBlocker(mayLeave), [mayLeave]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [section]);

  async function select(next: Section) {
    if (next === section || !await mayLeave()) return;
    dirty.current = false;
    setSection(next);
  }

  return <section className="factory-page factory-resources-page" aria-label="资源与配置">
    <FactorySectionHeading section="resources" />
    <nav className="factory-resource-nav" aria-label="资源分类">
      {sections.map(({id, name, icon: Icon}) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => void select(id)}>
        <Icon aria-hidden="true"/><span>{name}</span>
      </button>)}
    </nav>
    <div className="factory-resource-scroll" data-section={section} ref={scroll}>
      {section === 'roles' && <FactoryRoleLibrary onDirty={onDirty}/>}
      {section === 'git' && <FactoryGitManager onDirty={onDirty}/>}
      {section === 'assets' && <FactoryRoleAssets inline onDirty={onDirty}/>}
      {section === 'models' && <FactoryExecutionSettings inline onClose={() => void select('roles')} onDirty={onDirty}/>}
      {section === 'records' && <FactoryMcpReviews inline pendingOnly={false}/>}
    </div>
  </section>;
}
