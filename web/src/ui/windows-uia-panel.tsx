import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../api';
import type { WindowsUiaAction, WindowsUiaStatus, WindowsUiaTarget, WindowsUiaTree } from '../api';
import { WindowsUiaCapturePanel, type WindowsCaptureClient } from './windows-uia-capture';

type WindowsUiaClient = WindowsCaptureClient & {
  stopWindowsUia(projectId: string): Promise<{ stopped: true; revokedApprovals: number; cancelledRequests: number; actionOutcomeUnknown: boolean }>;
  windowsUiaStatus(signal?: AbortSignal): Promise<WindowsUiaStatus>;
  listWindows(projectId: string, signal?: AbortSignal): Promise<{ windows: WindowsUiaTarget[]; truncated: boolean }>;
  inspectWindow(projectId: string, targetId: string, signal?: AbortSignal): Promise<{ tree: WindowsUiaTree }>;
  approveWindowAction(projectId: string, targetId: string, action: WindowsUiaAction): Promise<{ approvalId: string; expiresInSeconds: number }>;
  revokeWindowAction(projectId: string, approvalId: string): Promise<{ revoked: boolean }>;
  performWindowAction(projectId: string, approvalId: string, signal?: AbortSignal): Promise<{ kind: WindowsUiaAction['kind']; performed: true }>;
};

const safeControlTypes: Record<number, string> = {
  50000: 'Button', 50001: 'Calendar', 50002: 'Check box', 50003: 'Combo box', 50004: 'Edit', 50005: 'Link', 50006: 'Image',
  50007: 'List item', 50008: 'List', 50009: 'Menu', 50010: 'Menu bar', 50011: 'Menu item', 50012: 'Progress bar',
  50013: 'Radio button', 50014: 'Scroll bar', 50015: 'Slider', 50016: 'Spinner', 50017: 'Status bar', 50018: 'Tab',
  50019: 'Tab item', 50020: 'Text', 50021: 'Tool bar', 50022: 'Tool tip', 50023: 'Tree', 50024: 'Tree item', 50025: 'Custom',
  50026: 'Group', 50027: 'Thumb', 50028: 'Data grid', 50029: 'Data item', 50030: 'Document', 50031: 'Split button', 50032: 'Window',
};

function safeError(error: unknown): string {
  if (!(error instanceof ApiError)) return error instanceof DOMException && error.name === 'AbortError' ? 'The inspection was stopped.' : 'The native UI Automation request failed.';
  switch (error.code) {
    case 'WINDOWS_UIA_UNSUPPORTED': return 'Native UI Automation is available only on Windows.';
    case 'WINDOWS_UIA_UNAVAILABLE': return 'The Windows UI Automation worker is not installed. Rebuild the ECHA native services.';
    case 'INTERACTIVE_SESSION_LOCKED':
    case 'INTERACTIVE_DESKTOP_LOCKED': return 'Unlock the Windows desktop before inspecting a window.';
    case 'ELEVATED_WINDOW_BLOCKED':
    case 'WINDOW_PROTECTED':
    case 'WINDOW_NOT_ALLOWED':
    case 'WINDOW_SESSION_MISMATCH':
    case 'WINDOW_USER_MISMATCH':
    case 'WINDOW_PROCESS_UNAVAILABLE':
    case 'WINDOW_TOKEN_UNAVAILABLE': return 'That window is elevated, protected, or outside the current user session.';
    case 'WINDOWS_UIA_TARGET_NOT_FOUND':
    case 'WINDOW_IDENTITY_CHANGED': return 'That window selection expired or changed. Find windows again.';
    case 'WINDOWS_UIA_TIMEOUT': return 'The window did not respond before the safe inspection deadline.';
    case 'WINDOWS_UIA_RATE_LIMITED': return 'Windows operations reached the local rate or concurrency limit. Wait before retrying and review any action again.';
    case 'WINDOWS_UIA_CANCELLED': return 'The inspection was stopped.';
    case 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN': return 'The action may have reached the application. Do not repeat it yet; inspect the window and verify its state first.';
    case 'WINDOWS_UIA_ACTION_FOREGROUND_TIMEOUT': return 'The approved window was not brought to the foreground in time. Approve the action again when ready.';
    case 'WINDOWS_UIA_APPROVAL_INVALID': return 'The one-use approval expired or was already used. Review and approve the action again.';
    case 'FOREGROUND_WINDOW_MISMATCH': return 'The target stopped being the foreground window before the action. Review and approve again.';
    case 'UIA_ACTION_ELEMENT_NOT_FOUND': return 'That control changed or disappeared. Inspect the current window and select a control again.';
    case 'UIA_ACTION_SELECTOR_AMBIGUOUS': return 'That control identifier is not unique in the current window. ECHA stopped without acting.';
    case 'UIA_ACTION_ELEMENT_DISABLED': return 'That control is disabled. ECHA stopped without acting.';
    case 'UIA_ACTION_STATE_CHANGED': return 'The control state changed after review. Inspect it again before approving another action.';
    case 'UIA_ACTION_FOREGROUND_TIMEOUT': return 'The approved window did not become foreground in time. Review and approve the action again when ready.';
    case 'UIA_PASSWORD_CONTROL_BLOCKED': return 'ECHA will not set a value on a password control.';
    default: return 'ECHA could not inspect that window. Find windows again and retry.';
  }
}

export function WindowsUiaPanel({ client, projectId }: { client: WindowsUiaClient; projectId: string }) {
  const status = useQuery({ queryKey: ['system', 'windows-uia'], queryFn: ({ signal }) => client.windowsUiaStatus(signal), staleTime: 30_000 });
  const [windows, setWindows] = useState<WindowsUiaTarget[]>([]);
  const [tree, setTree] = useState<WindowsUiaTree | null>(null);
  const [busy, setBusy] = useState<'find' | 'inspect' | 'approve' | 'revoke' | 'action' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<WindowsUiaTarget | null>(null);
  const [valueDraft, setValueDraft] = useState('');
  const [pendingAction, setPendingAction] = useState<WindowsUiaAction | null>(null);
  const [actionApproval, setActionApproval] = useState<{ approvalId: string; expiresAt: number; action: WindowsUiaAction; target: WindowsUiaTarget; projectId: string } | null>(null);
  const approvalRef = useRef<typeof actionApproval>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [stopping, setStopping] = useState(false);
  const [stopUnconfirmed, setStopUnconfirmed] = useState(false);

  function saveApproval(value: typeof actionApproval) {
    approvalRef.current = value;
    setActionApproval(value);
  }

  function clearApproval(revoke = true) {
    const current = approvalRef.current;
    approvalRef.current = null;
    setActionApproval(null);
    if (revoke && current) void client.revokeWindowAction(current.projectId, current.approvalId).catch(() => {});
    if (current?.action.kind === 'set-value') setValueDraft('');
  }

  useEffect(() => {
    controller.current?.abort();
    controller.current = null;
    setWindows([]);
    setTree(null);
    setSelectedTarget(null);
    setPendingAction(null);
    setValueDraft('');
    const currentApproval = approvalRef.current;
    approvalRef.current = null;
    if (currentApproval) void client.revokeWindowAction(currentApproval.projectId, currentApproval.approvalId).catch(() => {});
    setTruncated(false);
    setBusy(null);
    setStopping(false); setStopUnconfirmed(false);
    setError('');
    setNotice('');
    return () => {
      generation.current++;
      controller.current?.abort();
      const currentApproval = approvalRef.current;
      approvalRef.current = null;
      if (currentApproval) void client.revokeWindowAction(currentApproval.projectId, currentApproval.approvalId).catch(() => {});
    };
  }, [projectId]);

  async function findWindows() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy('find'); setError(''); setNotice(''); setTree(null); setWindows([]); setSelectedTarget(null); setPendingAction(null); clearApproval(); setValueDraft(''); setTruncated(false);
    try {
      const result = await client.listWindows(projectId, request.signal);
      if (!request.signal.aborted) { setWindows(result.windows); setTruncated(result.truncated); }
    } catch (problem) { if (!request.signal.aborted) setError(safeError(problem)); }
    finally { if (controller.current === request) { controller.current = null; setBusy(null); } }
  }

  async function inspect(target: WindowsUiaTarget) {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy('inspect'); setError(''); setNotice(''); setTree(null); setSelectedTarget(target); setPendingAction(null); clearApproval(); setValueDraft('');
    try {
      const result = await client.inspectWindow(projectId, target.id, request.signal);
      if (!request.signal.aborted) setTree(result.tree);
    }
    catch (problem) { if (!request.signal.aborted) setError(safeError(problem)); }
    finally { if (controller.current === request) { controller.current = null; setBusy(null); } }
  }

  function stop() { controller.current?.abort(); }

  async function emergencyStop() {
    if (stopping) return;
    const wasAction = busy === 'action';
    const currentGeneration = ++generation.current;
    setStopping(true); setError(''); setNotice('Stopping Windows operations and revoking approvals…');
    controller.current?.abort(); controller.current = null;
    clearApproval(false); setPendingAction(null); setValueDraft(''); setTree(null); setWindows([]); setSelectedTarget(null);
    try {
      const result = await client.stopWindowsUia(projectId);
      if (generation.current !== currentGeneration) return;
      setStopUnconfirmed(false);
      setNotice(result.actionOutcomeUnknown || wasAction
        ? 'Windows operations stopped. An action may have reached the application. Inspect its state before any further action; the approval cannot be reused.'
        : 'Windows operations stopped and outstanding approvals revoked. Find windows again to continue.');
    } catch {
      if (generation.current === currentGeneration) {
        setStopUnconfirmed(true);
        setError('The server could not confirm emergency stop. Local requests were cancelled. Retry emergency stop before continuing.' +
          (wasAction ? ' An action may have reached the application. Inspect its state before repeating it.' : ''));
      }
    } finally {
      if (generation.current === currentGeneration) { setStopping(false); setBusy(null); }
    }
  }

  function reviewAction(action: WindowsUiaAction) {
    if (!selectedTarget) return;
    setError(''); setNotice(''); clearApproval(); setPendingAction(action);
  }

  async function approveAction() {
    if (!selectedTarget || !pendingAction || busy) return;
    const currentGeneration = generation.current;
    setBusy('approve'); setError(''); setNotice('');
    try {
      const granted = await client.approveWindowAction(projectId, selectedTarget.id, pendingAction);
      if (generation.current !== currentGeneration) {
        void client.revokeWindowAction(projectId, granted.approvalId).catch(() => {});
        return;
      }
      saveApproval({ approvalId: granted.approvalId, expiresAt: Date.now() + granted.expiresInSeconds * 1000,
        action: pendingAction, target: selectedTarget, projectId });
      setPendingAction(null);
      setNotice('One-use approval created. It expires shortly. Click Run, then use Alt+Tab to bring the approved app window to the foreground.');
    } catch (problem) { if (generation.current === currentGeneration) setError(safeError(problem)); }
    finally { if (generation.current === currentGeneration) setBusy(null); }
  }

  async function revokeApproval() {
    const current = approvalRef.current;
    if (!current || busy) return;
    setBusy('revoke'); setError(''); setNotice('');
    try {
      await client.revokeWindowAction(current.projectId, current.approvalId);
      if (approvalRef.current?.approvalId === current.approvalId) clearApproval(false);
      setNotice('The server confirmed that this one-use approval was revoked.');
    } catch {
      setError('ECHA could not confirm revocation. The approval remains visible and expires shortly; retry revoking it before leaving this screen.');
    } finally { setBusy(null); }
  }

  async function performApprovedAction() {
    if (!actionApproval || busy) return;
    if (actionApproval.expiresAt <= Date.now()) { clearApproval(); setError('The one-use approval expired. Review the action again.'); return; }
    const request = new AbortController();
    const currentGeneration = generation.current;
    controller.current?.abort(); controller.current = request;
    setBusy('action'); setError(''); setNotice('Waiting up to 8 seconds for the approved app window to become foreground. Use Alt+Tab now; ECHA will not switch windows for you.');
    try {
      await client.performWindowAction(projectId, actionApproval.approvalId, request.signal);
      if (generation.current !== currentGeneration) return;
      clearApproval(false); setPendingAction(null); setTree(null); setValueDraft('');
      setNotice('The UI Automation provider accepted the action. Inspect the current window and verify its result before continuing.');
    } catch (problem) { if (generation.current === currentGeneration) { clearApproval(false); setError(safeError(problem)); } }
    finally { if (controller.current === request) { controller.current = null; setBusy(null); } }
  }

  return <section className="inline-form windows-uia-panel" aria-labelledby="windows-uia-heading">
    <div className="section-title-row"><h3 id="windows-uia-heading">Windows computer</h3><span className="status-badge">{status.isPending ? 'Checking' : status.data?.available ? 'Ready' : 'Unavailable'}</span></div>
    <p className="help-text">ECHA reads accessibility labels locally and never sends window data to a model. Screenshots require separate one-use approval and stay in this page. ECHA does not use the clipboard or read control contents. Text you enter below is sent only to the selected local control after a separate one-use approval. Every action requires the approved target to be foreground; ECHA will not switch windows for you.</p>
    {status.error && <p role="status" className="error-text">{safeError(status.error)}</p>}
    {status.data && !status.data.available && <p className="help-text" role="note">{status.data.reason === 'WINDOWS_UIA_UNSUPPORTED' ? 'This capability needs Windows.' : 'The native UI Automation worker has not been built or installed.'}</p>}
    <div className="conversation-actions">
      <button className="primary-button" type="button" onClick={() => void findWindows()} disabled={!status.data?.available || busy !== null || stopping || stopUnconfirmed}>
        {busy === 'find' ? 'Finding windows…' : 'Find visible windows'}
      </button>
      <button className="text-button danger" type="button" onClick={() => void emergencyStop()} disabled={stopping}>
        {stopping ? 'Stopping Windows operations…' : 'Emergency stop Windows operations'}
      </button>
      {busy && <button className="text-button danger" type="button" onClick={stop}>Stop</button>}
    </div>
    {busy === 'find' && <p role="status" aria-live="polite" className="help-text">Checking visible windows in the current user session.</p>}
    {windows.length > 0 && <div className="windows-uia-targets" role="group" aria-label="Visible windows">
      {windows.map(window => <button key={window.id} className="terminal-history-item" type="button" onClick={() => void inspect(window)} disabled={busy !== null}>
        <span>{window.processName}{window.foreground ? ' · foreground' : ''}</span>
        <small>{window.title || 'Untitled window'} · Inspect accessibility controls</small>
      </button>)}
      {truncated && <p className="help-text" role="note">Window list capped at 100 entries. Refine by closing unneeded windows.</p>}
    </div>}
    {busy === 'inspect' && <p role="status" aria-live="polite" className="help-text">Inspecting the selected window. Stop ends the native worker and discards partial results.</p>}
    {busy === 'action' && <div className="conversation-actions"><p role="status" aria-live="polite" className="help-text">{notice}</p><button className="text-button danger" type="button" onClick={stop}>Stop</button></div>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {notice && busy !== 'action' && <p role="status" aria-live="polite" className="help-text">{notice}</p>}
    {pendingAction && selectedTarget && <div className="inline-form" aria-label="Review Windows action">
      <h4>Review local action</h4>
      <p className="help-text">Target: {selectedTarget.processName} · {selectedTarget.title || 'Untitled window'}</p>
      {pendingAction.kind === 'set-value'
        ? <p className="help-text">Set the reviewed value on the {pendingAction.controlType === 50030 ? 'Document' : 'Edit'} control “{pendingAction.expectedName || 'unnamed control'}” (ID: <code>{pendingAction.automationId || 'none'}</code>; bounds: {pendingAction.expectedBounds.left},{pendingAction.expectedBounds.top}–{pendingAction.expectedBounds.right},{pendingAction.expectedBounds.bottom}).</p>
        : <p className="help-text">{pendingAction.kind === 'toggle' ? `Toggle “${pendingAction.expectedName}” from ${pendingAction.expectedState === 1 ? 'on' : 'off'}`
          : pendingAction.kind === 'select' ? `Select the radio option “${pendingAction.expectedName}”`
            : `Invoke the “${pendingAction.expectedName}” ${pendingAction.controlType === 50011 ? 'menu item' : 'button'}`} (ID: <code>{pendingAction.automationId || 'none'}</code>; bounds: {pendingAction.expectedBounds.left},{pendingAction.expectedBounds.top}–{pendingAction.expectedBounds.right},{pendingAction.expectedBounds.bottom}) in the named target above. Confirm that this is the action you intend.</p>}
      {pendingAction.kind === 'set-value' && <pre className="code-block">{pendingAction.value}</pre>}
      <div className="conversation-actions">
        <button className="primary-button" type="button" onClick={() => void approveAction()} disabled={busy !== null}>Approve this action once</button>
        <button className="text-button" type="button" onClick={() => { setPendingAction(null); setValueDraft(''); }} disabled={busy !== null}>Cancel</button>
      </div>
    </div>}
    {actionApproval?.projectId === projectId && <div className="inline-form" aria-label="One-use Windows action approval">
      <p className="help-text">Approved for this exact control and action only. Expires at {new Date(actionApproval.expiresAt).toLocaleTimeString()}.</p>
      <div className="conversation-actions">
        <button className="primary-button" type="button" onClick={() => void performApprovedAction()} disabled={busy !== null}>Run approved action</button>
        <button className="text-button" type="button" onClick={() => void revokeApproval()} disabled={busy !== null}>{busy === 'revoke' ? 'Revoking…' : 'Revoke approval'}</button>
      </div>
    </div>}
    {selectedTarget && !pendingAction && !actionApproval && <WindowsUiaCapturePanel
      key={`${projectId}/${selectedTarget.id}`} client={client} projectId={projectId} target={selectedTarget} disabled={busy !== null} />}
    {tree && <div className="windows-uia-tree" aria-label="Inspected accessibility controls">
      <p className="help-text" role="status">Visited {tree.visited} controls{tree.truncated ? ' · result capped' : ''}. Control contents were not read.</p>
      <label className="form-field">Text for an Edit or Document control
        <textarea value={valueDraft} onChange={event => setValueDraft(event.target.value)} maxLength={4096} rows={3} aria-describedby="uia-action-value-help" />
      </label>
      <p className="help-text" id="uia-action-value-help">The text stays in this page until you approve an action. Do not enter secrets.</p>
      <ol aria-label="Accessibility control tree">
        {tree.nodes.map((node, index) => <li key={`${node.depth}-${node.automationId}-${index}`} style={{ paddingInlineStart: `${Math.min(node.depth, 8) * 12}px` }}>
          <span>{safeControlTypes[node.controlType] ?? `Control ${node.controlType}`}</span>
          {node.automationId && <code> · {node.automationId}</code>}
          {node.name && <span> · “{node.name}”</span>}
          {node.password && <span> · password control (content suppressed)</span>}
          {node.focused && <span> · focused</span>}
          {node.toggleState !== undefined && <span> · {node.toggleState === 0 ? 'off' : node.toggleState === 1 ? 'on' : 'indeterminate'}</span>}
          {node.selected !== undefined && <span> · {node.selected ? 'selected' : 'not selected'}</span>}
          <small> · {node.bounds.left},{node.bounds.top}–{node.bounds.right},{node.bounds.bottom}</small>
          {!node.password && (node.controlType === 50004 || node.controlType === 50030) && <button type="button" className="text-button" disabled={busy !== null || !valueDraft.length || !selectedTarget}
            onClick={() => reviewAction({ kind: 'set-value', controlType: node.controlType as 50004 | 50030, automationId: node.automationId, expectedName: node.name, expectedBounds: node.bounds, value: valueDraft })}>Review set value</button>}
          {!node.password && (node.controlType === 50000 || node.controlType === 50011) && node.name && <button type="button" className="text-button" disabled={busy !== null || !selectedTarget}
            onClick={() => reviewAction({ kind: 'invoke', controlType: node.controlType as 50000 | 50011, automationId: node.automationId, expectedName: node.name, expectedBounds: node.bounds })}>Review “{node.name}” {node.controlType === 50011 ? 'menu item' : 'button'}</button>}
          {!node.password && node.controlType === 50002 && node.name && (node.toggleState === 0 || node.toggleState === 1) &&
            <button type="button" className="text-button" disabled={busy !== null || !selectedTarget}
              onClick={() => reviewAction({ kind: 'toggle', controlType: 50002, automationId: node.automationId, expectedName: node.name, expectedBounds: node.bounds, expectedState: node.toggleState as 0 | 1 })}>Review toggle “{node.name}”</button>}
          {!node.password && node.controlType === 50013 && node.name && node.selected === false &&
            <button type="button" className="text-button" disabled={busy !== null || !selectedTarget}
              onClick={() => reviewAction({ kind: 'select', controlType: 50013, automationId: node.automationId, expectedName: node.name, expectedBounds: node.bounds, expectedSelected: false })}>Review select “{node.name}”</button>}
        </li>)}
      </ol>
      {tree.nodes.length === 0 && <p className="help-text">No supported accessibility controls were exposed by this window.</p>}
    </div>}
  </section>;
}
