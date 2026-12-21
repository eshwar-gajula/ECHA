import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';
import { WindowsUiaService, type WindowsUiaTransport } from '../src/windows-uia.js';
import { windowsComputerOpenApiPaths } from '../src/windows-computer-contracts.js';

function captureFixture() {
  const chunk = (type: string, data: Buffer) => {
    const name = Buffer.from(type), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
    return Buffer.concat([size, name, data, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, 32, 64, 128]))), chunk('IEND', Buffer.alloc(0))]);
  return { format: 'png', width: 1, height: 1, dpi: 96, data: png.toString('base64') };
}
const transport: WindowsUiaTransport = {
  available: () => true,
  enumerate: async () => ({ windows: [{ identity: { hwnd: '12', process_id: 42, creation_time: '123', session_id: 1 },
    process_name: 'notepad.exe', title: 'Notes', foreground: true }], truncated: false }),
  inspect: async () => ({ nodes: [{ depth: 0, processId: 42, controlType: 50000, automationId: 'button', name: 'Run', password: false,
    focused: true, bounds: { left: 0, top: 0, right: 30, bottom: 20 } }], visited: 1, truncated: false }),
  act: async (_target, action) => ({ kind: action.kind, performed: true }),
  capture: async () => captureFixture()
};

test('gateway OpenAPI generates serializable paths with unique operation IDs', () => {
  const document = generateGatewayOpenApi();
  const serialized = JSON.parse(JSON.stringify(document)) as { paths: Record<string, Record<string, any>> };
  const ids = new Set<string>();
  for (const [path, item] of Object.entries(serialized.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) continue;
      assert.ok(operation.operationId, `${method} ${path} needs an operation ID`);
      assert.ok(!ids.has(operation.operationId), `duplicate operation ID: ${operation.operationId}`);
      ids.add(operation.operationId);
      assert.ok(operation.responses && Object.keys(operation.responses).length, `${method} ${path} needs responses`);
    }
  }
  assert.ok(serialized.paths['/v1/projects/{projectId}/permissions']?.put.responses['200'].content['application/json'].schema);
});

test('published Windows computer paths validate real gateway responses and scoped grants', async () => {
  const store = new Store(':memory:');
  const service = new WindowsUiaService(transport, 'win32');
  const token = 'windows-contract-test-token-'.repeat(3);
  const app = createApi(store, token, undefined, undefined, undefined, undefined, service);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const request = (path: string, method = 'POST', value?: unknown) => app.request(path, { method, headers,
    ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
  try {
    const project = store.createProject('Windows contract');
    const base = `/v1/projects/${project.id}/computer/windows`;
    const template = '/v1/projects/{projectId}/computer/windows';
    const doc = await (await request('/v1/openapi.json', 'GET')).json() as any;
    for (const [path, contract] of Object.entries(windowsComputerOpenApiPaths)) {
      assert.deepEqual(doc.paths[path], JSON.parse(JSON.stringify(contract)));
    }
    const check = (schema: object, value: unknown) => assert.equal(Value.Check(schema as any, value), true);
    const checkResponse = async (res: Response, path: string, method: string, status: number) => {
      assert.equal(res.status, status);
      const value: any = await res.json();
      check(doc.paths[path][method].responses[status].content['application/json'].schema, value);
      return value;
    };
    await checkResponse(await request('/v1/system/windows-uia/status', 'GET'), '/v1/system/windows-uia/status', 'get', 200);
    assert.equal((await app.request(base, { method: 'POST' })).status, 401);
    assert.equal((await request('/v1/projects/missing/computer/windows')).status, 404);
    const listing = await checkResponse(await request(base), template, 'post', 200);
    assert.equal(listing.windows.length, 1);
    assert.ok(!JSON.stringify(listing).includes('process_id'));
    const target = listing.windows[0].id;
    const tree = await checkResponse(await request(`${base}/${target}/tree`), `${template}/{targetId}/tree`, 'post', 200);
    assert.ok(!('processId' in tree.tree.nodes[0]));
    const action = { kind: 'invoke', controlType: 50000, automationId: 'button', expectedName: 'Run',
      expectedBounds: { left: 0, top: 0, right: 30, bottom: 20 } };
    assert.equal((await request(`${base}/${target}/action-approvals`, 'POST', { action: { kind: 'unknown' } })).status, 400);
    const grant = await checkResponse(await request(`${base}/${target}/action-approvals`, 'POST', { action }), `${template}/{targetId}/action-approvals`, 'post', 201);
    const result = await checkResponse(await request(`${base}/actions`, 'POST', { approvalId: grant.approvalId }), `${template}/actions`, 'post', 200);
    assert.deepEqual(result, { kind: 'invoke', performed: true });
    assert.equal((await request(`${base}/actions`, 'POST', { approvalId: grant.approvalId })).status, 403, 'grant is consumed');
    const captureGrant = await checkResponse(await request(`${base}/${target}/capture-approvals`, 'POST', {}), `${template}/{targetId}/capture-approvals`, 'post', 201);
    const revoked = await checkResponse(await request(`${base}/capture-approvals/${captureGrant.approvalId}`, 'DELETE'), `${template}/capture-approvals/{approvalId}`, 'delete', 200);
    assert.deepEqual(revoked, { revoked: true });
    assert.equal((await request(`${base}/captures`, 'POST', { approvalId: captureGrant.approvalId })).status, 403);
    assert.equal((await request(`${base}/captures`, 'POST', { approvalId: captureGrant.approvalId, extra: true })).status, 400);
    const freshCapture = await checkResponse(await request(`${base}/${target}/capture-approvals`, 'POST'), `${template}/{targetId}/capture-approvals`, 'post', 201);
    const captured = await checkResponse(await request(`${base}/captures`, 'POST', { approvalId: freshCapture.approvalId }), `${template}/captures`, 'post', 200);
    assert.deepEqual(captured, captureFixture());
    await checkResponse(await request(`${base}/emergency-stop`), `${template}/emergency-stop`, 'post', 200);
  } finally { app.dispose(); store.close(); }
});

test('published project permissions and model preference contracts match real optimistic updates', async () => {
  const store = new Store(':memory:');
  const token = 'project-contract-test-token-'.repeat(3);
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const project = store.createProject('Permission contracts');
    const doc = await (await app.request('/v1/openapi.json', { headers })).json() as any;
    const base = `/v1/projects/${project.id}`;
    const path = '/v1/projects/{projectId}';
    const check = async (res: Response, suffix: string, method: string, status: number) => {
      assert.equal(res.status, status, res.status === status ? undefined : await res.clone().text());
      const value = await res.json();
      const schema = doc.paths[path + suffix][method].responses[status].content['application/json'].schema;
      assert.equal(Value.Check(schema, value), true);
      return value as any;
    };
    const put = (suffix: string, value: unknown) => app.request(base + suffix, { method: 'PUT', headers, body: JSON.stringify(value) });
    assert.equal((await app.request(base + '/permissions')).status, 401);
    const initial = await check(await app.request(base + '/permissions', { headers }), '/permissions', 'get', 200);
    const input = { workspaceWrites: 'disabled', terminal: 'disabled', revision: initial.revision };
    const updated = await check(await put('/permissions', input), '/permissions', 'put', 200);
    assert.equal(updated.revision, initial.revision + 1);
    await check(await put('/permissions', input), '/permissions', 'put', 409);
    await check(await put('/permissions', { ...input, terminal: 'invalid' }), '/permissions', 'put', 400);
    await check(await app.request('/v1/projects/missing/permissions', { headers }), '/permissions', 'get', 404);
    const preference = await check(await app.request(base + '/model-preference', { headers }), '/model-preference', 'get', 200);
    await check(await put('/model-preference', { revision: preference.revision, route: null, privacy: 'local-only' }), '/model-preference', 'put', 200);
  } finally { app.dispose(); store.close(); }
});
