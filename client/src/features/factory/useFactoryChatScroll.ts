import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

// Follow changes from both conversation replies and independently polled workflow records.
export function useFactoryChatScroll({ messagesRef, followOutput, onReadingHistory, conversationId }: {
  messagesRef: RefObject<HTMLDivElement | null>;
  followOutput: { current: boolean };
  onReadingHistory: (value: boolean) => void;
  conversationId?: string;
}) {
  useLayoutEffect(() => {
    const box = messagesRef.current;
    if (!box) return;
    followOutput.current = true; box.dataset.followingLatest = 'true'; onReadingHistory(false);
    let pointerActive = false, userScrollUntil = 0, touchY = 0, inspectingDetails = false;
    let frame = 0, lastTop = box.scrollTop, lastHeight = box.scrollHeight, lastViewport = box.clientHeight;
    const pause = () => {
      if (!followOutput.current) return;
      followOutput.current = false; box.dataset.followingLatest = 'false'; onReadingHistory(true);
      if (import.meta.env.DEV) console.debug('[factory-chat-follow]', { conversationId, reason: 'reading-history' });
    };
    const schedule = () => {
      // Background/occluded Electron windows may suspend animation frames. Follow now as well.
      if (followOutput.current) box.scrollTop = box.scrollHeight;
      lastTop = box.scrollTop; lastHeight = box.scrollHeight; lastViewport = box.clientHeight;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (followOutput.current) {
          const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
          if (import.meta.env.DEV && gap > 80) console.debug('[factory-chat-follow]', { conversationId, reason: 'content-resize', gap });
          box.scrollTop = box.scrollHeight;
        }
        lastTop = box.scrollTop; lastHeight = box.scrollHeight; lastViewport = box.clientHeight;
      });
    };
    const scroll = () => {
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      const resized = box.scrollHeight !== lastHeight || box.clientHeight !== lastViewport;
      const userScrolling = !resized && (pointerActive || Date.now() < userScrollUntil);
      if (atBottom && (!inspectingDetails || (userScrolling && box.scrollTop > lastTop + 1))) {
        inspectingDetails = false; userScrollUntil = 0; followOutput.current = true; box.dataset.followingLatest = 'true'; onReadingHistory(false);
      }
      else if (userScrolling && box.scrollTop < lastTop - 1) pause();
      else if (resized) schedule();
      lastTop = box.scrollTop; lastHeight = box.scrollHeight; lastViewport = box.clientHeight;
    };
    const resume = () => { inspectingDetails = false; userScrollUntil = 0; pointerActive = false; followOutput.current = true; box.dataset.followingLatest = 'true'; onReadingHistory(false); schedule(); };
    const inspectDetails = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('details > summary')) return;
      // Read from the clicked heading instead of following the growing disclosure to the bottom.
      inspectingDetails = true;
      userScrollUntil = 0;
      pointerActive = false;
      pause();
    };
    const wheel = (event: WheelEvent) => { userScrollUntil = Date.now() + 1000; if (event.deltaY < 0) pause(); };
    const pointerDown = () => { pointerActive = true; };
    const pointerUp = () => { if (pointerActive) userScrollUntil = Date.now() + 250; pointerActive = false; };
    const keyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) { userScrollUntil = Date.now() + 1000; pause(); }
      else if (['ArrowDown', 'PageDown', 'End'].includes(event.key)) userScrollUntil = Date.now() + 1000;
    };
    const touchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY || 0; };
    const touchMove = (event: TouchEvent) => { const next = event.touches[0]?.clientY || 0; userScrollUntil = Date.now() + 1000; if (next > touchY) pause(); touchY = next; };
    const observed = new Set<Element>();
    const resize = new ResizeObserver(schedule);
    resize.observe(box);
    const observeChildren = () => {
      for (const child of observed) if (child.parentElement !== box) { resize.unobserve(child); observed.delete(child); }
      for (const child of box.children) if (!observed.has(child)) { observed.add(child); resize.observe(child); }
    };
    const changes = new MutationObserver(records => {
      if (records.some(record => record.target === box && record.type === 'childList')) observeChildren();
      schedule();
    });
    changes.observe(box, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open'] });
    box.addEventListener('factory-follow-latest', resume);
    box.addEventListener('click', inspectDetails);
    box.addEventListener('scroll', scroll, { passive: true });
    box.addEventListener('wheel', wheel, { passive: true });
    box.addEventListener('pointerdown', pointerDown, { passive: true });
    document.addEventListener('pointerup', pointerUp, { passive: true });
    box.addEventListener('keydown', keyDown);
    box.addEventListener('touchstart', touchStart, { passive: true });
    box.addEventListener('touchmove', touchMove, { passive: true });
    observeChildren(); schedule();
    return () => { box.removeEventListener('factory-follow-latest', resume); box.removeEventListener('click', inspectDetails); box.removeEventListener('pointerdown', pointerDown); document.removeEventListener('pointerup', pointerUp); box.removeEventListener('keydown', keyDown); box.removeEventListener('touchstart', touchStart); box.removeEventListener('touchmove', touchMove); cancelAnimationFrame(frame); changes.disconnect(); resize.disconnect(); box.removeEventListener('scroll', scroll); box.removeEventListener('wheel', wheel); };
  }, [conversationId, messagesRef, followOutput, onReadingHistory]);
}
