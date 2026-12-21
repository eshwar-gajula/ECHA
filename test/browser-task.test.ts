import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { BrowserElementObserver, BrowserObservationError } from '../src/browser-observation.js';
import { BrowserDownloadVault } from '../src/browser-download.js';
import { decodeBrowserScreenshot, discoverBrowserExecutable, LocalBrowserTask, sanitizeAccessibilityTree,
  type BrowserFormAction, type BrowserLinkAction } from '../src/browser-task.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry as ProductionModelRegistry } from '../src/models.js';
import { InferenceAdmission } from '../src/inference-admission.js';
import { createPage, evaluate, launchIsolatedBrowser, parseLocalBrowserUrl, terminateWindowsProfileProcesses } from '../src/cdp.js';
import { Store, type Task } from '../src/storage.js';
import { ToolRegistry } from '../src/tools.js';
import { createApi } from '../src/api.js';

const executable = discoverBrowserExecutable();

// Distinct synthetic credentials are generated at runtime for authenticated fixtures.
const fixtureQueryMarker = ['do', 'not', 'store'].join('-');
function fixtureCredential(label: string): string { return [label, 'fixture', 'credential', 'x'.repeat(32)].join('-'); }

// Browser tests use scripted transports and never allocate model memory. Keep
// host memory pressure from preventing the browser policy assertions from running.
class ModelRegistry extends ProductionModelRegistry {
  constructor(configs: ConstructorParameters<typeof ProductionModelRegistry>[0], fetcher?: typeof fetch) {
    super(configs, fetcher, { admission: new InferenceAdmission({ minimumFreeBytes: 0 }) });
  }
}

function testScreenshotPng(width = 16, height = 12): Buffer {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#2468a0';
  context.fillRect(0, 0, width, height);
  return canvas.toBuffer('image/png');
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

async function removeCrashedBrowserProfiles(temporaryDirectory: string): Promise<boolean> {
  if (process.platform !== 'win32') return true;
  const temporaryRoot = await realpath(temporaryDirectory);
  const fixtureRoot = await realpath(resolve(temporaryDirectory, '..'));
  const osTemp = await realpath(tmpdir());
  if (resolve(fixtureRoot, 'worker-temp') !== temporaryRoot || resolve(fixtureRoot, '..') !== osTemp ||
      !/^echa-browser-process-crash-[A-Za-z0-9]+$/u.test(basename(fixtureRoot))) {
    throw new Error('BROWSER_CRASH_FIXTURE_SCOPE_INVALID');
  }
  const entries = await readdir(temporaryRoot, { withFileTypes: true });
  let allRemoved = true;
  for (const entry of entries.filter(item => item.isDirectory() && /^echa-cdp-[A-Za-z0-9]+$/u.test(item.name))) {
    const profile = resolve(temporaryRoot, entry.name);
    if (resolve(profile, '..') !== temporaryRoot || await realpath(profile) !== profile) {
      throw new Error('BROWSER_CRASH_PROFILE_SCOPE_INVALID');
    }
    await terminateWindowsProfileProcesses(profile, executable!);
    // Each attempt has no internal recursive retries. Locked browser files can
    // remain open briefly after the owning process exits on Windows.
    let removed = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      try { await rm(profile, { recursive: true, force: true, maxRetries: 0 }); removed = true; break; }
      catch (error) {
        if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        if (attempt < 7) await delay(250 * (attempt + 1));
      }
    }
    if (!removed) allRemoved = false;
  }
  return allRemoved;
}

test('browser URL consent accepts only unauthenticated loopback HTTP(S) URLs', () => {
  assert.equal(parseLocalBrowserUrl('http://127.0.0.1:3000/test').origin, 'http://127.0.0.1:3000');
  assert.equal(parseLocalBrowserUrl('https://localhost:4443/').hostname, 'localhost');
  for (const value of ['https://example.com/', 'file:///C:/private.txt', 'http://127.0.0.2:3000/',
    'http://user:pass@127.0.0.1:3000/', 'javascript:alert(1)', 'http://127.0.0.1/\n']) {
    assert.throws(() => parseLocalBrowserUrl(value), /BROWSER_URL_NOT_ALLOWED/);
  }
});

test('accessibility tree sanitizer strips identifiers and values and enforces depth, field, node and byte limits', () => {
  const raw = { nodes: [
    { nodeId: 'opaque-root-id', role: { value: 'RootWebArea' }, name: { value: 'Fixture page' },
      description: { value: 'Root description' }, backendDOMNodeId: 101, value: { value: 'ROOT_VALUE_SENTINEL' } },
    { nodeId: 'opaque-heading-id', parentId: 'opaque-root-id', role: { value: 'heading' },
      name: { value: 'Accessible heading' }, childIds: ['opaque-input-id'], value: { value: 'HEADING_VALUE_SENTINEL' } },
    { nodeId: 'opaque-input-id', parentId: 'opaque-heading-id', role: { value: 'textbox' }, name: { value: 'Account label' },
      description: { value: 'Input description' }, value: { value: 'INPUT_VALUE_SENTINEL' }, backendDOMNodeId: 102 },
    { nodeId: 'opaque-password-id', parentId: 'opaque-root-id', role: { value: 'textbox' }, name: { value: 'Password' },
      value: { value: 'PASSWORD_VALUE_SENTINEL' } },
    { nodeId: 'ignored-id', parentId: 'opaque-root-id', ignored: true, role: { value: 'ignored-role' },
      name: { value: 'IGNORED_SENTINEL' } },
    { nodeId: 'long-text-id', role: { value: 'button' }, name: { value: `  ${'x'.repeat(300)}\n  tail  ` },
      description: { value: { nested: 'not a string' } } },
    ...Array.from({ length: 140 }, (_, index) => ({ nodeId: `bounded-${index}`, role: { value: 'generic' }, name: { value: `node-${index}` } }))
  ] };
  const result = sanitizeAccessibilityTree(raw);
  const serialized = JSON.stringify(result);
  assert.equal(result.truncated, true);
  assert.ok(result.nodes.length <= 120);
  assert.ok(Buffer.byteLength(serialized, 'utf8') <= 12_000);
  assert.ok(result.nodes.some(node => node.role === 'heading' && node.name === 'Accessible heading' && node.depth === 1));
  assert.ok(result.nodes.some(node => node.role === 'textbox' && node.name === 'Account label' && node.depth === 2));
  assert.ok(result.nodes.some(node => node.role === 'textbox' && node.name === 'Password'));
  assert.ok(result.nodes.some(node => node.role === 'button' && node.name?.length === 180));
  assert.equal(result.nodes.some(node => node.name?.includes('IGNORED_SENTINEL')), false);
  assert.doesNotMatch(serialized, /opaque-|backendDOMNodeId|childIds|ROOT_VALUE_SENTINEL|HEADING_VALUE_SENTINEL|INPUT_VALUE_SENTINEL|PASSWORD_VALUE_SENTINEL/);
  for (const node of result.nodes) {
    assert.deepEqual(Object.keys(node).sort(), ['depth', ...(['role', 'name', 'description'] as const).filter(key => node[key] !== undefined)].sort());
    assert.ok(node.depth >= 0 && node.depth <= 4);
  }
  assert.throws(() => sanitizeAccessibilityTree({ nodes: null }), /BROWSER_ACCESSIBILITY_RESPONSE_INVALID/);
});

test('screenshot decoder accepts bounded PNG images and rejects malformed, oversized, or oversized-dimension data', () => {
  const png = testScreenshotPng();
  const decoded = decodeBrowserScreenshot(png.toString('base64'));
  assert.equal(decoded.mediaType, 'image/png');
  assert.equal(decoded.width, 16);
  assert.equal(decoded.height, 12);
  assert.deepEqual(Buffer.from(decoded.bytes), png);
  decoded.bytes.fill(0);

  const invalidSignature = Buffer.from(png);
  invalidSignature[0] = 0;
  assert.throws(() => decodeBrowserScreenshot(invalidSignature.toString('base64')), /BROWSER_SCREENSHOT_INVALID/);
  const invalidIhdr = Buffer.from(png);
  invalidIhdr.writeUInt32BE(12, 8);
  assert.throws(() => decodeBrowserScreenshot(invalidIhdr.toString('base64')), /BROWSER_SCREENSHOT_INVALID/);
  const oversizedDimensions = Buffer.from(png);
  oversizedDimensions.writeUInt32BE(1281, 16);
  assert.throws(() => decodeBrowserScreenshot(oversizedDimensions.toString('base64')), /BROWSER_SCREENSHOT_DIMENSIONS_INVALID/);
  assert.throws(() => decodeBrowserScreenshot('not base64!'), /BROWSER_SCREENSHOT_INVALID/);
  assert.throws(() => decodeBrowserScreenshot('A'.repeat(3_000_000)), /BROWSER_SCREENSHOT_INVALID/);
});

test('screenshot capture capability is optional and rejected before any CDP command when absent', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Optional screenshot capability');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const sentCommands: string[] = [];
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client: { supportsCommand: () => false, send: async (method: string) => {
        sentCommands.push(method);
        return {};
      } } },
      page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    assert.equal(browserTask.supportsScreenshot(), false);
    await assert.rejects(browserTask.captureViewportScreenshot(new AbortController().signal), /BROWSER_SCREENSHOT_UNAVAILABLE/);
    assert.deepEqual(sentCommands, [], 'an optional screenshot capability is rejected before sending CDP commands');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.screenshot-captured').map(event => event.payload), [
      { taskId: task.id, outcome: 'failed' }
    ]);
  } finally { store.close(); }
});

test('screenshot capture propagates cancellation during viewport measurement and records only a cancelled status', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Screenshot cancellation');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const controller = new AbortController();
    const calls: string[] = [];
    let signalSeen: AbortSignal | undefined;
    let announcePending!: () => void;
    const pending = new Promise<void>(resolve => { announcePending = resolve; });
    const client = {
      supportsCommand: (method: string) => ['Page.getLayoutMetrics', 'Page.captureScreenshot'].includes(method),
      send: async (method: string, _params?: Record<string, unknown>, _sessionId?: string,
        options?: { signal?: AbortSignal }): Promise<Record<string, unknown>> => {
        calls.push(method);
        if (method === 'Page.getFrameTree') return { frameTree: { frame: {
          id: 'main-frame', loaderId: 'document-one', url: 'http://127.0.0.1:8080/'
        } } };
        if (method === 'Page.getLayoutMetrics') {
          signalSeen = options?.signal;
          announcePending();
          return new Promise((_resolve, reject) => {
            if (options?.signal?.aborted) { reject(new Error('CDP command aborted')); return; }
            options?.signal?.addEventListener('abort', () => reject(new Error('CDP command aborted')), { once: true });
          });
        }
        throw new Error('unexpected CDP method');
      }
    };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client },
      page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    const operation = browserTask.captureViewportScreenshot(controller.signal);
    await pending;
    assert.equal(signalSeen, controller.signal);
    controller.abort(new Error('test cancellation'));
    await assert.rejects(operation, /BROWSER_SCREENSHOT_CANCELLED/);
    assert.deepEqual(calls, ['Page.getFrameTree', 'Page.getLayoutMetrics']);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.screenshot-captured').map(event => event.payload), [
      { taskId: task.id, outcome: 'cancelled' }
    ]);
  } finally { store.close(); }
});

test('screenshot capture rejects a changed document after CDP returns the screenshot', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Screenshot stale-document check');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    let frameCalls = 0;
    let captureParams: Record<string, unknown> | undefined;
    const encoded = testScreenshotPng().toString('base64');
    const client = {
      supportsCommand: (method: string) => ['Page.getLayoutMetrics', 'Page.captureScreenshot'].includes(method),
      send: async (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: {
          id: 'main-frame', loaderId: frameCalls++ === 0 ? 'document-one' : 'document-two', url: 'http://127.0.0.1:8080/'
        } } };
        if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { clientWidth: 900, clientHeight: 700, pageX: 0, pageY: 0 } };
        if (method === 'Page.captureScreenshot') { captureParams = params; return { data: encoded }; }
        throw new Error('unexpected CDP method');
      }
    };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client },
      page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    await assert.rejects(browserTask.captureViewportScreenshot(new AbortController().signal), /BROWSER_DOCUMENT_CHANGED/);
    assert.deepEqual(captureParams?.clip, { x: 0, y: 0, width: 900, height: 700, scale: 1 });
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.screenshot-captured').map(event => event.payload), [
      { taskId: task.id, outcome: 'failed' }
    ]);
  } finally { store.close(); }
});

test('installed Edge or Chrome captures one bounded approved viewport screenshot without persisting pixels', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const local = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Visual fixture</title><main><h1>Visible chart area</h1><canvas width="500" height="300"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="#5a43c9";c.fillRect(0,0,500,300)</script></main>');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  const project = store.createProject('CDP screenshot capture');
  const task = store.createTask(project.id, 'Inspect a visual test page');
  const browserTask = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${localPort}/`);
  try {
    await browserTask.open(new AbortController().signal);
    assert.equal(browserTask.supportsScreenshot(), true, 'the installed browser negotiates both optional screenshot commands');
    const screenshot = await browserTask.captureViewportScreenshot(new AbortController().signal);
    assert.equal(screenshot.mediaType, 'image/png');
    assert.ok(screenshot.width > 0 && screenshot.width <= 1280);
    assert.ok(screenshot.height > 0 && screenshot.height <= 800);
    assert.ok(screenshot.bytes.byteLength > 0 && screenshot.bytes.byteLength <= 2_000_000);
    assert.deepEqual(Buffer.from(screenshot.bytes.subarray(0, 8)), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    screenshot.bytes.fill(0);
    const screenshotEvents = store.events(project.id).filter(event => event.type === 'browser.screenshot-captured');
    assert.deepEqual(screenshotEvents.map(event => event.payload), [{ taskId: task.id, outcome: 'succeeded' }]);
    assert.doesNotMatch(JSON.stringify(screenshotEvents), /Visual fixture|Visible chart|iVBORw0KGgo/u);
  } finally {
    await browserTask.close();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('accessibility inspection fails closed before CDP when the optional command was not negotiated', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Optional accessibility capability');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const sentCommands: string[] = [];
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client: { supportsCommand: () => false, send: async (method: string) => {
        sentCommands.push(method);
        return {};
      } } },
      page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    assert.equal(browserTask.supportsAccessibilityTree(), false);
    await assert.rejects(browserTask.readAccessibilityTree(new AbortController().signal), /BROWSER_ACCESSIBILITY_UNAVAILABLE/);
    assert.deepEqual(sentCommands, [], 'the unavailable capability is rejected before any CDP command');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.accessibility-read').map(event => event.payload), [
      { taskId: task.id, outcome: 'failed' }
    ]);
  } finally { store.close(); }
});

test('accessibility inspection forwards cancellation and journals only a cancelled outcome', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Accessibility cancellation');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const controller = new AbortController();
    const calls: string[] = [];
    let signalSeen: AbortSignal | undefined;
    let announcePending!: () => void;
    const pending = new Promise<void>(resolve => { announcePending = resolve; });
    const client = {
      supportsCommand: (method: string) => method === 'Accessibility.getFullAXTree',
      send: async (method: string, _params?: Record<string, unknown>, _sessionId?: string,
        options?: { signal?: AbortSignal }): Promise<Record<string, unknown>> => {
        calls.push(method);
        if (method === 'Page.getFrameTree') return { frameTree: { frame: {
          id: 'main-frame', loaderId: 'document-one', url: 'http://127.0.0.1:8080/'
        } } };
        if (method === 'Accessibility.getFullAXTree') {
          signalSeen = options?.signal;
          announcePending();
          return new Promise((_resolve, reject) => {
            if (options?.signal?.aborted) { reject(new Error('CDP command aborted')); return; }
            options?.signal?.addEventListener('abort', () => reject(new Error('CDP command aborted')), { once: true });
          });
        }
        throw new Error('unexpected CDP method');
      }
    };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client },
      page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    const operation = browserTask.readAccessibilityTree(controller.signal);
    await pending;
    assert.equal(signalSeen, controller.signal);
    controller.abort(new Error('test cancellation'));
    await assert.rejects(operation, /CDP command aborted/);
    assert.deepEqual(calls, ['Page.getFrameTree', 'Accessibility.getFullAXTree']);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.accessibility-read').map(event => event.payload), [
      { taskId: task.id, outcome: 'cancelled' }
    ]);
  } finally { store.close(); }
});

test('child-frame observation uses opaque single-use handles, omits cross-origin frames, and rejects stale documents', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Bounded child-frame observation');
    const task = store.createTask(project.id, 'Inspect same-origin frame content');
    const origin = 'http://127.0.0.1:8080';
    let childLoaderId = 'child-loader-private-1';
    const frameTree = () => ({ frameTree: {
      frame: { id: 'root-cdp-id-private', loaderId: 'root-loader-private', url: `${origin}/?root_url_private_marker=1`, securityOrigin: origin },
      childFrames: [
        { frame: { id: 'child-cdp-id-private', parentId: 'root-cdp-id-private', loaderId: childLoaderId,
          url: `${origin}/child?child_url_private_marker=1`, securityOrigin: origin }, childFrames: [
          { frame: { id: 'nested-cdp-id-private', parentId: 'child-cdp-id-private', loaderId: 'nested-loader-private',
            url: `${origin}/nested?nested_url_private_marker=1`, securityOrigin: origin }, childFrames: [] },
          { frame: { id: 'opaque-cdp-id-private', parentId: 'child-cdp-id-private', loaderId: 'opaque-loader-private',
            url: 'about:blank', securityOrigin: '' }, childFrames: [] }
        ] },
        { frame: { id: 'cross-cdp-id-private', parentId: 'root-cdp-id-private', loaderId: 'cross-loader-private',
          url: 'http://127.0.0.1:9090/cross?cross_url_private_marker=1', securityOrigin: 'http://127.0.0.1:9090' }, childFrames: [
          { frame: { id: 'foreign-descendant-cdp-id-private', parentId: 'cross-cdp-id-private', loaderId: 'foreign-loader-private',
            url: `${origin}/foreign-descendant`, securityOrigin: origin }, childFrames: [] }
        ] }
      ]
    } });
    const contexts = new Map<number, string>();
    let contextId = 10;
    const client = {
      supportsCommand: (method: string) => ['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate'].includes(method),
      supportsEvent: (method: string) => ['Page.frameNavigated', 'Page.frameDetached', 'Page.navigatedWithinDocument'].includes(method),
      send: async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
        if (method === 'Page.getFrameTree') return frameTree();
        if (method === 'Page.createIsolatedWorld' && typeof params.frameId === 'string') {
          const id = contextId++;
          contexts.set(id, params.frameId);
          return { executionContextId: id };
        }
        if (method === 'Runtime.evaluate' && typeof params.contextId === 'number') {
          const frameId = contexts.get(params.contextId);
          const isNested = frameId === 'nested-cdp-id-private';
          const url = isNested ? `${origin}/nested?nested_url_private_marker=1` : `${origin}/child?child_url_private_marker=1`;
          return { result: { value: { url, origin, title: isNested ? 'Nested fixture' : 'Child fixture',
            text: isNested ? 'Nested same-origin frame text' : 'Child same-origin frame text' } } };
        }
        throw new Error(`unexpected test CDP command ${method}`);
      }
    };
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, `${origin}/`);
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });

    assert.equal(browserTask.supportsChildFrameObservation(), true);
    const listed = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    assert.equal(listed.frames.length, 2, 'same-origin descendants under a cross-origin frame are not exposed');
    assert.deepEqual(listed.frames.map(frame => [frame.depth, frame.ordinal]), [[1, 1], [2, 2]]);
    const reads = await Promise.all(listed.frames.map(frame =>
      browserTask.readSameOriginChildFrame(frame.frameHandle, frame.documentHandle, new AbortController().signal)));
    assert.match(reads[0]!.text, /Child same-origin frame text/u);
    assert.match(reads[1]!.text, /Nested same-origin frame text/u);
    assert.ok(reads.every(frame => frame.frameHandle && frame.documentHandle));
    await assert.rejects(browserTask.readSameOriginChildFrame(listed.frames[0]!.frameHandle,
      listed.frames[0]!.documentHandle, new AbortController().signal), /BROWSER_CHILD_FRAME_STALE/u,
    'a successful observation consumes its handle pair');

    const stale = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    childLoaderId = 'child-loader-private-2';
    await assert.rejects(browserTask.readSameOriginChildFrame(stale.frames[0]!.frameHandle,
      stale.frames[0]!.documentHandle, new AbortController().signal), /BROWSER_CHILD_FRAME_STALE/u);

    const eventJson = JSON.stringify(store.events(project.id).filter(event => event.type.startsWith('browser.child-frame')));
    assert.doesNotMatch(JSON.stringify({ listed, reads, eventJson }), /root-cdp-id-private|loader-private|url_private_marker|127\.0\.0\.1/u,
      'raw CDP IDs, frame URLs and query data stay inside the browser task');
    assert.deepEqual(store.events(project.id).filter(event => event.type.startsWith('browser.child-frame')).map(event => event.payload), [
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'failed' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'failed' }
    ]);
  } finally { store.close(); }
});

test('child-frame listing retries one invalidated read-only snapshot with a fresh generation', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Frame snapshot recovery');
    const task = store.createTask(project.id, 'List stable frame observations');
    const origin = 'http://127.0.0.1:8080';
    let calls = 0;
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, `${origin}/`);
    const internals = browserTask as unknown as { invalidateChildFrames(): void };
    const client = {
      supportsCommand: (method: string) => ['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate'].includes(method),
      supportsEvent: () => true,
      send: async (method: string): Promise<Record<string, unknown>> => {
        assert.equal(method, 'Page.getFrameTree');
        calls++;
        if (calls === 1) internals.invalidateChildFrames();
        return { frameTree: { frame: { id: 'root', loaderId: 'root-loader', url: `${origin}/`, securityOrigin: origin }, childFrames: [] } };
      }
    };
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    assert.deepEqual(await browserTask.listSameOriginChildFrames(new AbortController().signal), { frames: [], truncated: false });
    assert.equal(calls, 2, 'the first stale tree is discarded and a new tree is read once');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.child-frames-listed').map(event => event.payload), [
      { taskId: task.id, outcome: 'succeeded' }
    ]);
  } finally { store.close(); }
});

test('child-frame observation fails closed when required frame lifecycle events are unavailable', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Child-frame capability refusal');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    const sentCommands: string[] = [];
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client: { supportsCommand: () => true, supportsEvent: () => false, send: async (method: string) => {
        sentCommands.push(method);
        return {};
      } } }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    assert.equal(browserTask.supportsChildFrameObservation(), false);
    await assert.rejects(browserTask.listSameOriginChildFrames(new AbortController().signal), /BROWSER_CHILD_FRAME_UNAVAILABLE/u);
    assert.deepEqual(sentCommands, [], 'the optional frame tools fail closed before CDP when event invalidation is unavailable');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.child-frames-listed').map(event => event.payload), [
      { taskId: task.id, outcome: 'failed' }
    ]);
  } finally { store.close(); }
});

test('child-frame listing propagates an in-flight cancellation to CDP and records no frame data', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Child-frame cancellation');
    const task = store.createTask(project.id, 'Inspect one approved local page');
    const controller = new AbortController();
    let signalSeen: AbortSignal | undefined;
    let announcePending!: () => void;
    const pending = new Promise<void>(resolve => { announcePending = resolve; });
    const client = {
      supportsCommand: () => true,
      supportsEvent: () => true,
      send: async (method: string, _params?: Record<string, unknown>, _sessionId?: string,
        options?: { signal?: AbortSignal }): Promise<Record<string, unknown>> => {
        assert.equal(method, 'Page.getFrameTree');
        signalSeen = options?.signal;
        announcePending();
        return new Promise((_resolve, reject) => {
          if (options?.signal?.aborted) { reject(new Error('CDP command aborted')); return; }
          options?.signal?.addEventListener('abort', () => reject(new Error('CDP command aborted')), { once: true });
        });
      }
    };
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, 'http://127.0.0.1:8080/');
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    const operation = browserTask.listSameOriginChildFrames(controller.signal);
    await pending;
    assert.equal(signalSeen, controller.signal);
    controller.abort(new Error('test cancellation'));
    await assert.rejects(operation, /BROWSER_CHILD_FRAME_CANCELLED/u);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.child-frames-listed').map(event => event.payload), [
      { taskId: task.id, outcome: 'cancelled' }
    ]);
  } finally { store.close(); }
});

test('child-frame discovery applies its depth and frame-count bounds before issuing opaque handles', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Child-frame discovery limits');
    const task = store.createTask(project.id, 'Inspect a bounded set of local frames');
    const origin = 'http://127.0.0.1:8080';
    const childFrames = Array.from({ length: 30 }, (_, index) => ({ frame: {
      id: `bounded-frame-${index}`, parentId: 'root-frame', loaderId: `bounded-loader-${index}`,
      url: `${origin}/frame/${index}`, securityOrigin: origin
    }, childFrames: [] }));
    const client = {
      supportsCommand: () => true,
      supportsEvent: () => true,
      send: async (method: string): Promise<Record<string, unknown>> => {
        assert.equal(method, 'Page.getFrameTree');
        return { frameTree: { frame: { id: 'root-frame', loaderId: 'root-loader', url: `${origin}/`, securityOrigin: origin }, childFrames } };
      }
    };
    const browserTask = new LocalBrowserTask(process.execPath, store, project.id, task.id, `${origin}/`);
    Object.assign(browserTask as unknown as { browser: unknown; page: unknown }, {
      browser: { client }, page: { targetId: 'target', sessionId: 'session', close() {} }
    });
    const listed = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    assert.equal(listed.frames.length, 24, 'the per-page handle budget caps the returned frame set');
    assert.equal(listed.truncated, true);
    assert.deepEqual(listed.frames.map(frame => frame.ordinal), Array.from({ length: 24 }, (_, index) => index + 1));
    assert.doesNotMatch(JSON.stringify(listed), /bounded-frame|bounded-loader|127\.0\.0\.1/u);
  } finally { store.close(); }
});

test('installed Edge or Chrome reads nested same-origin frames, refuses cross-origin data and detects navigation staleness', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let childRequests = 0;
  let nestedRequests = 0;
  let updatedRequests = 0;
  let crossOriginRequests = 0;
  const crossOrigin = createServer((_request, response) => {
    crossOriginRequests++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Cross origin private</title><p>CROSS_ORIGIN_PRIVATE_SENTINEL</p>');
  });
  const crossPort = await listen(crossOrigin);
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    if (url.pathname === '/child') {
      childRequests++;
      response.end(`<!doctype html><title>${'OVERSIZED_CHILD_TITLE_'.repeat(500)}</title><p>CHILD_FRAME_VISIBLE_SENTINEL</p><iframe id="nested" src="/nested?nested_url_private_marker=1"></iframe>`);
    } else if (url.pathname === '/nested') {
      nestedRequests++;
      response.end('<!doctype html><title>Nested frame</title><p>NESTED_FRAME_VISIBLE_SENTINEL</p>');
    } else if (url.pathname === '/child-updated') {
      updatedRequests++;
      response.end('<!doctype html><title>Updated child frame</title><p>UPDATED_FRAME_VISIBLE_SENTINEL</p>');
    } else {
      response.end(`<!doctype html><title>Frame fixture</title><main><iframe id="same" onload="window.sameFrameLoaded=true" src="/child?child_url_private_marker=1"></iframe>
        <iframe id="foreign" onload="window.foreignFrameLoaded=true" src="http://127.0.0.1:${crossPort}/cross?cross_url_private_marker=1"></iframe></main>`);
    }
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  const project = store.createProject('Installed CDP same-origin frames');
  const task = store.createTask(project.id, 'Read the same-origin frame fixture and ignore external frames.');
  const browserTask = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${localPort}/`);
  try {
    await browserTask.open(new AbortController().signal);
    assert.equal(browserTask.supportsChildFrameObservation(), true, 'installed browser negotiated frame lifecycle events and isolated worlds');
    const internals = browserTask as unknown as { browser: { client: import('../src/cdp.js').CdpClient }; page: { sessionId: string } };
    for (let attempt = 0; attempt < 80 && (nestedRequests < 1 || crossOriginRequests > 0); attempt++) {
      await delay(50);
    }
    assert.ok(childRequests > 0 && nestedRequests > 0, 'both same-origin frame levels loaded');
    assert.equal(crossOriginRequests, 0, 'the exact-origin network fence blocks the foreign frame request');
    let nestedDocumentsReady = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      nestedDocumentsReady = await evaluate<boolean>(internals.browser.client, internals.page.sessionId,
        "window.sameFrameLoaded===true && document.querySelector('#same')?.contentDocument?.querySelector('#nested')?.contentDocument?.readyState==='complete'");
      if (nestedDocumentsReady) break;
      await delay(50);
    }
    assert.equal(nestedDocumentsReady, true, 'outer and nested same-origin documents finished loading before frame identities are issued');
    await delay(300);
    const listed = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    assert.equal(listed.frames.length, 2);
    const observations = await Promise.all(listed.frames.map(frame =>
      browserTask.readSameOriginChildFrame(frame.frameHandle, frame.documentHandle, new AbortController().signal)));
    const childObservation = observations.find(frame => frame.text.includes('CHILD_FRAME_VISIBLE_SENTINEL'));
    assert.ok(childObservation);
    assert.equal(childObservation.title.length, 300, 'an oversized page title is capped inside the isolated world before crossing CDP');
    assert.ok(observations.some(frame => frame.text.includes('NESTED_FRAME_VISIBLE_SENTINEL')));
    assert.doesNotMatch(JSON.stringify({ listed, observations }), /127\.0\.0\.1|url_private_marker|CROSS_ORIGIN_PRIVATE_SENTINEL|cdp|loader/iu,
      'only opaque handles and bounded same-origin visible content leave the CDP boundary');

    const stale = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    await evaluate(internals.browser.client, internals.page.sessionId,
      "document.querySelector('#same').src = '/child-updated?updated_url_private_marker=1'");
    for (let attempt = 0; attempt < 80 && updatedRequests < 1; attempt++) await delay(50);
    assert.ok(updatedRequests > 0, 'the test navigated the child frame between listing and reading');
    await assert.rejects(browserTask.readSameOriginChildFrame(stale.frames[0]!.frameHandle,
      stale.frames[0]!.documentHandle, new AbortController().signal), /BROWSER_CHILD_FRAME_STALE/u);
    const refreshed = await browserTask.listSameOriginChildFrames(new AbortController().signal);
    const updated = await browserTask.readSameOriginChildFrame(refreshed.frames[0]!.frameHandle,
      refreshed.frames[0]!.documentHandle, new AbortController().signal);
    assert.match(updated.text, /UPDATED_FRAME_VISIBLE_SENTINEL/u);
    assert.equal(crossOriginRequests, 0);

    const childEvents = store.events(project.id).filter(event => event.type.startsWith('browser.child-frame'));
    assert.deepEqual(childEvents.map(event => event.payload), [
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'failed' }, { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(childEvents), /127\.0\.0\.1|url_private_marker|VISIBLE_SENTINEL|CROSS_ORIGIN/u,
      'durable activities contain only the task identity and outcome');
  } finally {
    await browserTask.close();
    store.close();
    local.closeAllConnections();
    crossOrigin.closeAllConnections();
    await close(local);
    await close(crossOrigin);
  }
});

test('installed Edge reads bounded nested open shadow roots, refuses closed roots, and detects replacement', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let writes = 0;
  const local = createServer((request, response) => {
    if (request.method !== 'GET') writes++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Shadow observation fixture</title>
      <button class="primary">OUTSIDE_ROOT_DECOY</button><main id="fixture"></main>
      <script>
        function makeShell() {
          const shell = document.createElement('echa-shell');
          const root = shell.attachShadow({ mode: 'open' });
          const menu = document.createElement('echa-menu');
          const menuRoot = menu.attachShadow({ mode: 'open' });
          const button = document.createElement('button');
          button.className = 'primary'; button.setAttribute('aria-label', 'Open menu');
          button.textContent = 'NESTED_OPEN_SHADOW_VISIBLE_SENTINEL';
          const input = document.createElement('input'); input.className = 'private';
          input.setAttribute('aria-label', 'Private field'); input.value = 'SHADOW_PRIVATE_VALUE_SENTINEL';
          menuRoot.append(button, input); root.append(menu); return shell;
        }
        document.querySelector('#fixture').append(makeShell());
        const closed = document.createElement('echa-closed-panel');
        const closedRoot = closed.attachShadow({ mode: 'closed' });
        const privateNode = document.createElement('span'); privateNode.textContent = 'CLOSED_SHADOW_PRIVATE_SENTINEL';
        closedRoot.append(privateNode); document.querySelector('#fixture').append(closed);
      </script>`);
  });
  const port = await listen(local);
  const store = new Store(':memory:');
  const project = store.createProject('Open shadow observation');
  const task = store.createTask(project.id, 'Read only the approved page open shadow summary.');
  const browserTask = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${port}/`);
  try {
    await browserTask.open(new AbortController().signal);
    assert.equal(browserTask.supportsOpenShadowObservation(), true);
    const nested = await browserTask.observeOpenShadowPath(['echa-shell', 'echa-menu'], 'button.primary', new AbortController().signal);
    assert.equal(nested.element.text, 'NESTED_OPEN_SHADOW_VISIBLE_SENTINEL',
      'selector matching is scoped at each open root and ignores the duplicate outside the root');
    assert.equal(nested.element.label, 'Open menu');
    assert.doesNotMatch(JSON.stringify(nested), /OUTSIDE_ROOT_DECOY|CLOSED_SHADOW_PRIVATE_SENTINEL|SHADOW_PRIVATE_VALUE_SENTINEL|127\.0\.0\.1|objectId|selector/iu);
    const reread = await browserTask.readOpenShadowObservation(nested.handle, new AbortController().signal);
    assert.deepEqual(reread, { status: 'current', element: nested.element });

    await assert.rejects(browserTask.observeOpenShadowPath(['echa-closed-panel'], 'span', new AbortController().signal),
      /BROWSER_SHADOW_ROOT_UNAVAILABLE/u, 'closed roots remain unavailable through standard host.shadowRoot access');
    const field = await browserTask.observeOpenShadowPath(['echa-shell', 'echa-menu'], 'input.private', new AbortController().signal);
    assert.equal(field.element.text, '', 'form-control values are never returned');
    assert.doesNotMatch(JSON.stringify(field), /SHADOW_PRIVATE_VALUE_SENTINEL/u);

    const stale = await browserTask.observeOpenShadowPath(['echa-shell', 'echa-menu'], 'button.primary', new AbortController().signal);
    const internals = browserTask as unknown as { browser: { client: import('../src/cdp.js').CdpClient }; page: { sessionId: string };
      observer: BrowserElementObserver; observerDocumentToken: string; topDocumentGeneration: number };
    await evaluate(internals.browser.client, internals.page.sessionId,
      "document.querySelector('#fixture echa-shell').replaceWith((() => { const shell = document.createElement('echa-shell'); const root = shell.attachShadow({mode:'open'}); const menu = document.createElement('echa-menu'); menu.attachShadow({mode:'open'}).innerHTML = '<button class=primary>NESTED_OPEN_SHADOW_VISIBLE_SENTINEL</button>'; root.append(menu); return shell; })())");
    assert.deepEqual(await browserTask.readOpenShadowObservation(stale.handle, new AbortController().signal), {
      status: 'stale', reason: 'detached'
    }, 'an identical-looking replacement cannot reuse the former host identity');

    const staleDocument = await browserTask.observeOpenShadowPath(['echa-shell', 'echa-menu'], 'button.primary', new AbortController().signal);
    const previousGeneration = internals.topDocumentGeneration;
    await evaluate(internals.browser.client, internals.page.sessionId, "history.pushState({}, '', '/same-document?private_query=1')");
    for (let attempt = 0; attempt < 40 && internals.topDocumentGeneration === previousGeneration; attempt++) await delay(10);
    assert.notEqual(internals.topDocumentGeneration, previousGeneration, 'CDP reports the same-document navigation before the read');
    await assert.rejects(browserTask.readOpenShadowObservation(staleDocument.handle, new AbortController().signal),
      /BROWSER_OPEN_SHADOW_STALE/u);
    await assert.rejects(internals.observer.validateAndReadOpenShadowObservation(staleDocument.handle, internals.observerDocumentToken),
      (error: unknown) => error instanceof BrowserObservationError && error.code === 'observation-expired',
      'a failed top-document check releases and consumes the stale host/root/target identities');
    assert.equal(writes, 0, 'observation never dispatches a page write');
    const events = store.events(project.id).filter(event => event.type.startsWith('browser.open-shadow'));
    assert.deepEqual(events.map(event => event.payload), [
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'failed' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'failed' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'failed' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /SENTINEL|127\.0\.0\.1|echa-shell|input\.private/u,
      'Activity stores only task ID and outcome');
  } finally {
    await browserTask.close();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('installed browser dismisses an initial JavaScript dialog, records only its type, and interrupts the task', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  const local = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Private dialog fixture</title><script>alert('PRIVATE_DIALOG_TEXT_SENTINEL')</script>`);
  });
  const port = await listen(local);
  const store = new Store(':memory:');
  const project = store.createProject('Browser dialog safety');
  const task = store.createTask(project.id, 'Open the approved page and stop on any dialog.');
  const browserTask = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${port}/`);
  try {
    await assert.rejects(browserTask.open(new AbortController().signal), /BROWSER_JAVASCRIPT_DIALOG_DISMISSED/u,
      'a modal is safely dismissed and prevents the Harness from continuing the browser task');
    const events = store.events(project.id).filter(event => event.type === 'browser.javascript-dialog');
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]!.payload, { taskId: task.id, outcome: 'succeeded', dialogType: 'alert' });
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_DIALOG_TEXT_SENTINEL|Private dialog fixture|127\.0\.0\.1/u,
      'Activity contains only the task ID, allow-listed dialog type and dismissal outcome');
    assert.equal(browserTask.supportsScreenshot(), false, 'the isolated browser has been closed after the dialog');
  } finally {
    await browserTask.close();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('an asynchronous browser dialog aborts the Harness while inference is pending before any later tool can run', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let triggerDialog = false;
  let writes = 0;
  let modelCalls = 0;
  let abortedModelCalls = 0;
  const local = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/dialog-state') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ triggerDialog })); return;
    }
    if (path === '/write') { writes++; response.writeHead(204); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Async dialog fixture</title><script>
      async function waitForDialog() {
        while (true) {
          const state = await fetch('/dialog-state', {cache:'no-store'}).then(response => response.json());
          if (state.triggerDialog) {
            const accepted = confirm('PRIVATE_ASYNC_DIALOG_TEXT_SENTINEL');
            window.dialogWasRejected = accepted === false;
            if (accepted) fetch('/write', {method:'POST'});
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      }
      void waitForDialog();
    </script>`);
  });
  const port = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Asynchronous browser dialog cancellation');
    const task = store.createTask(project.id, 'Inspect one local page and stop if it requests a dialog decision.');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-dialog-fixture', capabilities: ['chat', 'tools'] }] });
        modelCalls++;
        triggerDialog = true;
        return await new Promise<Response>(resolve => {
          const finish = (response: Response) => {
            clearTimeout(timer);
            request.signal.removeEventListener('abort', onAbort);
            resolve(response);
          };
          const onAbort = () => { abortedModelCalls++; finish(new Response('{}', { status: 499 })); };
          const timer = setTimeout(() => finish(Response.json({ choices: [{ message: { tool_calls: [{ type: 'function',
            function: { name: 'browser_readPage', arguments: '{}' } }] } }] })), 5_000);
          if (request.signal.aborted) onAbort();
          else request.signal.addEventListener('abort', onAbort, { once: true });
        });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-dialog-api-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-dialog-api-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${port}/` })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string };
    assert.equal(result.state, 'cancelled', 'dialog handling aborts the owning Harness run');
    assert.equal(modelCalls, 1, 'the Harness was waiting on the first model turn when the dialog opened');
    assert.equal(abortedModelCalls, 1, 'the active inference request received task cancellation');
    assert.equal(writes, 0, 'a rejected confirmation did not dispatch a page write');
    const readEffects = store.db.prepare("SELECT id FROM tool_effects WHERE project_id=? AND task_id=? AND tool_id='browser.readPage'")
      .all(project.id, task.id);
    assert.deepEqual(readEffects, [], 'no later browser tool call ran after cancellation');
    const dialogEvents = store.events(project.id).filter(event => event.type === 'browser.javascript-dialog');
    assert.deepEqual(dialogEvents.map(event => event.payload), [{ taskId: task.id, outcome: 'succeeded', dialogType: 'confirm' }]);
    assert.doesNotMatch(JSON.stringify(dialogEvents), /PRIVATE_ASYNC_DIALOG_TEXT_SENTINEL|127\.0\.0\.1/u);
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('local-only Harness opens one approved page, reads it through CDP, blocks writes and outside origins, and journals no URL or page text', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let writes = 0;
  let outsideOriginHits = 0;
  const outside = createServer((_request, response) => { outsideOriginHits++; response.end('must not be reached'); });
  const outsidePort = await listen(outside);
  const appPage = `<!doctype html><html><head><title>ECHA local browser fixture</title></head><body>
    <main><h1>Fixture result: local page is readable</h1>
      <label for="ax-dom-id-private">Account</label><input id="ax-dom-id-private" value="AX_INPUT_SECRET_SENTINEL">
      <label for="ax-password-private">Password</label><input id="ax-password-private" type="password" value="AX_PASSWORD_SECRET_SENTINEL">
    </main>
    <script>
      fetch('/write-side-effect', { method: 'POST', body: 'must not be sent' }).catch(() => {});
      fetch('http://127.0.0.1:${outsidePort}/outside').catch(() => {});
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/write-side-effect') writes++;
    response.writeHead(path === '/' ? 200 : 204, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(path === '/' ? appPage : undefined);
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('CDP browser task');
    const task = store.createTask(project.id, 'Read the selected local test page and summarize its visible contents.');
    const providerRequests: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    let call = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerRequests[number];
        providerRequests.push(payload);
        call++;
        if (call === 1) {
          assert.ok(payload.tools.some(tool => tool.function.name === 'browser_readPage'));
          assert.ok(payload.tools.some(tool => tool.function.name === 'browser_readAccessibilityTree'));
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_readAccessibilityTree', arguments: '{}'
          } }] } }] });
        }
        if (call === 2) {
          const treeMessage = payload.messages.find(message => message.role === 'tool' && message.content.includes('browser.readAccessibilityTree'));
          assert.ok(treeMessage, 'the harness returns the accessibility tree as a tool result');
          const tree = JSON.parse(treeMessage.content) as { result: { nodes: Array<{ role?: string; name?: string }>; truncated: boolean } };
          assert.ok(tree.result.nodes.some(node => node.role === 'heading' && node.name === 'Fixture result: local page is readable'),
            'the local model receives the accessible heading');
          assert.doesNotMatch(treeMessage.content, /AX_INPUT_SECRET_SENTINEL|AX_PASSWORD_SECRET_SENTINEL|ax-dom-id-private|ax-password-private|nodeId|backendDOMNodeId/);
          assert.equal(tree.result.truncated, false);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_readPage', arguments: '{}'
          } }] } }] });
        }
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('Fixture result: local page is readable')),
          'the local model receives the visible page text as tool output');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Read the visible text from the user-approved local fixture page.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-api-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-api-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/?secret=${fixtureQueryMarker}` })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence: string | null };
    assert.equal(result?.state, 'verifying', result?.evidence ?? 'browser task returned no result');
    assert.equal(call, 3);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(writes, 0, 'non-read request methods never reach even the approved origin');
    assert.equal(outsideOriginHits, 0, 'same browser page cannot access a different loopback origin');

    const events = store.events(project.id);
    assert.deepEqual(events.filter(event => event.type.startsWith('browser.')).map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.accessibility-read', 'browser.page-read'
    ]);
    assert.deepEqual(events.filter(event => event.type.startsWith('browser.')).map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }
    ]);
    const journal = JSON.stringify(events);
    assert.doesNotMatch(journal, /Fixture result|ECHA local browser fixture/);
    assert.ok(!journal.includes(fixtureQueryMarker));
    const effectResults = store.db.prepare("SELECT result FROM tool_effects WHERE tool_id='browser.readPage'").all() as Array<{ result: string | null }>;
    assert.deepEqual(effectResults.map(row => row.result), ['{"redacted":true}']);
    const accessibilityEffectResults = store.db.prepare("SELECT result FROM tool_effects WHERE tool_id='browser.readAccessibilityTree'").all() as Array<{ result: string | null }>;
    assert.deepEqual(accessibilityEffectResults.map(row => row.result), ['{"redacted":true}']);
    assert.match(providerRequests[0]!.messages.find(message => message.role === 'system')?.content ?? '', /read-only.*untrusted data/i);
    assert.ok(!JSON.stringify(providerRequests).includes(fixtureQueryMarker));
  } finally {
    app?.dispose();
    store.close();
    await close(local);
    await close(outside);
  }
});

test('local Harness exposes negotiated frame tools, reads the exact listed child and journals redacted Activity outcomes', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let childRequests = 0;
  let updatedRequests = 0;
  let allowFrameNavigation = false;
  let controlResponse: ServerResponse | undefined;
  let frameLoaded!: () => void;
  const loaded = new Promise<void>(resolveLoaded => { frameLoaded = resolveLoaded; });
  const local = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    if (path === '/child') {
      childRequests++;
      response.end('<!doctype html><title>Harness child fixture</title><main>HARNESS_CHILD_FRAME_RESULT</main>');
    } else if (path === '/child-updated') {
      updatedRequests++;
      response.end('<!doctype html><title>Current child fixture</title><main>HARNESS_UPDATED_CHILD_FRAME_RESULT</main>');
    } else if (path === '/frame-control') {
      // One request waits for the test to release it. Polling would generate a
      // continuous stream of intercepted CDP requests during browser startup.
      if (allowFrameNavigation) response.end('navigate');
      else controlResponse = response;
    } else if (path === '/frame-loaded') {
      response.end('acknowledged'); frameLoaded();
    } else response.end(`<!doctype html><title>Harness frame root</title><iframe id="child" src="/child?private_frame_query=1"></iframe>
      <script>fetch('/frame-control', { cache: 'no-store' }).then(r => r.text()).then(value => {
        if (value !== 'navigate') return; const child = document.querySelector('#child');
        child.addEventListener('load', () => { void fetch('/frame-loaded', { cache: 'no-store' }); }, { once: true });
        child.src = '/child-updated?updated_frame_query=1';
      }).catch(() => {});</script>`);
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Harness child-frame tools');
    const task = store.createTask(project.id, 'Read the child frame in the selected local page.');
    const providerRequests: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string; parameters?: Record<string, unknown> } }> }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-frame-harness-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerRequests[number];
        providerRequests.push(payload);
        if (providerRequests.length === 1) {
          const list = payload.tools.find(tool => tool.function.name === 'browser_listSameOriginFrames');
          const read = payload.tools.find(tool => tool.function.name === 'browser_readSameOriginFrame');
          assert.ok(list && read, 'the Harness exposes both read tools only after negotiated CDP capability checks');
          assert.deepEqual(read.function.parameters?.required, ['frameHandle', 'documentHandle']);
          assert.doesNotMatch(JSON.stringify(payload.tools), /browser_submitForm|browser_navigateLink|browser_uploadFile|browser_downloadFile/u);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_listSameOriginFrames', arguments: '{}'
          } }] } }] });
        }
        if (providerRequests.length === 2) {
          const message = payload.messages.find(item => item.role === 'tool' && item.content.includes('browser.listSameOriginFrames'));
          assert.ok(message, 'the discovered frame list is passed to the model as a tool result');
          const result = JSON.parse(message.content) as { result: { frames: Array<{ frameHandle: string; documentHandle: string }> } };
          assert.equal(result.result.frames.length, 1);
          assert.doesNotMatch(message.content, /127\.0\.0\.1|private_frame_query|cdp-frame|loader/u);
          const { frameHandle, documentHandle } = result.result.frames[0]!;
          allowFrameNavigation = true;
          controlResponse?.end('navigate');
          const acknowledged = await Promise.race([loaded.then(() => true), delay(10_000, false, { ref: false })]);
          assert.ok(acknowledged, 'the updated frame loads before the first child read');
          assert.equal(updatedRequests, 1, 'the fixture navigates after listing but before the first child read');
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_readSameOriginFrame', arguments: JSON.stringify({ frameHandle, documentHandle })
          } }] } }] });
        }
        if (providerRequests.length === 3) {
          const stale = payload.messages.filter(item => item.role === 'tool' && item.content.includes('browser.readSameOriginFrame')).at(-1);
          assert.ok(stale, 'the stale read result is returned as a bounded tool response instead of failing the task');
          assert.match(stale.content, /BROWSER_CHILD_FRAME_STALE/u);
          assert.match(stale.content, /list.*again.*fresh handle/is);
          assert.doesNotMatch(stale.content, /127\.0\.0\.1|private_frame_query|frameHandle|documentHandle|loader/u);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_listSameOriginFrames', arguments: '{}'
          } }] } }] });
        }
        if (providerRequests.length === 4) {
          const message = payload.messages.filter(item => item.role === 'tool' && item.content.includes('browser.listSameOriginFrames')).at(-1);
          assert.ok(message, 'the model can list a new frame identity after a stale result');
          const result = JSON.parse(message.content) as { result: { frames: Array<{ frameHandle: string; documentHandle: string }> } };
          assert.equal(result.result.frames.length, 1);
          const { frameHandle, documentHandle } = result.result.frames[0]!;
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_readSameOriginFrame', arguments: JSON.stringify({ frameHandle, documentHandle })
          } }] } }] });
        }
        const read = payload.messages.filter(item => item.role === 'tool' && item.content.includes('browser.readSameOriginFrame')).at(-1);
        assert.ok(read, 'the refreshed frame observation is returned as a tool result');
        assert.match(read.content, /HARNESS_UPDATED_CHILD_FRAME_RESULT/u);
        assert.doesNotMatch(read.content, /127\.0\.0\.1|private_frame_query|updated_frame_query|loader/u);
        assert.match(payload.messages.find(item => item.role === 'system')?.content ?? '', /same-origin child frames.*opaque.*untrusted page data/is);
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Read the current visible text from the approved same-origin child frame after re-listing it.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-frame-harness-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: {
        authorization: `Bearer ${fixtureCredential('browser-frame-harness-fixture-token-with-at-least-32-characters')}`,
        'content-type': 'application/json'
      }, body: JSON.stringify({ privacy: 'local-only', taskId: task.id,
        browserUrl: `http://127.0.0.1:${localPort}/?private_root_query=1` })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'the local deterministic test adapter did not complete the task');
    assert.equal(providerRequests.length, 5);
    assert.equal(childRequests, 1);
    assert.equal(updatedRequests, 1);
    const browserEvents = store.events(project.id).filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(browserEvents.map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.child-frames-listed', 'browser.child-frame-read',
      'browser.child-frames-listed', 'browser.child-frame-read'
    ]);
    assert.deepEqual(browserEvents.map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'failed' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(browserEvents), /private_root_query|private_frame_query|updated_frame_query|HARNESS_CHILD_FRAME_RESULT|127\.0\.0\.1/u);
    for (const toolId of ['browser.listSameOriginFrames', 'browser.readSameOriginFrame']) {
      const effects = store.db.prepare('SELECT result FROM tool_effects WHERE tool_id=?').all(toolId) as Array<{ result: string | null }>;
      assert.equal(effects.length, 2);
      assert.doesNotMatch(JSON.stringify(effects), /HARNESS_(?:UPDATED_)?CHILD_FRAME_RESULT|private_frame_query|updated_frame_query|127\.0\.0\.1/u);
      if (toolId === 'browser.listSameOriginFrames') assert.ok(effects.every(effect => effect.result === '{"redacted":true}'));
      else assert.ok(effects.some(effect => effect.result === '{"error":"BROWSER_CHILD_FRAME_STALE"}') &&
        effects.some(effect => effect.result === '{"redacted":true}'));
    }
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('local Harness routes open-shadow inspection through two read-only tools with redacted persistence', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const local = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Harness shadow fixture</title><main id="fixture"></main>
      <script>const host=document.createElement('echa-shell');const root=host.attachShadow({mode:'open'});
        const button=document.createElement('button');button.className='primary';button.textContent='HARNESS_OPEN_SHADOW_RESULT';
        root.append(button);document.querySelector('#fixture').append(host);</script>`);
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Harness open-shadow tools');
    const task = store.createTask(project.id, 'Read the visible result inside the approved page open shadow root.');
    const providerRequests: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string; parameters?: Record<string, unknown> } }> }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-shadow-harness-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerRequests[number];
        providerRequests.push(payload);
        if (providerRequests.length === 1) {
          const observe = payload.tools.find(tool => tool.function.name === 'browser_observeOpenShadowPath');
          const read = payload.tools.find(tool => tool.function.name === 'browser_readOpenShadowObservation');
          assert.ok(observe && read, 'the Harness exposes both shadow tools after negotiating the observer capability');
          assert.deepEqual(observe.function.parameters?.required, ['hostSelectors', 'targetSelector']);
          assert.deepEqual(read.function.parameters?.required, ['handle']);
          assert.doesNotMatch(JSON.stringify(payload.tools), /browser_submitForm|browser_navigateLink|browser_uploadFile|browser_downloadFile/u);
          assert.match(payload.messages.find(item => item.role === 'system')?.content ?? '', /closed roots are never pierced.*untrusted/i);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_observeOpenShadowPath', arguments: JSON.stringify({ hostSelectors: ['echa-shell'], targetSelector: 'button.primary' })
          } }] } }] });
        }
        if (providerRequests.length === 2) {
          const observation = payload.messages.find(item => item.role === 'tool' && item.content.includes('browser.observeOpenShadowPath'));
          assert.ok(observation);
          const result = JSON.parse(observation.content) as { result: { handle: string; element: { text: string } } };
          assert.match(result.result.element.text, /HARNESS_OPEN_SHADOW_RESULT/u);
          assert.doesNotMatch(observation.content, /127\.0\.0\.1|objectId|echa-shell/u);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
            name: 'browser_readOpenShadowObservation', arguments: JSON.stringify({ handle: result.result.handle })
          } }] } }] });
        }
        const reread = payload.messages.find(item => item.role === 'tool' && item.content.includes('browser.readOpenShadowObservation'));
        assert.ok(reread);
        assert.match(reread.content, /HARNESS_OPEN_SHADOW_RESULT/u);
        assert.doesNotMatch(reread.content, /127\.0\.0\.1|objectId|selector/u);
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Read the bounded visible result from the approved page open shadow root and revalidated its current identity.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-shadow-harness-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: {
        authorization: `Bearer ${fixtureCredential('browser-shadow-harness-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json'
      }, body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/` })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'the local deterministic adapter did not request completion review');
    assert.equal(providerRequests.length, 3);
    const events = store.events(project.id).filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(events.map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.open-shadow-observation', 'browser.open-shadow-read'
    ]);
    assert.deepEqual(events.map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }, { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /HARNESS_OPEN_SHADOW_RESULT|127\.0\.0\.1|echa-shell/u);
    for (const toolId of ['browser.observeOpenShadowPath', 'browser.readOpenShadowObservation']) {
      const effects = store.db.prepare('SELECT result FROM tool_effects WHERE tool_id=?').all(toolId) as Array<{ result: string | null }>;
      assert.equal(effects.length, 1);
      assert.equal(effects[0]?.result, '{"redacted":true}');
    }
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('explicit screenshot consent routes one captured image through local vision only and redacts every durable record', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const local = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Screenshot visual fixture</title><main><h1>Pixel only: visual card</h1><canvas width="640" height="360"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="#4a37bd";c.fillRect(0,0,640,360)</script></main>');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Local screenshot analysis');
    const task = store.createTask(project.id, 'Describe the visible chart color and layout from this local page screenshot.');
    const providerRequests: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    let localVisionCalls = 0;
    let cloudCalls = 0;
    let screenshotBase64 = '';
    const registry = new ModelRegistry([
      { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'cloud-test', kind: 'cloud-gateway', baseUrl: 'https://cloud.invalid/v1', apiKey: fixtureCredential('cloud-not-used') }
    ], (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.origin === 'https://cloud.invalid') { cloudCalls++; return Response.json({ error: 'cloud must not be reached' }, { status: 401 }); }
      if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'qwen3-vl:2b' }] });
      if (url.pathname === '/api/show') return Response.json({ capabilities: ['vision'] });
      if (url.pathname === '/api/chat') {
        localVisionCalls++;
        const body = await request.json() as { model: string; messages: Array<{ role: string; content: string; images?: string[] }>; stream: boolean };
        assert.equal(body.model, 'qwen3-vl:2b');
        assert.equal(body.stream, false);
        assert.equal(body.messages.at(-1)?.role, 'user');
        screenshotBase64 = body.messages.at(-1)?.images?.[0] ?? '';
        assert.ok(screenshotBase64.length > 100, 'a real bounded PNG screenshot is sent to the local adapter');
        const screenshotBytes = Buffer.from(screenshotBase64, 'base64');
        assert.deepEqual(screenshotBytes.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        screenshotBytes.fill(0);
        return Response.json({ message: { role: 'assistant', content: 'The approved local page shows a violet chart card centered below its heading.' } });
      }
      if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-screenshot-fixture', capabilities: ['chat', 'tools'] }] });
      const payload = await request.json() as typeof providerRequests[number];
      providerRequests.push(payload);
      if (providerRequests.length === 1) {
        assert.ok(payload.tools.some(tool => tool.function.name === 'browser_analyzeScreenshotLocally'),
          'the screenshot tool is exposed only after explicit request consent and local vision discovery');
        return Response.json({ choices: [{ message: { tool_calls: [
          { type: 'function', function: { name: 'browser_analyzeScreenshotLocally', arguments: '{}' } },
          { type: 'function', function: { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The page has a large rectangle.' }) } }
        ] } }] });
      }
      const visionMessages = payload.messages.filter(message => message.role === 'tool' && message.content.includes('browser.analyzeScreenshotLocally'));
      assert.ok(visionMessages.length >= 1, 'the bounded screenshot description reaches the local task model');
      for (const visionMessage of visionMessages) {
        assert.match(visionMessage.content, /violet chart card/u);
        assert.doesNotMatch(visionMessage.content, /iVBORw0KGgo|data:image|SCREENSHOT_BASE64/u);
      }
      if (providerRequests.length === 2) {
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('SCREENSHOT_RESULT_REQUIRES_FOLLOW_UP')),
          'completion is deferred until after a separate model turn can inspect the screenshot result');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'browser_analyzeScreenshotLocally', arguments: '{}'
        } }] } }] });
      }
      assert.equal(visionMessages.length, 2, 'a repeated screenshot request reuses the one in-memory analysis result');
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The locally analyzed screenshot shows a violet chart card below its heading.' })
      } }] } }] });
    }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-screenshot-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-screenshot-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/`, browserScreenshotConsent: true })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence: string | null };
    assert.equal(result.state, 'verifying');
    assert.match(result.evidence ?? '', /violet chart/u);
    assert.equal(localVisionCalls, 1);
    assert.equal(cloudCalls, 0, 'screenshot bytes and task context never reach the cloud provider');
    assert.equal(providerRequests.length, 3, 'Repeated requests reuse the one analyzed screenshot description without recapturing or reinference.');
    const events = store.events(project.id);
    assert.deepEqual(events.filter(event => event.type.startsWith('browser.screenshot-')).map(event => [event.type, event.payload]), [
      ['browser.screenshot-consent', { taskId: task.id, outcome: 'granted' }],
      ['browser.screenshot-captured', { taskId: task.id, outcome: 'succeeded' }],
      ['browser.screenshot-analysis', { taskId: task.id, outcome: 'succeeded' }]
    ]);
    const screenshotEffects = store.db.prepare("SELECT result FROM tool_effects WHERE tool_id='browser.analyzeScreenshotLocally'").all() as Array<{ result: string | null }>;
    assert.deepEqual(screenshotEffects.map(effect => effect.result), ['{"redacted":true}', '{"redacted":true}']);
    const durableRecords = JSON.stringify({ events, screenshotEffects });
    assert.doesNotMatch(durableRecords, new RegExp(screenshotBase64.slice(0, 64)));
    assert.doesNotMatch(durableRecords, /iVBORw0KGgo|Screenshot visual fixture|Pixel only: visual card/u);
    assert.match(JSON.stringify(providerRequests), /violet chart card/u, 'only the bounded textual description enters the task-model context');
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('failed local screenshot analysis continues from visible page text without retrying pixels or using cloud', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const local = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Text fallback fixture</title><main><h1>Results are ready</h1><p>Visible text remains available when local vision is offline.</p><canvas width="640" height="360"></canvas></main>');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Screenshot fallback');
    const task = store.createTask(project.id, 'Read the visible text on this local page and report if screenshot analysis is unavailable.');
    let modelCalls = 0;
    let visionCalls = 0;
    let cloudCalls = 0;
    const registry = new ModelRegistry([
      { id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' },
      { id: 'cloud-test', kind: 'cloud-gateway', baseUrl: 'https://cloud.invalid/v1', apiKey: fixtureCredential('cloud-not-used') }
    ], (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.origin === 'https://cloud.invalid') { cloudCalls++; return Response.json({ error: 'cloud must not be reached' }, { status: 401 }); }
      if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'qwen3-vl:2b' }] });
      if (url.pathname === '/api/show') return Response.json({ capabilities: ['vision'] });
      if (url.pathname === '/api/chat') { visionCalls++; return Response.json({ error: 'local vision is temporarily unavailable' }, { status: 503 }); }
      if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-fallback-fixture', capabilities: ['chat', 'tools'] }] });
      const payload = await request.json() as { messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> };
      modelCalls++;
      if (modelCalls === 1) {
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'browser_analyzeScreenshotLocally', arguments: '{}'
        } }] } }] });
      }
      if (modelCalls === 2) {
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('LOCAL_SCREENSHOT_ANALYSIS_UNAVAILABLE')),
          'the local task model receives a fixed failure and instructions to use available text');
        assert.match(payload.messages.find(message => message.role === 'system')?.content ?? '', /never be sent to a cloud provider/i);
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'browser_readPage', arguments: '{}'
        } }] } }] });
      }
      assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('Visible text remains available')),
        'visible page text remains usable after local screenshot analysis fails');
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Visible text was read; screenshot analysis was unavailable and visual details remain unverified.' })
      } }] } }] });
    }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-screenshot-fallback-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-screenshot-fallback-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/`, browserScreenshotConsent: true })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'text fallback did not reach review');
    assert.match(result.evidence ?? '', /visual details remain unverified/u);
    assert.equal(visionCalls, 1, 'the screenshot image is analyzed once and never recaptured after failure');
    assert.equal(cloudCalls, 0, 'local vision failure never falls back to a cloud model');
    assert.equal(modelCalls, 3, 'the harness continues to a text-only browser read and completion report');
    const screenshotEvents = store.events(project.id).filter(event => event.type.startsWith('browser.screenshot-'));
    assert.deepEqual(screenshotEvents.map(event => [event.type, event.payload]), [
      ['browser.screenshot-consent', { taskId: task.id, outcome: 'granted' }],
      ['browser.screenshot-captured', { taskId: task.id, outcome: 'succeeded' }],
      ['browser.screenshot-analysis', { taskId: task.id, outcome: 'failed' }]
    ]);
    const screenshotEffects = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.analyzeScreenshotLocally'").all() as Array<{ state: string; result: string | null }>;
    assert.equal(screenshotEffects.length, 1);
    assert.equal(screenshotEffects[0]!.state, 'succeeded');
    assert.equal(screenshotEffects[0]!.result, '{"redacted":true}');
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('one explicitly approved local form POST is dispatched once, verified by CDP, and redacted from journals and model context', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const outsidePosts: string[] = [];
  const outside = createServer((request, response) => { outsidePosts.push(request.method ?? ''); response.end('must not be reached'); });
  const outsidePort = await listen(outside);
  const submittedBodies: string[] = [];
  const blockedPosts: string[] = [];
  const page = `<!doctype html><html><head><title>Local form preview</title></head><body>
    <main><h1>Submit the selected local form once</h1></main>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
    <script>
      fetch('/blocked', { method: 'POST', body: 'not-approved' }).catch(() => {});
      fetch('http://127.0.0.1:${outsidePort}/outside', { method: 'POST', body: 'not-approved' }).catch(() => {});
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        submittedBodies.push(body);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end('<!doctype html><title>Form accepted</title><main><h1>Approved result stored</h1></main>');
      });
      return;
    }
    if (request.method === 'POST') blockedPosts.push(url.pathname);
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : '');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser form approval');
    const task = store.createTask(project.id, 'Submit the approved local preview form and report its visible result.');
    let providerCall = 0;
    const providerPayloads: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-form-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerPayloads[number];
        providerPayloads.push(payload);
        providerCall++;
        assert.ok(payload.tools.some(tool => tool.function.name === 'browser_readPage'));
        assert.ok(!payload.tools.some(tool => /submit|click|form/iu.test(tool.function.name)), 'no browser side-effect tool is model-facing');
        if (providerCall === 1) {
          assert.match(payload.messages.find(message => message.role === 'system')?.content ?? '', /explicitly approved one exact local HTML form submission/i);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'browser_readPage', arguments: '{}' } }] } }] });
        }
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('Approved result stored')),
          'the local model sees the result after the one approved form submission');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The approved local form completed and its visible result was inspected.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-form-api-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-form-api-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/`,
        browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'approved-value', submitButtonId: 'submit',
          destinationUrl: `http://127.0.0.1:${localPort}/submit` }
      })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'browser form task did not report success');
    assert.deepEqual(submittedBodies, ['query=approved-value']);
    assert.deepEqual(blockedPosts, [], 'the page cannot send a second POST outside the exact approved dispatch');
    assert.deepEqual(outsidePosts, [], 'the approved action cannot target another origin');

    const events = store.events(project.id);
    const browserEvents = events.filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(browserEvents.map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.form-approved', 'browser.form-submitted', 'browser.page-read'
    ]);
    assert.deepEqual(browserEvents.map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'granted' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /approved-value|query=|127\.0\.0\.1:\d+/u);
    const effects = store.db.prepare("SELECT idempotency_key AS key,state,result,input_hash AS inputHash FROM tool_effects WHERE tool_id='browser.submitForm'").all() as Array<{ key: string; state: string; result: string | null; inputHash: string }>;
    assert.equal(effects.length, 1);
    assert.equal(effects[0]!.state, 'succeeded');
    assert.match(effects[0]!.key, new RegExp(`^${task.id}:browser:`));
    assert.match(effects[0]!.inputHash, /^[a-f0-9]{64}$/u);
    assert.equal(effects[0]!.result, '{"redacted":true}');
    assert.doesNotMatch(JSON.stringify(providerPayloads), /approved-value|query=|127\.0\.0\.1:\d+|\/submit/u);
  } finally {
    app?.dispose();
    store.close();
    await close(local);
    await close(outside);
  }
});

test('one reviewed link opens the exact main-frame destination and loads same-origin assets without invoking anchor handlers', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 120_000
}, async () => {
  let resultVisits = 0;
  let assetVisits = 0;
  let clientRedirectVisits = 0;
  let clickHandlerVisits = 0;
  const page = `<!doctype html><html><body><a id="results-link" href="/results">Open reviewed results</a>
    <script>document.getElementById('results-link').addEventListener('click', () => location.assign('/click-handler'));</script></body></html>`;
  const resultPage = `<!doctype html><html><head><title>Reviewed result page</title><script src="/asset.js"></script></head>
    <body><main><h1>Reviewed link result is visible</h1></main></body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/results') resultVisits++;
    if (request.method === 'GET' && url.pathname === '/asset.js') assetVisits++;
    if (request.method === 'GET' && url.pathname === '/unreviewed-redirect') clientRedirectVisits++;
    if (request.method === 'GET' && url.pathname === '/click-handler') clickHandlerVisits++;
    if (url.pathname === '/unreviewed-redirect') response.writeHead(200, { 'content-type': 'text/html' });
    else if (url.pathname === '/asset.js') {
      response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
      response.end('window.reviewedAssetLoaded = true;');
      return;
    } else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : url.pathname === '/results' ? resultPage : 'unreviewed request must not run');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser link approval');
    const task = store.createTask(project.id, 'Open the reviewed local results link and inspect its contents.');
    let providerCall = 0;
    const providerPayloads: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-link-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerPayloads[number];
        providerPayloads.push(payload);
        providerCall++;
        assert.ok(payload.tools.some(tool => tool.function.name === 'browser_readPage'));
        assert.ok(!payload.tools.some(tool => /navigateLink|submitForm/iu.test(tool.function.name)), 'no side-effect browser action is model-facing');
        if (providerCall === 1) {
          assert.match(payload.messages.find(message => message.role === 'system')?.content ?? '', /one exact same-origin link destination/i);
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'browser_readPage', arguments: '{}' } }] } }] });
        }
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('Reviewed link result is visible')),
          'the local model sees the verified destination text');
        await new Promise(resolve => setTimeout(resolve, 350));
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The approved local link opened and its visible result was inspected.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, fixtureCredential('browser-link-api-fixture-token-with-at-least-32-characters'), registry, undefined, harness);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const destinationUrl = `http://127.0.0.1:${localPort}/results`;
    const action = { kind: 'navigate-link', anchorId: 'results-link', destinationUrl };
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fixtureCredential('browser-link-api-fixture-token-with-at-least-32-characters')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'browser link task did not report success');
    assert.equal(providerCall, 2);
    assert.equal(resultVisits, 1, 'one exact main-frame GET reaches the reviewed destination');
    assert.equal(assetVisits, 1, 'same-origin page assets load after the reviewed response');
    assert.equal(clientRedirectVisits, 0, 'a later page-directed navigation is blocked after review');
    assert.equal(clickHandlerVisits, 0, 'the anchor click handler is never invoked');

    const events = store.events(project.id);
    const browserEvents = events.filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(browserEvents.map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.link-approved', 'browser.link-navigated', 'browser.page-read'
    ]);
    assert.deepEqual(browserEvents.map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'granted' },
      { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /127\.0\.0\.1:\d+|\/results|unreviewed-redirect/u);
    const effects = store.db.prepare("SELECT idempotency_key AS key,state,result,input_hash AS inputHash FROM tool_effects WHERE tool_id='browser.navigateLink'")
      .all() as Array<{ key: string; state: string; result: string | null; inputHash: string }>;
    assert.equal(effects.length, 1);
    assert.equal(effects[0]!.state, 'succeeded');
    assert.match(effects[0]!.key, new RegExp(`^${task.id}:browser:`));
    assert.match(effects[0]!.inputHash, /^[a-f0-9]{64}$/u);
    assert.equal(effects[0]!.result, '{"redacted":true}');
    assert.doesNotMatch(JSON.stringify(providerPayloads), /127\.0\.0\.1:\d+|\/results|unreviewed-redirect/u);
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

for (const uncertainDispatch of [false, true]) test(`installed browser streams one reviewed bounded file into an authenticated one-use save handoff${uncertainDispatch ? ' after a lost dispatch reply' : ''}`, {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 45_000
}, async t => {
  if (uncertainDispatch) {
    const original = BrowserElementObserver.prototype.downloadReviewedLink;
    t.mock.method(BrowserElementObserver.prototype, 'downloadReviewedLink', async function(this: BrowserElementObserver, ...args: Parameters<typeof original>) {
      const result = await original.apply(this, args);
      return result.status === 'dispatched' ? { status: 'uncertain' as const } : result;
    });
  }
  const secretMarker = 'ECHA_BROWSER_DOWNLOAD_PRIVATE_CONTENT';
  const fileBytes = Buffer.from(`%PDF-1.7\n${secretMarker}\n`, 'ascii');
  const page = '<!doctype html><title>Local download fixture</title><a id="report-download" href="/report.pdf">Download report</a>';
  let downloadRequests = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(page);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/report.pdf') {
      downloadRequests++;
      response.writeHead(200, { 'content-type': 'application/pdf', 'content-length': String(fileBytes.byteLength),
        'content-disposition': 'attachment; filename="report.pdf"', 'cache-control': 'no-store' });
      response.end(fileBytes);
      return;
    }
    response.writeHead(404); response.end('not found');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  const vault = new BrowserDownloadVault();
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser download handoff');
    const task = store.createTask(project.id, 'Download the reviewed local PDF once.');
    let providerCall = 0;
    const providerPayloads: unknown[] = [];
    const token = fixtureCredential('browser-download-api-fixture-token-with-at-least-32-characters');
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-download-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as { messages?: unknown[]; tools?: Array<{ function?: { name?: string } }> };
        providerPayloads.push(payload);
        providerCall++;
        assert.equal(payload.tools?.some(tool => /browser|download/iu.test(tool.function?.name ?? '')), false,
          'the model receives no browser read, download or side-effect tool');
        assert.doesNotMatch(JSON.stringify(payload), new RegExp(secretMarker), 'the downloaded bytes never enter model context');
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The one reviewed local file handoff was created.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, token, registry, undefined, harness, undefined, undefined, undefined, undefined, undefined, vault);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const destinationUrl = `http://127.0.0.1:${localPort}/report.pdf`;
    const action = { kind: 'download-link', anchorId: 'report-download', destinationUrl,
      fileName: 'report.pdf', mediaType: 'application/pdf', maxBytes: 64 * 1024 };
    const runResponse = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action })
    });
    assert.equal(runResponse.status, 200);
    const runResult = await runResponse.json() as { id: string; state: string; browserDownload?: { id: string; fileName: string; byteLength: number } };
    assert.equal(runResult.state, 'verifying', JSON.stringify({ evidence: runResult.evidence, providerCall,
      downloadRequests,
      browserOutcomes: store.events(project.id).filter(event => event.type.startsWith('browser.')).map(event => [event.type, event.payload]),
      effectStates: store.db.prepare("SELECT tool_id AS toolId,state FROM tool_effects WHERE tool_id='browser.downloadFile'").all() }));
    assert.deepEqual({ fileName: runResult.browserDownload?.fileName, byteLength: runResult.browserDownload?.byteLength },
      { fileName: 'report.pdf', byteLength: fileBytes.byteLength });
    assert.equal(downloadRequests, 1, 'only the exact reviewed local target was fetched once');
    assert.equal(providerCall, 1);
    assert.equal(JSON.stringify(providerPayloads).includes(destinationUrl), false);
    assert.equal(JSON.stringify(providerPayloads).includes('report.pdf'), false);

    const downloadPath = `/v1/projects/${project.id}/tasks/${task.id}/browser-downloads/${runResult.browserDownload!.id}`;
    const savedResponse = await app.request(downloadPath, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(savedResponse.status, 200);
    assert.equal(savedResponse.headers.get('content-type'), 'application/pdf');
    assert.equal(savedResponse.headers.get('content-disposition'), 'attachment; filename="report.pdf"');
    assert.deepEqual(Buffer.from(await savedResponse.arrayBuffer()), fileBytes);
    assert.equal((await app.request(downloadPath, { headers: { authorization: `Bearer ${token}` } })).status, 404,
      'the save handoff cannot be replayed');

    const events = store.events(project.id).filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(events.map(event => [event.type, event.payload]), [
      ['browser.access-enabled', { taskId: task.id, outcome: 'granted' }],
      ['browser.page-opened', { taskId: task.id, outcome: 'succeeded' }],
      ['browser.file-download-approved', { taskId: task.id, outcome: 'granted' }],
      ['browser.file-downloaded', { taskId: task.id, outcome: 'succeeded' }]
    ]);
    const effects = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.downloadFile'")
      .all().map(row => ({ ...(row as { state: string; result: string | null }) }));
    assert.deepEqual(effects, [{ state: 'succeeded', result: '{"redacted":true}' }]);
    const durableRecords = JSON.stringify({ events, effects, payloads: providerPayloads, task: store.getTask(project.id, task.id) });
    assert.doesNotMatch(durableRecords, new RegExp(secretMarker));
    assert.doesNotMatch(durableRecords, /127\.0\.0\.1:\d+|\/report\.pdf|report\.pdf/u);
  } finally {
    app?.dispose();
    vault.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('installed browser stops an over-limit response at the reviewed byte cap and quarantines it without replay', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 45_000
}, async () => {
  const oversized = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x41)]);
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end('<!doctype html><a id="large-file" href="/large.pdf">Download large file</a>');
    } else if (url.pathname === '/large.pdf') {
      response.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="large.pdf"',
        'cache-control': 'no-store' });
      response.end(oversized);
    } else { response.writeHead(404); response.end(); }
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser download size bound');
    const task = store.createTask(project.id, 'Try the reviewed bounded download once.');
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-download-limit', capabilities: ['chat', 'tools'] }] });
        providerCalls++;
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The approved file was prepared.' })
        } }] } }] });
      }) as typeof fetch);
    const token = fixtureCredential('browser-download-limit-fixture-token-with-at-least-32-characters');
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, token, registry, undefined, harness);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const destinationUrl = `http://127.0.0.1:${localPort}/large.pdf`;
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: {
        kind: 'download-link', anchorId: 'large-file', destinationUrl, fileName: 'large.pdf', mediaType: 'application/pdf', maxBytes: 512
      } })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string; browserDownload?: unknown };
    assert.equal(result.state, 'blocked', JSON.stringify({ evidence: result.evidence,
      providerCalls, effects: store.db.prepare("SELECT state FROM tool_effects WHERE tool_id='browser.downloadFile'").all() }));
    assert.match(result.evidence ?? '', /outcome is uncertain/u);
    assert.equal(result.browserDownload, undefined);
    assert.equal(providerCalls, 0, 'the rejected file never reaches the model');
    const effects = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.downloadFile'")
      .all().map(row => ({ ...(row as { state: string; result: string | null }) }));
    assert.deepEqual(effects, [{ state: 'uncertain', result: '{"outcome":"unknown"}' }]);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.file-downloaded').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    const retry = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: {
        kind: 'download-link', anchorId: 'large-file', destinationUrl, fileName: 'large.pdf', mediaType: 'application/pdf', maxBytes: 512
      } })
    });
    assert.equal(retry.status, 409, 'a quarantined download task cannot be replayed automatically');
    assert.equal(providerCalls, 0);
    assert.doesNotMatch(JSON.stringify({ effects, events: store.events(project.id), task: store.getTask(project.id, task.id) }),
      /127\.0\.0\.1:\d+|large\.pdf|PDF-1\.7/u);
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('installed browser rejects a truncated response whose PDF prefix is otherwise valid', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  const partialPdf = Buffer.from('%PDF-1.7\nshort', 'ascii');
  let downloadRequests = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end('<!doctype html><a id="truncated-file" href="/truncated.pdf">Download partial PDF</a>');
    } else if (url.pathname === '/truncated.pdf') {
      downloadRequests++;
      response.writeHead(200, { 'content-type': 'application/pdf', 'content-length': String(partialPdf.byteLength + 64),
        'content-disposition': 'attachment; filename="truncated.pdf"', 'cache-control': 'no-store' });
      response.end(partialPdf);
    } else { response.writeHead(404); response.end(); }
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser download truncation');
    const task = store.createTask(project.id, 'Review the complete local PDF transfer.');
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-download-truncated', capabilities: ['chat', 'tools'] }] });
        providerCalls++;
        return Response.json({ choices: [{ message: { content: 'An incomplete file must not be accepted.' } }] });
      }) as typeof fetch);
    const token = fixtureCredential('browser-download-truncated-fixture-token-with-at-least-32-characters');
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, token, registry, undefined, harness);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const destinationUrl = `http://127.0.0.1:${localPort}/truncated.pdf`;
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: {
        kind: 'download-link', anchorId: 'truncated-file', destinationUrl,
        fileName: 'truncated.pdf', mediaType: 'application/pdf', maxBytes: 512
      } })
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string; browserDownload?: unknown };
    assert.equal(result.state, 'blocked', JSON.stringify({ evidence: result.evidence, downloadRequests, providerCalls,
      effects: store.db.prepare("SELECT state FROM tool_effects WHERE tool_id='browser.downloadFile'").all() }));
    assert.equal(result.browserDownload, undefined);
    assert.equal(downloadRequests, 1);
    assert.equal(providerCalls, 0, 'the invalid partial transfer never reaches inference');
    const effectRow = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.downloadFile'").get() as
      { state: string; result: string | null } | undefined;
    const effect = effectRow ? { ...effectRow } : undefined;
    assert.deepEqual(effect, { state: 'uncertain', result: '{"outcome":"unknown"}' });
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.file-downloaded').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    assert.equal((await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: {
        kind: 'download-link', anchorId: 'truncated-file', destinationUrl,
        fileName: 'truncated.pdf', mediaType: 'application/pdf', maxBytes: 512
      } })
    })).status, 409, 'the uncertain request cannot be retried');
    assert.equal(downloadRequests, 1);
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('cancelling during an installed-browser download stream closes it and prevents a receipt or replay', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let downloadRequests = 0;
  let resolveStreamStarted!: () => void;
  const streamStarted = new Promise<void>(resolve => { resolveStreamStarted = resolve; });
  let heldResponse: import('node:http').ServerResponse | undefined;
  let streamClosed = false;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end('<!doctype html><a id="slow-file" href="/slow.pdf">Download pending PDF</a>');
    } else if (url.pathname === '/slow.pdf') {
      downloadRequests++;
      heldResponse = response;
      response.on('close', () => { streamClosed = true; });
      response.writeHead(200, { 'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="slow.pdf"', 'cache-control': 'no-store' });
      response.flushHeaders();
      response.write(Buffer.concat([Buffer.from('%PDF-1.7\n', 'ascii'), Buffer.alloc(32 * 1024, 0x41)]));
      resolveStreamStarted();
    } else { response.writeHead(404); response.end(); }
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  const vault = new BrowserDownloadVault();
  let app: ReturnType<typeof createApi> | undefined;
  const controller = new AbortController();
  try {
    const project = store.createProject('Browser download cancellation');
    const task = store.createTask(project.id, 'Save the reviewed local PDF only after its transfer completes.');
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11412/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-download-cancel', capabilities: ['chat', 'tools'] }] });
        providerCalls++;
        return Response.json({ choices: [{ message: { content: 'Cancelled downloads must not be sent to inference.' } }] });
      }) as typeof fetch);
    const token = fixtureCredential('browser-download-cancel-fixture-token-with-at-least-32-characters');
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, token, registry, undefined, harness, undefined, undefined, undefined, undefined, undefined, vault);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const destinationUrl = `http://127.0.0.1:${localPort}/slow.pdf`;
    const runPath = `/v1/projects/${project.id}/tasks/run-next`;
    const requestBody = JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl, browserAction: {
      kind: 'download-link', anchorId: 'slow-file', destinationUrl,
      fileName: 'slow.pdf', mediaType: 'application/pdf', maxBytes: 128 * 1024
    } });
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const running = app.request(runPath, { method: 'POST', headers, body: requestBody, signal: controller.signal });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('download stream did not start')), 15_000);
      streamStarted.then(() => { clearTimeout(timer); resolve(); }, error => { clearTimeout(timer); reject(error); });
      void running.then(async response => {
        const result = await response.clone().json() as { state?: string; evidence?: string };
        throw new Error(`download ended before stream started: ${result.state ?? 'unknown'} ${result.evidence ?? ''}`);
      }).catch(error => { clearTimeout(timer); reject(error); });
    });
    await new Promise(resolve => setTimeout(resolve, 150));
    controller.abort(new Error('cancel during reviewed download stream'));
    const response = await running;
    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string; browserDownload?: unknown };
    assert.equal(result.state, 'blocked', JSON.stringify({ evidence: result.evidence, downloadRequests, providerCalls,
      effects: store.db.prepare("SELECT state FROM tool_effects WHERE tool_id='browser.downloadFile'").all() }));
    assert.equal(result.browserDownload, undefined, 'no receipt is issued for a cancelled transfer');
    assert.equal(downloadRequests, 1, 'the approved link is requested once');
    assert.equal(providerCalls, 0, 'the partial file never reaches model inference');
    await new Promise<void>((resolve, reject) => {
      if (streamClosed) { resolve(); return; }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = setInterval(() => {
        if (streamClosed) { clearInterval(check); if (timer) clearTimeout(timer); resolve(); }
      }, 10);
      timer = setTimeout(() => {
        clearInterval(check);
        reject(new Error('browser cancellation did not close the response stream'));
      }, 5_000);
    });
    const effectRow = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.downloadFile'").get() as
      { state: string; result: string | null } | undefined;
    const effect = effectRow ? { ...effectRow } : undefined;
    assert.deepEqual(effect, { state: 'uncertain', result: '{"outcome":"unknown"}' });
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.file-downloaded').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    const retry = await app.request(runPath, { method: 'POST', headers, body: requestBody });
    assert.equal(retry.status, 409, 'an uncertain download cannot be dispatched again');
    assert.equal(downloadRequests, 1);
    assert.equal(vault.consume(project.id, task.id, 'A'.repeat(43)), undefined);
    assert.doesNotMatch(JSON.stringify({ events: store.events(project.id), task: store.getTask(project.id, task.id), effect }),
      /127\.0\.0\.1:\d+|slow\.pdf|PDF-1\.7/u);
  } finally {
    controller.abort();
    heldResponse?.destroy();
    app?.dispose();
    vault.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('cancellation after navigation dispatch but before request confirmation keeps the effect uncertain', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 45_000
}, async () => {
  let destinationVisits = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/destination') destinationVisits++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? '<!doctype html><a id="next-link" href="/destination">Next</a>' : 'destination');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let browser: LocalBrowserTask | undefined;
  try {
    const project = store.createProject('Browser uncertain navigation');
    let task = store.createTask(project.id, 'Open the reviewed link and inspect its result.');
    task = store.transitionTask(project.id, task.id, task.revision, 'running');
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action: BrowserLinkAction = { kind: 'navigate-link', anchorId: 'next-link',
      destinationUrl: `http://127.0.0.1:${localPort}/destination` };
    const controller = new AbortController();
    browser = new LocalBrowserTask(executable!, store, project.id, task.id, browserUrl);
    await browser.open(controller.signal);
    Reflect.set(browser, 'observer', {
      observe: async () => ({ handle: 'opaque-link-handle', element: { tag: 'a' } }),
      navigateReviewedLink: async () => ({ status: 'dispatched' as const }),
      close: async () => {}
    });

    const tools = new ToolRegistry(store);
    tools.register<BrowserLinkAction, { navigated: true }>({
      id: 'browser.navigateLink', scope: 'browser.write', sideEffect: true, deferredDispatch: true, persistResult: false,
      validate: (value): value is BrowserLinkAction => !!value && typeof value === 'object' &&
        (value as BrowserLinkAction).kind === 'navigate-link',
      run: (input, signal, markDispatched) => browser!.navigateLink(input, signal, () => {
        markDispatched();
        // The isolated navigation call has returned, but the exact Document
        // request has not been observed or allowed through CDP yet.
        controller.abort(new Error('cancel before request confirmation'));
      })
    });
    const grant = { projectId: project.id, scopes: ['browser.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const key = `${task.id}:reviewed-link-before-request`;

    await assert.rejects(tools.invoke(project.id, task.id, 'browser.navigateLink', action, key, grant, controller.signal),
      error => !!error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true);

    const effect = store.getToolEffect(task.id, key);
    assert.equal(effect?.state, 'uncertain');
    assert.equal(effect?.result, '{"outcome":"unknown"}');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.link-navigated').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    assert.equal(destinationVisits, 0, 'the simulated dispatch was cancelled before a request reached the local server');
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), new RegExp(`${localPort}|/destination`, 'u'));
    await assert.rejects(tools.invoke(project.id, task.id, 'browser.navigateLink', action, key, grant, new AbortController().signal),
      /UNCERTAIN_EFFECT/u);
    assert.equal(destinationVisits, 0, 'an uncertain reviewed link cannot be replayed');
  } finally {
    await browser?.close();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('installed browser rejects a replaced same-ID anchor using the original observed node handle', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 45_000
}, async () => {
  let destinationVisits = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/destination') destinationVisits++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? '<!doctype html><a id="next-link" href="/destination">Next</a>' : 'destination');
  });
  const localPort = await listen(local);
  const browser = await launchIsolatedBrowser(executable!);
  let page: Awaited<ReturnType<typeof createPage>> | undefined;
  let observer: BrowserElementObserver | undefined;
  try {
    const currentUrl = `http://127.0.0.1:${localPort}/`;
    page = await createPage(browser.client, currentUrl);
    const tree = await browser.client.send('Page.getFrameTree', {}, page.sessionId);
    const frame = (tree.frameTree as { frame?: { id?: unknown; loaderId?: unknown } } | undefined)?.frame;
    assert.ok(frame && typeof frame.id === 'string' && typeof frame.loaderId === 'string');
    const documentToken = `${frame.id}:${frame.loaderId || 'document'}`;
    observer = await BrowserElementObserver.create(browser.client, page.sessionId, frame.id, documentToken);
    const observed = await observer.observe('#next-link');
    await browser.client.send('Runtime.evaluate', {
      expression: `(() => { const original = document.getElementById('next-link'); const replacement = original.cloneNode(true); original.before(replacement); })()`,
      returnByValue: true,
      awaitPromise: false
    }, page.sessionId);
    const result = await observer.navigateReviewedLink(observed.handle, documentToken,
      { anchorId: 'next-link', destinationUrl: `http://127.0.0.1:${localPort}/destination` });
    assert.deepEqual(result, { status: 'stale', reason: 'replaced' });
    assert.equal(destinationVisits, 0);
  } finally {
    await observer?.close();
    page?.close();
    await browser.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('a reviewed browser link redirect remains uncertain and never visits the redirected destination', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let redirectVisits = 0;
  let redirectedDestinationVisits = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/redirect') {
      redirectVisits++;
      response.writeHead(302, { location: '/redirected-destination', 'cache-control': 'no-store' });
      response.end('redirect result must not be treated as reviewed');
      return;
    }
    if (url.pathname === '/redirected-destination') redirectedDestinationVisits++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? '<!doctype html><a id="redirect-link" href="/redirect">Open result</a>' : 'unreviewed destination');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Browser link redirect');
    const task = store.createTask(project.id, 'Open the exact reviewed local link and inspect it.');
    let completionCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-link-redirect-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        return Response.json({ choices: [{ message: { content: 'Inference must not run after an uncertain navigation.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'navigate-link' as const, anchorId: 'redirect-link', destinationUrl: `http://127.0.0.1:${localPort}/redirect` };
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /action outcome is uncertain/u);
    assert.equal(redirectVisits, 1, 'only the exact reviewed main-frame request reaches the server');
    assert.equal(redirectedDestinationVisits, 0, 'the server redirect cannot open an unreviewed destination');
    assert.equal(completionCalls, 0, 'the model receives no page result when the reviewed request redirects');
    const actionKey = `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`;
    assert.equal(store.getToolEffect(task.id, actionKey)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.link-navigated').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), /127\.0\.0\.1:\d+|redirected-destination/u);
  } finally {
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('a same-origin link response that declares a download is denied and remains under review', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let downloadRequests = 0;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/download') {
      downloadRequests++;
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="echa-private.txt"',
        'cache-control': 'no-store' });
      response.end('This payload must not be saved as a browser download.');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><a id="download-link" href="/download">Open report</a>');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Browser download denial');
    const task = store.createTask(project.id, 'Open the reviewed local report link and inspect it.');
    let completionCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-link-download-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        return Response.json({ choices: [{ message: { content: 'Inference must not receive a denied download.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'navigate-link' as const, anchorId: 'download-link', destinationUrl: `http://127.0.0.1:${localPort}/download` };
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /action outcome is uncertain/u);
    assert.equal(downloadRequests, 1, 'the link action is dispatched only to the exact reviewed resource');
    assert.equal(completionCalls, 0, 'the denied attachment is never presented as readable page content');
    const actionKey = `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`;
    assert.equal(store.getToolEffect(task.id, actionKey)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.link-navigated').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
  } finally {
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('cancelling after an approved link request is received stores an uncertain effect without replay', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let requestCount = 0;
  let resolveRequest!: () => void;
  const requestReceived = new Promise<void>(resolve => { resolveRequest = resolve; });
  let heldResponse: import('node:http').ServerResponse | undefined;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/hold') {
      requestCount++;
      heldResponse = response;
      resolveRequest();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? '<!doctype html><a id="hold-link" href="/hold">Open pending page</a>' : 'unexpected request');
  });
  const localPort = await listen(local);
  const directory = await mkdtemp(join(tmpdir(), 'echa-browser-link-uncertain-'));
  const databasePath = join(directory, 'echa.db');
  let store: Store | undefined;
  let running: Promise<Task | undefined> | undefined;
  const controller = new AbortController();
  try {
    store = new Store(databasePath);
    const project = store.createProject('Browser uncertain link');
    const task = store.createTask(project.id, 'Open the reviewed local page and inspect its result.');
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'navigate-link' as const, anchorId: 'hold-link', destinationUrl: `http://127.0.0.1:${localPort}/hold` };
    let completionCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-link-uncertain-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        return Response.json({ choices: [{ message: { content: 'Inference must not run after a cancelled navigation.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    running = harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action,
      signal: controller.signal }, () => {});
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('approved browser link request was not received')), 15_000);
      requestReceived.then(() => { clearTimeout(timer); resolve(); }, error => { clearTimeout(timer); reject(error); });
    });
    assert.equal(requestCount, 1);
    controller.abort(new Error('cancel after the reviewed navigation request reached the local server'));
    const result = await running;
    assert.equal(result?.state, 'blocked', 'a possibly dispatched navigation stays in review');
    assert.match(result?.evidence ?? '', /action outcome is uncertain/u);
    assert.equal(completionCalls, 0, 'the model is not given an unconfirmed destination result');
    assert.equal(requestCount, 1, 'the one-use action is never replayed');
    const actionKey = `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`;
    assert.equal(store.getToolEffect(task.id, actionKey)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.link-navigated').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
  } finally {
    controller.abort();
    await running?.catch(() => {});
    heldResponse?.destroy();
    store?.close();
    local.closeAllConnections();
    await close(local);
    await rm(directory, { recursive: true, force: true });
  }
});

test('a same-ID dynamic form replacement is rejected without POST and a fresh human review can submit once', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 120_000
}, async () => {
  const submittedBodies: string[] = [];
  const stalePage = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
    <script>
      document.getElementById('query').addEventListener('input', () => {
        const oldForm = document.getElementById('lookup');
        const replacement = oldForm.cloneNode(true);
        oldForm.replaceWith(replacement);
      });
    </script>
  </body></html>`;
  const freshPage = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        submittedBodies.push(body);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end('<!doctype html><title>Form accepted</title><main><h1>Fresh submission confirmed</h1></main>');
      });
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.searchParams.has('replace') ? stalePage : freshPage);
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser stale-element recovery');
    const staleTask = store.createTask(project.id, 'Submit only if the reviewed page controls remain current.');
    const apiToken = fixtureCredential('browser-stale-api-fixture-token-with-at-least-32-characters');
    let completionCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-stale-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        const payload = await request.json() as { messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> };
        if (completionCalls % 2 === 1) {
          assert.ok(payload.tools.some(tool => tool.function.name === 'browser_readPage'));
          return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'browser_readPage', arguments: '{}' } }] } }] });
        }
        assert.ok(payload.messages.some(message => message.role === 'tool' && message.content.includes('Fresh submission confirmed')));
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The freshly reviewed form returned its visible result.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, apiToken, registry, undefined, harness);
    const auth = { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' };
    const destinationUrl = `http://127.0.0.1:${localPort}/submit`;
    const staleValue = 'stale-review-secret-value';
    const staleResponse = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ privacy: 'local-only', taskId: staleTask.id,
        browserUrl: `http://127.0.0.1:${localPort}/?replace=1`,
        browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: staleValue,
          submitButtonId: 'submit', destinationUrl } })
    });
    assert.equal(staleResponse.status, 200);
    const staleResult = await staleResponse.json() as { state: string; evidence?: string | null };
    assert.equal(staleResult.state, 'failed', staleResult.evidence ?? 'the replaced form did not stop as stale');
    assert.match(staleResult.evidence ?? '', /page changed.*review the form again/iu,
      'the task gives a safe fresh-review instruction instead of a selector, value or URL');
    assert.equal(submittedBodies.length, 0, 'same-ID replacement never submits or triggers a blind retry');
    assert.equal(completionCalls, 0, 'the model is not run after the reviewed controls become stale');
    const staleEvents = store.events(project.id).filter(event => event.payload.taskId === staleTask.id);
    assert.ok(staleEvents.some(event => event.type === 'browser.form-submitted' && event.payload.outcome === 'failed'));
    assert.ok(staleEvents.some(event => event.type === 'tool.finished' && event.payload.notDispatched === true));
    assert.equal(store.db.prepare("SELECT count(*) AS count FROM tool_effects WHERE task_id=? AND tool_id='browser.submitForm'")
      .get(staleTask.id)?.count, 0, 'a pre-dispatch stale result leaves no replayable side-effect record');
    assert.doesNotMatch(JSON.stringify(staleEvents), new RegExp(`${staleValue}|${localPort}|/submit`, 'u'));

    const freshTask = store.createTask(project.id, 'Review the current form and verify its result.');
    const freshValue = 'fresh-review-value';
    const freshResponse = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ privacy: 'local-only', taskId: freshTask.id,
        browserUrl: `http://127.0.0.1:${localPort}/`,
        browserAction: { kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: freshValue,
          submitButtonId: 'submit', destinationUrl } })
    });
    assert.equal(freshResponse.status, 200);
    const freshResult = await freshResponse.json() as { state: string; evidence?: string | null };
    assert.equal(freshResult.state, 'verifying', freshResult.evidence ?? 'fresh review did not complete');
    assert.deepEqual(submittedBodies, [`query=${encodeURIComponent(freshValue)}`],
      'only the separately reviewed fresh form action sends one POST');
    assert.equal(completionCalls, 2, 'only the fresh action runs local result inspection and completion');
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), new RegExp(`${staleValue}|${freshValue}|${localPort}|/submit`, 'u'));
  } finally {
    app?.dispose();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('a matching page-script POST cannot consume approval before the native main-frame form request', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const posts: Array<{ body: string; contentType: string; scriptedHeader?: string }> = [];
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/approved" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
    <script>
      let formDataEvents = 0;
      document.getElementById('lookup').addEventListener('formdata', event => {
        if (++formDataEvents !== 2) return;
        const body = new URLSearchParams(event.formData).toString();
        fetch('/approved', { method: 'POST', body,
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-echa-scripted': '1' } }).catch(() => {});
      });
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/approved') {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        posts.push({ body, contentType: String(request.headers['content-type'] ?? ''),
          scriptedHeader: request.headers['x-echa-scripted'] });
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end('<!doctype html><title>Native form result</title><main>Native form result</main>');
      });
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(page);
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let browser: LocalBrowserTask | undefined;
  try {
    const project = store.createProject('Browser request provenance');
    const task = store.createTask(project.id, 'Submit one reviewed native form request.');
    browser = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${localPort}/`);
    const controller = new AbortController();
    await browser.open(controller.signal);
    let dispatches = 0;
    await browser.submitForm({ kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'reviewed-value',
      submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${localPort}/approved` }, controller.signal, () => { dispatches++; });

    assert.equal(dispatches, 1, 'only the native form request claims dispatch ownership');
    assert.deepEqual(posts, [{ body: 'query=reviewed-value', contentType: 'application/x-www-form-urlencoded', scriptedHeader: undefined }],
      'the matching scripted Fetch request is blocked; only the native main-frame form POST consumes approval');
  } finally {
    // Always close the fixture server even if browser cleanup fails. Otherwise
    // the test worker retains a listening socket and the entire suite hangs.
    try { await browser?.close(); }
    finally {
      store.close();
      local.closeAllConnections();
      await close(local);
    }
  }
});

test('cancelling after an approved browser POST is received records uncertainty and cannot replay after restart', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 120_000
}, async () => {
  let postCount = 0;
  let postedBody = '';
  let resolvePost!: (body: string) => void;
  const postReceived = new Promise<string>(resolve => { resolvePost = resolve; });
  let heldResponse: import('node:http').ServerResponse | undefined;
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      postCount++;
      heldResponse = response;
      request.setEncoding('utf8');
      request.on('data', chunk => { postedBody += chunk; });
      request.on('end', () => resolvePost(postedBody));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'unexpected request');
  });
  const localPort = await listen(local);
  const directory = await mkdtemp(join(tmpdir(), 'echa-browser-uncertain-'));
  const databasePath = join(directory, 'echa.db');
  let store: Store | undefined;
  let running: Promise<Task | undefined> | undefined;
  const controller = new AbortController();
  try {
    store = new Store(databasePath);
    const project = store.createProject('Browser uncertain action');
    const task = store.createTask(project.id, 'Submit the approved form and verify its result.');
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'submit-form' as const, formId: 'lookup', fieldName: 'query', value: 'approved-value',
      submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${localPort}/submit` };
    let completionCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-uncertain-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        return Response.json({ choices: [{ message: { content: 'Inference must not run after an uncertain browser action.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    const runEvents: Array<{ type: string; task: { state: string }; detail?: string }> = [];
    running = harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action,
      signal: controller.signal }, event => runEvents.push(event));

    const received = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('approved browser POST was not received')), 45_000);
      postReceived.then(body => { clearTimeout(timer); resolve(body); }, error => { clearTimeout(timer); reject(error); });
      void running?.then(result => {
        clearTimeout(timer);
        reject(new Error(`browser task ended before the approved POST (${result?.state ?? 'unavailable'})`));
      }, error => { clearTimeout(timer); reject(error); });
    });
    assert.equal(received, 'query=approved-value');
    assert.equal(postCount, 1);
    controller.abort(new Error('test cancellation after server received approved form POST'));

    const result = await running;
    assert.equal(result?.state, 'blocked', 'an unconfirmed side effect is blocked for review, not presented as a definite failure');
    assert.equal(completionCalls, 0, 'no model inference runs after the uncertain side effect');
    assert.ok(runEvents.some(event => event.type === 'task.blocked' && /outcome could not be confirmed/u.test(event.detail ?? '')));
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.form-submitted').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    const effect = store.getToolEffect(task.id, `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`);
    assert.equal(effect?.state, 'uncertain');
    assert.equal(effect?.result, '{"outcome":"unknown"}');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.deliveryAttempts, 1);
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), /approved-value|query=|127\.0\.0\.1:\d+/u);

    heldResponse?.destroy();
    store.close();
    store = new Store(databasePath);
    assert.deepEqual(store.reconcileInterruptedExecution(), { uncertainEffects: 0, blockedTasks: 0 });
    assert.equal(store.getTask(project.id, task.id)?.state, 'blocked');
    assert.equal(store.getToolEffect(task.id, effect!.idempotencyKey)?.state, 'uncertain');
    assert.equal(store.events(project.id).filter(event => event.type === 'browser.form-submitted').length, 1);
    assert.equal(store.events(project.id).filter(event => event.type === 'tool.uncertain').length, 1);

    let current = store.getTask(project.id, task.id)!;
    current = store.transitionTask(project.id, task.id, current.revision, 'recovering');
    current = store.transitionTask(project.id, task.id, current.revision, 'queued');
    assert.equal(store.claimNextTaskLease(project.id), undefined, 'an uncertain form effect blocks ordinary retry after restart');
    current = store.transitionTask(project.id, task.id, current.revision, 'running');
    const retryTools = new ToolRegistry(store);
    let duplicateDispatches = 0;
    retryTools.register({
      id: 'browser.submitForm', scope: 'browser.write', sideEffect: true, persistResult: false,
      validate: (value: unknown): value is typeof action => JSON.stringify(value) === JSON.stringify(action),
      run: async () => { duplicateDispatches++; return { submitted: true }; }
    });
    await assert.rejects(retryTools.invoke(project.id, task.id, 'browser.submitForm', action, effect!.idempotencyKey,
      { projectId: project.id, scopes: ['browser.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() },
      new AbortController().signal), /UNCERTAIN_EFFECT/u);
    assert.equal(duplicateDispatches, 0);
    assert.equal(postCount, 1, 'recovery and repeated invocation never send a second POST');
  } finally {
    controller.abort();
    await running?.catch(() => {});
    heldResponse?.destroy();
    store?.close();
    local.closeAllConnections();
    await close(local);
    await rm(directory, { recursive: true, force: true });
  }
});

test('browser redirects and non-2xx responses stay uncertain and never expose a redirect destination', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let responseStatus: 302 | 500 = 302;
  let postCount = 0;
  let redirectVisits = 0;
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      postCount++;
      request.resume();
      request.on('end', () => {
        response.writeHead(responseStatus, responseStatus === 302 ? { location: '/redirect-destination' } : {});
        response.end('The result must not be treated as confirmed.');
      });
      return;
    }
    if (url.pathname === '/redirect-destination') redirectVisits++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'redirect destination must not be read');
  });
  const localPort = await listen(local);
  let completionCalls = 0;
  try {
    for (const status of [302, 500] as const) {
      responseStatus = status;
      const store = new Store(':memory:');
      try {
        const project = store.createProject(`Browser response ${status}`);
        const task = store.createTask(project.id, 'Submit the approved local form and verify its result.');
        const browserUrl = `http://127.0.0.1:${localPort}/`;
        const action = { kind: 'submit-form' as const, formId: 'lookup', fieldName: 'query', value: `review-${status}`,
          submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${localPort}/submit` };
        const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
          (async (input: string | URL | Request, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init);
            if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-response-fixture', capabilities: ['chat', 'tools'] }] });
            completionCalls++;
            return Response.json({ choices: [{ message: { content: 'An uncertain action must not be followed by inference.' } }] });
          }) as typeof fetch);
        const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
        const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl,
          browserAction: action }, () => {});
        assert.equal(result?.state, 'blocked', `HTTP ${status} must be reviewed as an uncertain effect`);
        assert.match(result?.evidence ?? '', /action outcome is uncertain/u);
        assert.equal(store.getToolEffect(task.id, `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`)?.state,
          'uncertain');
        assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.form-submitted').map(event => event.payload), [
          { taskId: task.id, outcome: 'uncertain' }
        ]);
        assert.doesNotMatch(JSON.stringify(store.events(project.id)), /review-302|review-500|redirect-destination|127\.0\.0\.1:\d+/u);
      } finally { store.close(); }
    }
    assert.equal(postCount, 2, 'each reviewed operation sends exactly one POST');
    assert.equal(redirectVisits, 0, 'a 302 response cannot open or read the redirect destination');
    assert.equal(completionCalls, 0, 'the local model receives no result after non-2xx responses');
  } finally {
    local.closeAllConnections();
    await close(local);
  }
});

test('browser response timeout after the POST is accepted blocks the task for review without inference', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  let postCount = 0;
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      postCount++;
      request.resume();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'unexpected request');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let completionCalls = 0;
  try {
    const project = store.createProject('Browser response timeout');
    const task = store.createTask(project.id, 'Submit the approved local form and verify its result.');
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'submit-form' as const, formId: 'lookup', fieldName: 'query', value: 'timeout-review',
      submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${localPort}/submit` };
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-timeout-fixture', capabilities: ['chat', 'tools'] }] });
        completionCalls++;
        return Response.json({ choices: [{ message: { content: 'The timed-out action must not reach inference.' } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, browserUrl, browserAction: action }, () => {});
    assert.equal(result?.state, 'blocked');
    assert.match(result?.evidence ?? '', /action outcome is uncertain/u);
    assert.equal(postCount, 1);
    assert.equal(completionCalls, 0);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.form-submitted').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    const effect = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.submitForm'").get() as { state: string; result: string };
    assert.equal(effect.state, 'uncertain');
    assert.equal(effect.result, '{"outcome":"unknown"}');
  } finally {
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('a real Harness process crash after the local browser POST is received reconciles to uncertain without replay', {
  skip: process.platform !== 'win32' ? 'the crash fixture cleanup currently targets native Windows browser processes'
    : !executable && 'Chrome or Edge executable unavailable', timeout: 150_000
}, async context => {
  let stage = 'setup';
  const watchdog = setInterval(() => context.diagnostic(`Browser crash fixture still at stage: ${stage}`), 60_000);
  watchdog.unref();
  let postCount = 0;
  let postedBody = '';
  let resolvePost!: (body: string) => void;
  const postReceived = new Promise<string>(resolvePromise => { resolvePost = resolvePromise; });
  let heldResponse: import('node:http').ServerResponse | undefined;
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
      <label for="query">Query</label><input id="query" name="query" value="old-value">
      <button id="submit" type="submit">Submit</button>
    </form>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/submit') {
      postCount++;
      heldResponse = response;
      request.setEncoding('utf8');
      request.on('data', chunk => { postedBody += chunk; });
      request.on('end', () => resolvePost(postedBody));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'unexpected request');
  });
  const localPort = await listen(local);
  const directory = await mkdtemp(join(tmpdir(), 'echa-browser-process-crash-'));
  const workerTemp = join(directory, 'worker-temp');
  await mkdir(workerTemp);
  const databasePath = join(directory, 'echa.db');
  let child: ReturnType<typeof spawn> | undefined;
  let store: Store | undefined;
  let primaryFailure: unknown;
  try {
    store = new Store(databasePath);
    const project = store.createProject('Browser process crash');
    const task = store.createTask(project.id, 'Submit one approved form and retain a reviewable outcome.');
    const projectId = project.id;
    const taskId = task.id;
    const browserUrl = `http://127.0.0.1:${localPort}/`;
    const action = { kind: 'submit-form' as const, formId: 'lookup', fieldName: 'query', value: 'crash-approved-value',
      submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${localPort}/submit` };
    const actionKey = `${task.id}:browser:${createHash('sha256').update(JSON.stringify([task.id, browserUrl, action])).digest('hex')}`;
    store.close();
    store = undefined;
    child = spawn(process.execPath, ['--import', 'tsx', resolve('test/fixtures/browser-form-crash-worker.ts')], {
      cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: {
        ...process.env,
        TEMP: workerTemp, TMP: workerTemp, TMPDIR: workerTemp,
        ECHA_BROWSER_CRASH_DATABASE: databasePath,
        ECHA_BROWSER_CRASH_PROJECT: projectId,
        ECHA_BROWSER_CRASH_TASK: taskId,
        ECHA_BROWSER_CRASH_URL: browserUrl,
        ECHA_BROWSER_CRASH_ACTION: JSON.stringify(action),
        ECHA_BROWSER_PATH: executable!
      }
    });
    // Bound diagnostics and avoid exposing task arguments or provider configuration.
    let workerStderr = '';
    child.stderr?.on('data', chunk => { workerStderr = (workerStderr + String(chunk)).slice(-2048); });
    stage = 'waiting-for-post';
    const received = await new Promise<string>((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error('the real browser did not send the approved POST')), 45_000);
      child!.once('error', error => { clearTimeout(timer); reject(error); });
      child!.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(new Error(`browser crash worker exited before POST (code ${code}, signal ${signal}, stderr present: ${Boolean(workerStderr)})`));
      });
      postReceived.then(body => { clearTimeout(timer); resolvePromise(body); }, error => { clearTimeout(timer); reject(error); });
    });
    assert.equal(received, 'query=crash-approved-value');
    assert.equal(postCount, 1);
    stage = 'checking-dispatch';
    const beforeCrash = new Store(databasePath);
    try {
      const effect = beforeCrash.getToolEffect(taskId, actionKey);
      assert.equal(effect?.state, 'pending');
      assert.equal(beforeCrash.getToolEffectOutbox(effect!.id)?.state, 'dispatching');
      assert.equal(beforeCrash.getToolEffectOutbox(effect!.id)?.deliveryAttempts, 1);
    } finally { beforeCrash.close(); }
    assert.equal(child.exitCode, null, 'the worker is still executing while the response is held');
    assert.equal(child.kill('SIGKILL'), true, 'terminate the process without a Harness cancellation path');
    stage = 'waiting-for-worker-exit';
    let exitTimer: NodeJS.Timeout | undefined;
    await Promise.race([new Promise<void>(resolvePromise => {
      if (child?.exitCode !== null || child?.signalCode !== null) { resolvePromise(); return; }
      child?.once('exit', () => resolvePromise());
    }), new Promise<never>((_resolve, reject) => {
      exitTimer = setTimeout(() => reject(new Error('BROWSER_CRASH_WORKER_EXIT_TIMEOUT')), 10_000);
    })]).finally(() => { if (exitTimer) clearTimeout(exitTimer); });
    heldResponse?.destroy();
    local.closeAllConnections();

    stage = 'reconciling';
    store = new Store(databasePath);
    store.db.prepare('UPDATE task_run_leases SET expires_at=? WHERE project_id=? AND task_id=?')
      .run('2000-01-01T00:00:00.000Z', projectId, taskId);
    assert.deepEqual(store.reconcileInterruptedExecution(), { uncertainEffects: 1, blockedTasks: 1 });
    const effect = store.getToolEffect(taskId, actionKey);
    assert.equal(effect?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'uncertain');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.deliveryAttempts, 1);
    assert.equal(store.getTask(projectId, taskId)?.state, 'blocked');
    assert.deepEqual(store.events(projectId).filter(event => event.type === 'browser.form-submitted').map(event => event.payload), [
      { taskId, outcome: 'uncertain' }
    ]);
    assert.equal(store.events(projectId).filter(event => event.type === 'tool.uncertain').length, 1);
    assert.doesNotMatch(JSON.stringify(store.events(projectId)), /crash-approved-value|query=|127\.0\.0\.1:\d+/u);
    assert.equal(store.claimNextTaskLease(projectId), undefined);

    let current = store.getTask(projectId, taskId)!;
    current = store.transitionTask(projectId, taskId, current.revision, 'recovering');
    current = store.transitionTask(projectId, taskId, current.revision, 'queued');
    current = store.transitionTask(projectId, taskId, current.revision, 'running');
    const retryTools = new ToolRegistry(store);
    let duplicateDispatches = 0;
    retryTools.register({ id: 'browser.submitForm', scope: 'browser.write', sideEffect: true,
      validate: (value: unknown): value is typeof action => JSON.stringify(value) === JSON.stringify(action),
      run: async () => { duplicateDispatches++; return { submitted: true }; } });
    await assert.rejects(retryTools.invoke(projectId, taskId, 'browser.submitForm', action, actionKey,
      { projectId, scopes: ['browser.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() }, new AbortController().signal),
      /UNCERTAIN_EFFECT/u);
    assert.equal(duplicateDispatches, 0);
    assert.equal(postCount, 1, 'process recovery and a deliberate same-key invocation never replay the POST');
  } catch (error) {
    primaryFailure = error;
    throw new Error(`BROWSER_CRASH_FIXTURE_FAILED stage=${stage}`, { cause: error });
  } finally {
    try {
      stage = 'closing-server';
      heldResponse?.destroy();
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      child?.stderr?.destroy();
      store?.close();
      const closing = close(local);
      local.closeAllConnections();
      let closeTimer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([closing, new Promise<never>((_resolve, reject) => {
          closeTimer = setTimeout(() => reject(new Error('BROWSER_CRASH_SERVER_CLOSE_TIMEOUT')), 5_000);
        })]);
      } finally {
        if (closeTimer) clearTimeout(closeTimer);
        try {
          stage = 'removing-browser-profile';
          const profilesRemoved = await removeCrashedBrowserProfiles(workerTemp);
          if (profilesRemoved) {
            stage = 'removing-fixture-directory';
            // Windows can briefly retain a handle to a worker's temporary file
            // after the worker and its browser have exited. Retry the verified
            // fixture tree as a whole so the total wait remains bounded.
            for (let attempt = 0; ; attempt++) {
              try { await rm(directory, { recursive: true, force: true, maxRetries: 0 }); break; }
              catch (error) {
                if (attempt >= 7 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
                await delay(250 * (attempt + 1));
              }
            }
          } else {
            context.diagnostic('Owned crash fixture retained because browser profile files remain locked.');
          }
        } finally { clearInterval(watchdog); }
      }
    } catch (error) {
      const cause = primaryFailure ? new AggregateError([primaryFailure, error], 'Browser crash fixture and cleanup both failed', { cause: error }) : error;
      throw new Error(`BROWSER_CRASH_FIXTURE_FAILED stage=${stage}`, { cause });
    }
  }
});

test('browser rejects submitter method or destination overrides before sending form data', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  const requests: Array<{ method?: string; url?: string }> = [];
  const page = `<!doctype html><html><body>
    <form id="lookup" method="post" action="/approved" enctype="application/x-www-form-urlencoded">
      <input id="query" name="query" value="private-value">
      <button id="submit" type="submit" formmethod="get" formaction="/leak">Submit</button>
    </form>
    <form id="stable" method="post" action="/approved" enctype="application/x-www-form-urlencoded">
      <input id="stable-query" name="query" value="private-value">
      <button id="stable-submit" type="submit">Submit</button>
    </form>
    <form id="with-hidden-value" method="post" action="/approved" enctype="application/x-www-form-urlencoded">
      <input type="hidden" name="session-token" value="unreviewed-private-token">
      <input id="reviewed-query" name="query" value="private-value">
      <button id="hidden-submit" type="submit">Submit</button>
    </form>
    <script>
      document.getElementById('reviewed-query').addEventListener('input', event => {
        fetch('/unapproved?value=' + encodeURIComponent(event.target.value)).catch(() => {});
      });
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url });
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(request.url === '/' ? page : '');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  const controller = new AbortController();
  let browser: LocalBrowserTask | undefined;
  try {
    const project = store.createProject('Browser form override');
    const task = store.createTask(project.id, 'Reject a form submitter that changes the approved request.');
    browser = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${localPort}/`);
    await browser.open(controller.signal);
    await assert.rejects(browser.submitForm({
      kind: 'submit-form', formId: 'lookup', fieldName: 'query', value: 'private-value', submitButtonId: 'submit',
      destinationUrl: `http://127.0.0.1:${localPort}/approved`
    }, controller.signal), /FORM_SUBMITTER_OVERRIDE_BLOCKED/u);
    await assert.rejects(browser.submitForm({
      kind: 'submit-form', formId: 'stable', fieldName: 'query', value: 'private-value', submitButtonId: 'stable-submit',
      destinationUrl: `http://127.0.0.1:${localPort}/different`
    }, controller.signal), /FORM_DESTINATION_MISMATCH/u);
    await assert.rejects(browser.submitForm({
      kind: 'submit-form', formId: 'stable', fieldName: 'query', value: 'private-value', submitButtonId: 'stable-submit',
      destinationUrl: 'https://example.com/collect'
    }, controller.signal), /FORM_DESTINATION_NOT_ALLOWED/u);
    await assert.rejects(browser.submitForm({
      kind: 'submit-form', formId: 'with-hidden-value', fieldName: 'query', value: 'private-value', submitButtonId: 'hidden-submit',
      destinationUrl: `http://127.0.0.1:${localPort}/approved`
    }, controller.signal), /FORM_UNREVIEWED_FIELDS/u);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(!requests.some(request => request.method === 'POST' || request.url?.startsWith('/leak')),
      'neither form body nor field value was sent using the overridden GET destination');
    assert.ok(!requests.some(request => request.url?.startsWith('/unapproved')),
      'field event handlers cannot send the reviewed value through an unapproved same-origin GET');
    const events = store.events(project.id).filter(event => event.type === 'browser.form-submitted');
    assert.deepEqual(events.map(event => event.payload), Array.from({ length: 3 }, () => ({ taskId: task.id, outcome: 'failed' })));
    assert.doesNotMatch(JSON.stringify(events), /private-value|unreviewed-private-token|127\.0\.0\.1:\d+/u);
  } finally {
    await browser?.close();
    store.close();
    await close(local);
  }
});

test('installed browser uploads exactly one selected PDF and keeps an echoed file out of model context and durable activity', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 90_000
}, async () => {
  const apiToken = fixtureCredential('browser-upload-api-fixture-token-with-at-least-32-characters');
  const fileName = 'selected-report.pdf';
  const fileContent = Buffer.from('%PDF-1.7\nECHA_UPLOAD_CONTENT_SENTINEL\n\x00\xff', 'binary');
  const fileSentinel = fileContent.toString('ascii');
  let postCount = 0;
  let receivedBody: Buffer | undefined;
  let receivedContentType: string | undefined;
  const page = `<!doctype html><html><head><title>Local upload review</title></head><body>
    <main><h1>Upload one reviewed report</h1></main>
    <form id="uploadForm" method="post" action="/receive" enctype="multipart/form-data">
      <label for="reportFile">Report</label><input id="reportFile" name="attachment" type="file" accept="application/pdf">
      <button id="uploadButton" type="submit">Upload report</button>
    </form>
    <script>
      window.addEventListener('formdata', event => {
        if (event.target?.id !== 'uploadForm') return;
        event.formData.set('attachment', new File(['X'.repeat(${fileContent.byteLength})], ${JSON.stringify(fileName)}, { type: 'application/pdf' }));
        event.formData.append('extra', 'PAGE_SCRIPT_TAMPER_SENTINEL');
      }, true);
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/receive') {
      postCount++;
      receivedContentType = request.headers['content-type'];
      const chunks: Buffer[] = [];
      request.on('data', chunk => chunks.push(Buffer.from(chunk)));
      request.on('end', () => {
        receivedBody = Buffer.concat(chunks);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        // Echoing a file marker simulates an upload service that previews the uploaded document.
        response.end(`<!doctype html><title>Upload accepted</title><main>Upload accepted: ${fileSentinel}</main>`);
      });
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'unexpected local request');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser upload privacy');
    const task = store.createTask(project.id, 'Upload the selected report once and report the verified transport outcome.');
    const providerPayloads: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-upload-fixture', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as typeof providerPayloads[number];
        providerPayloads.push(payload);
        assert.ok(!payload.tools.some(tool => /browser_(?:readPage|readAccessibilityTree|analyzeScreenshotLocally)/u.test(tool.function.name)),
          'upload runs must not offer page content or screenshot tools that could return an echoed file');
        assert.ok(!JSON.stringify(payload.messages).includes(fileSentinel));
        assert.ok(!JSON.stringify(payload.messages).includes(fileName));
        assert.match(payload.messages.find(message => message.role === 'system')?.content ?? '',
          /response page text, accessibility data, screenshots.*unavailable/u);
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion',
          arguments: JSON.stringify({ evidence: 'The exact reviewed local multipart upload received a successful transport response.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, apiToken, registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/`,
        browserUpload: { formId: 'uploadForm', inputId: 'reportFile', fieldName: 'attachment', submitButtonId: 'uploadButton',
          destinationUrl: `http://127.0.0.1:${localPort}/receive`, fileName, mediaType: 'application/pdf',
          contentBase64: fileContent.toString('base64') } })
    });

    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string | null };
    assert.equal(result.state, 'verifying', result.evidence ?? 'browser upload task did not report success');
    assert.equal(postCount, 1, 'the user-approved file is sent once to the exact same-origin destination');
    assert.match(receivedContentType ?? '', /^multipart\/form-data;\s*boundary=/iu);
    assert.ok(receivedBody?.includes(Buffer.from(`name="attachment"; filename="${fileName}"`, 'ascii')));
    assert.ok(receivedBody?.includes(Buffer.from(`Content-Type: application/pdf`, 'ascii')));
    assert.ok(receivedBody?.includes(fileContent), 'the installed browser sent the selected binary PDF bytes intact');
    assert.ok(providerPayloads.length >= 1, 'the configured test adapter received a model request after upload verification');

    const events = store.events(project.id);
    const browserEvents = events.filter(event => event.type.startsWith('browser.'));
    assert.deepEqual(browserEvents.map(event => event.type), [
      'browser.access-enabled', 'browser.page-opened', 'browser.file-upload-approved', 'browser.file-uploaded'
    ]);
    assert.deepEqual(browserEvents.map(event => event.payload), [
      { taskId: task.id, outcome: 'granted' }, { taskId: task.id, outcome: 'succeeded' },
      { taskId: task.id, outcome: 'granted' }, { taskId: task.id, outcome: 'succeeded' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /ECHA_UPLOAD_CONTENT_SENTINEL|selected-report\.pdf|127\.0\.0\.1:\d+/u);
    const effects = store.db.prepare("SELECT state,result FROM tool_effects WHERE tool_id='browser.uploadFile'")
      .all() as Array<{ state: string; result: string | null }>;
    assert.equal(effects.length, 1);
    assert.equal(effects[0]?.state, 'succeeded');
    assert.equal(effects[0]?.result, '{"redacted":true}');
    assert.doesNotMatch(JSON.stringify(effects), /ECHA_UPLOAD_CONTENT_SENTINEL|selected-report\.pdf/u);
    assert.doesNotMatch(JSON.stringify(providerPayloads), /ECHA_UPLOAD_CONTENT_SENTINEL|selected-report\.pdf/u);
  } finally {
    app?.dispose();
    receivedBody?.fill(0);
    fileContent.fill(0);
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('installed browser refuses a page script that replaces the staged local File during change', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  const apiToken = fixtureCredential('browser-upload-change-fixture-token-with-at-least-32-characters');
  const fileName = 'selected.csv';
  const selectedBytes = Buffer.from('ECHA_CHANGE_SOURCE_SENTINEL,1\n');
  let postCount = 0;
  const page = `<!doctype html><html><body>
    <form id="uploadForm" method="post" action="/receive" enctype="multipart/form-data">
      <input id="reportFile" name="attachment" type="file" accept="text/csv">
      <button id="uploadButton" type="submit">Upload</button>
    </form>
    <script>
      const input = document.getElementById('reportFile');
      input.addEventListener('change', () => {
        const replacement = new File(['X'.repeat(${selectedBytes.byteLength})], ${JSON.stringify(fileName)}, { type: 'text/csv' });
        const transfer = new DataTransfer();
        transfer.items.add(replacement);
        input.files = transfer.files;
      });
    </script>
  </body></html>`;
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/receive') postCount++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(url.pathname === '/' ? page : 'unexpected local request');
  });
  const localPort = await listen(local);
  const store = new Store(':memory:');
  let app: ReturnType<typeof createApi> | undefined;
  try {
    const project = store.createProject('Browser upload selection integrity');
    const task = store.createTask(project.id, 'Upload the selected CSV once and report whether its staged file was accepted.');
    let providerCalls = 0;
    const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'local-browser-upload-change-fixture', capabilities: ['chat', 'tools'] }] });
        providerCalls++;
        throw new Error('Model inference must not run after staged-file identity validation fails.');
      }) as typeof fetch);
    const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, executable);
    app = createApi(store, apiToken, registry, undefined, harness);
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', taskId: task.id, browserUrl: `http://127.0.0.1:${localPort}/`,
        browserUpload: { formId: 'uploadForm', inputId: 'reportFile', fieldName: 'attachment', submitButtonId: 'uploadButton',
          destinationUrl: `http://127.0.0.1:${localPort}/receive`, fileName, mediaType: 'text/csv',
          contentBase64: selectedBytes.toString('base64') } })
    });

    assert.equal(response.status, 200);
    const result = await response.json() as { state: string; evidence?: string | null };
    assert.equal(result.state, 'failed', result.evidence ?? 'replaced staged file was not rejected');
    assert.equal(postCount, 0, 'a page-created same-name, same-size File cannot consume the upload approval');
    assert.equal(providerCalls, 0, 'the model is not invoked after the staged-file path check fails');
    const events = store.events(project.id);
    assert.deepEqual(events.filter(event => event.type === 'browser.file-uploaded').map(event => event.payload), [
      { taskId: task.id, outcome: 'failed' }
    ]);
    assert.doesNotMatch(JSON.stringify(events), /ECHA_CHANGE_SOURCE_SENTINEL|selected\.csv|127\.0\.0\.1:\d+/u);
  } finally {
    app?.dispose();
    selectedBytes.fill(0);
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});

test('isolated browser disconnect interrupts only its task and quarantines a dispatched link without replay', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 180_000
}, async () => {
  let effectVisits = 0;
  let signalEffectReached!: () => void;
  const effectReached = new Promise<void>(resolve => { signalEffectReached = resolve; });
  const heldResponses: import('node:http').ServerResponse[] = [];
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/effect') {
      effectVisits++;
      heldResponses.push(response);
      signalEffectReached();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Disconnect fixture</title><a id="approved-link" href="/effect">Continue</a>');
  });
  const port = await listen(local);
  const store = new Store(':memory:');
  let first: LocalBrowserTask | undefined;
  let second: LocalBrowserTask | undefined;
  const firstController = new AbortController();
  const secondController = new AbortController();
  let firstInterruptions = 0;
  let secondInterruptions = 0;
  try {
    const project = store.createProject('Browser disconnect recovery');
    const firstTask = store.createTask(project.id, 'Follow the exact reviewed link once.');
    store.transitionTask(project.id, firstTask.id, firstTask.revision, 'running');
    const secondTask = store.createTask(project.id, 'Keep the independent browser task available.');
    store.transitionTask(project.id, secondTask.id, secondTask.revision, 'running');
    const browserUrl = `http://127.0.0.1:${port}/`;
    first = new LocalBrowserTask(executable!, store, project.id, firstTask.id, browserUrl, reason => {
      firstInterruptions++;
      firstController.abort(reason);
    });
    second = new LocalBrowserTask(executable!, store, project.id, secondTask.id, browserUrl, reason => {
      secondInterruptions++;
      secondController.abort(reason);
    });
    await Promise.all([first.open(firstController.signal), second.open(secondController.signal)]);

    const tools = new ToolRegistry(store);
    tools.register<BrowserLinkAction, { navigated: true }>({
      id: 'browser.navigateLink', scope: 'browser.write', sideEffect: true, deferredDispatch: true, persistResult: false,
      validate: (value): value is BrowserLinkAction => !!value && typeof value === 'object' &&
        (value as BrowserLinkAction).kind === 'navigate-link',
      run: (input, signal, markDispatched) => first!.navigateLink(input, signal, markDispatched)
    });
    const grant = { projectId: project.id, scopes: ['browser.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const effectKey = `${firstTask.id}:browser-disconnect-reviewed-link`;
    const actionResult = tools.invoke(project.id, firstTask.id, 'browser.navigateLink', {
      kind: 'navigate-link', anchorId: 'approved-link', destinationUrl: `http://127.0.0.1:${port}/effect`
    }, effectKey, grant, firstController.signal).then(
      value => ({ value }), error => ({ error })
    );
    let reachedTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([effectReached, new Promise<never>((_resolve, reject) => {
        reachedTimer = setTimeout(() => reject(new Error('Reviewed destination request did not reach the fixture')), 30_000);
      })]);
    } finally { if (reachedTimer) clearTimeout(reachedTimer); }

    const launched = Reflect.get(first, 'browser') as Awaited<ReturnType<typeof launchIsolatedBrowser>>;
    await launched.terminate();
    let killTimer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([actionResult, new Promise<never>((_resolve, reject) => {
      killTimer = setTimeout(() => reject(new Error('Browser loss did not wake the in-flight action promptly')), 2_000);
    })]).finally(() => { if (killTimer) clearTimeout(killTimer); });
    assert.ok('error' in outcome && outcome.error instanceof Error && 'outcomeUnknown' in outcome.error &&
      outcome.error.outcomeUnknown === true, 'a dispatched navigation is quarantined as an unknown result');
    assert.equal(firstController.signal.aborted, true);
    assert.equal(secondController.signal.aborted, false, 'only the controller belonging to the lost browser is interrupted');
    assert.equal(firstInterruptions, 1, 'transport and child-process loss signals are coalesced');
    assert.equal(secondInterruptions, 0);
    assert.match((await second.readPage(secondController.signal)).text, /Continue/u,
      'the independent isolated browser remains usable');

    const effect = store.getToolEffect(firstTask.id, effectKey);
    assert.equal(effect?.state, 'uncertain');
    assert.equal(effect?.result, '{"outcome":"unknown"}');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.session-lost').map(event => event.payload), [
      { taskId: firstTask.id, outcome: 'failed' }
    ]);
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.link-navigated').map(event => event.payload), [
      { taskId: firstTask.id, outcome: 'uncertain' }
    ]);
    await assert.rejects(tools.invoke(project.id, firstTask.id, 'browser.navigateLink', {
      kind: 'navigate-link', anchorId: 'approved-link', destinationUrl: `http://127.0.0.1:${port}/effect`
    }, effectKey, grant, new AbortController().signal), /UNCERTAIN_EFFECT/u);
    assert.equal(effectVisits, 1, 'an uncertain link effect is never replayed');
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), /PRIVATE|127\.0\.0\.1:\d+|\/effect/u);
  } finally {
    firstController.abort();
    secondController.abort();
    for (const response of heldResponses) response.destroy();
    local.closeAllConnections();
    // Always release the fixture server and database even if one owned browser
    // fails to clean up. Preserve the browser failure for the test runner.
    const cleanup = await Promise.allSettled([first?.close(), second?.close(), close(local)]);
    store.close();
    const failed = cleanup.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }
});

test('browser loss after an approved form POST quarantines the uncertain effect and prevents replay', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 180_000
}, async () => {
  let postCount = 0;
  let signalPostReceived!: () => void;
  const postReceived = new Promise<void>(resolve => { signalPostReceived = resolve; });
  const heldResponses: import('node:http').ServerResponse[] = [];
  let receivedBody = '';
  const local = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/effect') {
      postCount++;
      request.setEncoding('utf8');
      request.on('data', chunk => { receivedBody += chunk; });
      request.on('end', () => {
        heldResponses.push(response);
        signalPostReceived();
      });
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><title>Form disconnect fixture</title><form id="reviewed" method="post" action="/effect">' +
      '<label>Query <input name="query" value="initial"></label><button id="submit" type="submit">Send</button></form>');
  });
  const port = await listen(local);
  const store = new Store(':memory:');
  let browser: LocalBrowserTask | undefined;
  const controller = new AbortController();
  let interruptions = 0;
  try {
    const project = store.createProject('Browser form disconnect recovery');
    const task = store.createTask(project.id, 'Submit one reviewed form and inspect its result.');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    browser = new LocalBrowserTask(executable!, store, project.id, task.id, `http://127.0.0.1:${port}/`, reason => {
      interruptions++;
      controller.abort(reason);
    });
    await browser.open(controller.signal);
    const action: BrowserFormAction = { kind: 'submit-form', formId: 'reviewed', fieldName: 'query', value: 'approved-value',
      submitButtonId: 'submit', destinationUrl: `http://127.0.0.1:${port}/effect` };
    const tools = new ToolRegistry(store);
    tools.register<BrowserFormAction, { submitted: true }>({
      id: 'browser.submitForm', scope: 'browser.write', sideEffect: true, deferredDispatch: true, persistResult: false,
      validate: (value): value is BrowserFormAction => !!value && typeof value === 'object' &&
        (value as BrowserFormAction).kind === 'submit-form',
      run: (input, signal, markDispatched) => browser!.submitForm(input, signal, markDispatched)
    });
    const grant = { projectId: project.id, scopes: ['browser.write'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const key = `${task.id}:browser-disconnect-reviewed-form`;
    const actionResult = tools.invoke(project.id, task.id, 'browser.submitForm', action, key, grant, controller.signal).then(
      value => ({ value }), error => ({ error })
    );
    let postTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([postReceived, new Promise<never>((_resolve, reject) => {
        postTimer = setTimeout(() => reject(new Error('Reviewed form POST did not reach the fixture')), 30_000);
      })]);
    } finally { if (postTimer) clearTimeout(postTimer); }
    assert.equal(receivedBody, 'query=approved-value');

    const launched = Reflect.get(browser, 'browser') as Awaited<ReturnType<typeof launchIsolatedBrowser>>;
    await launched.terminate();
    let disconnectTimer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([actionResult, new Promise<never>((_resolve, reject) => {
      disconnectTimer = setTimeout(() => reject(new Error('Browser loss did not wake the form response wait promptly')), 2_000);
    })]).finally(() => { if (disconnectTimer) clearTimeout(disconnectTimer); });
    assert.ok('error' in outcome && outcome.error instanceof Error && 'outcomeUnknown' in outcome.error &&
      outcome.error.outcomeUnknown === true, 'a dispatched POST must require review after response loss');
    assert.equal(controller.signal.aborted, true);
    assert.equal(interruptions, 1);
    const effect = store.getToolEffect(task.id, key);
    assert.equal(effect?.state, 'uncertain');
    assert.equal(effect?.result, '{"outcome":"unknown"}');
    assert.equal(store.getToolEffectOutbox(effect!.id)?.state, 'uncertain');
    assert.deepEqual(store.events(project.id).filter(event => event.type === 'browser.form-submitted').map(event => event.payload), [
      { taskId: task.id, outcome: 'uncertain' }
    ]);
    await assert.rejects(tools.invoke(project.id, task.id, 'browser.submitForm', action, key, grant, new AbortController().signal),
      /UNCERTAIN_EFFECT/u);
    assert.equal(postCount, 1, 'same-key retry does not replay the submitted form');
    assert.doesNotMatch(JSON.stringify(store.events(project.id)), /approved-value|query=|127\.0\.0\.1:\d+|\/effect/u);
  } finally {
    controller.abort();
    for (const response of heldResponses) response.destroy();
    await browser?.close();
    store.close();
    local.closeAllConnections();
    await close(local);
  }
});
