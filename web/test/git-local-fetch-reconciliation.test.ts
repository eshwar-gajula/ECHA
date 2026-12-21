import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeLocalFetchObservation } from '../src/lib/git-local-fetch-reconciliation';

const reviewed = { targetRef: 'refs/remotes/echa-local/main', sourceHead: 'b'.repeat(40), previous: 'a'.repeat(40) };

test('local fetch reconciliation distinguishes current, previous, changed and retargeted refs', () => {
  assert.match(describeLocalFetchObservation(reviewed, { ...reviewed, previous: reviewed.sourceHead }), /currently matches.*does not establish/u);
  assert.match(describeLocalFetchObservation(reviewed, reviewed), /previous value/u);
  assert.match(describeLocalFetchObservation(reviewed, { ...reviewed, previous: 'c'.repeat(40) }), /another value/u);
  assert.match(describeLocalFetchObservation(reviewed, { ...reviewed, targetRef: 'refs/remotes/echa-local/other' }), /different tracking ref/u);
  const firstFetch = { ...reviewed, previous: null };
  assert.match(describeLocalFetchObservation(firstFetch, firstFetch), /previous value/u);
});
