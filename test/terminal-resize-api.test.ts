import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { supportsTerminalGitPolicy } from '../src/terminal-pty.js';

test('terminal resize validates authority, bounds and the negotiated transport', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-terminal-resize-'));
  const prior = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:'), token = 'terminal-resize-test-'.repeat(3), api = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    execFileSync('git', ['init', '--quiet', root], { stdio: 'ignore', windowsHide: true });
    const project = store.createProject('Terminal'), other = store.createProject('Other');
    const base = `/v1/projects/${project.id}/terminal/sessions`;
    const started = await api.request(base, { method: 'POST', headers, body: JSON.stringify({ command: 'git-object-check' }) });
    assert.equal(started.status, 201);
    const session = await started.json() as { id: string; transport: string };
    const expectedTransport = supportsTerminalGitPolicy() ? 'conpty' : 'pipes';
    assert.equal(session.transport, expectedTransport);
    const route = `${base}/${session.id}/resize`;
    const resize = (path: string, body: unknown) => api.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await api.request(route, { method: 'POST' })).status, 401);
    assert.equal((await resize(`/v1/projects/${other.id}/terminal/sessions/${session.id}/resize`, { cols: 80, rows: 24 })).status, 404);
    for (const size of [{ cols: 1, rows: 24 }, { cols: 501, rows: 24 }, { cols: 80, rows: 201 }, { cols: 80.5, rows: 24 }, { cols: 80, rows: 24, extra: true }]) {
      assert.equal((await resize(route, size)).status, 400);
    }
    const resized = await resize(route, { cols: 120, rows: 32 });
    assert.equal(resized.status, expectedTransport === 'conpty' ? 200 : 409);
    if (expectedTransport === 'pipes') assert.deepEqual(await resized.json(), { error: 'SESSION_PTY_UNAVAILABLE' });
    const snapshot = await (await api.request(`${base}/${session.id}`, { headers })).json() as { transport: string };
    assert.equal(snapshot.transport, expectedTransport);
    assert.equal((await api.request(`${base}/${session.id}/stop`, { method: 'POST', headers })).status, 200);
  } finally {
    api.dispose(); store.close();
    await new Promise(resolve => setTimeout(resolve, 500));
    if (prior === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = prior;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
