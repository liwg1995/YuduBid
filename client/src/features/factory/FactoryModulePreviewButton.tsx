import { useState } from 'react';
import { OpenInNewWindowIcon } from '@radix-ui/react-icons';
import type { FactoryDevelopmentPlan } from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import FactoryApplicationPreview from './FactoryApplicationPreview';

type Module = FactoryDevelopmentPlan['modules'][number];
export function hasModulePage(module: Module) {
  return Boolean(module.hasPagePreview || module.previewRoute || module.previewEntry);
}
export default function FactoryModulePreviewButton({ projectId, module, locked }: { projectId?: string; module: Module; locked?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!hasModulePage(module) || !['completed', 'review'].includes(module.status)) return null;
  return <>
    <button type="button" className="factory-module-preview-link" aria-label={'预览' + module.name}
      title="准备并查看本模块页面" disabled={!projectId} onClick={() => setOpen(true)}>
      预览页面 <OpenInNewWindowIcon aria-hidden="true" />
    </button>
    <AppDialog open={open} onOpenChange={setOpen} title={module.name + ' · 应用预览'}
      description="准备完成后可查看页面。关闭此窗口不会停止后台准备或已启动的预览。"
      cardClassName="factory-page factory-req-dialog factory-module-preview-dialog"
      actions={<button type="button" onClick={() => setOpen(false)}>返回成果</button>}>
      {open && projectId && <FactoryApplicationPreview projectId={projectId} route={module.previewRoute}
        entries={module.previewEntry ? [module.previewEntry] : []} locked={locked} />}
    </AppDialog>
  </>;
}
