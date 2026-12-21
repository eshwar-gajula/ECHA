import assert from 'node:assert/strict';
import { test } from 'node:test';

const { isSupportedReleaseNodeVersion, MINIMUM_RELEASE_NODE_MAJOR } = await import('../scripts/release-runtime-policy.mjs');

test('release runtime policy accepts stable supported Node versions', () => {
  assert.equal(MINIMUM_RELEASE_NODE_MAJOR, 24);
  for (const version of ['v24.0.0', 'v24.21.0', 'v25.1.2', 'v100.0.0'])
    assert.equal(isSupportedReleaseNodeVersion(version), true, version);
});

test('release runtime policy rejects unsupported, malformed and unbounded versions', () => {
  for (const version of ['v23.99.99', 'v18.20.0', '24.0.0', 'v024.0.0', 'v24.01.0', 'v24.0.0-rc.1',
    'v24.0.0+build', 'v24.0.0\n', 'v9007199254740992.0.0', 'v24.9007199254740992.0', null, 24])
    assert.equal(isSupportedReleaseNodeVersion(version), false, String(version));
});
