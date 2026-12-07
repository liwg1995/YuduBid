import { useState } from 'react';
import { OpenInNewWindowIcon } from '@radix-ui/react-icons';
import { useToast } from '../../shared/ui/ToastProvider';
import type { FactoryDevelopmentPlan } from '../../shared/types/factoryRequirements';

type Module = FactoryDevelopmentPlan['modules'][number];

export function hasModulePage(module: Module) {
  return Boolean(module.hasPagePreview || module.previewRoute || module.previewEntry);
}

export default function FactoryModulePreviewButton({ taskId, module }: { taskId: string; module: Module }) {
  const [opening, setOpening] = useState(false);
  const { showToast } = useToast();
  if (!hasModulePage(module) || !['completed', 'review'].includes(module.status)) return null;

  async function open() {
    setOpening(true);
    try {
      const result = await window.yibiao!.factory.requirementModulePreviewOpen({ id: taskId, moduleId: module.id });
      if (result.mode === 'static') showToast('已打开静态快照。登录和数据操作需要连接本地应用。', 'info');
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setOpening(false);
    }
  }

  return <button type="button" className="factory-module-preview-link" aria-label={'预览' + module.name}
    title="在本地浏览器打开页面预览" disabled={opening} onClick={() => void open()}>
    {opening ? '正在打开…' : '预览页面'}
    <OpenInNewWindowIcon aria-hidden="true"/>
  </button>;
}
