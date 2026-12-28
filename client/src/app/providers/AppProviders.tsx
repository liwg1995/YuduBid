import type { ReactNode } from 'react';
import { AppDialogProvider, DocumentParseNoticeProvider, ToastProvider } from '../../shared/ui';
import { AppIconProvider } from '../../shared/ui/AppIcon';

interface AppProvidersProps {
  children: ReactNode;
}

function AppProviders({ children }: AppProvidersProps) {
  return (
    <AppIconProvider>
      <ToastProvider>
        <AppDialogProvider>
          <DocumentParseNoticeProvider>{children}</DocumentParseNoticeProvider>
        </AppDialogProvider>
      </ToastProvider>
    </AppIconProvider>
  );
}

export default AppProviders;
