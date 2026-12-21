import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { CdpClient, createPage, evaluate, fetchCdpMetadata, launchIsolatedBrowser, negotiateCdpProtocol, parseDevToolsActivePort,
  type CdpEvent,
  parseCdpBrowserMetadata, parseCdpProtocolDescriptor } from '../src/cdp.js';

const browserPaths = [
  process.env.ECHA_BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].filter((path): path is string => Boolean(path));
const executable = browserPaths.find(existsSync);

const endpoint = { port: 45555, path: '/devtools/browser/abcdef0123456789' };
const versionMetadata = {
  Browser: 'Chrome/131.0.6778.108',
  'Protocol-Version': '1.3',
  webSocketDebuggerUrl: `ws://127.0.0.1:${endpoint.port}${endpoint.path}`
};
const completeProtocolDescriptor = {
  version: { major: '1', minor: '3' },
  domains: [
    { domain: 'Browser', commands: [{ name: 'close' }, { name: 'setDownloadBehavior' }], events: [{ name: 'downloadWillBegin' }] },
    { domain: 'Fetch', commands: [{ name: 'continueRequest' }, { name: 'enable' }, { name: 'failRequest' }], events: [{ name: 'requestPaused' }] },
    { domain: 'Network', commands: [{ name: 'enable' }, { name: 'setBypassServiceWorker' }], events: [
      { name: 'loadingFailed' }, { name: 'loadingFinished' }, { name: 'requestWillBeSent' }, { name: 'responseReceived' }
    ] },
    { domain: 'Page', commands: [{ name: 'createIsolatedWorld' }, { name: 'enable' }, { name: 'getFrameTree' },
      { name: 'handleJavaScriptDialog' }, { name: 'navigate' }], events: [{ name: 'javascriptDialogOpening' }] },
    { domain: 'Accessibility', commands: [{ name: 'getFullAXTree' }] },
    { domain: 'Runtime', commands: [{ name: 'callFunctionOn' }, { name: 'enable' }, { name: 'evaluate' },
      { name: 'getProperties' }, { name: 'releaseObject' }, { name: 'releaseObjectGroup' }] },
    { domain: 'Target', commands: [{ name: 'attachToTarget' }, { name: 'closeTarget' }, { name: 'createTarget' }] }
  ]
};

test('CDP negotiates a supported Chrome protocol descriptor and required browser capabilities', () => {
  const negotiated = negotiateCdpProtocol(versionMetadata, completeProtocolDescriptor, endpoint);
  assert.equal(negotiated.browser.browserProduct, 'Chrome');
  assert.equal(negotiated.browser.browserVersion, '131.0.6778.108');
  assert.equal(negotiated.browser.protocolVersion, '1.3');
  assert.equal(negotiated.capabilities.commands.has('Runtime.callFunctionOn'), true);
  assert.equal(negotiated.capabilities.commands.has('Accessibility.getFullAXTree'), true,
    'the accessibility command is advertised as optional and separately capability-gated');
  assert.equal(negotiated.capabilities.events.has('Fetch.requestPaused'), true);
});

test('CDP accepts an Edge identity while requiring its advertised endpoint to match the isolated profile', () => {
  const edge = parseCdpBrowserMetadata({ ...versionMetadata, Browser: 'Edg/159.0.4402.55',
    webSocketDebuggerUrl: `ws://localhost:${endpoint.port}${endpoint.path}` }, endpoint);
  assert.equal(edge.browserProduct, 'Edge');
  assert.equal(edge.browserVersion, '159.0.4402.55');
  assert.equal(edge.webSocketDebuggerUrl, `ws://127.0.0.1:${endpoint.port}${endpoint.path}`);
  assert.throws(() => parseCdpBrowserMetadata({ ...versionMetadata,
    webSocketDebuggerUrl: `ws://127.0.0.1:${endpoint.port + 1}${endpoint.path}` }, endpoint), /does not match/);
  assert.throws(() => parseCdpBrowserMetadata({ ...versionMetadata,
    webSocketDebuggerUrl: `ws://127.0.0.1:${endpoint.port}/devtools/browser/other` }, endpoint), /does not match/);
  for (const webSocketDebuggerUrl of [
    `ws://user@127.0.0.1:${endpoint.port}${endpoint.path}`,
    `ws://127.0.0.1:${endpoint.port}${endpoint.path}?token=secret`,
    `ws://127.0.0.1:${endpoint.port}${endpoint.path}#fragment`,
    `ws://127.0.0.1:${endpoint.port}${endpoint.path}/extra`,
    `ws://127.0.0.1:${endpoint.port}/devtools/page/id`
  ]) {
    assert.throws(() => parseCdpBrowserMetadata({ ...versionMetadata, webSocketDebuggerUrl }, endpoint), /does not match/u);
  }
});

test('DevToolsActivePort accepts exactly one bounded port and one browser target path', () => {
  assert.deepEqual(parseDevToolsActivePort(`45555\n${endpoint.path}\n`), endpoint);
  assert.deepEqual(parseDevToolsActivePort(`45555\r\n${endpoint.path}\r\n`), endpoint);
  assert.deepEqual(parseDevToolsActivePort(`45555\n${endpoint.path}`), endpoint);
  const malformed = [
    '', '45555', `45555\n${endpoint.path}\nextra`, `45555\n${endpoint.path}\n\n`,
    `45555\n${endpoint.path}\n${endpoint.path}`, `045555\n${endpoint.path}`, `+45555\n${endpoint.path}`,
    `0\n${endpoint.path}`, `65536\n${endpoint.path}`, `45555 \n${endpoint.path}`,
    `45555\n/devtools/page/abcdef`, '45555\n/devtools/browser/',
    `45555\n/devtools/browser/${'x'.repeat(129)}`, `45555\n${endpoint.path}?query`,
    `${'9'.repeat(250)}\n${endpoint.path}`
  ];
  for (const contents of malformed) {
    assert.throws(() => parseDevToolsActivePort(contents), /Invalid CDP browser endpoint file/u,
      `rejects ${JSON.stringify(contents.slice(0, 48))}`);
  }
});

test('CDP metadata requests never follow redirects and require the exact loopback response', async () => {
  const controller = new AbortController();
  const requestUrl = `http://127.0.0.1:${endpoint.port}/json/version`;
  let observedUrl = '';
  let observedRedirectMode: RequestRedirect | undefined;
  const redirect = new Response(null, { status: 302, headers: { location: 'https://example.invalid/metadata' } });
  Object.defineProperty(redirect, 'url', { value: requestUrl });
  await assert.rejects(fetchCdpMetadata('version', endpoint.port, 1024, controller.signal, async (input, init) => {
    observedUrl = String(input);
    observedRedirectMode = init?.redirect;
    return redirect;
  }), /redirect/u);
  assert.equal(observedUrl, requestUrl);
  assert.equal(observedRedirectMode, 'manual');

  const changedUrl = new Response('{"Browser":"Chrome/1.0"}', {
    status: 200, headers: { 'content-type': 'application/json' }
  });
  Object.defineProperty(changedUrl, 'url', { value: 'http://127.0.0.1:45556/json/version' });
  await assert.rejects(fetchCdpMetadata('version', endpoint.port, 1024, controller.signal,
    async () => changedUrl), /endpoint change/u);

  const html = new Response('<html>not JSON</html>', {
    status: 200, headers: { 'content-type': 'text/html' }
  });
  Object.defineProperty(html, 'url', { value: requestUrl });
  await assert.rejects(fetchCdpMetadata('version', endpoint.port, 1024, controller.signal,
    async () => html), /content type/u);

  const valid = new Response('{"ready":true}', {
    status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }
  });
  Object.defineProperty(valid, 'url', { value: requestUrl });
  assert.deepEqual(await fetchCdpMetadata('version', endpoint.port, 1024, controller.signal,
    async () => valid), { ready: true });
});

test('CDP fails closed for unsupported, malformed, duplicate, or missing protocol capabilities', () => {
  assert.throws(() => parseCdpBrowserMetadata({ ...versionMetadata, 'Protocol-Version': '1.4' }, endpoint), /Unsupported/);
  assert.throws(() => parseCdpBrowserMetadata({ ...versionMetadata, Browser: 'Firefox/131.0' }, endpoint), /Unsupported/);
  assert.throws(() => parseCdpProtocolDescriptor('{"domains":[]}'), /Malformed/);
  assert.throws(() => parseCdpProtocolDescriptor({ ...completeProtocolDescriptor,
    version: { major: '1', minor: '4' } }), /Unsupported/);
  assert.throws(() => parseCdpProtocolDescriptor({ ...completeProtocolDescriptor,
    domains: [...completeProtocolDescriptor.domains, completeProtocolDescriptor.domains[0]] }), /Duplicate/);
  assert.throws(() => parseCdpProtocolDescriptor({ ...completeProtocolDescriptor,
    domains: completeProtocolDescriptor.domains.map(domain => domain.domain === 'Runtime'
      ? { ...domain, commands: [...domain.commands!, { name: 'evaluate' }] } : domain) }), /Duplicate/);
  assert.throws(() => negotiateCdpProtocol(versionMetadata, { version: { major: '1', minor: '3' },
    domains: [{ domain: 'Page', commands: [{ name: 'navigate' }] }] }, endpoint), /missing required capabilities/);
  assert.throws(() => negotiateCdpProtocol(versionMetadata, { ...completeProtocolDescriptor,
    domains: completeProtocolDescriptor.domains.map(domain => domain.domain === 'Page'
      ? { ...domain, commands: domain.commands!.filter(command => command.name !== 'handleJavaScriptDialog') } : domain) }, endpoint), /Page\.handleJavaScriptDialog/u);
  assert.throws(() => negotiateCdpProtocol(versionMetadata, { ...completeProtocolDescriptor,
    domains: completeProtocolDescriptor.domains.map(domain => domain.domain === 'Page'
      ? { ...domain, events: [] } : domain) }, endpoint), /Page\.javascriptDialogOpening/u);
  assert.throws(() => negotiateCdpProtocol(versionMetadata,
    { ...completeProtocolDescriptor, version: { major: '1', minor: '2' } }, endpoint), /Unsupported/);
  const withoutAccessibility = parseCdpProtocolDescriptor({ ...completeProtocolDescriptor,
    domains: completeProtocolDescriptor.domains.filter(domain => domain.domain !== 'Accessibility') });
  assert.equal(withoutAccessibility.commands.has('Accessibility.getFullAXTree'), false,
    'older supported browser descriptors remain valid without the optional accessibility command');
});

test('CDP refuses a browser socket connection until capabilities have been negotiated', async () => {
  const profileDir = await mkdtemp(join(tmpdir(), 'echa-cdp-'));
  try {
    await writeFile(join(profileDir, 'DevToolsActivePort'), `45555\n${endpoint.path}\n`, 'utf8');
    await assert.rejects(CdpClient.connect(`ws://127.0.0.1:${endpoint.port}${endpoint.path}`, profileDir), /negotiation is required/);
  } finally { await rm(profileDir, { recursive: true, force: true }); }
});

test('CDP attachment rejects malformed or mismatched profile endpoint files before socket creation', async () => {
  const profileDir = await mkdtemp(join(tmpdir(), 'echa-cdp-'));
  const capabilities = negotiateCdpProtocol(versionMetadata, completeProtocolDescriptor, endpoint).capabilities;
  try {
    const malformed = [
      `45555\n${endpoint.path}\nextra`, `045555\n${endpoint.path}\n`,
      `45555\n${endpoint.path}\n\n`, `45555\n/devtools/page/id\n`
    ];
    for (const contents of malformed) {
      await writeFile(join(profileDir, 'DevToolsActivePort'), contents, 'utf8');
      await assert.rejects(CdpClient.connect(versionMetadata.webSocketDebuggerUrl, profileDir, capabilities),
        /Invalid CDP browser endpoint file/u);
    }
    await writeFile(join(profileDir, 'DevToolsActivePort'), `45556\n${endpoint.path}\n`, 'utf8');
    await assert.rejects(CdpClient.connect(versionMetadata.webSocketDebuggerUrl, profileDir, capabilities),
      /does not match the dedicated browser profile/u);
  } finally { await rm(profileDir, { recursive: true, force: true }); }
});

test('CDP emits one redacted remote-close notification and rejects later commands', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 180_000
}, async () => {
  const browser = await launchIsolatedBrowser(executable!);
  const reasons: string[] = [];
  try {
    browser.client.onClosed(reason => reasons.push(reason));
    const target = await browser.client.send('Target.createTarget', { url: 'about:blank' });
    const attached = await browser.client.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    assert.equal(typeof attached.sessionId, 'string');
    await browser.client.send('Runtime.enable', {}, attached.sessionId as string);
    const pending = browser.client.send('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true,
      returnByValue: true }, attached.sessionId as string, { timeoutMs: 10_000 }).then(
        value => ({ value }), error => ({ error })
      );
    await browser.terminate();
    for (let attempt = 0; attempt < 100 && reasons.length === 0; attempt++) await delay(25);
    assert.equal(reasons.length, 1, 'transport close/error races notify exactly once');
    assert.equal(reasons[0], 'browser-terminated');
    const lateReasons: string[] = [];
    browser.client.onClosed(reason => lateReasons.push(reason));
    assert.deepEqual(lateReasons, reasons, 'late subscribers observe the terminal reason immediately');
    browser.client.close();
    assert.deepEqual(reasons, [reasons[0]], 'local cleanup cannot notify listeners more than once');
    const pendingResult = await pending;
    assert.ok('error' in pendingResult && pendingResult.error instanceof Error &&
      /CDP browser terminated/u.test(pendingResult.error.message), 'an in-flight command rejects at forced browser termination');
    await assert.rejects(browser.client.send('Browser.close'), /not open/u);
  } finally {
    await browser.close();
  }
});

test('installed Windows browser binds its debugging port to loopback only', {
  skip: process.platform !== 'win32' ? 'Windows listener inspection is platform-specific' : !executable && 'Chrome or Edge executable unavailable',
  timeout: 30_000
}, async () => {
  const browser = await launchIsolatedBrowser(executable!);
  try {
    const endpoint = parseDevToolsActivePort(await readFile(join(browser.profileDir, 'DevToolsActivePort'), 'utf8'));
    const lines = execFileSync('netstat', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8', windowsHide: true, timeout: 5_000
    }).split(/\r?\n/u);
    const listeners = lines.flatMap(line => {
      const row = /^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+\d+\s*$/iu.exec(line);
      if (!row) return [];
      const address = row[1] ?? '';
      const port = Number(address.slice(address.lastIndexOf(':') + 1));
      if (port !== endpoint.port) return [];
      return [address.slice(0, address.lastIndexOf(':'))];
    });
    assert.ok(listeners.length > 0, 'netstat finds the isolated browser debugging listener.');
    assert.ok(listeners.every(address => address === '127.0.0.1' || address === '[::1]'),
      `the installed browser exposes the debugging endpoint on loopback only (${listeners.join(', ')}).`);
  } finally { await browser.close(); }
});

test('CDP rejects non-loopback browser attachment', async () => {
  await assert.rejects(CdpClient.connect('ws://example.com/devtools/browser/id', tmpdir()), /loopback/);
  await assert.rejects(CdpClient.connect('ws://127.0.0.1:9222/devtools/page/id', tmpdir()), /loopback/);
  await assert.rejects(CdpClient.connect('ws://127.0.0.1:9222/devtools/browser/id', process.cwd()), /dedicated/);
});

test('CDP rejects credentials, query, fragment, non-browser paths and noncanonical WebSocket URLs', async () => {
  const invalid = [
    'ws://user@127.0.0.1:9222/devtools/browser/id',
    'ws://user:password@127.0.0.1:9222/devtools/browser/id',
    'ws://127.0.0.1:9222/devtools/browser/id?token=secret',
    'ws://127.0.0.1:9222/devtools/browser/id#fragment',
    'ws://127.0.0.1:9222/devtools/browser/id/extra',
    'ws://127.0.0.1:9222/devtools/browser/id%2Fother',
    'ws://127.0.0.1:9222/devtools/page/id',
    'ws://127.0.0.1:09222/devtools/browser/id',
    'ws://127.0.0.1:65536/devtools/browser/id',
    'ws://127.0.0.1/devtools/browser/id',
    'ws://127.0.0.1:9222/devtools/browser/id/'
  ];
  for (const url of invalid) {
    await assert.rejects(CdpClient.connect(url, tmpdir()), /endpoint/u, `rejects ${url.replace(/user(?::password)?/gu, '[credentials]').replace(/\?[^#]*/gu, '?[query]')}`);
  }
});

test('isolated browser navigates local page, fills form and verifies result through direct CDP', { skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000 }, async () => {
  const html = `<!doctype html><html><head><title>ECHA CDP fixture</title></head><body>
    <form id="form"><label for="name">Name</label><input id="name" autocomplete="off"><button type="submit">Save</button></form>
    <output id="result"></output>
    <script>document.querySelector('#form').addEventListener('submit', event => {
      event.preventDefault(); document.querySelector('#result').textContent = 'Saved: ' + document.querySelector('#name').value;
    });</script></body></html>`;
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(html);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    browser = await launchIsolatedBrowser(executable!);
    assert.equal(browser.protocolVersion, '1.3');
    assert.equal(browser.client.supportsCommand('Accessibility.getFullAXTree'), true,
      'the installed browser advertises the optional command before Harness exposes the tool');
    assert.equal(browser.client.supportsEvent('Page.frameNavigated'), true,
      'the installed browser advertises navigation events needed to invalidate stale child-frame handles');
    assert.equal(browser.client.supportsEvent('Page.frameDetached'), true);
    assert.equal(browser.client.supportsEvent('Page.navigatedWithinDocument'), true);
    assert.equal(browser.client.supportsCommand('Page.handleJavaScriptDialog'), true);
    assert.equal(browser.client.supportsEvent('Page.javascriptDialogOpening'), true);
    assert.equal(browser.client.supportsEvent('Page.eventNotNegotiated'), false);
    assert.ok(['Chrome', 'Edge'].includes(browser.browserProduct));
    if (executable!.toLowerCase().includes('\\microsoft\\edge\\')) assert.equal(browser.browserProduct, 'Edge');
    if (executable!.toLowerCase().includes('\\google\\chrome\\')) assert.equal(browser.browserProduct, 'Chrome');
    assert.match(browser.browserVersion, /^\d+(?:\.\d+){1,3}$/);
    await assert.rejects(browser.client.send('Unsupported.command'), /not negotiated/);
    const page = await createPage(browser.client, `http://127.0.0.1:${address.port}/`);
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate<boolean>(browser.client, page.sessionId, "document.readyState === 'complete' && !!document.querySelector('#name')")) break;
      await delay(100);
    }
    assert.equal(await evaluate<string>(browser.client, page.sessionId, 'document.title'), 'ECHA CDP fixture');
    await evaluate(browser.client, page.sessionId, "document.querySelector('#name').focus()");
    await browser.client.send('Input.insertText', { text: 'Agastya' }, page.sessionId);
    assert.equal(await evaluate<string>(browser.client, page.sessionId, "document.querySelector('#name').value"), 'Agastya');
    const bounds = await evaluate<{ x: number; y: number }>(browser.client, page.sessionId,
      "(() => { const r = document.querySelector('button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    await browser.client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bounds.x, y: bounds.y, button: 'left', clickCount: 1 }, page.sessionId);
    await browser.client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bounds.x, y: bounds.y, button: 'left', clickCount: 1 }, page.sessionId);
    assert.equal(await evaluate<string>(browser.client, page.sessionId, "document.querySelector('#result').textContent"), 'Saved: Agastya');
    await browser.client.send('Target.closeTarget', { targetId: page.targetId });
  } finally {
    await browser?.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('installed browser dismisses alert, confirm and prompt dialogs without exposing page text or accepting writes', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  let writes = 0;
  const server = createServer((request, response) => {
    if (request.method === 'POST') writes++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Dialog fixture</title><script>
      window.dialogResults = [];
      alert('PRIVATE_ALERT_MESSAGE_SENTINEL'); window.dialogResults.push('alert-closed');
      window.dialogResults.push(prompt('PRIVATE_PROMPT_MESSAGE_SENTINEL', 'PRIVATE_DEFAULT_SENTINEL'));
      window.dialogResults.push(confirm('PRIVATE_CONFIRM_MESSAGE_SENTINEL'));
      if (window.dialogResults[2]) fetch('/confirm-write', {method:'POST', body:'must-not-send'});
    </script>`);
  });
  const port = await new Promise<number>(resolve => { server.listen(0, '127.0.0.1', () => {
    const address = server.address(); assert.ok(address && typeof address !== 'string'); resolve(address.port);
  }); });
  let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
  try {
    browser = await launchIsolatedBrowser(executable!);
    const dialogs: Array<{ type: string; outcome: string }> = [];
    const page = await createPage(browser.client, `http://127.0.0.1:${port}/`, undefined, undefined, undefined, undefined,
      (type, outcome) => dialogs.push({ type, outcome }));
    for (let attempt = 0; attempt < 40; attempt++) {
      const state = await evaluate<{ ready: boolean; results: unknown[] }>(browser.client, page.sessionId,
        "({ready:document.readyState==='complete',results:window.dialogResults||[]})");
      if (state.ready && state.results.length === 3) break;
      await delay(25);
    }
    assert.deepEqual(await evaluate<unknown[]>(browser.client, page.sessionId, 'window.dialogResults'), ['alert-closed', null, false],
      'alert is closed, prompt is cancelled without a value, and confirmation is rejected');
    await delay(100);
    assert.equal(writes, 0, 'a rejected confirmation cannot dispatch its guarded write');
    assert.deepEqual(dialogs, [
      { type: 'alert', outcome: 'dismissed' }, { type: 'prompt', outcome: 'dismissed' }, { type: 'confirm', outcome: 'dismissed' }
    ]);
    assert.doesNotMatch(JSON.stringify(dialogs), /PRIVATE_ALERT_MESSAGE_SENTINEL|PRIVATE_PROMPT_MESSAGE_SENTINEL|PRIVATE_CONFIRM_MESSAGE_SENTINEL|PRIVATE_DEFAULT_SENTINEL/u);
    await browser.client.send('Target.closeTarget', { targetId: page.targetId });
  } finally {
    await browser?.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('installed browser cancels a beforeunload navigation and reports only the safe dialog type', {
  skip: !executable && 'Chrome or Edge executable unavailable', timeout: 60_000
}, async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(`<!doctype html><title>Before unload fixture</title>
      <button id="leave" onclick="location.href='/next'">Leave this page</button>
      <script>window.addEventListener('beforeunload', event => { event.preventDefault(); event.returnValue = 'PRIVATE_BEFOREUNLOAD_SENTINEL'; });</script>`);
  });
  const port = await new Promise<number>(resolve => { server.listen(0, '127.0.0.1', () => {
    const address = server.address(); assert.ok(address && typeof address !== 'string'); resolve(address.port);
  }); });
  let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
  try {
    browser = await launchIsolatedBrowser(executable!);
    const dialogs: Array<{ type: string; outcome: string }> = [];
    const page = await createPage(browser.client, `http://127.0.0.1:${port}/`, undefined, undefined, undefined, undefined,
      (type, outcome) => dialogs.push({ type, outcome }));
    await evaluate(browser.client, page.sessionId, "document.querySelector('#leave')?.getBoundingClientRect().toJSON()");
    await browser.client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 40, y: 20, button: 'left', clickCount: 1 }, page.sessionId);
    await browser.client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: 20, button: 'left', clickCount: 1 }, page.sessionId);
    for (let attempt = 0; attempt < 40 && dialogs.length === 0; attempt++) await delay(25);
    assert.deepEqual(dialogs, [{ type: 'beforeunload', outcome: 'dismissed' }],
      'the installed browser reports a beforeunload prompt using only its allow-listed type');
    assert.equal(await evaluate(browser.client, page.sessionId, 'location.pathname'), '/',
      'rejecting the beforeunload dialog cancels the attempted navigation');
    assert.doesNotMatch(JSON.stringify(dialogs), /PRIVATE_BEFOREUNLOAD_SENTINEL/u);
    await browser.client.send('Target.closeTarget', { targetId: page.targetId });
  } finally {
    await browser?.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('CDP closes the exact target and isolated connection when a JavaScript dialog cannot be dismissed', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = [];
  let listener: ((event: CdpEvent) => void) | undefined;
  let connectionClosed = false;
  const notices: Array<{ type: string; outcome: string }> = [];
  const fake = {
    send: async (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
      calls.push({ method, params, ...(sessionId ? { sessionId } : {}) });
      if (method === 'Target.createTarget') return { targetId: 'target-one' };
      if (method === 'Target.attachToTarget') return { sessionId: 'session-one' };
      if (method === 'Page.navigate') return { loaderId: 'loader-one' };
      if (method === 'Page.getFrameTree') return { frameTree: { frame: {
        id: 'frame-one', loaderId: 'loader-one', url: 'http://127.0.0.1:42123/'
      } } };
      if (method === 'Runtime.evaluate') return { result: { value: 'complete' } };
      if (method === 'Page.handleJavaScriptDialog' || method === 'Target.closeTarget' || method === 'Browser.close') {
        throw new Error('simulated CDP failure');
      }
      return {};
    },
    onEvent: (next: (event: CdpEvent) => void) => { listener = next; return () => {}; },
    close: () => { connectionClosed = true; }
  } as unknown as CdpClient;
  const page = await createPage(fake, 'http://127.0.0.1:42123/', undefined, undefined, undefined, undefined,
    (type, outcome) => notices.push({ type, outcome }));
  listener?.({ method: 'Page.javascriptDialogOpening', sessionId: page.sessionId,
    params: { type: 'future-dialog', message: 'PRIVATE_MESSAGE', defaultPrompt: 'PRIVATE_DEFAULT' } });
  for (let attempt = 0; attempt < 20 && !connectionClosed; attempt++) await delay(5);
  const dialogCall = calls.find(call => call.method === 'Page.handleJavaScriptDialog');
  assert.deepEqual(dialogCall?.params, { accept: false }, 'the handler never supplies prompt text or accepts the dialog');
  assert.ok(calls.some(call => call.method === 'Target.closeTarget' && call.params.targetId === 'target-one'));
  assert.ok(calls.some(call => call.method === 'Browser.close'));
  assert.equal(connectionClosed, true, 'failed target and browser closure escalates to closing CDP');
  assert.deepEqual(notices, [{ type: 'unknown', outcome: 'failed' }], 'unknown CDP dialog types are reported through a fixed safe value');
  assert.doesNotMatch(JSON.stringify(notices), /PRIVATE_MESSAGE|PRIVATE_DEFAULT/u);
  page.close();
});

test('CDP page-loss events correlate the exact target/session and notify only once with fixed reasons', async () => {
  const cases: Array<{ reason: string; wrong: CdpEvent[]; accepted: CdpEvent }> = [
    { reason: 'page-crashed', wrong: [{ method: 'Page.crashed', sessionId: 'other-session', params: { errorMessage: 'PRIVATE' } }],
      accepted: { method: 'Page.crashed', sessionId: 'session-one', params: { errorMessage: 'PRIVATE' } } },
    { reason: 'inspector-detached', wrong: [{ method: 'Inspector.detached', sessionId: 'other-session', params: { reason: 'PRIVATE' } }],
      accepted: { method: 'Inspector.detached', sessionId: 'session-one', params: { reason: 'PRIVATE' } } },
    { reason: 'target-detached', wrong: [
      { method: 'Target.detachedFromTarget', params: { sessionId: 'other-session', targetId: 'target-one' } },
      { method: 'Target.detachedFromTarget', params: { sessionId: 'session-one', targetId: 'other-target' } }
    ], accepted: { method: 'Target.detachedFromTarget', params: { sessionId: 'session-one', targetId: 'target-one' } } },
    { reason: 'target-crashed', wrong: [{ method: 'Target.targetCrashed', params: { targetId: 'other-target', status: 'PRIVATE' } }],
      accepted: { method: 'Target.targetCrashed', params: { targetId: 'target-one', status: 'PRIVATE' } } }
  ];
  for (const scenario of cases) {
    let listener: ((event: CdpEvent) => void) | undefined;
    const fake = {
      send: async (method: string) => {
        if (method === 'Target.createTarget') return { targetId: 'target-one' };
        if (method === 'Target.attachToTarget') return { sessionId: 'session-one' };
        if (method === 'Page.navigate') return { loaderId: 'loader-one' };
        if (method === 'Page.getFrameTree') return { frameTree: { frame: {
          id: 'frame-one', loaderId: 'loader-one', url: 'http://127.0.0.1:42123/'
        } } };
        if (method === 'Runtime.evaluate') return { result: { value: 'complete' } };
        return {};
      },
      onEvent: (next: (event: CdpEvent) => void) => { listener = next; return () => { listener = undefined; }; },
      supportsCommand: () => true,
      close: () => {}
    } as unknown as CdpClient;
    const losses: string[] = [];
    const page = await createPage(fake, 'http://127.0.0.1:42123/', undefined, undefined, undefined, undefined, undefined,
      reason => losses.push(reason));
    for (const event of scenario.wrong) listener?.(event);
    assert.deepEqual(losses, [], 'unrelated target and session lifecycle events are ignored');
    listener?.(scenario.accepted);
    listener?.({ method: 'Page.crashed', sessionId: page.sessionId, params: { errorMessage: 'PRIVATE_SECOND_EVENT' } });
    assert.deepEqual(losses, [scenario.reason], 'the exact target loss is reported once as a fixed reason');
    assert.doesNotMatch(JSON.stringify(losses), /PRIVATE/u);
    page.close();
  }
});
