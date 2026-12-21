import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { createApi } from '../src/api.js';
import { WindowsUiaError, WindowsUiaService, type WindowsUiaAction, type WindowsUiaTransport } from '../src/windows-uia.js';
import { Store } from '../src/storage.js';

const nativeWindow = {
  identity: { hwnd: '321', process_id: 987, creation_time: '123456789', session_id: 1 },
  process_name: 'notepad.exe',
  title: 'Notes.txt - Notepad',
  foreground: true,
};
const nativeTree = {
  nodes: [{ depth: 0, processId: 987, controlType: 50032, automationId: 'main-window', name: '', password: false, focused: true,
    bounds: { left: 0, top: 0, right: 800, bottom: 600 } }],
  visited: 1,
  truncated: false,
};

test('emergency stop cancels only the selected project, revokes grants and marks dispatched actions uncertain', async () => {
  const signals: AbortSignal[] = [];
  const waitForAbort = (signal?: AbortSignal): Promise<never> => {
    assert.ok(signal); signals.push(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('native cancelled')), { once: true }));
  };
  const transport = Object.assign(new FakeTransport(), {
    act: async (_target: unknown, _action: unknown, signal?: AbortSignal) => waitForAbort(signal),
    capture: async (_target: unknown, signal?: AbortSignal) => waitForAbort(signal)
  });
  const audit: string[] = [];
  const service = new WindowsUiaService(transport, 'win32', Date.now, event => audit.push(`${event.projectId}:${event.action}:${event.outcome}`));
  const action: WindowsUiaAction = { kind: 'invoke', controlType: 50000, automationId: 'button', expectedName: 'Run',
    expectedBounds: { left: 0, top: 0, right: 20, bottom: 20 } };
  try {
    const one = (await service.listWindows('one')).windows[0]!;
    const two = (await service.listWindows('two')).windows[0]!;
    const activeAction = service.approveAction('one', one.id, action);
    const activeCapture = service.approveCapture('one', one.id);
    const actionResult = service.executeAction('one', activeAction.approvalId);
    const captureResult = service.executeCapture('one', activeCapture.approvalId);
    const pendingAction = service.approveAction('one', one.id, action);
    const pendingCapture = service.approveCapture('one', one.id);
    const other = service.approveCapture('two', two.id);
    assert.deepEqual(service.emergencyStop('one'), { stopped: true, revokedApprovals: 2, cancelledRequests: 2, actionOutcomeUnknown: true });
    assert.ok(signals.every(signal => signal.aborted));
    await assert.rejects(actionResult, (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
    await assert.rejects(captureResult, (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED');
    await assert.rejects(service.executeAction('one', pendingAction.approvalId));
    await assert.rejects(service.executeCapture('one', pendingCapture.approvalId));
    assert.throws(() => service.approveAction('one', one.id, action));
    assert.equal(service.revokeCapture('two', other.approvalId), true, 'other project grants remain valid');
    assert.ok(audit.includes('one:invoke:outcome-unknown'));
    assert.ok(audit.includes('one:capture:cancelled'));
    assert.equal((await service.listWindows('one')).windows.length, 1, 'fresh discovery can resume after stop');
  } finally { service.dispose(); }
});

test('emergency stop is authenticated and scoped to an existing project', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('One'), other = store.createProject('Two');
  const service = new WindowsUiaService(Object.assign(new FakeTransport(), { capture: async () => captureFixture() }), 'win32');
  const token = 'emergency-stop-test-token-long-enough';
  const app = createApi(store, token, undefined, undefined, undefined, undefined, service);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const route = (id: string) => `/v1/projects/${id}/computer/windows/emergency-stop`;
  try {
    const target = (await service.listWindows(project.id)).windows[0]!;
    const grant = service.approveCapture(project.id, target.id);
    assert.equal((await app.request(route(project.id), { method: 'POST' })).status, 401);
    assert.equal((await app.request(route('missing'), { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(route(project.id), { method: 'POST', headers, body: '{"unexpected":true}' })).status, 400);
    assert.deepEqual(await (await app.request(route(other.id), { method: 'POST', headers })).json(),
      { stopped: true, revokedApprovals: 0, cancelledRequests: 0, actionOutcomeUnknown: false });
    const response = await app.request(route(project.id), { method: 'POST', headers });
    assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
    assert.equal((await response.json() as { revokedApprovals: number }).revokedApprovals, 1);
    await assert.rejects(service.executeCapture(project.id, grant.approvalId));
  } finally { app.dispose(); store.close(); }
});

test('emergency stop rejects late discovery and completes even if audit storage fails', async () => {
  let finish!: (value: unknown) => void;
  const transport = Object.assign(new FakeTransport(), {
    enumerate: async () => new Promise<unknown>(resolve => { finish = resolve; }),
    capture: async () => captureFixture()
  });
  const service = new WindowsUiaService(transport, 'win32', Date.now, () => { throw new Error('audit unavailable'); });
  try {
    const listing = service.listWindows('one');
    assert.deepEqual(service.emergencyStop('one'), { stopped: true, revokedApprovals: 0, cancelledRequests: 1, actionOutcomeUnknown: false });
    finish({ windows: [nativeWindow], truncated: false });
    await assert.rejects(listing, (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED');
  } finally { service.dispose(); }
});

class FakeTransport implements WindowsUiaTransport {
  enumerateCalls = 0;
  inspectTargets: Array<{ hwnd: string; process_id: number; creation_time: string; session_id: number }> = [];
  enumerateResult: unknown = { windows: [nativeWindow], truncated: false };
  inspectResult: unknown = nativeTree;
  inspectOperation?: (signal?: AbortSignal) => Promise<unknown>;
  actionCalls: Array<{ target: { hwnd: string; process_id: number; creation_time: string; session_id: number }; action: WindowsUiaAction }> = [];
  actionOperation?: (signal?: AbortSignal) => Promise<unknown>;

  available(): boolean { return true; }
  async enumerate(): Promise<unknown> { this.enumerateCalls++; return this.enumerateResult; }
  async inspect(target: { hwnd: string; process_id: number; creation_time: string; session_id: number }, signal?: AbortSignal): Promise<unknown> {
    this.inspectTargets.push(target);
    return this.inspectOperation ? this.inspectOperation(signal) : this.inspectResult;
  }
  async act(target: { hwnd: string; process_id: number; creation_time: string; session_id: number }, action: WindowsUiaAction, signal?: AbortSignal): Promise<unknown> {
    this.actionCalls.push({ target, action });
    return this.actionOperation ? this.actionOperation(signal) : { kind: action.kind, performed: true };
  }
}

function captureFixture() {
  const chunk = (type: string, data: Buffer) => {
    const name = Buffer.from(type, 'ascii'), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
    return Buffer.concat([size, name, data, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, 32, 64, 128]))), chunk('IEND', Buffer.alloc(0))]);
  return { format: 'png' as const, width: 1, height: 1, dpi: 96, data: png.toString('base64') };
}

test('window capture requires scoped, expiring, one-use authorization and validates PNG data', async () => {
  const transport = Object.assign(new FakeTransport(), { capture: async () => captureFixture() });
  let now = 1000;
  const events: string[] = [];
  const service = new WindowsUiaService(transport, 'win32', () => now, event => events.push(`${event.action}:${event.outcome}`));
  try {
    const target = (await service.listWindows('one')).windows[0]!;
    assert.throws(() => service.approveCapture('two', target.id), (error: unknown) => error instanceof WindowsUiaError && error.status === 404);
    const approved = service.approveCapture('one', target.id);
    await assert.rejects(service.executeCapture('two', approved.approvalId), (error: unknown) => error instanceof WindowsUiaError && error.status === 403);
    assert.deepEqual(await service.executeCapture('one', approved.approvalId), captureFixture());
    await assert.rejects(service.executeCapture('one', approved.approvalId), (error: unknown) => error instanceof WindowsUiaError && error.status === 403);
    assert.deepEqual(events, ['capture:approved', 'capture:succeeded']);
    const expired = service.approveCapture('one', target.id); now += 20_001;
    await assert.rejects(service.executeCapture('one', expired.approvalId), (error: unknown) => error instanceof WindowsUiaError && error.status === 403);
    const revoked = service.approveCapture('one', target.id);
    assert.equal(service.revokeCapture('two', revoked.approvalId), false);
    assert.equal(service.revokeCapture('one', revoked.approvalId), true);
    await assert.rejects(service.executeCapture('one', revoked.approvalId));
    const invalid = service.approveCapture('one', target.id);
    transport.capture = async () => ({ ...captureFixture(), width: 2 });
    await assert.rejects(service.executeCapture('one', invalid.approvalId), (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOW_CAPTURE_INVALID_RESPONSE');
    const stale = service.approveCapture('one', target.id); await service.listWindows('one');
    await assert.rejects(service.executeCapture('one', stale.approvalId));
  } finally { service.dispose(); }
});

test('mounted capture routes enforce authentication, scoped one-use approval and no-store responses', async () => {
  const store = new Store(':memory:');
  const project = store.createProject('Capture project'), other = store.createProject('Other project');
  const fixture = captureFixture();
  let calls = 0;
  const transport = Object.assign(new FakeTransport(), { capture: async () => { calls++; return fixture; } });
  const service = new WindowsUiaService(transport, 'win32', Date.now,
    event => store.recordWindowsUiaActionEvent(event.projectId, event.action, event.outcome));
  const token = 'capture-api-test-token-with-adequate-length';
  const app = createApi(store, token, undefined, undefined, undefined, undefined, service);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/computer/windows`;
  const otherBase = `/v1/projects/${other.id}/computer/windows`;
  const post = (path: string, body?: unknown) => app.request(path, { method: 'POST', headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    assert.equal((await app.request(`${base}/captures`, { method: 'POST' })).status, 401);
    const listing = await (await post(base)).json() as { windows: Array<{ id: string }> };
    const id = listing.windows[0]!.id;
    assert.equal((await post(`${otherBase}/${id}/capture-approvals`, {})).status, 404);
    assert.equal((await post(`${base}/${id}/capture-approvals`, { target: 'unexpected' })).status, 400);
    const grant = await post(`${base}/${id}/capture-approvals`, {});
    assert.equal(grant.status, 201);
    assert.match(grant.headers.get('cache-control') ?? '', /no-store/u);
    const { approvalId } = await grant.json() as { approvalId: string };
    assert.equal((await post(`${base}/captures`, { approvalId, extra: true })).status, 400);
    assert.equal((await post(`${otherBase}/captures`, { approvalId })).status, 403);
    assert.equal(calls, 0);
    const captured = await post(`${base}/captures`, { approvalId });
    assert.equal(captured.status, 200);
    assert.match(captured.headers.get('cache-control') ?? '', /no-store/u);
    assert.equal(captured.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(await captured.json(), fixture);
    assert.equal(calls, 1);
    assert.equal((await post(`${base}/captures`, { approvalId })).status, 403);
    const second = await post(`${base}/${id}/capture-approvals`, {});
    const revokedId = (await second.json() as { approvalId: string }).approvalId;
    const revoke = (path: string) => app.request(path, { method: 'DELETE', headers });
    assert.deepEqual(await (await revoke(`${otherBase}/capture-approvals/${revokedId}`)).json(), { revoked: false });
    assert.deepEqual(await (await revoke(`${base}/capture-approvals/${revokedId}`)).json(), { revoked: true });
    assert.equal((await post(`${base}/captures`, { approvalId: revokedId })).status, 403);
    assert.equal(calls, 1);
    const records = store.events(project.id, 0, 100);
    const events = JSON.stringify(records);
    assert.ok(events.includes('capture'));
    assert.ok(!events.includes(fixture.data), 'audit events never persist screenshot bytes');
    // UUID metadata can coincidentally contain the short numeric HWND. Check the
    // actual audit payload contract so this privacy assertion cannot flake.
    const auditPayloads = records.filter(event => event.type === 'computer.uia-action').map(event => event.payload);
    assert.ok(auditPayloads.length > 0);
    for (const payload of auditPayloads) {
      assert.ok(payload && typeof payload === 'object');
      assert.deepEqual(Object.keys(payload).sort(), ['action', 'outcome']);
    }
  } finally { app.dispose(); store.close(); }
});

test('Windows UIA target grants are opaque, project scoped, short lived, and hide native process identity', async () => {
  const transport = new FakeTransport();
  let now = 1000;
  const service = new WindowsUiaService(transport, 'win32', () => now);
  try {
    assert.deepEqual(service.status(), { available: true, actionApprovalRequired: true, interactiveSessionRequired: true });
    const listed = await service.listWindows('project-one');
    assert.equal(listed.windows.length, 1);
    const target = listed.windows[0]!;
    assert.deepEqual(target, { id: target.id, processName: 'notepad.exe', title: 'Notes.txt - Notepad', foreground: true });
    assert.match(target.id, /^[0-9a-f-]{36}$/i);
    assert.equal(JSON.stringify(target).includes('hwnd'), false);
    assert.equal(JSON.stringify(target).includes('987'), false);

    await assert.rejects(service.inspect('project-two', target.id), (error: unknown) =>
      error instanceof WindowsUiaError && error.status === 404 && error.code === 'WINDOWS_UIA_TARGET_NOT_FOUND');
    assert.equal(transport.inspectTargets.length, 0, 'a project mismatch never reaches native IPC');

    const inspected = await service.inspect('project-one', target.id);
    assert.equal(inspected.nodes.length, 1);
    assert.equal('processId' in inspected.nodes[0]!, false, 'native PIDs are used for validation but are not returned to the web client');
    assert.deepEqual(transport.inspectTargets[0], nativeWindow.identity);

    now += 60_001;
    await assert.rejects(service.inspect('project-one', target.id), (error: unknown) =>
      error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_TARGET_NOT_FOUND');
  } finally { service.dispose(); }
});

test('Windows UIA service fails closed for unsupported hosts and malformed or cross-process native results', async () => {
  const unsupported = new WindowsUiaService(new FakeTransport(), 'linux');
  assert.deepEqual(unsupported.status(), { available: false, reason: 'WINDOWS_UIA_UNSUPPORTED', actionApprovalRequired: true, interactiveSessionRequired: true });
  await assert.rejects(unsupported.listWindows('project-one'), (error: unknown) =>
    error instanceof WindowsUiaError && error.status === 501);

  const transport = new FakeTransport();
  const service = new WindowsUiaService(transport, 'win32');
  try {
    transport.enumerateResult = { windows: [{ ...nativeWindow, identity: { ...nativeWindow.identity, process_id: 0 } }], truncated: false };
    await assert.rejects(service.listWindows('project-one'), (error: unknown) =>
      error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_INVALID_RESPONSE');

    transport.enumerateResult = { windows: [nativeWindow], truncated: false };
    const target = (await service.listWindows('project-one')).windows[0]!;
    transport.inspectResult = { ...nativeTree, nodes: [{ ...nativeTree.nodes[0], processId: 999 }] };
    await assert.rejects(service.inspect('project-one', target.id), (error: unknown) =>
      error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_FOREIGN_PROCESS_DATA');
  } finally { service.dispose(); }
});

test('Windows UIA inspection propagates the authenticated request cancellation signal', async () => {
  const transport = new FakeTransport();
  const service = new WindowsUiaService(transport, 'win32');
  try {
    const target = (await service.listWindows('project-one')).windows[0]!;
    transport.inspectOperation = signal => new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      if (signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
    });
    const controller = new AbortController();
    const inspection = service.inspect('project-one', target.id, controller.signal);
    controller.abort();
    await assert.rejects(inspection, /aborted/);
  } finally { service.dispose(); }
});

test('Windows UIA actions require a project-scoped one-use approval bound to an exact typed action', async () => {
  const transport = new FakeTransport();
  let now = 10_000;
  const service = new WindowsUiaService(transport, 'win32', () => now);
  try {
    const target = (await service.listWindows('project-one')).windows[0]!;
    const action: WindowsUiaAction = { kind: 'set-value', controlType: 50004, automationId: 'Editor', expectedName: 'Text Editor', expectedBounds: { left: 0, top: 0, right: 800, bottom: 600 }, value: 'ECHA local test' };
    await assert.rejects(Promise.resolve().then(() => service.approveAction('project-one', target.id, { ...action, controlType: 50000 })),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_INVALID');
    await assert.rejects(Promise.resolve().then(() => service.approveAction('project-one', target.id, {
      ...action, expectedBounds: { left: 10, top: 0, right: 10, bottom: 100 },
    })), (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_INVALID');

    const approval = service.approveAction('project-one', target.id, action);
    assert.equal(approval.expiresInSeconds, 20);
    await assert.rejects(service.executeAction('project-two', approval.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');
    assert.equal(transport.actionCalls.length, 0, 'a project mismatch never reaches native IPC');

    assert.deepEqual(await service.executeAction('project-one', approval.approvalId), { kind: 'set-value', performed: true });
    assert.deepEqual(transport.actionCalls[0], { target: nativeWindow.identity, action });
    await assert.rejects(service.executeAction('project-one', approval.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');

    const expiring = service.approveAction('project-one', target.id, { kind: 'invoke', controlType: 50000, automationId: 'Save', expectedName: 'Save', expectedBounds: { left: 0, top: 0, right: 80, bottom: 24 } });
    now += 20_001;
    await assert.rejects(service.executeAction('project-one', expiring.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');
    assert.equal(transport.actionCalls.length, 1, 'an expired approval never reaches native IPC');
  } finally { service.dispose(); }
});

test('Windows UIA action cancellation never replays a consumed approval and reports uncertain dispatch', async () => {
  const transport = new FakeTransport();
  const outcomes: string[] = [];
  const service = new WindowsUiaService(transport, 'win32', Date.now, event => outcomes.push(event.outcome));
  try {
    const target = (await service.listWindows('project-one')).windows[0]!;
    const action = { kind: 'invoke', controlType: 50000, automationId: 'Save', expectedName: 'Save', expectedBounds: { left: 0, top: 0, right: 80, bottom: 24 } } as const;
    const before = service.approveAction('project-one', target.id, action);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await assert.rejects(service.executeAction('project-one', before.approvalId, alreadyAborted.signal),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED');
    assert.equal(outcomes.at(-1), 'cancelled', 'pre-dispatch cancellation is recorded without including entered content');
    assert.equal(transport.actionCalls.length, 0, 'pre-dispatch cancellation does not start a native worker');
    await assert.rejects(service.executeAction('project-one', before.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');

    transport.actionOperation = signal => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      if (signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
    });
    const after = service.approveAction('project-one', target.id, action);
    const controller = new AbortController();
    const executing = service.executeAction('project-one', after.approvalId, controller.signal);
    controller.abort();
    await assert.rejects(executing, (error: unknown) =>
      error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
    await assert.rejects(service.executeAction('project-one', after.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');
    assert.equal(transport.actionCalls.length, 1);
  } finally { service.dispose(); }
});

test('Windows UIA approval revocation is enforced server-side and native uncertainty cannot invite a retry', async () => {
  const transport = new FakeTransport();
  const audit: string[] = [];
  const service = new WindowsUiaService(transport, 'win32', Date.now, event => audit.push(event.outcome));
  try {
    const target = (await service.listWindows('project-one')).windows[0]!;
    const action = { kind: 'set-value', controlType: 50030, automationId: '', expectedName: 'Text Editor', expectedBounds: { left: 0, top: 0, right: 800, bottom: 600 }, value: 'private test text' } as const;
    const approval = service.approveAction('project-one', target.id, action);
    assert.equal(service.revokeAction('project-two', approval.approvalId), false);
    assert.equal(service.revokeAction('project-one', approval.approvalId), true);
    assert.equal(audit.at(-1), 'revoked');
    assert.equal(service.revokeAction('project-one', approval.approvalId), false);
    await assert.rejects(service.executeAction('project-one', approval.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID');

    const uncertain = service.approveAction('project-one', target.id, action);
    transport.actionOperation = async () => { throw new WindowsUiaError(409, 'UIA_ACTION_OUTCOME_UNKNOWN'); };
    await assert.rejects(service.executeAction('project-one', uncertain.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
    assert.equal(audit.at(-1), 'outcome-unknown');

    const foreground = service.approveAction('project-one', target.id, { kind: 'invoke', controlType: 50000, automationId: 'save', expectedName: 'Save', expectedBounds: { left: 0, top: 0, right: 80, bottom: 24 } });
    transport.actionOperation = async () => { throw new WindowsUiaError(409, 'UIA_ACTION_FOREGROUND_TIMEOUT'); };
    await assert.rejects(service.executeAction('project-one', foreground.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_ACTION_FOREGROUND_TIMEOUT');

    const staleTarget = (await service.listWindows('project-one')).windows[0]!;
    const staleApproval = service.approveAction('project-one', staleTarget.id, action);
    await service.listWindows('project-one');
    await assert.rejects(service.executeAction('project-one', staleApproval.approvalId),
      (error: unknown) => error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_APPROVAL_INVALID',
      'refreshing targets revokes approvals attached to the expired target');
  } finally { service.dispose(); }
});

test('Windows UIA routes require ECHA bearer authentication and scope ephemeral targets to a project', async () => {
  const token = 'windows-uia-test-local-auth-token-with-adequate-length';
  const store = new Store(':memory:');
  const project = store.createProject('UIA project');
  const otherProject = store.createProject('Other project');
  const transport = new FakeTransport();
  const service = new WindowsUiaService(transport, 'win32');
  const app = createApi(store, token, undefined, undefined, undefined, undefined, service);
  const base = `/v1/projects/${project.id}/computer/windows`;
  const headers = { authorization: `Bearer ${token}` };
  try {
    assert.equal((await app.request('/v1/system/windows-uia/status')).status, 401);
    assert.equal((await app.request(base, { method: 'POST' })).status, 401);
    assert.equal(transport.enumerateCalls, 0);

    const status = await app.request('/v1/system/windows-uia/status', { headers });
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { available: true, actionApprovalRequired: true, interactiveSessionRequired: true });

    const listed = await app.request(base, { method: 'POST', headers });
    assert.equal(listed.status, 200);
    assert.equal(listed.headers.get('cache-control'), 'no-store');
    const body = await listed.json() as { windows: Array<{ id: string; processName: string; title: string }> };
    const selected = body.windows[0]!;
    assert.equal(selected.processName, 'notepad.exe');
    assert.equal(JSON.stringify(body).includes('987'), false);
    assert.equal(JSON.stringify(body).includes('creation_time'), false);

    const inspected = await app.request(`${base}/${selected.id}/tree`, { method: 'POST', headers });
    assert.equal(inspected.status, 200);
    const treeBody = await inspected.json() as { tree: { nodes: Array<Record<string, unknown>> } };
    assert.equal(treeBody.tree.nodes.length, 1);
    assert.equal('processId' in treeBody.tree.nodes[0]!, false);
    assert.equal('hwnd' in treeBody.tree.nodes[0]!, false);

    const action = { kind: 'set-value', controlType: 50004, automationId: 'Editor', expectedName: 'Text Editor', expectedBounds: { left: 0, top: 0, right: 800, bottom: 600 }, value: 'local test only' };
    const actionHeaders = { ...headers, 'content-type': 'application/json' };
    assert.equal((await app.request(`${base}/${selected.id}/action-approvals`, { method: 'POST', body: JSON.stringify({ action }), headers: { 'content-type': 'application/json' } })).status, 401);
    assert.equal((await app.request(`/v1/projects/${project.id}/computer/windows/action-approvals/not-authorized`, { method: 'DELETE' })).status, 401);
    const crossProjectApproval = await app.request(`/v1/projects/${otherProject.id}/computer/windows/${selected.id}/action-approvals`,
      { method: 'POST', body: JSON.stringify({ action }), headers: actionHeaders });
    assert.equal(crossProjectApproval.status, 404);
    assert.equal(transport.actionCalls.length, 0, 'project mismatch never reaches native IPC');

    const revocable = await app.request(`${base}/${selected.id}/action-approvals`, { method: 'POST', body: JSON.stringify({ action }), headers: actionHeaders });
    const revokeId = (await revocable.json() as { approvalId: string }).approvalId;
    const revoked = await app.request(`/v1/projects/${project.id}/computer/windows/action-approvals/${revokeId}`, { method: 'DELETE', headers });
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { revoked: true });
    const deniedAfterRevoke = await app.request(`${base}/actions`, { method: 'POST', body: JSON.stringify({ approvalId: revokeId }), headers: actionHeaders });
    assert.equal(deniedAfterRevoke.status, 403, 'a revoked server-side approval cannot be replayed');
    const granted = await app.request(`${base}/${selected.id}/action-approvals`, { method: 'POST', body: JSON.stringify({ action }), headers: actionHeaders });
    assert.equal(granted.status, 201);
    assert.equal(granted.headers.get('cache-control'), 'no-store');
    const approval = await granted.json() as { approvalId: string };
    assert.match(approval.approvalId, /^[0-9a-f-]{36}$/i);
    const performed = await app.request(`${base}/actions`, { method: 'POST', body: JSON.stringify({ approvalId: approval.approvalId }), headers: actionHeaders });
    assert.equal(performed.status, 200);
    assert.deepEqual(await performed.json(), { kind: 'set-value', performed: true });
    assert.equal(transport.actionCalls.length, 1);
    assert.equal(JSON.stringify(store.events(project.id, 0, 100)).includes('local test only'), false, 'approved text is not persisted in event payloads');
    assert.equal((await app.request(`${base}/actions`, { method: 'POST', body: JSON.stringify({ approvalId: approval.approvalId }), headers: actionHeaders })).status, 403);

    const crossProject = await app.request(`/v1/projects/${otherProject.id}/computer/windows/${selected.id}/tree`, { method: 'POST', headers });
    assert.equal(crossProject.status, 404);
    assert.equal(transport.inspectTargets.length, 1, 'cross-project selection does not spawn a UIA worker');
    const missingProject = await app.request('/v1/projects/not-a-project/computer/windows', { method: 'POST', headers });
    assert.equal(missingProject.status, 404);
  } finally { app.dispose(); store.close(); }
});
