import { useEffect, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import type { createApi, TerminalSession } from '../api';

export function terminalText(session: TerminalSession): string {
  const output = session.events.filter(event => event.stream !== 'state').map(event => event.text).join('');
  const terminationUncertain = session.events.some(event => event.stream === 'state' && event.text === 'TERMINATION_UNCERTAIN');
  return output + (session.state === 'exited' ? `\nExited: ${session.exitCode ?? session.signal ?? 'unknown'}`
    : session.state === 'interrupted' ? terminationUncertain ? '\nStopped. Process-tree termination could not be confirmed.'
      : '\nInterrupted. The command was not replayed.'
    : session.state === 'failed' ? '\nThe command could not be started.' : '');
}

/** Read-only terminal output. Object IDs are submitted through the separately validated form. */
export function TerminalOutput({ client, projectId, session }: {
  client: ReturnType<typeof createApi>; projectId: string; session: TerminalSession;
}) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const latestText = useRef(terminalText(session));
  const [plain, setPlain] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [resizeError, setResizeError] = useState(false);
  const text = terminalText(session);
  latestText.current = text;

  useEffect(() => {
    if (plain || !host.current) return;
    let disposed = false;
    let observer: ResizeObserver | undefined;
    let current: Terminal | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSize = '';
    const element = host.current;
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css')]).then(([{ Terminal: Xterm }, { FitAddon }]) => {
      if (disposed) return;
      current = new Xterm({ disableStdin: true, convertEol: session.transport !== 'conpty',
        screenReaderMode: true, cursorBlink: false, scrollback: 2000, fontSize: 13,
        theme: { background: '#141922', foreground: '#e1e7ef' } });
      const fit = new FitAddon(); current.loadAddon(fit); current.open(element);
      terminal.current = current;
      current.write(latestText.current);
      const resize = () => {
        if (disposed || !element.clientWidth || !element.clientHeight) return;
        try {
          fit.fit();
          const cols = Math.min(500, Math.max(2, current!.cols)), rows = Math.min(200, Math.max(2, current!.rows));
          const size = `${cols}x${rows}`;
          if (session.transport !== 'conpty' || session.state !== 'running' || size === lastSize) return;
          lastSize = size;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            void client.resizeTerminalSession(projectId, session.id, cols, rows).then(() => {
              if (!disposed) setResizeError(false);
            }).catch(() => { if (!disposed) setResizeError(true); });
          }, 150);
        } catch { /* The next resize will retry once the element is visible. */ }
      };
      observer = new ResizeObserver(resize); observer.observe(element); resize();
    }).catch(() => { if (!disposed) { setUnavailable(true); setPlain(true); } });
    return () => {
      disposed = true; observer?.disconnect(); if (timer) clearTimeout(timer);
      terminal.current = null; current?.dispose();
    };
  }, [client, projectId, session.id, session.state, session.transport, plain]);

  useEffect(() => {
    const current = terminal.current;
    if (!current) return;
    // Replace the bounded snapshot so reconnects and truncated event histories cannot duplicate output.
    current.reset(); current.write(text);
  }, [text]);

  return <section aria-label="Git inspection output">
    <button type="button" onClick={() => { setUnavailable(false); setPlain(value => !value); }}>
      {plain ? 'Use terminal display' : 'Use plain text output'}
    </button>
    {unavailable && <p role="status">Terminal display could not be loaded. Showing plain text.</p>}
    {resizeError && <p role="status">Terminal size could not be updated. Output remains available.</p>}
    {plain ? <pre className="patch-preview" aria-label="Plain text terminal output">{text}</pre>
      : <div ref={host} style={{ height: 'min(24rem, 55vh)', minHeight: '10rem', width: '100%', overflow: 'hidden', background: '#141922' }}
        aria-label="Read-only terminal output" />}
    <details><summary>Accessible output transcript</summary><pre className="patch-preview">{text}</pre></details>
  </section>;
}
