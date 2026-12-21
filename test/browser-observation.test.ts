import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserElementObserver, BrowserObservationError } from '../src/browser-observation.js';

type NodeState = { id: string; connected: boolean; summary: {
  connected: true; elementId: string; tag: string; role: string; label: string; text: string; disabled: boolean;
  form: { action: string; method: string; enctype: string; target: string } | null;
  field: { name: string; type: string; disabled: boolean; readOnly: boolean } | null;
  submitter: { tag: string; type: string; disabled: boolean; hasFormAction: boolean; hasFormMethod: boolean; hasFormEnctype: boolean; hasFormTarget: boolean } | null;
  link: { href: string; target: string; hasDownload: boolean; downloadName: string } | null;
} };

class FakeCdp {
  readonly commands: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = [];
  current: NodeState = node('node-1', 'button', 'Continue');
  count = 1;
  invalidSelector = false;
  failValidationWith?: string;
  observeSequence: NodeState[] = [];
  readonly replacementTargets = new Map<string, NodeState>();
  dispatchResult: Record<string, unknown> = { status: 'dispatched' };
  readonly submissions: Array<{ objectId: string; args: Array<Record<string, unknown>>; functionDeclaration: string }> = [];
  fileUploadPreflightResult: Record<string, unknown> = { status: 'ready' };
  fileUploadResult: Record<string, unknown> = { status: 'dispatched' };
  readonly fileUploadPreflights: Array<{ objectId: string; args: Array<Record<string, unknown>>; functionDeclaration: string }> = [];
  readonly fileUploads: Array<{ objectId: string; args: Array<Record<string, unknown>>; functionDeclaration: string }> = [];
  readonly stagedFiles: Array<{ objectId?: string; nodeId?: number; backendNodeId?: number; files: string[] }> = [];
  fileInputNodeId = 71;
  fileInputBackendNodeId = 72;
  fileInfoPath?: string;
  failFileUploadWith?: string;
  abortAfterFileSet?: AbortController;
  navigationResult: Record<string, unknown> = { status: 'dispatched' };
  readonly navigations: Array<{ objectId: string; args: Array<Record<string, unknown>>; functionDeclaration: string }> = [];
  private next = 1;
  private readonly wrappers = new Map<string, { state: string; target?: NodeState }>();
  private readonly nodes = new Map<string, NodeState>();

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    this.commands.push({ method, params, sessionId });
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 77 };
    if (method === 'Runtime.evaluate') {
      const wrapperId = `wrapper-${this.next++}`;
      const state = this.invalidSelector ? 'invalid' : this.count === 0 ? 'missing' : this.count !== 1 ? 'ambiguous' : 'ok';
      const target = this.observeSequence.shift() ?? this.current;
      this.wrappers.set(wrapperId, { state, ...(state === 'ok' ? { target } : {}) });
      return { result: { type: 'object', objectId: wrapperId } };
    }
    if (method === 'Runtime.getProperties') {
      const wrapper = this.wrappers.get(String(params.objectId));
      if (!wrapper) throw new Error('unknown wrapper');
      const result: Array<Record<string, unknown>> = [
        { name: 'state', value: { type: 'string', value: wrapper.state } }
      ];
      if (wrapper.target) {
        const objectId = `node-${this.next++}`;
        this.nodes.set(objectId, wrapper.target);
        result.push({ name: 'node', value: { type: 'object', subtype: 'node', objectId } });
      }
      return { result };
    }
    if (method === 'Runtime.callFunctionOn') {
      const declaration = String(params.functionDeclaration);
      if (declaration.includes('echa:resolve-reviewed-file-object')) {
        return { result: { type: 'object', subtype: 'file', objectId: 'selected-file-1' } };
      }
      if (declaration.includes('echa:submit-reviewed-form')) {
        this.submissions.push({ objectId: String(params.objectId), args: params.arguments as Array<Record<string, unknown>>,
          functionDeclaration: declaration });
        const policy = JSON.parse(String((params.arguments as Array<Record<string, unknown>>)[2]?.value)) as {
          reviewed: { formId: string };
        };
        const replacement = this.replacementTargets.get(policy.reviewed.formId);
        if (replacement?.id === policy.reviewed.formId) return { result: { value: { status: 'stale', reason: 'replaced' } } };
        return { result: { value: this.dispatchResult } };
      }
      if (declaration.includes('echa:review-file-upload-preflight')) {
        this.fileUploadPreflights.push({ objectId: String(params.objectId), args: params.arguments as Array<Record<string, unknown>>,
          functionDeclaration: declaration });
        return { result: { value: this.fileUploadPreflightResult } };
      }
      if (declaration.includes('echa:submit-reviewed-file-upload')) {
        this.fileUploads.push({ objectId: String(params.objectId), args: params.arguments as Array<Record<string, unknown>>,
          functionDeclaration: declaration });
        if (this.failFileUploadWith) {
          const message = this.failFileUploadWith;
          this.failFileUploadWith = undefined;
          throw new Error(message);
        }
        return { result: { value: this.fileUploadResult } };
      }
      if (declaration.includes('echa:navigate-reviewed-link')) {
        this.navigations.push({ objectId: String(params.objectId), args: params.arguments as Array<Record<string, unknown>>,
          functionDeclaration: declaration });
        if (this.failValidationWith) {
          const message = this.failValidationWith;
          this.failValidationWith = undefined;
          throw new Error(message);
        }
        return { result: { value: this.navigationResult } };
      }
      if (this.failValidationWith) {
        const message = this.failValidationWith;
        this.failValidationWith = undefined;
        throw new Error(message);
      }
      const target = this.nodes.get(String(params.objectId));
      if (!target) throw new Error('unknown node');
      if (declaration.includes('echa:observe-element')) return { result: { value: target.summary } };
      if (declaration.includes('echa:validate-observation')) {
        if (!target.connected) return { result: { value: { status: 'stale', reason: 'detached' } } };
        const expected = (params.arguments as Array<{ value?: unknown }> | undefined)?.[0]?.value;
        const expectedSummary = typeof expected === 'string' ? JSON.parse(expected) : undefined;
        if (JSON.stringify(target.summary) !== JSON.stringify(expectedSummary)) {
          return { result: { value: { status: 'stale', reason: 'changed' } } };
        }
        return { result: { value: { status: 'current' } } };
      }
      throw new Error('unexpected function call');
    }
    if (method === 'Runtime.releaseObject' || method === 'Runtime.releaseObjectGroup') return {};
    if (method === 'DOM.describeNode') return { node: { nodeId: this.fileInputNodeId, backendNodeId: this.fileInputBackendNodeId } };
    if (method === 'DOM.getFileInfo') return { path: this.fileInfoPath ?? this.stagedFiles.at(-1)?.files[0] };
    if (method === 'DOM.setFileInputFiles') {
      this.stagedFiles.push({ ...(typeof params.objectId === 'string' ? { objectId: params.objectId } : {}),
        ...(typeof params.nodeId === 'number' ? { nodeId: params.nodeId } : {}),
        ...(typeof params.backendNodeId === 'number' ? { backendNodeId: params.backendNodeId } : {}),
        files: Array.isArray(params.files) ? params.files.map(String) : [] });
      this.abortAfterFileSet?.abort();
      return {};
    }
    throw new Error(`unexpected CDP method ${method}`);
  }
}

class ShadowFakeCdp {
  readonly commands: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = [];
  state: 'ok' | 'missing' | 'ambiguous' | 'limit' | 'shadow-root-unavailable' = 'ok';
  validation: Record<string, unknown> = { status: 'current', element: { tag: 'button', role: 'button', label: 'Open result', text: 'Visible shadow result' } };
  summary = { tag: 'button', role: 'button', label: 'Open result', text: 'Visible shadow result' };
  private next = 1;
  private readonly wrappers = new Set<string>();

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string,
    options?: { signal?: AbortSignal }): Promise<Record<string, unknown>> {
    this.commands.push({ method, params, sessionId });
    if (options?.signal?.aborted) throw new Error('CDP command aborted');
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 77 };
    if (method === 'Runtime.evaluate') {
      assert.match(String(params.expression), /echa:observe-open-shadow-path/u);
      const wrapper = `shadow-wrapper-${this.next++}`;
      this.wrappers.add(wrapper);
      return { result: { type: 'object', objectId: wrapper } };
    }
    if (method === 'Runtime.getProperties') {
      const wrapper = String(params.objectId);
      assert.equal(this.wrappers.has(wrapper), true);
      const result: Array<Record<string, unknown>> = [{ name: 'state', value: { type: 'string', value: this.state } }];
      if (this.state === 'ok') {
        const selectors = JSON.parse(String((this.commands.find(command => command.method === 'Runtime.evaluate')?.params.expression as string)
          .match(/const selectors = (\{.*?\}); const findUnique/u)?.[1] ?? '{"hosts":[]}')) as { hosts: string[] };
        for (let index = 0; index < selectors.hosts.length; index++) {
          result.push({ name: `host${index}`, value: { type: 'object', subtype: 'node', objectId: `shadow-host-${index}` } });
          result.push({ name: `root${index}`, value: { type: 'object', subtype: 'node', objectId: `shadow-root-${index}` } });
        }
        result.push({ name: 'target', value: { type: 'object', subtype: 'node', objectId: 'shadow-target' } });
        for (const [name, value] of Object.entries(this.summary)) result.push({ name, value: { type: 'string', value } });
      }
      return { result };
    }
    if (method === 'Runtime.callFunctionOn') {
      assert.match(String(params.functionDeclaration), /echa:validate-open-shadow-path/u);
      return { result: { value: this.validation } };
    }
    if (method === 'Runtime.releaseObject' || method === 'Runtime.releaseObjectGroup') return {};
    throw new Error(`unexpected CDP method ${method}`);
  }
}

function node(id: string, tag: string, text: string): NodeState {
  return { id, connected: true, summary: { connected: true, elementId: id, tag, role: '', label: '', text, disabled: false,
    form: null, field: null, submitter: null, link: null } };
}

function linkNode(id = 'resultLink', href = 'http://127.0.0.1:4100/result', target = '', hasDownload = false): NodeState {
  const anchor = node(id, 'a', 'Open result');
  anchor.summary.link = { href, target, hasDownload, downloadName: '' };
  return anchor;
}

function formControlNodes(): [NodeState, NodeState, NodeState] {
  const form = node('contactForm', 'form', '');
  form.summary.form = { action: 'http://127.0.0.1:4100/submit', method: 'POST', enctype: 'application/x-www-form-urlencoded', target: '' };
  const field = node('emailField', 'input', '');
  field.summary.field = { name: 'email', type: 'text', disabled: false, readOnly: false };
  const submitter = node('submitButton', 'button', 'Send');
  submitter.summary.submitter = { tag: 'button', type: 'submit', disabled: false,
    hasFormAction: false, hasFormMethod: false, hasFormEnctype: false, hasFormTarget: false };
  return [form, field, submitter];
}

function fileUploadNodes(overrides: {
  form?: Partial<NonNullable<NodeState['summary']['form']>>;
  field?: Partial<NonNullable<NodeState['summary']['field']>>;
  submitter?: Partial<NonNullable<NodeState['summary']['submitter']>>;
} = {}): [NodeState, NodeState, NodeState] {
  const form = node('uploadForm', 'form', '');
  form.summary.form = { action: 'http://127.0.0.1:4100/upload', method: 'POST', enctype: 'multipart/form-data', target: '',
    ...overrides.form };
  const field = node('fileInput', 'input', '');
  field.summary.field = { name: 'document', type: 'file', disabled: false, readOnly: false, ...overrides.field };
  const submitter = node('uploadButton', 'button', 'Upload');
  submitter.summary.submitter = { tag: 'button', type: 'submit', disabled: false,
    hasFormAction: false, hasFormMethod: false, hasFormEnctype: false, hasFormTarget: false, ...overrides.submitter };
  return [form, field, submitter];
}

const reviewedFileUpload = {
  formId: 'uploadForm',
  inputId: 'fileInput',
  fieldName: 'document',
  submitterId: 'uploadButton',
  actionUrl: 'http://127.0.0.1:4100/upload',
  fileName: 'sample.csv',
  fileSize: 24,
  mediaType: 'text/csv' as const
};

async function createObserver(fake: FakeCdp, token = 'document-1') {
  return BrowserElementObserver.create(fake as never, 'session-1', 'frame-1', token);
}

async function createShadowObserver(fake: ShadowFakeCdp, token = 'document-1') {
  return BrowserElementObserver.create(fake as never, 'session-1', 'frame-1', token);
}

test('open-shadow observations are bounded, scoped, opaque, single-use, and read-only', async () => {
  const fake = new ShadowFakeCdp();
  const observer = await createShadowObserver(fake);
  const observed = await observer.observeOpenShadowPath(['echa-shell', 'echa-menu'], 'button.primary');

  assert.deepEqual(observed.element, { tag: 'button', role: 'button', label: 'Open result', text: 'Visible shadow result' });
  assert.match(observed.handle, /^[0-9a-f-]{36}$/u);
  assert.equal(JSON.stringify(observed).includes('shadow-target'), false);
  const expression = String(fake.commands.find(command => command.method === 'Runtime.evaluate')?.params.expression);
  assert.doesNotMatch(expression, /pierce|querySelectorAll|:has\(/iu);
  assert.match(expression, /maxNodes = 512/u);
  const beforeRead = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;
  assert.deepEqual(await observer.navigateReviewedLink(observed.handle, 'document-1', {
    anchorId: 'open-result', destinationUrl: 'https://example.test/'
  }), { status: 'policy-blocked', reason: 'invalid-handle' });
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, beforeRead,
    'a shadow observation identity is not accepted by reviewed navigation');
  assert.deepEqual(await observer.validateAndReadOpenShadowObservation(observed.handle, 'document-1'), {
    status: 'current', element: fake.summary
  });
  await assert.rejects(observer.validateAndReadOpenShadowObservation(observed.handle, 'document-1'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  const validation = fake.commands.find(command => command.method === 'Runtime.callFunctionOn');
  assert.equal((validation?.params.arguments as Array<Record<string, unknown>>).length, 5,
    'two host/root identity pairs and a selector description are checked together');
  await observer.close();
});

test('closed or unavailable roots, ambiguous paths, oversized walks, and unsafe selectors fail closed', async () => {
  const fake = new ShadowFakeCdp();
  const observer = await createShadowObserver(fake);
  fake.state = 'shadow-root-unavailable';
  await assert.rejects(observer.observeOpenShadowPath(['closed-panel'], 'button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'shadow-root-unavailable');
  fake.state = 'ambiguous';
  await assert.rejects(observer.observeOpenShadowPath(['.duplicate-host'], 'button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'target-ambiguous');
  fake.state = 'limit';
  await assert.rejects(observer.observeOpenShadowPath(['large-host'], 'button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-limit');
  fake.state = 'ok';
  const before = fake.commands.length;
  await assert.rejects(observer.observeOpenShadowPath(['host:has(*)'], 'button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'invalid-selector');
  await assert.rejects(observer.observeOpenShadowPath(['a', 'b', 'c', 'd', 'e'], 'button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'invalid-selector');
  assert.equal(fake.commands.length, before, 'unsafe and over-depth selectors are rejected before CDP evaluation');
  await observer.close();
});

test('open-shadow handles detect changed roots and documents, and cancellation releases identities', async () => {
  const fake = new ShadowFakeCdp();
  const observer = await createShadowObserver(fake);
  const changed = await observer.observeOpenShadowPath(['echa-shell'], 'button');
  fake.validation = { status: 'stale', reason: 'changed' };
  assert.deepEqual(await observer.validateAndReadOpenShadowObservation(changed.handle, 'document-1'), {
    status: 'stale', reason: 'changed'
  });

  const documentChanged = await observer.observeOpenShadowPath(['echa-shell'], 'button');
  const beforeDocumentRead = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;
  assert.deepEqual(await observer.validateAndReadOpenShadowObservation(documentChanged.handle, 'document-2'), {
    status: 'stale', reason: 'document-changed'
  });
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, beforeDocumentRead);

  const cancelled = await observer.observeOpenShadowPath(['echa-shell'], 'button');
  const controller = new AbortController();
  controller.abort();
  const beforeCancelledRead = fake.commands.length;
  await assert.rejects(observer.validateAndReadOpenShadowObservation(cancelled.handle, 'document-1', controller.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError');
  assert.equal(fake.commands.slice(beforeCancelledRead).some(command => command.method === 'Runtime.callFunctionOn'), false);
  assert.ok(fake.commands.slice(beforeCancelledRead).some(command => command.method === 'Runtime.releaseObject'));
  await observer.close();
});

test('isolated-world observation returns bounded safe metadata and consumes opaque handles once', async () => {
  const fake = new FakeCdp();
  fake.current.summary = { ...fake.current.summary, text: 'Continue', label: 'Next step' };
  const observer = await createObserver(fake);
  const observed = await observer.observe('button.primary');

  assert.deepEqual(observed.element, { tag: 'button', role: '', label: 'Next step', text: 'Continue', disabled: false });
  assert.match(observed.handle, /^[0-9a-f-]{36}$/u);
  assert.equal(observed.handle.includes('node-'), false);
  assert.deepEqual(await observer.validateAndConsume(observed.handle, 'document-1'), { status: 'current' });
  await assert.rejects(observer.validateAndConsume(observed.handle, 'document-1'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');

  const world = fake.commands.find(command => command.method === 'Page.createIsolatedWorld');
  assert.equal(world?.params.frameId, 'frame-1');
  assert.equal(world?.params.grantUniveralAccess, false);
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, 2);
  assert.equal(fake.commands.some(command => command.method.startsWith('Input.')), false);
  await observer.close();
});

test('a detached element is stale after rerender and recovery requires a fresh observation', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const old = fake.current;
  const first = await observer.observe('#continue');
  old.connected = false;
  fake.current = node('node-2', 'button', 'Continue');

  assert.deepEqual(await observer.validateAndConsume(first.handle, 'document-1'), { status: 'stale', reason: 'detached' });
  const fresh = await observer.observe('#continue');
  assert.notEqual(fresh.handle, first.handle);
  assert.deepEqual(await observer.validateAndConsume(fresh.handle, 'document-1'), { status: 'current' });
  assert.equal(fake.commands.filter(command => command.method.startsWith('Input.')).length, 0,
    'stale recovery never performs an automatic or repeated click');
  await observer.close();
});

test('a changed target snapshot is rejected instead of reusing the old observation', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const observed = await observer.observe('button');
  fake.current.summary.text = 'Delete account';

  assert.deepEqual(await observer.validateAndConsume(observed.handle, 'document-1'), { status: 'stale', reason: 'changed' });
  assert.equal(fake.commands.some(command => command.method.startsWith('Input.')), false);
  await observer.close();
});

test('a document change consumes the handle without issuing a DOM action or validation call', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const observed = await observer.observe('button');
  const before = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;

  assert.deepEqual(await observer.validateAndConsume(observed.handle, 'document-2'), {
    status: 'stale', reason: 'document-changed'
  });
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, before);
  await assert.rejects(observer.validateAndConsume(observed.handle, 'document-2'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  await observer.close();
});

test('missing, ambiguous and invalid CSS targets fail closed with distinct outcomes', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.count = 0;
  await assert.rejects(observer.observe('#missing'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'target-not-found');
  fake.count = 2;
  await assert.rejects(observer.observe('.duplicate'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'target-ambiguous');
  fake.count = 1;
  fake.invalidSelector = true;
  await assert.rejects(observer.observe('['),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'invalid-selector');
  const before = fake.commands.length;
  await assert.rejects(observer.observe(`button\u0000`),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'invalid-selector');
  assert.equal(fake.commands.length, before, 'control characters are rejected before reaching the page');
  await observer.close();
});

test('pending observation count is bounded and close releases the isolated object group', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  for (let index = 0; index < 24; index++) await observer.observe(`#target-${index}`);
  await assert.rejects(observer.observe('#overflow'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-limit');
  await observer.close();
  assert.equal(fake.commands.some(command => command.method === 'Runtime.releaseObjectGroup'), true);
  await assert.rejects(observer.observe('button'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
});

test('cancellation consumes and releases the observed target without dispatching an action', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const observed = await observer.observe('button');
  const controller = new AbortController();
  controller.abort();
  const before = fake.commands.length;

  await assert.rejects(observer.validateAndConsume(observed.handle, 'document-1', controller.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError');
  assert.equal(fake.commands.slice(before).some(command => command.method === 'Runtime.callFunctionOn'), false);
  assert.equal(fake.commands.slice(before).some(command => command.method === 'Runtime.releaseObject'), true);
  await assert.rejects(observer.validateAndConsume(observed.handle, 'document-1'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  await observer.close();
});

test('navigation-invalidated CDP object handles are reported as stale context', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const observed = await observer.observe('button');
  fake.failValidationWith = 'Cannot find context with specified id';

  assert.deepEqual(await observer.validateAndConsume(observed.handle, 'document-1'), {
    status: 'stale', reason: 'context-lost'
  });
  await observer.close();
});

test('atomic reviewed submit binds all three observed objects and returns only a bounded success tag', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form, field, submitter] = formControlNodes();
  fake.observeSequence = [form, field, submitter];
  const observedForm = await observer.observe('#contactForm');
  const observedField = await observer.observe('#emailField');
  const observedSubmitter = await observer.observe('#submitButton');
  const runtimeCallsBefore = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;
  const actionUrl = 'http://127.0.0.1:4100/submit';
  const fieldValue = 'person@example.test';

  const result = await observer.submitReviewedForm(observedForm.handle, observedField.handle, observedSubmitter.handle,
    'document-1', { formId: 'contactForm', submitterId: 'submitButton', actionUrl, fieldName: 'email', fieldValue });

  assert.deepEqual(result, { status: 'dispatched' });
  assert.equal(JSON.stringify(result).includes(actionUrl), false);
  assert.equal(JSON.stringify(result).includes(fieldValue), false);
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, runtimeCallsBefore + 1,
    'submission has exactly one Runtime.callFunctionOn after the three read-only observations');
  const invocation = fake.submissions[0];
  assert.ok(invocation);
  assert.equal(invocation.objectId, 'node-2');
  assert.equal(invocation.args[0]?.objectId, 'node-4');
  assert.equal(invocation.args[1]?.objectId, 'node-6');
  const policy = JSON.parse(String(invocation.args[2]?.value)) as { reviewed: Record<string, unknown> };
  assert.deepEqual(policy.reviewed, { formId: 'contactForm', submitterId: 'submitButton', actionUrl,
    fieldName: 'email', fieldValue });
  assert.match(invocation.functionDeclaration, /document\.getElementById\(policy\.reviewed\.formId\) !== form/u);
  assert.match(invocation.functionDeclaration, /document\.getElementById\(policy\.reviewed\.submitterId\) !== submitter/u);
  assert.match(invocation.functionDeclaration, /form\.id !== policy\.reviewed\.formId/u);
  assert.match(invocation.functionDeclaration, /submitter\.id !== policy\.reviewed\.submitterId/u);
  assert.match(invocation.functionDeclaration, /formState\.method !== 'POST'/u);
  assert.match(invocation.functionDeclaration, /formState\.enctype !== 'application\/x-www-form-urlencoded'/u);
  assert.match(invocation.functionDeclaration, /field\.value !== policy\.reviewed\.fieldValue/u);
  assert.match(invocation.functionDeclaration, /field\.form !== form \|\| submitter\.form !== form/u);
  assert.match(invocation.functionDeclaration, /Array\.from\(form\.elements\)/u);
  assert.match(invocation.functionDeclaration, /matchingFields\[0\] !== field/u);
  assert.equal(invocation.functionDeclaration.includes('new FormData('), false,
    'the helper cannot fire a formdata handler after the request fence is armed');
  assert.match(invocation.functionDeclaration, /const finalBinding = checkBindings\(\)/u);
  assert.match(invocation.functionDeclaration, /requestSubmit\.call\(form, submitter\)/u);
  assert.equal(fake.submissions.length, 1);
  for (const handle of [observedForm.handle, observedField.handle, observedSubmitter.handle]) {
    await assert.rejects(observer.validateAndConsume(handle, 'document-1'),
      (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  }
  const released = fake.commands.filter(command => command.method === 'Runtime.releaseObject').map(command => command.params.objectId);
  assert.deepEqual(released.slice(-3), ['node-2', 'node-4', 'node-6']);
  await observer.close();
});

test('atomic submit rejects same-ID replacement and consumes every handle without retry', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form, field, submitter] = formControlNodes();
  fake.observeSequence = [form, field, submitter];
  const observedForm = await observer.observe('#contactForm');
  const observedField = await observer.observe('#emailField');
  const observedSubmitter = await observer.observe('#submitButton');
  const sameIdReplacement = node('contactForm', 'form', 'Replaced form');
  fake.replacementTargets.set('contactForm', sameIdReplacement);
  const result = await observer.submitReviewedForm(observedForm.handle, observedField.handle, observedSubmitter.handle,
    'document-1', { formId: 'contactForm', submitterId: 'submitButton', actionUrl: 'http://127.0.0.1:4100/submit',
      fieldName: 'email', fieldValue: 'person@example.test' });

  assert.deepEqual(result, { status: 'stale', reason: 'replaced' });
  assert.equal(fake.replacementTargets.get('contactForm')?.id, 'contactForm', 'replacement has the original form ID');
  assert.equal(fake.submissions.length, 1, 'a stale operation is never retried');
  for (const handle of [observedForm.handle, observedField.handle, observedSubmitter.handle]) {
    await assert.rejects(observer.validateAndConsume(handle, 'document-1'),
      (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  }
  await observer.close();
});

test('atomic submit policy rejection keeps the reviewed destination and value out of result and error text', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form, field, submitter] = formControlNodes();
  fake.observeSequence = [form, field, submitter];
  const observedForm = await observer.observe('#contactForm');
  const observedField = await observer.observe('#emailField');
  const observedSubmitter = await observer.observe('#submitButton');
  const actionUrl = 'http://127.0.0.1:4100/submit';
  const fieldValue = 'private-value';

  const result = await observer.submitReviewedForm(observedForm.handle, observedField.handle, observedSubmitter.handle,
    'document-1', { formId: 'differentForm', submitterId: 'submitButton', actionUrl, fieldName: 'email', fieldValue });

  assert.deepEqual(result, { status: 'policy-blocked', reason: 'review-mismatch' });
  assert.equal(JSON.stringify(result).includes(actionUrl), false);
  assert.equal(JSON.stringify(result).includes(fieldValue), false);
  assert.equal(fake.submissions.length, 0, 'invalid review data never reaches requestSubmit');
  const released = fake.commands.filter(command => command.method === 'Runtime.releaseObject').map(command => command.params.objectId);
  assert.deepEqual(released.slice(-3), ['node-2', 'node-4', 'node-6']);
  await observer.close();
});

test('atomic submit preserves cancellation and releases all three consumed object IDs', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form, field, submitter] = formControlNodes();
  fake.observeSequence = [form, field, submitter];
  const observedForm = await observer.observe('#contactForm');
  const observedField = await observer.observe('#emailField');
  const observedSubmitter = await observer.observe('#submitButton');
  const controller = new AbortController();
  controller.abort();
  const before = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;

  await assert.rejects(observer.submitReviewedForm(observedForm.handle, observedField.handle, observedSubmitter.handle,
    'document-1', { formId: 'contactForm', submitterId: 'submitButton', actionUrl: 'http://127.0.0.1:4100/submit',
      fieldName: 'email', fieldValue: 'person@example.test' }, controller.signal),
  (error: unknown) => error instanceof Error && error.name === 'AbortError');

  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, before);
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-3).map(command => command.params.objectId),
    ['node-2', 'node-4', 'node-6']);
  assert.equal(fake.submissions.length, 0);
  await observer.close();
});

test('duplicate observation handles are policy-blocked and cannot dispatch a form', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form] = formControlNodes();
  fake.observeSequence = [form];
  const observedForm = await observer.observe('#contactForm');
  const result = await observer.submitReviewedForm(observedForm.handle, observedForm.handle, observedForm.handle,
    'document-1', { formId: 'contactForm', submitterId: 'submitButton', actionUrl: 'http://127.0.0.1:4100/submit',
      fieldName: 'email', fieldValue: 'person@example.test' });

  assert.deepEqual(result, { status: 'policy-blocked', reason: 'invalid-handles' });
  assert.equal(fake.submissions.length, 0);
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-1).map(command => command.params.objectId), ['node-2']);
  await assert.rejects(observer.validateAndConsume(observedForm.handle, 'document-1'),
    (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  await observer.close();
});

test('reviewed value matching summary metadata blocks dispatch and does not enter the result', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const [form, field, submitter] = formControlNodes();
  fake.observeSequence = [form, field, submitter];
  const fieldValue = 'private-value';
  const observedForm = await observer.observe('#contactForm');
  field.summary.label = fieldValue;
  fake.observeSequence = [field, submitter];
  const observedField = await observer.observe('#emailField');
  const observedSubmitter = await observer.observe('#submitButton');

  const result = await observer.submitReviewedForm(observedForm.handle, observedField.handle, observedSubmitter.handle,
    'document-1', { formId: 'contactForm', submitterId: 'submitButton', actionUrl: 'http://127.0.0.1:4100/submit',
      fieldName: 'email', fieldValue });

  assert.deepEqual(result, { status: 'policy-blocked', reason: 'review-mismatch' });
  assert.equal(JSON.stringify(result).includes(fieldValue), false);
  assert.equal(fake.submissions.length, 0);
  await observer.close();
});

test('reviewed file upload sets one staged path and atomically submits the exact observed multipart form', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');
  const stagedPath = 'C:\\Temp\\echa-browser-upload-a1b2\\sample.csv';

  let beforeSubmitCalls = 0;
  const result = await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', reviewedFileUpload, stagedPath, undefined, () => { beforeSubmitCalls++; });

  assert.deepEqual(result, { status: 'dispatched' });
  assert.equal(beforeSubmitCalls, 1, 'the request fence can only be armed after CDP confirms the exact staged file path');
  assert.equal(JSON.stringify(result).includes(stagedPath), false);
  assert.deepEqual(fake.stagedFiles, [{ objectId: 'node-4', files: [stagedPath] }],
    'CDP receives exactly one path for the exact observed isolated-world file-input object');
  const methods = fake.commands.map(command => command.method);
  assert.ok(methods.indexOf('Runtime.callFunctionOn') < methods.indexOf('DOM.setFileInputFiles'));
  assert.ok(methods.indexOf('DOM.setFileInputFiles') < methods.lastIndexOf('Runtime.callFunctionOn'));
  assert.equal(fake.fileUploadPreflights.length, 1);
  assert.equal(fake.fileUploadPreflights[0]?.objectId, 'node-2');
  assert.equal(fake.fileUploadPreflights[0]?.args[0]?.objectId, 'node-4');
  assert.equal(fake.fileUploadPreflights[0]?.args[1]?.objectId, 'node-6');
  const preflightPolicy = JSON.parse(String(fake.fileUploadPreflights[0]?.args[2]?.value)) as {
    baseline: Record<string, unknown>; reviewed: Record<string, unknown>;
  };
  assert.deepEqual(preflightPolicy.reviewed, reviewedFileUpload);
  assert.equal(JSON.stringify(preflightPolicy).includes(stagedPath), false, 'the full host path is never passed into page script');

  const submission = fake.fileUploads[0];
  assert.ok(submission);
  assert.equal(submission.objectId, 'node-2');
  assert.equal(submission.args[0]?.objectId, 'node-4');
  assert.equal(submission.args[1]?.objectId, 'node-6');
  assert.equal(submission.args[2]?.objectId, 'selected-file-1');
  assert.match(fake.fileUploadPreflights[0]!.functionDeclaration, /form\.enctype !== 'multipart\/form-data'/u);
  assert.match(fake.fileUploadPreflights[0]!.functionDeclaration, /input\.type !== 'file'/u);
  assert.match(fake.fileUploadPreflights[0]!.functionDeclaration, /input\.multiple/u);
  assert.match(submission.functionDeclaration, /FileList|input\.files/u);
  assert.match(submission.functionDeclaration, /files\.length !== 1/u);
  assert.match(submission.functionDeclaration, /approvedFile\.name !== policy\.reviewed\.fileName/u);
  assert.match(submission.functionDeclaration, /approvedFile\.size !== policy\.reviewed\.fileSize/u);
  assert.match(submission.functionDeclaration, /approvedFile\.type !== policy\.reviewed\.mediaType/u);
  assert.match(submission.functionDeclaration, /event\.stopImmediatePropagation\(\)/u);
  assert.match(submission.functionDeclaration, /data\.append\(policy\.reviewed\.fieldName, approvedFile\)/u);
  assert.match(submission.functionDeclaration, /new FormData\(form, submitter\)/u);
  assert.match(submission.functionDeclaration, /entries\.length !== 1/u);
  assert.match(submission.functionDeclaration, /HTMLFormElement\.prototype\.requestSubmit\.call\(form, submitter\)/u);
  const released = fake.commands.filter(command => command.method === 'Runtime.releaseObject').map(command => command.params.objectId);
  assert.deepEqual(released.slice(-4), ['node-2', 'node-4', 'node-6', 'selected-file-1']);
  for (const handle of [observedForm.handle, observedInput.handle, observedSubmitter.handle]) {
    await assert.rejects(observer.validateAndConsume(handle, 'document-1'),
      (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired');
  }
  await observer.close();
});

test('reviewed file upload binds CDP file selection to its observed object even when DOM nodeId is unavailable', async () => {
  const fake = new FakeCdp();
  fake.fileInputNodeId = 0;
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');

  const result = await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\echa-browser-upload-a1b2\\sample.csv');

  assert.deepEqual(result, { status: 'dispatched' });
  assert.deepEqual(fake.stagedFiles, [{ objectId: 'node-4', files: ['C:\\Temp\\echa-browser-upload-a1b2\\sample.csv'] }]);
  await observer.close();
});

test('file upload consumes missing, duplicate, and stale handles without issuing DOM commands', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');
  const before = fake.commands.length;

  assert.deepEqual(await observer.submitReviewedFileUpload(observedForm.handle, 'missing-handle', observedSubmitter.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv'), { status: 'stale', reason: 'changed' });
  assert.deepEqual(fake.commands.slice(before).filter(command => command.method === 'DOM.describeNode' ||
    command.method === 'DOM.setFileInputFiles'), []);
  fake.observeSequence = fileUploadNodes();
  await observer.observe('#uploadForm');
  const duplicateInput = await observer.observe('#fileInput');
  const duplicateSubmitter = await observer.observe('#uploadButton');
  assert.deepEqual(await observer.submitReviewedFileUpload(duplicateInput.handle, duplicateInput.handle, duplicateInput.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv'), { status: 'policy-blocked', reason: 'invalid-handles' });
  fake.observeSequence = fileUploadNodes();
  const staleForm = await observer.observe('#uploadForm');
  const staleInput = await observer.observe('#fileInput');
  const staleSubmitter = await observer.observe('#uploadButton');
  assert.deepEqual(await observer.submitReviewedFileUpload(staleForm.handle, staleInput.handle, staleSubmitter.handle,
    'document-2', reviewedFileUpload, 'C:\\Temp\\sample.csv'), { status: 'stale', reason: 'document-changed' });
  assert.equal(fake.stagedFiles.length, 0);
  const released = fake.commands.filter(command => command.method === 'Runtime.releaseObject').map(command => command.params.objectId);
  assert.deepEqual(released.slice(-3), ['node-14', 'node-16', 'node-18']);
  await observer.close();
});

test('file upload rejects invalid input, form, destination, and submitter policy before staging', async () => {
  const cases = [
    { nodes: fileUploadNodes({ field: { type: 'text' } }), expected: { status: 'policy-blocked', reason: 'field-policy' } },
    { nodes: fileUploadNodes({ field: { disabled: true } }), expected: { status: 'policy-blocked', reason: 'field-policy' } },
    { nodes: fileUploadNodes({ form: { method: 'GET' } }), expected: { status: 'policy-blocked', reason: 'form-policy' } },
    { nodes: fileUploadNodes({ form: { enctype: 'application/x-www-form-urlencoded' } }), expected: { status: 'policy-blocked', reason: 'form-policy' } },
    { nodes: fileUploadNodes({ form: { target: '_blank' } }), expected: { status: 'policy-blocked', reason: 'form-policy' } },
    { nodes: fileUploadNodes({ submitter: { disabled: true } }), expected: { status: 'policy-blocked', reason: 'submitter-policy' } },
    { nodes: fileUploadNodes({ submitter: { hasFormAction: true } }), expected: { status: 'policy-blocked', reason: 'submitter-policy' } }
  ] as const;

  for (const item of cases) {
    const fake = new FakeCdp();
    const observer = await createObserver(fake);
    fake.observeSequence = item.nodes;
    const observedForm = await observer.observe('#uploadForm');
    const observedInput = await observer.observe('#fileInput');
    const observedSubmitter = await observer.observe('#uploadButton');
    assert.deepEqual(await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
      'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv'), item.expected);
    assert.equal(fake.stagedFiles.length, 0, 'invalid policy never selects a local file');
    assert.equal(fake.fileUploads.length, 0);
    await observer.close();
  }

  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');
  assert.deepEqual(await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', { ...reviewedFileUpload, actionUrl: 'https://example.com/upload' }, 'C:\\Temp\\sample.csv'),
  { status: 'policy-blocked', reason: 'review-mismatch' });
  assert.equal(fake.stagedFiles.length, 0);
  await observer.close();
});

test('file metadata or multipart FormData mismatch blocks requestSubmit without exposing file details', async () => {
  const cases = [
    { response: { status: 'policy-blocked', reason: 'field-policy' }, reason: 'field-policy' },
    { response: { status: 'policy-blocked', reason: 'form-policy' }, reason: 'form-policy' }
  ] as const;
  for (const item of cases) {
    const fake = new FakeCdp();
    const observer = await createObserver(fake);
    fake.observeSequence = fileUploadNodes();
    fake.fileUploadResult = item.response;
    const observedForm = await observer.observe('#uploadForm');
    const observedInput = await observer.observe('#fileInput');
    const observedSubmitter = await observer.observe('#uploadButton');

    const result = await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
      'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv');

    assert.deepEqual(result, { status: 'policy-blocked', reason: item.reason });
    const code = fake.fileUploads[0]?.functionDeclaration ?? '';
    assert.match(code, /input\.files/u);
    assert.match(code, /files\[0\] !== approvedFile/u);
    assert.match(code, /approvedFile\.name !== policy\.reviewed\.fileName/u);
    assert.match(code, /approvedFile\.size !== policy\.reviewed\.fileSize/u);
    assert.match(code, /approvedFile\.type !== policy\.reviewed\.mediaType/u);
    assert.match(code, /entries\.length !== 1/u);
    assert.match(code, /entries\[0\]\?\.\[0\] !== policy\.reviewed\.fieldName/u);
    assert.match(code, /entries\[0\]\?\.\[1\] !== approvedFile/u);
    assert.equal(JSON.stringify(result).includes('sample.csv'), false);
    assert.equal(JSON.stringify(result).includes('C:\\Temp'), false);
    await observer.close();
  }
});

test('file selection path mismatch never arms the exact-request fence or submits', async () => {
  const fake = new FakeCdp();
  fake.fileInfoPath = 'C:\\Temp\\different-file.csv';
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');
  let beforeSubmitCalls = 0;

  const result = await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv', undefined, () => { beforeSubmitCalls++; });

  assert.deepEqual(result, { status: 'policy-blocked', reason: 'field-policy' });
  assert.equal(beforeSubmitCalls, 0);
  assert.equal(fake.fileUploads.length, 0);
  await observer.close();
});

test('pre-cancelled or cancelled-after-selection upload releases handles and never submits', async () => {
  {
    const fake = new FakeCdp();
    const observer = await createObserver(fake);
    fake.observeSequence = fileUploadNodes();
    const observedForm = await observer.observe('#uploadForm');
    const observedInput = await observer.observe('#fileInput');
    const observedSubmitter = await observer.observe('#uploadButton');
    const controller = new AbortController();
    controller.abort();
    const before = fake.commands.length;
    await assert.rejects(observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
      'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv', controller.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError');
    assert.equal(fake.commands.slice(before).some(command => command.method === 'Runtime.callFunctionOn' ||
      command.method === 'DOM.describeNode' || command.method === 'DOM.setFileInputFiles'), false);
    assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-3)
      .map(command => command.params.objectId), ['node-2', 'node-4', 'node-6']);
    await observer.close();
  }
  {
    const fake = new FakeCdp();
    const observer = await createObserver(fake);
    fake.observeSequence = fileUploadNodes();
    const observedForm = await observer.observe('#uploadForm');
    const observedInput = await observer.observe('#fileInput');
    const observedSubmitter = await observer.observe('#uploadButton');
    const controller = new AbortController();
    fake.abortAfterFileSet = controller;
    await assert.rejects(observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
      'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv', controller.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError');
    assert.equal(fake.stagedFiles.length, 1);
    assert.equal(fake.fileUploads.length, 0, 'cancellation after input selection prevents requestSubmit');
    assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-3)
      .map(command => command.params.objectId), ['node-2', 'node-4', 'node-6']);
    await observer.close();
  }
});

test('a lost CDP result after reviewed file form dispatch is uncertain and never repeated', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.observeSequence = fileUploadNodes();
  fake.failFileUploadWith = 'Execution context was destroyed after submit started';
  const observedForm = await observer.observe('#uploadForm');
  const observedInput = await observer.observe('#fileInput');
  const observedSubmitter = await observer.observe('#uploadButton');

  const result = await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv');

  assert.deepEqual(result, { status: 'uncertain' });
  assert.equal(fake.fileUploads.length, 1);
  assert.deepEqual(await observer.submitReviewedFileUpload(observedForm.handle, observedInput.handle, observedSubmitter.handle,
    'document-1', reviewedFileUpload, 'C:\\Temp\\sample.csv'), { status: 'stale', reason: 'changed' });
  assert.equal(fake.fileUploads.length, 1);
  assert.equal(JSON.stringify(result).includes('sample.csv'), false);
  await observer.close();
});

test('reviewed link navigation binds an exact observed anchor and uses one atomic isolated-world assign', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const destinationUrl = 'http://127.0.0.1:4100/results?page=2';
  const anchor = linkNode('resultsLink', destinationUrl);
  fake.observeSequence = [anchor];
  const observed = await observer.observe('#resultsLink');
  const callsBefore = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;

  const result = await observer.navigateReviewedLink(observed.handle, 'document-1', { anchorId: 'resultsLink', destinationUrl });

  assert.deepEqual(result, { status: 'dispatched' });
  assert.equal(JSON.stringify(result).includes(destinationUrl), false);
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, callsBefore + 1,
    'the recheck and navigation are one final isolated-world call');
  assert.equal(fake.commands.some(command => command.method === 'Page.navigate'), false,
    'navigation stays in the atomic call after the observed anchor is rechecked');
  const invocation = fake.navigations[0];
  assert.ok(invocation);
  assert.equal(invocation.objectId, 'node-2');
  const policy = JSON.parse(String(invocation.args[0]?.value)) as { baseline: unknown; reviewed: unknown };
  assert.deepEqual(policy.baseline, { href: destinationUrl, target: '', hasDownload: false, downloadName: '' });
  assert.deepEqual(policy.reviewed, { anchorId: 'resultsLink', destinationUrl });
  assert.match(invocation.functionDeclaration, /anchor\.isConnected/u);
  assert.match(invocation.functionDeclaration, /anchor\.id !== policy\.reviewed\.anchorId/u);
  assert.match(invocation.functionDeclaration, /document\.getElementById\(policy\.reviewed\.anchorId\) !== anchor/u);
  assert.match(invocation.functionDeclaration, /anchor\.href !== policy\.reviewed\.destinationUrl/u);
  assert.match(invocation.functionDeclaration, /anchor\.target !== '_self'/u);
  assert.match(invocation.functionDeclaration, /anchor\.hasAttribute\('download'\)/u);
  assert.match(invocation.functionDeclaration, /location\.assign\(policy\.reviewed\.destinationUrl\)/u);
  assert.doesNotMatch(invocation.functionDeclaration, /anchor\.click\(/u,
    'page-owned click handlers and popup paths are never invoked');
  assert.equal(fake.commands.some(command => command.method.startsWith('Input.')), false);
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-1).map(command => command.params.objectId),
    ['node-2']);
  assert.deepEqual(await observer.navigateReviewedLink(observed.handle, 'document-1', { anchorId: 'resultsLink', destinationUrl }),
    { status: 'policy-blocked', reason: 'invalid-handle' });
  await observer.close();
});

test('same-ID link replacement is stale, consumes the handle, releases the object and never retries', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  fake.observeSequence = [linkNode('resultsLink')];
  const observed = await observer.observe('#resultsLink');
  fake.navigationResult = { status: 'stale', reason: 'replaced' };

  const result = await observer.navigateReviewedLink(observed.handle, 'document-1', {
    anchorId: 'resultsLink', destinationUrl: 'http://127.0.0.1:4100/result'
  });

  assert.deepEqual(result, { status: 'stale', reason: 'replaced' });
  assert.equal(fake.navigations.length, 1, 'one observed target receives at most one navigation attempt');
  assert.deepEqual(await observer.navigateReviewedLink(observed.handle, 'document-1', {
    anchorId: 'resultsLink', destinationUrl: 'http://127.0.0.1:4100/result'
  }), { status: 'policy-blocked', reason: 'invalid-handle' });
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-1).map(command => command.params.objectId),
    ['node-2']);
  await observer.close();
});

test('link navigation preserves every safe stale and policy result from the isolated recheck', async () => {
  const cases = [
    { response: { status: 'stale', reason: 'document-changed' }, expected: { status: 'stale', reason: 'document-changed' } },
    { response: { status: 'stale', reason: 'context-lost' }, expected: { status: 'stale', reason: 'context-lost' } },
    { response: { status: 'policy-blocked', reason: 'invalid-handle' }, expected: { status: 'policy-blocked', reason: 'invalid-handle' } }
  ] as const;
  for (const { response, expected } of cases) {
    const fake = new FakeCdp();
    const observer = await createObserver(fake);
    fake.observeSequence = [linkNode('resultsLink')];
    fake.navigationResult = response;
    const observed = await observer.observe('#resultsLink');

    const result = await observer.navigateReviewedLink(observed.handle, 'document-1', {
      anchorId: 'resultsLink', destinationUrl: 'http://127.0.0.1:4100/result'
    });

    assert.deepEqual(result, expected);
    assert.equal(fake.navigations.length, 1);
    await observer.close();
  }
});

test('reviewed link navigation blocks mismatched, remote, credential-bearing, targeted and download links before dispatch', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const url = 'http://127.0.0.1:4100/result';
  const cases = [
    { node: linkNode('resultsLink', url), reviewed: { anchorId: 'resultsLink', destinationUrl: 'http://127.0.0.1:4100/other' }, reason: 'review-mismatch' },
    { node: linkNode('resultsLink', url), reviewed: { anchorId: 'differentId', destinationUrl: url }, reason: 'review-mismatch' },
    { node: linkNode('resultsLink', 'https://example.com/result'), reviewed: { anchorId: 'resultsLink', destinationUrl: 'https://example.com/result' }, reason: 'review-mismatch' },
    { node: linkNode('resultsLink', 'http://user:pass@127.0.0.1:4100/result'), reviewed: { anchorId: 'resultsLink', destinationUrl: 'http://user:pass@127.0.0.1:4100/result' }, reason: 'review-mismatch' },
    { node: linkNode('resultsLink', url, '_blank'), reviewed: { anchorId: 'resultsLink', destinationUrl: url }, reason: 'link-policy' },
    { node: linkNode('resultsLink', url, '', true), reviewed: { anchorId: 'resultsLink', destinationUrl: url }, reason: 'link-policy' }
  ] as const;

  for (const item of cases) {
    fake.observeSequence = [item.node];
    const observed = await observer.observe('#resultsLink');
    const result = await observer.navigateReviewedLink(observed.handle, 'document-1', item.reviewed);
    assert.deepEqual(result, { status: 'policy-blocked', reason: item.reason });
  }

  assert.equal(fake.navigations.length, 0, 'invalid review or anchor policy never dispatches location.assign');
  assert.equal(JSON.stringify(fake.commands).includes('user:pass'), false, 'credentials are rejected before reaching the isolated world');
  assert.equal(fake.commands.filter(command => command.method === 'Runtime.releaseObject' && String(command.params.objectId).startsWith('node-')).length, 6,
    'all rejected observations are released');
  await observer.close();
});

test('link navigation reports an uncertain dispatch without retry if CDP loses its response', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const destinationUrl = 'http://127.0.0.1:4100/result';
  fake.observeSequence = [linkNode('resultsLink', destinationUrl)];
  const observed = await observer.observe('#resultsLink');
  fake.failValidationWith = 'Execution context was destroyed after navigation started';

  const result = await observer.navigateReviewedLink(observed.handle, 'document-1', { anchorId: 'resultsLink', destinationUrl });

  assert.deepEqual(result, { status: 'uncertain' });
  assert.equal(fake.navigations.length, 1, 'the helper makes one attempt and does not retry after an ambiguous CDP response');
  assert.equal(JSON.stringify(result).includes(destinationUrl), false);
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-1).map(command => command.params.objectId),
    ['node-2']);
  await observer.close();
});

test('pre-cancelled link navigation consumes and releases the handle without invoking the page', async () => {
  const fake = new FakeCdp();
  const observer = await createObserver(fake);
  const destinationUrl = 'http://127.0.0.1:4100/result';
  fake.observeSequence = [linkNode('resultsLink', destinationUrl)];
  const observed = await observer.observe('#resultsLink');
  const controller = new AbortController();
  controller.abort();
  const before = fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length;

  await assert.rejects(observer.navigateReviewedLink(observed.handle, 'document-1', { anchorId: 'resultsLink', destinationUrl }, controller.signal),
    (error: unknown) => error instanceof Error && error.name === 'AbortError');

  assert.equal(fake.commands.filter(command => command.method === 'Runtime.callFunctionOn').length, before);
  assert.equal(fake.navigations.length, 0);
  assert.deepEqual(fake.commands.filter(command => command.method === 'Runtime.releaseObject').slice(-1).map(command => command.params.objectId),
    ['node-2']);
  assert.deepEqual(await observer.navigateReviewedLink(observed.handle, 'document-1', { anchorId: 'resultsLink', destinationUrl }),
    { status: 'policy-blocked', reason: 'invalid-handle' });
  await observer.close();
});
