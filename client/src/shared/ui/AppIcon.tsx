import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import mainIcon from '../../../assets/icon_256.png';
import qixiangLight from '../../assets/qixiang-light.png';
import type { AppIconName } from '../types/ipc';
import useResolvedUiPalette from './useResolvedUiPalette';

const icons = import.meta.glob<string>('../../../assets/icons/*/*.png', { eager: true, import: 'default' });
const CurrentIcon = createContext(mainIcon);

function iconUrl(name: AppIconName) {
  const platform = window.yibiao?.platform === 'darwin' ? 'mac' : 'win';
  return icons[`../../../assets/icons/${platform}/${name}.png`] ?? mainIcon;
}

function iconForPalette(palette: string): AppIconName {
  switch (palette) {
    case 'modern-light':
    case 'modern': return 'qixiang';
    case 'classic': return 'shouju-classic';
    case 'aurora': return 'shouju-aurora';
    case 'dark': return 'shouju-dark';
    default: return 'shouju';
  }
}

export function AppIconProvider({ children }: { children: ReactNode }) {
  const palette = useResolvedUiPalette();
  const name = iconForPalette(palette);
  // 启象夜间沿用平台原版深紫图标，日间仅替换界面内的图标。
  const src = palette === 'modern-light' ? qixiangLight : iconUrl(name);
  const applied = useRef<AppIconName | null>(null);
  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = src;
    if (applied.current === name) return;
    applied.current = name;
    const bridge = window.yibiao;
    if (bridge?.platform === 'darwin' || bridge?.platform === 'win32') {
      void bridge.setAppIcon(name).catch(error => console.warn('同步应用图标失败', error));
    }
  }, [name, src]);
  return <CurrentIcon.Provider value={src}>{children}</CurrentIcon.Provider>;
}

export default function AppIcon({ variant, className }: { variant?: AppIconName; className?: string }) {
  const current = useContext(CurrentIcon);
  return <img className={className} src={variant ? iconUrl(variant) : current} alt="" draggable={false} />;
}
