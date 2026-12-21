import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import type { Message } from '../api';
import { focusConversationMessage } from './conversation-message-navigation';
import { conversationNavigationTarget, parseConversationNavigationPosition } from './conversation-navigation-position';

export type ConversationListHandle = { revealMessage: (id: string) => boolean };

/** Keep a focused or edited row mounted even when it leaves the viewport. */
export function conversationRange(range: Range, pinned: readonly number[]): number[] {
  return [...new Set([...defaultRangeExtractor(range), ...pinned.filter(index => index >= 0 && index < range.count)])].sort((a, b) => a - b);
}

export function VirtualConversationList({ messages, renderMessage, editingMessageId, listRef, onMessageFocused }: {
  messages: readonly Message[]; renderMessage: (message: Message) => ReactNode; editingMessageId?: string | null;
  listRef?: Ref<ConversationListHandle>; onMessageFocused?: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  const [navigationId, setNavigationId] = useState<string | null>(null);
  const pendingKeyboard = useRef<'forward' | 'backward' | null>(null);
  const initialScope = useRef<string | null>(null);
  const initialFrame = useRef(0);
  const indexById = new Map(messages.map((message, index) => [message.id, index]));
  const getItemKey = useCallback((index: number) => messages[index]!.id, [messages]);
  const rangeExtractor = useCallback((range: Range) => conversationRange(range,
    [focusedId, editingMessageId, pendingFocus].flatMap(id => id && indexById.has(id) ? [indexById.get(id)!] : [])),
  [focusedId, editingMessageId, pendingFocus, messages]);
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({ count: messages.length,
    getScrollElement: () => scrollElement, estimateSize: () => 180, getItemKey, rangeExtractor,
    overscan: 4, scrollMargin, anchorTo: 'end', useFlushSync: false });

  useLayoutEffect(() => {
    const node = container.current;
    const scroller = node?.closest<HTMLElement>('.messages') ?? null;
    setScrollElement(scroller);
    if (!node || !scroller) return;
    const update = () => {
      const offset = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setScrollMargin(previous => Math.abs(previous - offset) < 0.5 ? previous : offset);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    if (node.previousElementSibling) observer?.observe(node.previousElementSibling);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, [scrollElement]);

  // The scroll container can acquire its measured height after the parent has mounted.
  // Position once the virtualizer has committed its size, then let normal follow controls take over.
  const scope = messages[0]?.conversationId ?? null;
  const position = navigationId && indexById.has(navigationId) ? indexById.get(navigationId)! : messages.length - 1;
  function revealIndex(index: number) {
    const message = messages[index];
    if (!message) return false;
    if (initialFrame.current) cancelAnimationFrame(initialFrame.current);
    initialFrame.current = 0; pendingKeyboard.current = null;
    setNavigationId(message.id); setPendingFocus(message.id);
    virtualizer.scrollToIndex(index, { align: 'center', behavior: 'auto' });
    return true;
  }
  function navigate(direction: 'first' | 'previous' | 'next' | 'last') {
    const target = conversationNavigationTarget(position, messages.length, direction);
    if (target !== null) revealIndex(target);
  }
  useLayoutEffect(() => {
    if (!scope) { initialScope.current = null; return; }
    if (!scrollElement || initialScope.current === scope) return;
    initialScope.current = scope;
    initialFrame.current = requestAnimationFrame(() => {
      initialFrame.current = 0;
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end', behavior: 'auto' });
    });
    return () => {
      if (initialFrame.current) {
        cancelAnimationFrame(initialFrame.current);
        initialFrame.current = 0;
        initialScope.current = null;
      }
    };
  }, [scope, scrollElement]);

  useImperativeHandle(listRef, () => ({ revealMessage(id) {
    const index = indexById.get(id);
    if (index === undefined) return false;
    return revealIndex(index);
  } }), [messages, virtualizer]);

  const rows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    if (!pendingFocus || !rows.some(row => row.key === pendingFocus)) return;
    const target = document.getElementById(`conversation-message-${pendingFocus}`);
    if (target && pendingKeyboard.current) {
      const controls = target.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
      (pendingKeyboard.current === 'backward' ? controls[controls.length - 1] ?? target : target).focus();
      pendingKeyboard.current = null;
      setPendingFocus(null);
    } else if (focusConversationMessage(pendingFocus)) {
      setPendingFocus(null);
      onMessageFocused?.(pendingFocus);
    }
  }, [pendingFocus, rows, onMessageFocused]);

  return <>
    {messages.length > 1 && <details className="conversation-history-navigation">
      <summary>Navigate loaded messages</summary>
      <div>
        <p>Selected message {position + 1} of {messages.length} loaded. Use Alt + Page Up or Page Down while a message is focused to move between messages.</p>
        <nav aria-label="Loaded message navigation">
          {(['first', 'previous', 'next', 'last'] as const).map(direction => <button key={direction} type="button"
            disabled={conversationNavigationTarget(position, messages.length, direction) === null} onClick={() => navigate(direction)}>
            {{ first: 'First loaded', previous: 'Previous', next: 'Next', last: 'Last loaded' }[direction]}
          </button>)}
        </nav>
        <form key={`${scope}:${position}`} onSubmit={event => {
          event.preventDefault();
          const input = event.currentTarget.elements.namedItem('position') as HTMLInputElement;
          const target = parseConversationNavigationPosition(input.value, messages.length);
          if (target !== null) revealIndex(target); else input.reportValidity();
        }}>
          <label>Message number <input name="position" type="number" min={1} max={messages.length} step={1} required defaultValue={position + 1} /></label>
          <button type="submit">Go to message</button>
        </form>
      </div>
    </details>}
    <div ref={container} className="virtual-conversation-list" role="list" aria-label="Conversation history" aria-live="off"
    style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
    {rows.map(row => {
      const message = messages[row.index];
      if (!message) return null;
      return <div key={row.key} data-index={row.index} ref={virtualizer.measureElement} role="listitem"
        aria-posinset={row.index + 1} aria-setsize={messages.length}
        style={{ position: 'absolute', top: 0, left: 0, width: '100%', display: 'flow-root', transform: `translateY(${row.start - scrollMargin}px)` }}
        onFocusCapture={() => { setFocusedId(message.id); setNavigationId(message.id); }}
        onKeyDown={event => {
          if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target === event.currentTarget.querySelector('article') &&
              (event.key === 'PageUp' || event.key === 'PageDown')) {
            const target = conversationNavigationTarget(row.index, messages.length, event.key === 'PageUp' ? 'previous' : 'next');
            if (target !== null) { event.preventDefault(); revealIndex(target); }
            return;
          }
          if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]')];
          const edge = event.shiftKey ? controls[0] : controls.at(-1);
          const article = event.currentTarget.querySelector('article');
          if (event.target !== edge && !(event.target === article && (event.shiftKey || !controls.length))) return;
          const adjacent = row.index + (event.shiftKey ? -1 : 1);
          const next = messages[adjacent];
          if (!next || rows.some(item => item.index === adjacent)) return;
          event.preventDefault();
          pendingKeyboard.current = event.shiftKey ? 'backward' : 'forward';
          setPendingFocus(next.id);
          virtualizer.scrollToIndex(adjacent, { align: 'auto', behavior: 'auto' });
        }}
        onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedId(null); }}>
        {renderMessage(message)}
      </div>;
    })}
    </div>
  </>;
}
