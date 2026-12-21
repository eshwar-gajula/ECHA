import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { copyTextToClipboard, type TextCopyResult } from '../clipboard.js';
import { Button } from './button.js';

/** Copy the original message text, with a selectable fallback when clipboard access fails. */
export function MessageCopy({ text }: { text: string }) {
  const [result, setResult] = useState<TextCopyResult | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const attemptRef = useRef(0);

  useEffect(() => {
    setResult(null);
    return () => { attemptRef.current++; };
  }, [text]);

  useEffect(() => {
    if (result === 'failed') {
      fallbackRef.current?.focus();
      fallbackRef.current?.select();
    }
  }, [result]);

  async function copy() {
    const attempt = ++attemptRef.current;
    setResult(null);
    const result = await copyTextToClipboard(text, typeof navigator === 'undefined' ? undefined : navigator.clipboard);
    if (attempt === attemptRef.current) setResult(result);
  }

  function closeFallback() {
    setResult(null);
    buttonRef.current?.focus();
  }

  return <div className={`message-copy${result === 'failed' ? ' message-copy-expanded' : ''}`}>
    <Button ref={buttonRef} variant="ghost" size="sm" type="button" aria-label="Copy message" onClick={() => void copy()} disabled={!text}>
      <Copy aria-hidden="true" /><span>Copy</span>
    </Button>
    {result === 'copied' && <span className="message-feedback-status" role="status">Message copied.</span>}
    {result === 'failed' && <div className="message-copy-fallback">
      <p role="status">Clipboard access is unavailable. Copy the selected message manually.</p>
      <textarea ref={fallbackRef} aria-label="Message text to copy" readOnly value={text} rows={4} />
      <Button variant="outline" size="sm" type="button" onClick={closeFallback}>Close copy field</Button>
    </div>}
  </div>;
}
