import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemoryListRequests } from '../src/ui/memory-list-requests';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('new searches supersede old responses while list refresh remains independent', async () => {
  const requests = createMemoryListRequests(), first = deferred<string>(), second = deferred<string>(), list = deferred<string>();
  const published: string[] = [];
  let oldSignal: AbortSignal | undefined;
  const old = requests.read('search', signal => { oldSignal = signal; return first.promise; }, value => published.push(value));
  const latest = requests.read('search', () => second.promise, value => published.push(value));
  const refresh = requests.read('list', () => list.promise, value => published.push(value));
  assert.equal(oldSignal?.aborted, true);
  first.resolve('old'); second.resolve('new'); list.resolve('list');
  assert.deepEqual(await Promise.all([old, latest, refresh]), [false, true, true]);
  assert.deepEqual(published, ['new', 'list']);
});

test('a mutation or event during a read forces a new snapshot before publication', async () => {
  const requests = createMemoryListRequests(), stale = deferred<string>(), fresh = deferred<string>();
  const published: string[] = []; let calls = 0;
  const read = requests.read('list', () => ++calls === 1 ? stale.promise : fresh.promise, value => published.push(value));
  requests.changed(); requests.changed(); stale.resolve('stale');
  await Promise.resolve();
  assert.equal(calls, 2); assert.deepEqual(published, []);
  fresh.resolve('fresh'); assert.equal(await read, true); assert.deepEqual(published, ['fresh']);
});

test('project changes cancel all lanes even if transport ignores abort', async () => {
  const requests = createMemoryListRequests(), pending = deferred<string>();
  const published: string[] = []; let signal: AbortSignal | undefined;
  const old = requests.read('list', value => { signal = value; return pending.promise; }, value => published.push(value));
  requests.cancel(); assert.equal(signal?.aborted, true);
  await requests.read('list', async () => 'new project', value => published.push(value));
  pending.resolve('old project'); assert.equal(await old, false); assert.deepEqual(published, ['new project']);
});
