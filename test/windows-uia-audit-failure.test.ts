import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WindowsUiaError, WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';

const identity = { hwnd: '123', process_id: 42, creation_time: '321', session_id: 1 };
const action = { kind: 'invoke', controlType: 50000, automationId: 'save', expectedName: 'Save',
  expectedBounds: { left: 0, top: 0, right: 80, bottom: 24 } } as const;
const code = (expected: string) => (error: unknown) => error instanceof WindowsUiaError && error.code === expected;

test('audit failures cannot leave approvals live or prevent revocation and discovery cleanup', async () => {
  let fail = false, acts = 0;
  const transport: WindowsUiaTransport = {
    enumerate: async () => ({ windows: [{ identity, process_name: 'fixture.exe', title: 'Fixture', foreground: true }], truncated: false }),
    inspect: async () => ({ nodes: [], visited: 0, truncated: false }),
    act: async () => { acts++; return { kind: 'invoke', performed: true }; },
    capture: async () => { throw new Error('unused'); }
  };
  const service = new WindowsUiaService(transport, 'win32', Date.now, () => { if (fail) throw new Error('storage unavailable'); });
  try {
    const target = (await service.listWindows('one')).windows[0]!;
    const first = service.approveAction('one', target.id, action);
    const capture = service.approveCapture('one', target.id);
    fail = true;
    assert.equal(service.revokeAction('one', first.approvalId), true);
    assert.equal(service.revokeCapture('one', capture.approvalId), true);
    assert.throws(() => service.approveAction('one', target.id, action), code('WINDOWS_UIA_AUDIT_UNAVAILABLE'));
    assert.throws(() => service.approveCapture('one', target.id), code('WINDOWS_UIA_AUDIT_UNAVAILABLE'));
    fail = false;
    const stale = service.approveAction('one', target.id, action);
    fail = true;
    const fresh = (await service.listWindows('one')).windows[0]!;
    await assert.rejects(service.executeAction('one', stale.approvalId), code('WINDOWS_UIA_APPROVAL_INVALID'));
    assert.ok(fresh.id !== target.id);
    assert.equal(acts, 0);
  } finally { service.dispose(); }
});

test('a dispatched action with failed outcome audit is uncertain and cannot be replayed', async () => {
  let acts = 0;
  const transport: WindowsUiaTransport = {
    enumerate: async () => ({ windows: [{ identity, process_name: 'fixture.exe', title: 'Fixture', foreground: true }], truncated: false }),
    inspect: async () => ({ nodes: [], visited: 0, truncated: false }),
    act: async () => { acts++; return { kind: 'invoke', performed: true }; }
  };
  const service = new WindowsUiaService(transport, 'win32', Date.now, event => {
    if (event.outcome !== 'approved') throw new Error('storage unavailable');
  });
  try {
    const target = (await service.listWindows('one')).windows[0]!;
    const grant = service.approveAction('one', target.id, action);
    await assert.rejects(service.executeAction('one', grant.approvalId), code('WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN'));
    await assert.rejects(service.executeAction('one', grant.approvalId), code('WINDOWS_UIA_APPROVAL_INVALID'));
    assert.equal(acts, 1);
  } finally { service.dispose(); }
});
