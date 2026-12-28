import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import mainIcon from '../../../assets/icon_256.png';
import type { AppIconName } from '../types/ipc';
import useResolvedUiPalette from './useResolvedUiPalette';

const icons = import.meta.glob<string>('../../../assets/icons/*/*.png', { eager: true, import: 'default' });
const CurrentIcon = createContext<AppIconName>('main');

function iconUrl(name: AppIconName) {
  const platform = window.yibiao?.platform === 'darwin' ? 'mac' : 'win';
  return icons[`../../../assets/icons/${platform}/${name}.png`] ?? mainIcon;
}

function iconForPalette(palette: string): AppIconName {
  switch (palette) {
    case 'modern': return 'qixiang';
    case 'classic': return 'shouju-classic';
    case 'aurora': return 'shouju-aurora';
    case 'dark': return 'shouju-dark';
    default: return 'shouju';
  }
}

export function AppIconProvider({ children }: { children: ReactNode }) {
  // 启象也使用暗色调，须先区分界面模式，再使用守矩实际生效的主题。
  const name = iconForPalette(useResolvedUiPalette());
  const applied = useRef<AppIconName | null>(null);
  useEffect(() => {
    if (applied.current === name) return;
    applied.current = name;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = iconUrl(name);
    const bridge = window.yibiao;
    if (bridge?.platform === 'darwin' || bridge?.platform === 'win32') {
      void bridge.setAppIcon(name).catch(error => console.warn('同步应用图标失败', error));
    }
  }, [name]);
  return <CurrentIcon.Provider value={name}>{children}</CurrentIcon.Provider>;
}

export default function AppIcon({ variant, className }: { variant?: AppIconName; className?: string }) {
  const current = useContext(CurrentIcon);
  return <img className={className} src={iconUrl(variant ?? current)} alt="" draggable={false} />;
}
