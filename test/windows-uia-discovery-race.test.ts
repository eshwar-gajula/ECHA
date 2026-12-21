import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WindowsUiaError, WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';

const result = { windows: [{ identity: { hwnd: '12', process_id: 42, creation_time: '123', session_id: 1 },
  process_name: 'fixture.exe', title: 'Fixture', foreground: true }], truncated: false };
const cancelled = (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED';
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('overlapping discoveries cannot publish an older target set after a newer discovery', async () => {
  const first = deferred<unknown>(), second = deferred<unknown>();
  let calls = 0;
  const transport: WindowsUiaTransport = { enumerate: () => (++calls === 1 ? first.promise : second.promise),
    inspect: async () => { throw new Error('unexpected'); }, act: async (_target, action) => ({ kind: action.kind, performed: true }) };
  const service = new WindowsUiaService(transport, 'win32');
  try {
    const old = service.listWindows('project'), latest = service.listWindows('project');
    second.resolve(result);
    const target = (await latest).windows[0]!;
    first.resolve(result);
    await assert.rejects(old, cancelled);
    const approval = service.approveAction('project', target.id, { kind: 'invoke', controlType: 50000,
      automationId: 'button', expectedName: 'Run', expectedBounds: { left: 0, top: 0, right: 10, bottom: 10 } });
    assert.deepEqual(await service.executeAction('project', approval.approvalId), { kind: 'invoke', performed: true });
  } finally { service.dispose(); }
});

test('rejected inspection preserves unrelated approvals and late inspection cannot return stale data', async () => {
  const pending = deferred<unknown>();
  let inspectCalls = 0;
  const transport: WindowsUiaTransport = { enumerate: async () => ({ ...result, windows: [...result.windows,
    { ...result.windows[0]!, identity: { ...result.windows[0]!.identity, hwnd: '13' } }] }),
    inspect: () => { inspectCalls++; return pending.promise; }, act: async () => ({ kind: 'invoke', performed: true }) };
  const service = new WindowsUiaService(transport, 'win32');
  const action = { kind: 'invoke', controlType: 50000, automationId: 'button', expectedName: 'Run',
    expectedBounds: { left: 0, top: 0, right: 10, bottom: 10 } } as const;
  try {
    const targets = (await service.listWindows('project')).windows;
    const approval = service.approveAction('project', targets[0]!.id, action);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(service.inspect('project', targets[1]!.id, abort.signal), cancelled);
    assert.equal(inspectCalls, 0);
    assert.deepEqual(await service.executeAction('project', approval.approvalId), { kind: 'invoke', performed: true });
    const inspection = service.inspect('project', targets[0]!.id);
    await service.listWindows('project');
    pending.resolve({ nodes: [], visited: 0, truncated: false });
    await assert.rejects(inspection, (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_TARGET_CHANGED');
  } finally { service.dispose(); }
});
