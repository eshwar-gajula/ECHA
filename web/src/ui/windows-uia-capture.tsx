import { useEffect, useRef, useState } from 'react';
import type { WindowsUiaCapture, WindowsUiaTarget } from '../api';

export type WindowsCaptureClient = {
  approveWindowCapture(projectId: string, targetId: string): Promise<{ approvalId: string; expiresInSeconds: number }>;
  revokeWindowCapture(projectId: string, approvalId: string): Promise<{ revoked: boolean }>;
  captureWindow(projectId: string, approvalId: string, signal?: AbortSignal): Promise<WindowsUiaCapture>;
};

/** Accept only bounded PNG data with an IHDR matching the declared dimensions. */
export function validWindowCapture(value: unknown): value is WindowsUiaCapture {
  if (!value || typeof value !== 'object') return false;
  const capture = value as Partial<WindowsUiaCapture>;
  if (capture.format !== 'png' || !Number.isSafeInteger(capture.width) || !Number.isSafeInteger(capture.height) ||
    !Number.isSafeInteger(capture.dpi) || capture.width! < 1 || capture.width! > 1024 || capture.height! < 1 || capture.height! > 768 ||
    capture.dpi! < 48 || capture.dpi! > 768 || typeof capture.data !== 'string' || capture.data.length < 44 ||
    capture.data.length > 4_266_668 || capture.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(capture.data)) return false;
  try {
    const bytes = atob(capture.data.slice(0, 44));
    const byte = (i: number) => bytes.charCodeAt(i);
    const uint32 = (i: number) => byte(i) * 0x1000000 + byte(i + 1) * 0x10000 + byte(i + 2) * 0x100 + byte(i + 3);
    const decodedLength = capture.data.length / 4 * 3 - (capture.data.endsWith('==') ? 2 : capture.data.endsWith('=') ? 1 : 0);
    return decodedLength <= 3_200_000 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => byte(i) === v) &&
      uint32(8) === 13 && bytes.slice(12, 16) === 'IHDR' && uint32(16) === capture.width && uint32(20) === capture.height;
  } catch { return false; }
}

type Approval = { id: string; expiresAt: number };

export function WindowsUiaCapturePanel({ client, projectId, target, disabled }: {
  client: WindowsCaptureClient; projectId: string; target: WindowsUiaTarget; disabled: boolean;
}) {
  const [approval, setApproval] = useState<Approval | null>(null);
  const [preview, setPreview] = useState<WindowsUiaCapture | null>(null);
  const [busy, setBusy] = useState<'approve' | 'capture' | 'revoke' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const approvalRef = useRef<Approval | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const generation = useRef(0);

  function saveApproval(value: Approval | null) { approvalRef.current = value; setApproval(value); }
  useEffect(() => {
    return () => {
      generation.current++;
      requestRef.current?.abort();
      const current = approvalRef.current;
      approvalRef.current = null;
      if (current) void client.revokeWindowCapture(projectId, current.id).catch(() => {});
    };
  }, [client, projectId]);
  useEffect(() => {
    if (!approval) return;
    const timer = window.setTimeout(() => {
      if (approvalRef.current?.id !== approval.id) return;
      saveApproval(null);
      setMessage('Capture approval expired. Request a new approval if needed.');
    }, Math.max(0, approval.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [approval]);

  async function requestApproval() {
    if (busy || disabled || approvalRef.current) return;
    const currentGeneration = generation.current;
    setBusy('approve'); setPreview(null); setError(''); setMessage('');
    try {
      const result = await client.approveWindowCapture(projectId, target.id);
      if (generation.current !== currentGeneration) {
        void client.revokeWindowCapture(projectId, result.approvalId).catch(() => {});
        return;
      }
      if (!result.approvalId || !Number.isFinite(result.expiresInSeconds) || result.expiresInSeconds <= 0) {
        if (result.approvalId) void client.revokeWindowCapture(projectId, result.approvalId).catch(() => {});
        throw new Error('Invalid approval');
      }
      saveApproval({ id: result.approvalId, expiresAt: Date.now() + result.expiresInSeconds * 1000 });
      setMessage('One-use capture approved. Start capture, then use Alt+Tab to bring the selected window to the foreground.');
    } catch { if (generation.current === currentGeneration) setError('ECHA could not approve this capture. Find the window again and retry.'); }
    finally { if (generation.current === currentGeneration) setBusy(null); }
  }

  async function revoke() {
    const current = approvalRef.current;
    if (!current || busy) return;
    const currentGeneration = generation.current;
    setBusy('revoke'); setError(''); setMessage('');
    try {
      const result = await client.revokeWindowCapture(projectId, current.id);
      if (generation.current !== currentGeneration) return;
      if (!result.revoked) throw new Error('Revocation unconfirmed');
      saveApproval(null); setMessage('Capture approval revoked.');
    } catch { if (generation.current === currentGeneration) setError('Revocation could not be confirmed. Retry or let the approval expire.'); }
    finally { if (generation.current === currentGeneration) setBusy(null); }
  }

  async function capture() {
    const current = approvalRef.current;
    if (!current || busy || disabled) return;
    if (current.expiresAt <= Date.now()) { saveApproval(null); setError('Capture approval expired. Request a new approval.'); return; }
    const currentGeneration = generation.current;
    const request = new AbortController();
    requestRef.current = request;
    saveApproval(null);
    setBusy('capture'); setError(''); setPreview(null);
    setMessage('Waiting for the selected window to become foreground. Use Alt+Tab now.');
    try {
      const result = await client.captureWindow(projectId, current.id, request.signal);
      if (generation.current !== currentGeneration || request.signal.aborted) return;
      if (!validWindowCapture(result)) { setError('The capture response was invalid. No preview was retained.'); return; }
      setPreview(result); setMessage('Capture is available in this page only.');
    } catch (problem) {
      if (generation.current === currentGeneration) {
        setMessage('');
        setError(request.signal.aborted ? 'Capture stopped. The one-use approval cannot be reused.' :
          problem instanceof Error && 'code' in problem && problem.code === 'WINDOWS_UIA_ACTION_FOREGROUND_TIMEOUT'
            ? 'The selected window did not become foreground in time. Request a new approval to retry.'
            : 'Capture failed or the window changed. Find the window again and request a new approval.');
      }
    } finally {
      // A failed or aborted request may have reached the server. Revoke any unused grant.
      void client.revokeWindowCapture(projectId, current.id).catch(() => {});
      if (requestRef.current === request) requestRef.current = null;
      if (generation.current === currentGeneration) setBusy(null);
    }
  }

  return <section className="inline-form windows-uia-capture" aria-label="Window screenshot capture">
    <h4>Capture selected window</h4>
    <p className="help-text">A screenshot can contain sensitive information. Capture requires a separate one-use approval and the exact selected window must be foreground. ECHA will not switch windows for you. The preview stays in this page and is never sent to a model.</p>
    {!approval && !busy && <button className="text-button" type="button" onClick={() => void requestApproval()} disabled={disabled}>Request capture approval</button>}
    {approval && <div className="conversation-actions">
      <p className="help-text">Approval expires at {new Date(approval.expiresAt).toLocaleTimeString()}.</p>
      <button className="primary-button" type="button" onClick={() => void capture()} disabled={disabled || !!busy}>Capture once</button>
      <button className="text-button" type="button" onClick={() => void revoke()} disabled={!!busy}>Revoke capture approval</button>
    </div>}
    {busy === 'capture' && <button className="text-button danger" type="button" onClick={() => requestRef.current?.abort()}>Stop capture</button>}
    {message && <p role="status" className="help-text">{message}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {preview && <figure>
      <img src={`data:image/png;base64,${preview.data}`} alt={`Captured window: ${target.processName}`} width={preview.width} height={preview.height}
        style={{ maxWidth: '100%', height: 'auto' }} onError={() => { setPreview(null); setError('The captured PNG could not be displayed.'); }} />
      <figcaption className="help-text">{preview.width} × {preview.height} · {preview.dpi} DPI</figcaption>
      <button className="text-button" type="button" onClick={() => { setPreview(null); setMessage('Preview cleared.'); }}>Clear preview</button>
    </figure>}
  </section>;
}
