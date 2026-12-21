import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { terminalRunResponseSchema, terminalSessionDetailSchema, terminalSessionSummarySchema } from '../src/terminal-api-contracts.js';

test('terminal contracts document authenticated, scoped command and session routes with live response parity', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-contract-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    execFileSync('git', ['init', '--quiet', root], { stdio: 'ignore', windowsHide: true });
    const project = store.createProject('Terminal contract');
    const other = store.createProject('Other terminal contract');
    const paths = generateGatewayOpenApi().paths as Record<string, Record<string, unknown>>;
    for (const suffix of ['/sessions', '/sessions/{sessionId}', '/sessions/{sessionId}/input', '/sessions/{sessionId}/resize',
      '/sessions/{sessionId}/stop', '/approvals', '/run']) {
      const path = paths[`/v1/projects/{projectId}/terminal${suffix}`];
      assert.ok(path, `OpenAPI documents ${suffix}`);
      assert.ok(Array.isArray(path.parameters), 'Route carries a project path parameter.');
    }
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const base = `/v1/projects/${project.id}/terminal`;
    assert.equal((await app.request(`${base}/sessions`)).status, 401);
    assert.equal((await app.request(`${base}/run`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'node-version' }) })).status, 401);
    const list = await app.request(`${base}/sessions`, { headers });
    assert.equal(list.status, 200);
    const listing = await list.json() as { sessions: unknown[] };
    assert.ok(Array.isArray(listing.sessions));
    assert.equal((await app.request(`${base}/sessions?limit=51`, { headers })).status, 400);
    assert.equal((await app.request(`/v1/projects/${other.id}/terminal/sessions`, { headers })).status, 200);
    const run = await app.request(`${base}/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'node-version' }) });
    assert.equal(run.status, 200, await run.clone().text());
    const runBody = await run.json();
    assert.equal(Value.Check(terminalRunResponseSchema, runBody), true, JSON.stringify(runBody));
    assert.equal((await app.request(`${base}/run`, { method: 'POST', headers, body: JSON.stringify({ command: 'unsafe' }) })).status, 400);
    assert.equal((await app.request(`${base}/sessions/unknown`, { headers })).status, 404);
    assert.equal((await app.request(`${base}/sessions/unknown/input`, { method: 'POST', headers, body: JSON.stringify({ objectId: 'a'.repeat(40) }) })).status, 404);
    assert.equal((await app.request(`${base}/sessions/unknown/resize`, { method: 'POST', headers, body: JSON.stringify({ cols: 80, rows: 24 }) })).status, 404);
    assert.equal((await app.request(`${base}/sessions/unknown/stop`, { method: 'POST', headers })).status, 404);
    for (const session of listing.sessions) assert.equal(Value.Check(terminalSessionSummarySchema, session), true);
    const started = await app.request(`${base}/sessions`, { method: 'POST', headers,
      body: JSON.stringify({ command: 'git-object-check' }) });
    assert.equal(started.status, 201, await started.clone().text());
    const session = await started.json() as { id: string };
    assert.equal(Value.Check(terminalSessionDetailSchema, session), true);
    const detail = await app.request(`${base}/sessions/${encodeURIComponent(session.id)}`, { headers });
    assert.equal(detail.status, 200);
    assert.equal(Value.Check(terminalSessionDetailSchema, await detail.json()), true);
    const history = await (await app.request(`${base}/sessions`, { headers })).json() as { sessions: unknown[] };
    assert.ok(history.sessions.some(item => Value.Check(terminalSessionSummarySchema, item)));
    await app.request(`${base}/sessions/${encodeURIComponent(session.id)}/stop`, { method: 'POST', headers });
  } finally {
    await app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
