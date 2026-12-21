import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { TerminalAdmission } from '../src/terminal-admission.js';

test('admission releases once and fails closed after shutdown', () => {
  let live = 0;
  const budget = new TerminalAdmission(2, () => live);
  const release = budget.reserve(); live = 1;
  assert.throws(() => budget.reserve(), /SESSION_LIMIT/u);
  release(); release();
  const next = budget.reserve();
  assert.throws(() => budget.reserve(), /SESSION_LIMIT/u);
  next(); budget.close();
  assert.throws(() => budget.reserve(), /SESSION_MANAGER_DISPOSED/u);
});

test('concurrent API starts share four slots and stopped sessions release capacity', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-api-admission-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:'), token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    execFileSync('git', ['init', '--quiet', root], { stdio: 'ignore', windowsHide: true });
    const project = store.createProject('Terminal admission');
    const url = `/v1/projects/${project.id}/terminal/sessions`;
    const start = () => app.request(url, { method: 'POST', headers, body: JSON.stringify({ command: 'git-object-check' }) });
    const responses = await Promise.all(Array.from({ length: 12 }, start));
    assert.equal(responses.filter(r => r.status === 201).length, 4);
    assert.equal(responses.filter(r => r.status === 429).length, 8);
    const sessions = await Promise.all(responses.filter(r => r.status === 201).map(r => r.json() as Promise<{ id: string }>));
    for (const session of sessions) assert.equal((await app.request(`${url}/${session.id}/stop`, { method: 'POST', headers })).status, 200);
    let stopped = false;
    for (let i = 0; i < 200; i++) {
      const states = await Promise.all(sessions.map(async session => (await (await app.request(`${url}/${session.id}`, { headers })).json() as { state: string }).state));
      if (states.every(state => state !== 'running' && state !== 'starting')) { stopped = true; break; }
      await delay(25);
    }
    assert.equal(stopped, true);
    const restarted = await start(); assert.equal(restarted.status, 201);
    const session = await restarted.json() as { id: string };
    await app.request(`${url}/${session.id}/stop`, { method: 'POST', headers });
  } finally {
    await app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    await delay(100); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
