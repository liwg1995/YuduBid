import { startTransition, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { watchSystemTheme } from '../../shared/uiTheme';
import { AppDialogProvider, DocumentParseNoticeProvider, ToastProvider } from '../../shared/ui';
import { AppIconProvider } from '../../shared/ui/AppIcon';

interface AppProvidersProps {
  children: ReactNode;
}

// 两套外观共用项目表格。空闲时准备样式，切页时不必反复生成，不挂载业务页面。
function ProjectListStyles() {
  const [styles, setStyles] = useState<ReactElement | null>(null);
  useEffect(() => {
    if (styles || !window.requestIdleCallback) return;
    let canceled = false;
    const handle = window.requestIdleCallback(() => {
      void import('../../shared/ui/ProjectList').then(({ ProjectListTheme }) => {
        if (!canceled) startTransition(() => setStyles(<ProjectListTheme />));
      }).catch(error => console.warn('预加载项目列表失败', error));
    });
    return () => {
      canceled = true;
      window.cancelIdleCallback(handle);
    };
  }, [styles]);
  return styles;
}

function AppProviders({ children }: AppProvidersProps) {
  useEffect(watchSystemTheme, []);
  return (
    <AppIconProvider>
      <ProjectListStyles />
      <ToastProvider>
        <AppDialogProvider>
          <DocumentParseNoticeProvider>{children}</DocumentParseNoticeProvider>
        </AppDialogProvider>
      </ToastProvider>
    </AppIconProvider>
  );
}

export default AppProviders;
