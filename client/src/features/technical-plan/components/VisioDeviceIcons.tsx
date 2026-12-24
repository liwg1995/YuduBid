import { useEffect, useState } from 'react';
import type { DeviceIcons } from '../../../shared/utils/visioCatalog.mjs';

// 章节预览与图型缩略图共用一次读取。旧图继续使用保存时锁定的素材版本。
export function useDeviceIcons(enabled: boolean, id = 'auto') {
  const [loaded, setLoaded] = useState<{ id: string; icons: DeviceIcons }>();
  useEffect(() => {
    if (!enabled || id === 'generic') return;
    let active = true;
    window.yibiao!.technicalPlan.visioIcons({ action: 'read', id })
      .then(result => {
        if (active) setLoaded(result ? { id, icons: result.icons } : undefined);
      })
      .catch(() => {
        if (active) setLoaded(undefined);
      });
    return () => { active = false; };
  }, [enabled, id]);
  return enabled && loaded?.id === id ? loaded.icons : undefined;
}
