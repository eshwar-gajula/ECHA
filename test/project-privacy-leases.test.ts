import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createApi } from '../src/api.js';
import type { ModelRegistry } from '../src/models.js';
import { ProjectPrivacyLeases } from '../src/project-privacy-leases.js';
import { Store } from '../src/storage.js';

test('cloud leases fence external policy changes even after cloud is re-enabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-privacy-lease-')), path = join(dir, 'store.sqlite');
  const first = new Store(path, undefined, { recoverTerminalSessions: false });
  const second = new Store(path, undefined, { recoverTerminalSessions: false });
  const leases = new ProjectPrivacyLeases(id => first.getProjectPrivacyPolicy(id), 60_000);
  try {
    const a = first.createProject('A'), b = first.createProject('B');
    const parent = new AbortController();
    const old = leases.acquire(a.id, parent.signal), other = leases.acquire(b.id, parent.signal);
    old.check(); other.check();
    second.setProjectPrivacyPolicy(a.id, 0, 'local-only');
    second.setProjectPrivacyPolicy(a.id, 1, 'cloud-assisted');
    assert.throws(() => old.check(), /PROJECT_PRIVACY_RESTRICTED/u);
    assert.equal(old.signal.aborted, true); other.check();
    const fresh = leases.acquire(a.id, parent.signal); fresh.check();
    leases.dispose();
    assert.equal(fresh.signal.aborted, true); assert.equal(other.signal.aborted, true);
    assert.throws(() => leases.acquire(a.id, parent.signal).check(), /PROJECT_PRIVACY_RESTRICTED/u);
  } finally { leases.dispose(); second.close(); first.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('parent cancellation and release detach only their own cloud lease', () => {
  const leases = new ProjectPrivacyLeases(() => ({ privacy: 'cloud-assisted', revision: 0 }), 60_000);
  const a = new AbortController(), b = new AbortController();
  try {
    const first = leases.acquire('a', a.signal), second = leases.acquire('a', b.signal);
    first.release(); a.abort(); assert.equal(first.signal.aborted, false);
    b.abort(new Error('caller stopped')); assert.equal(second.signal.aborted, true);
    assert.throws(() => second.check(), /caller stopped/u);
    const local = leases.acquire(undefined, a.signal); assert.equal(local.signal, a.signal);
  } finally { leases.dispose(); }
});

test('a cloud chat response is withheld after an external privacy change and restoration', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-privacy-chat-')), path = join(dir, 'store.sqlite');
  const first = new Store(path, undefined, { recoverTerminalSessions: false });
  const second = new Store(path, undefined, { recoverTerminalSessions: false });
  let finish!: () => void, started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const registry = { chat: async () => {
    started(); await new Promise<void>(resolve => { finish = resolve; });
    return { choices: [{ message: { role: 'assistant', content: 'Private answer' } }] };
  } } as unknown as ModelRegistry;
  const credential = randomUUID(), app = createApi(first, credential, registry);
  try {
    const project = first.createProject('Privacy'), conversation = first.createConversation(project.id, 'Chat');
    const pending = app.request('/v1/chat', { method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, privacy: 'cloud-assisted',
        messages: [{ role: 'user', content: 'Question' }] }) });
    await ready;
    second.setProjectPrivacyPolicy(project.id, 0, 'local-only');
    second.setProjectPrivacyPolicy(project.id, 1, 'cloud-assisted');
    finish();
    const response = await pending;
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'PROJECT_PRIVACY_RESTRICTED' });
  } finally { await app.dispose(); second.close(); first.close(); rmSync(dir, { recursive: true, force: true }); }
});
