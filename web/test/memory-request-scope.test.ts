import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemoryRequestScope } from '../src/ui/memory-request-scope';

test('a correction or deletion aborts pending memory work and fences late completion', () => {
  const scope = createMemoryRequestScope();
  assert.equal(scope.setRevision('a:1|b:1'), true);
  const old = scope.start()!;
  assert.equal(scope.start(), null);
  assert.equal(scope.setRevision('a:2|b:1'), true);
  assert.equal(old.signal.aborted, true);
  assert.equal(scope.isCurrent(old), false);
  const next = scope.start()!;
  scope.finish(old);
  assert.equal(scope.isCurrent(next), true, 'A late completion cannot finish the newer request.');
  scope.setRevision('a:2');
  assert.equal(next.signal.aborted, true, 'Removing a saved memory also invalidates pending work.');
  assert.equal(scope.isCurrent(next), false);
});

test('unchanged revisions preserve active requests and disposal prevents late publication', () => {
  const scope = createMemoryRequestScope();
  scope.setRevision('a:1');
  const request = scope.start()!;
  assert.equal(scope.setRevision('a:1'), false);
  assert.equal(scope.isCurrent(request), true);
  scope.cancel();
  assert.equal(request.signal.aborted, true);
  assert.equal(scope.isCurrent(request), false);
});
