import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button } from './button';

export const FOLLOW_THRESHOLD_PX = 80;

export function isNearConversationEnd(scrollTop: number, scrollHeight: number, clientHeight: number) {
  return Math.max(0, scrollHeight - clientHeight - scrollTop) <= FOLLOW_THRESHOLD_PX;
}

export function anchoredScrollTop(scrollTop: number, previousOffset: number, currentOffset: number) {
  return Math.max(0, scrollTop + currentOffset - previousOffset);
}

/** Keeps the reader's position while history is prepended and follows new output only when already near the end. */
export function useConversationViewport(scope: string | null, firstMessageId: string | undefined, lastMessageId: string | undefined) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [showJump, setShowJump] = useState(false);
  const following = useRef(true);
  const anchor = useRef<{ element: Element; offset: number; firstId: string | undefined } | null>(null);
  const firstIdRef = useRef(firstMessageId);
  firstIdRef.current = firstMessageId;
  const viewportRef = useCallback((node: HTMLDivElement | null) => setElement(node), []);

  const updatePosition = useCallback(() => {
    if (!element) return;
    following.current = isNearConversationEnd(element.scrollTop, element.scrollHeight, element.clientHeight);
    setShowJump(!following.current && Boolean(firstIdRef.current));
    const saved = anchor.current;
    if (saved?.element.isConnected) saved.offset = saved.element.getBoundingClientRect().top - element.getBoundingClientRect().top;
  }, [element]);

  const beforePrepend = useCallback(() => {
    if (!element) return;
    const first = element.querySelector('article.message');
    if (first) {
      following.current = false;
      anchor.current = { element: first, offset: first.getBoundingClientRect().top - element.getBoundingClientRect().top, firstId: firstIdRef.current };
    }
  }, [element]);

  // Call when an older-page request fails or returns no new messages.
  const cancelPrepend = useCallback(() => { anchor.current = null; }, []);

  const pauseFollowing = useCallback(() => {
    anchor.current = null;
    following.current = false;
    setShowJump(Boolean(firstIdRef.current));
  }, []);

  const jumpToLatest = useCallback(() => {
    if (!element) return;
    anchor.current = null;
    following.current = true;
    element.scrollTop = element.scrollHeight;
    setShowJump(false);
  }, [element]);

  useLayoutEffect(() => {
    anchor.current = null;
    following.current = true;
    setShowJump(false);
    if (element) element.scrollTop = element.scrollHeight;
  }, [scope, element]);

  useLayoutEffect(() => {
    if (!element) return;
    const saved = anchor.current;
    if (saved && saved.firstId !== firstMessageId) {
      if (saved.element.isConnected) {
        const current = saved.element.getBoundingClientRect().top - element.getBoundingClientRect().top;
        element.scrollTop = anchoredScrollTop(element.scrollTop, saved.offset, current);
      }
      anchor.current = null;
      setShowJump(!following.current && Boolean(firstMessageId));
    } else if (following.current) element.scrollTop = element.scrollHeight;
  }, [element, firstMessageId, lastMessageId, scope]);

  useLayoutEffect(() => {
    if (!element) return;
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (following.current && !anchor.current) element.scrollTop = element.scrollHeight;
      });
    };
    element.addEventListener('scroll', updatePosition, { passive: true });
    // Streaming content is rendered by a separate component and can grow without rerendering this hook.
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(follow);
    observer?.observe(element, { childList: true, subtree: true, characterData: true });
    return () => {
      element.removeEventListener('scroll', updatePosition);
      observer?.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [element, updatePosition]);

  return { viewportRef, beforePrepend, cancelPrepend, pauseFollowing, jumpToLatest, showJump };
}

export function JumpToLatest({ visible, onJump }: { visible: boolean; onJump: () => void }) {
  if (!visible) return null;
  return <div className="conversation-jump-latest">
    <Button variant="outline" size="sm" onClick={onJump}><ArrowDown aria-hidden="true" />Jump to latest</Button>
  </div>;
}
