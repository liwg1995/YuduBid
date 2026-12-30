import { startTransition, useEffect, useRef, useState } from 'react';

// 首次接近可见区域后保留内容和滚动位置，避免往返滚动反复排版。
export default function useNearViewport<T extends HTMLElement>(defer: boolean) {
  const ref = useRef<T>(null);
  const [ready, setReady] = useState(() => !defer || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (ready || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) startTransition(() => setReady(true));
    }, { rootMargin: '160px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ready]);
  return { ref, ready };
}
