import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { MAX_TERMINAL_OBJECT_IDS, terminalObjectIds, terminalObjectInputSchema } from '../src/terminal-object-input.js';

test('Git inspection input permits bounded full IDs and rejects ambiguous or executable input', () => {
  const sha1 = 'a'.repeat(40), sha256 = 'B'.repeat(64);
  for (const body of [{ objectId: sha1 }, { objectIds: [sha1, sha256] }, { objectIds: Array(MAX_TERMINAL_OBJECT_IDS).fill(sha1) }]) {
    assert.equal(Value.Check(terminalObjectInputSchema, body), true);
    assert.ok(terminalObjectIds(body));
  }
  for (const body of [null, {}, { objectIds: [] }, { objectIds: Array(33).fill(sha1) }, { objectId: sha1, objectIds: [sha1] },
    { objectId: sha1, extra: true }, { objectIds: [sha1, '--batch-command'] }, { objectId: sha1 + '\n' },
    { objectIds: [sha1 + '\r' + sha1] }, { objectId: 'g'.repeat(40) }, { objectId: 'a'.repeat(41) }]) {
    assert.equal(terminalObjectIds(body), undefined, JSON.stringify(body));
  }
});

test('authenticated Git session returns each batched object and rejects a whole invalid batch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-batch-input-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const app = createApi(store, token);
  try {
    execFileSync('git', ['init', '-q', root], { windowsHide: true });
    const objects = ['first', 'second'].map(input => execFileSync('git', ['-C', root, 'hash-object', '-w', '--stdin'], { input, encoding: 'utf8', windowsHide: true }).trim());
    if (process.platform === 'win32') for (const id of objects) chmodSync(join(root, '.git', 'objects', id.slice(0, 2), id.slice(2)), 0o666);
    const project = store.createProject('Batch inspection');
    const other = store.createProject('Other project');
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const base = `/v1/projects/${project.id}/terminal/sessions`;
    const started = await app.request(base, { method: 'POST', headers, body: JSON.stringify({ command: 'git-object-check' }) });
    assert.equal(started.status, 201);
    const { id } = await started.json() as { id: string };
    const input = (path: string, body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await input(`${base}/${id}/input`, { objectIds: [objects[0], 'flush'] })).status, 400);
    assert.equal((await input(`/v1/projects/${other.id}/terminal/sessions/${id}/input`, { objectIds: objects })).status, 404);
    assert.equal((await input(`${base}/${id}/input`, { objectIds: objects })).status, 200);
    let output = '';
    for (let i = 0; i < 200; i++) {
      const response = await app.request(`${base}/${id}`, { headers });
      const session = await response.json() as { events: Array<{ text: string }> };
      output = session.events.map(event => event.text).join('');
      if (objects.every(object => output.includes(`${object} blob `))) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    for (const object of objects) assert.ok(output.includes(`${object} blob `), 'Git must return each requested object');
    assert.equal((await app.request(`${base}/${id}/stop`, { method: 'POST', headers })).status, 200);
    for (let i = 0; i < 200; i++) {
      const session = await (await app.request(`${base}/${id}`, { headers })).json() as { state: string };
      if (session.state !== 'running' && session.state !== 'starting') break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  } finally {
    await app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
