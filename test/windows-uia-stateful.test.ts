import assert from 'node:assert/strict';
import test from 'node:test';
import { WindowsUiaError, WindowsUiaService, type WindowsUiaAction, type WindowsUiaTransport } from '../src/windows-uia.js';

const bounds = { left: 1, top: 2, right: 100, bottom: 30 };
const identity = { hwnd: '123', process_id: 42, creation_time: '321', session_id: 1 };

test('stateful Windows controls require exact one-use project approvals and reject invalid state', async () => {
  const calls: WindowsUiaAction[] = [];
  const transport: WindowsUiaTransport = {
    enumerate: async () => ({ windows: [{ identity, process_name: 'fixture.exe', title: 'Fixture', foreground: true }], truncated: false }),
    inspect: async () => ({ nodes: [
      { depth: 0, processId: 42, controlType: 50002, automationId: 'check', name: 'Enable', password: false, focused: false, bounds, toggleState: 0 },
      { depth: 1, processId: 42, controlType: 50013, automationId: 'radio', name: 'Option', password: false, focused: false, bounds, selected: false }
    ], visited: 2, truncated: false }),
    act: async (_target, action) => { calls.push(action); return { kind: action.kind, performed: true }; }
  };
  const service = new WindowsUiaService(transport, 'win32');
  try {
    const target = (await service.listWindows('one')).windows[0]!;
    const tree = await service.inspect('one', target.id);
    assert.equal(tree.nodes[0]?.toggleState, 0); assert.equal(tree.nodes[1]?.selected, false);
    const toggle = { kind: 'toggle', controlType: 50002, automationId: 'check', expectedName: 'Enable', expectedBounds: bounds, expectedState: 0 } as const;
    const select = { kind: 'select', controlType: 50013, automationId: 'radio', expectedName: 'Option', expectedBounds: bounds, expectedSelected: false } as const;
    for (const invalid of [{ ...toggle, expectedState: 2 }, { ...toggle, expectedState: undefined }, { ...select, expectedSelected: true }, { ...select, value: 'extra' }]) {
      assert.throws(() => service.approveAction('one', target.id, invalid), (error: unknown) =>
        error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_INVALID');
    }
    for (const action of [toggle, select]) {
      const grant = service.approveAction('one', target.id, action);
      await assert.rejects(service.executeAction('two', grant.approvalId), /WINDOWS_UIA_APPROVAL_INVALID/u);
      assert.deepEqual(await service.executeAction('one', grant.approvalId), { kind: action.kind, performed: true });
      await assert.rejects(service.executeAction('one', grant.approvalId), /WINDOWS_UIA_APPROVAL_INVALID/u);
    }
    assert.deepEqual(calls, [toggle, select]);
    transport.act = async () => { throw new WindowsUiaError(409, 'UIA_ACTION_STATE_CHANGED'); };
    const changed = service.approveAction('one', target.id, toggle);
    await assert.rejects(service.executeAction('one', changed.approvalId), /UIA_ACTION_STATE_CHANGED/u);
    await assert.rejects(service.executeAction('one', changed.approvalId), /WINDOWS_UIA_APPROVAL_INVALID/u);
  } finally { service.dispose(); }
});
