import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { TaskReviewVault } from '../src/task-review-vault';
import { taskReviewDraftKey } from '../src/ui/task-review-drafts';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const crypto = webcrypto as unknown as Crypto;
const token = 'a'.repeat(64);
const key = taskReviewDraftKey('project-a', 'task-1');
const drafts = { [key]: 'Private review note' };

test('vault requires authentication and explicit opt-in and restores encrypted drafts after reload', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  assert.equal(await vault.enable(drafts), false);
  assert.deepEqual(await vault.unlock(token), { status: 'empty', drafts: {} });
  assert.equal(await vault.save(drafts), false);
  assert.equal(await vault.enable(drafts), true);
  const serialized = [...storage.values.values()][0]!;
  assert.doesNotMatch(serialized, /Private review note|project-a|task-1/u);
  assert.equal(serialized.includes(token), false);
  const reloaded = new TaskReviewVault(storage, crypto);
  assert.deepEqual(await reloaded.unlock(token), { status: 'restored', drafts });
  assert.equal(await reloaded.save({}), true);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'restored', drafts: {} });
});

test('wrong credentials and tampering do not expose or overwrite stored data', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  await vault.unlock(token);
  await vault.enable(drafts);
  const original = [...storage.values.values()][0]!;
  const wrong = new TaskReviewVault(storage, crypto);
  assert.deepEqual(await wrong.unlock('b'.repeat(64)), { status: 'unreadable' });
  assert.equal(await wrong.save({}), false);
  assert.equal([...storage.values.values()][0], original);
  const envelope = JSON.parse(original);
  envelope.ciphertext[0] ^= 1;
  storage.setItem([...storage.values.keys()][0]!, JSON.stringify(envelope));
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'unreadable' });
});

test('disconnect and opt-out remove data and invalidate pending writes', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  await vault.unlock(token);
  await vault.enable(drafts);
  const writing = vault.save({ [key]: 'Later' });
  assert.equal(vault.disable(), true);
  assert.equal(await writing, false);
  assert.equal(storage.values.size, 0);
  const enabling = vault.enable(drafts);
  assert.equal(vault.clear(), true);
  assert.equal(await enabling, false);
  assert.equal(storage.values.size, 0);
  assert.equal(await vault.enable(drafts), false);
});

test('newest write wins and invalid or excessive drafts are rejected', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  await vault.unlock(token);
  await vault.enable(drafts);
  const first = vault.save({ [key]: 'Old' });
  const second = vault.save({ [key]: 'New' });
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(await vault.save({ invalid: 'bad key' }), false);
  assert.equal(await vault.save({ [key]: 'x'.repeat(10_001) }), false);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'restored', drafts: { [key]: 'New' } });
});

test('disconnect during unlock cannot reactivate the vault', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  const unlocking = vault.unlock(token);
  vault.clear();
  assert.deepEqual(await unlocking, { status: 'superseded' });
  assert.equal(await vault.enable(drafts), false);
});

test('locking invalidates pending writes without deleting saved recovery data', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  await vault.unlock(token);
  await vault.enable(drafts);
  const pending = vault.save({ [key]: 'Unfinished write' });
  vault.lock();
  assert.equal(await pending, false);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'restored', drafts });
});

test('clearing unreadable data permits explicit opt-in with the new authenticated key', async () => {
  const storage = new MemoryStorage();
  const old = new TaskReviewVault(storage, crypto);
  await old.unlock(token);
  await old.enable(drafts);
  const current = new TaskReviewVault(storage, crypto);
  const newToken = 'b'.repeat(64);
  assert.deepEqual(await current.unlock(newToken), { status: 'unreadable' });
  assert.equal(await current.enable({ [key]: 'Must not overwrite' }), false);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'restored', drafts });
  assert.equal(current.disable(), true);
  assert.equal(await current.enable({ [key]: 'New note' }), true);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(newToken), { status: 'restored', drafts: { [key]: 'New note' } });
});

test('typing immediately after opt-in persists the latest draft even if enable is superseded', async () => {
  const storage = new MemoryStorage();
  const vault = new TaskReviewVault(storage, crypto);
  await vault.unlock(token);
  const enabling = vault.enable(drafts);
  const typing = vault.save({ [key]: 'New typing' });
  assert.equal(await enabling, false);
  assert.equal(await typing, true);
  assert.deepEqual(await new TaskReviewVault(storage, crypto).unlock(token), { status: 'restored', drafts: { [key]: 'New typing' } });
});
