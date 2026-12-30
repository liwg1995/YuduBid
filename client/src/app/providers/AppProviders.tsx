import { startTransition, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { watchSystemTheme } from '../../shared/uiTheme';
import { AppDialogProvider, DocumentParseNoticeProvider, ToastProvider } from '../../shared/ui';
import { AppIconProvider } from '../../shared/ui/AppIcon';
import useResolvedUiPalette from '../../shared/ui/useResolvedUiPalette';

interface AppProvidersProps {
  children: ReactNode;
}

// 只在启象空闲时加载列表模块。样式独立于路由，切页时不必反复生成，不挂载业务页面。
function ProjectListStyles() {
  const palette = useResolvedUiPalette();
  const modern = palette === 'modern' || palette === 'modern-light';
  const [styles, setStyles] = useState<ReactElement | null>(null);
  useEffect(() => {
    if (!modern || styles || !window.requestIdleCallback) return;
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
  }, [modern, styles]);
  return modern ? styles : null;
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
