import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export type ComposerSendMode = 'enter' | 'modified-enter';
export const COMPOSER_SEND_MODE_KEY = 'echa.composer.sendMode.v1';

export function readComposerSendMode(storage: Pick<Storage, 'getItem'> | undefined): ComposerSendMode {
  try { return storage?.getItem(COMPOSER_SEND_MODE_KEY) === 'modified-enter' ? 'modified-enter' : 'enter'; }
  catch { return 'enter'; }
}

export function saveComposerSendMode(storage: Pick<Storage, 'setItem'> | undefined, mode: ComposerSendMode): void {
  try { storage?.setItem(COMPOSER_SEND_MODE_KEY, mode); } catch { /* The preference still works in this tab. */ }
}

export function shouldSubmitComposer(event: Pick<KeyboardEvent<HTMLTextAreaElement>, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'nativeEvent'>, mode: ComposerSendMode): boolean {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.shiftKey || event.altKey) return false;
  return mode === 'enter' ? !event.ctrlKey && !event.metaKey : event.ctrlKey || event.metaKey;
}

export function ComposerSendPreferences({ mode, onChange }: { mode: ComposerSendMode; onChange: (mode: ComposerSendMode) => void }) {
  return <details className="composer-send-preferences"><summary>Composer settings</summary>
    <label htmlFor="composer-send-mode">Send shortcut</label>{' '}
    <select id="composer-send-mode" value={mode} onChange={event => onChange(event.target.value as ComposerSendMode)}>
      <option value="enter">Enter to send</option>
      <option value="modified-enter">Ctrl or Command + Enter to send</option>
    </select>
  </details>;
}

export function composerShortcutHint(mode: ComposerSendMode): string {
  return mode === 'enter' ? 'Enter to send · Shift+Enter for a new line' : 'Ctrl or Command + Enter to send · Enter for a new line';
}

export function MessageDraftInput({ value, onChange, disabled, placeholder, mode }: {
  value: string; onChange: (value: string) => void; disabled: boolean; placeholder: string; mode: ComposerSendMode;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  function resize() {
    const element = input.current;
    if (!element) return;
    element.style.height = 'auto';
    const height = Math.min(180, element.scrollHeight);
    element.style.height = `${height}px`;
    element.style.overflowY = element.scrollHeight > 180 ? 'auto' : 'hidden';
  }
  useLayoutEffect(resize, [value]);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    let width = element.getBoundingClientRect().width;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const next = element.getBoundingClientRect().width;
      if (next !== width) { width = next; resize(); }
    });
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  return <textarea ref={input} id="message-draft" rows={2} maxLength={100000} value={value} disabled={disabled}
    placeholder={placeholder} style={{ boxSizing: 'border-box', resize: 'none' }}
    onChange={event => onChange(event.target.value)} onKeyDown={event => {
      if (shouldSubmitComposer(event, mode)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
    }} />;
}
