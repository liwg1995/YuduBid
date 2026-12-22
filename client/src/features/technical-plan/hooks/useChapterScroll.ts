import { useCallback, useRef } from 'react';

// 只在本次阅读期间记住各节位置。任务推送更新正文时不重置滚动条。
export default function useChapterScroll(key: string, locate?: (reader: HTMLDivElement) => () => void) {
  const positions = useRef(new Map<string, number>());
  return useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !key) return;
      const target = positions.current.get(key) ?? 0;
      let restoring = true;
      let observer: ResizeObserver | undefined;
      const stop = () => {
        restoring = false;
        observer?.disconnect();
      };
      const restore = () => {
        if (!restoring) return;
        element.scrollTop = target;
        if (element.scrollTop >= target - 1) stop();
      };
      const remember = () => {
        if (!restoring && element.firstElementChild) positions.current.set(key, element.scrollTop);
      };
      if (locate) stop();
      else restore();
      const release = locate?.(element);
      if (restoring && element.firstElementChild) {
        observer = new ResizeObserver(restore);
        observer.observe(element.firstElementChild);
      }
      element.addEventListener('scroll', remember);
      const inputs = ['wheel', 'pointerdown', 'touchstart', 'keydown'];
      inputs.forEach((event) => element.addEventListener(event, stop));
      return () => {
        release?.();
        stop();
        element.removeEventListener('scroll', remember);
        inputs.forEach((event) => element.removeEventListener(event, stop));
      };
    },
    [key, locate],
  );
}
