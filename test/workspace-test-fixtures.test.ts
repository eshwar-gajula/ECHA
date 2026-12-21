import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { captureWorkspaceSnapshot } from '../src/workspace-snapshot.js';
import { prepareIsolatedTestPayload, runIsolatedWorkspaceTests } from '../src/workspace-isolated-tests.js';
import { isWorkspaceTestFixturePath } from '../src/workspace-test-fixtures.js';

test('fixture capture is scoped to named fixture directories and package manifests', () => {
  for (const path of ['test/fixtures/input.json', '__fixtures__/rows.csv', 'testdata/nested/input.txt', 'src/package.json']) {
    assert.equal(isWorkspaceTestFixturePath(path), true, path);
  }
  for (const path of ['README.md', 'AGENTS.md', 'data/input.json', 'fixtures/image.png', 'fixtures/tool.js']) {
    assert.equal(isWorkspaceTestFixturePath(path), false, path);
  }
});

const addon = loadNativeWorkspaceAddon();
test('native test snapshot includes bounded fixture data and fingerprints changes', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-test-data-'));
  try {
    mkdirSync(join(root, 'fixtures'));
    writeFileSync(join(root, 'fixtures', 'input.json'), '{"value":42}');
    writeFileSync(join(root, 'fixtures', '.env'), 'private');
    writeFileSync(join(root, 'fixtures', 'sensitive.json'), ['password', '=', 'synthetic-fixture'].join(''));
    writeFileSync(join(root, 'README.md'), 'Unrelated documentation');
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'sample.test.js'), 'import test from "node:test"; test("fixture", async () => {});');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const signal = new AbortController().signal;
    try {
      const captured = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      assert.equal(captured.files['fixtures/input.json'], '{"value":42}');
      assert.equal(captured.files['README.md'], undefined);
      assert.equal(captured.files['fixtures/.env'], undefined);
      assert.equal(captured.files['fixtures/sensitive.json'], undefined);
      assert.equal(captured.truncated, true, 'withheld content prevents complete verification');
      const payload = await prepareIsolatedTestPayload(captured.files, captured.fingerprint, signal);
      assert.equal((JSON.parse(payload.payload) as { files: Record<string, string> }).files['fixtures/input.json'], '{"value":42}');
      writeFileSync(join(root, 'fixtures', 'input.json'), '{"value":43}');
      const changed = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      assert.notEqual(captured.fingerprint, changed.fingerprint);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('isolated Docker tests can read captured fixture data', { skip: !addon || process.env.ECHA_TEST_DOCKER !== '1' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-test-data-docker-'));
  try {
    mkdirSync(join(root, 'fixtures'));
    writeFileSync(join(root, 'fixtures', 'input.json'), '{"value":42}');
    writeFileSync(join(root, 'sample.test.js'), 'const test = require("node:test"); const assert = require("node:assert/strict"); const fs = require("node:fs"); test("fixture data", () => assert.equal(JSON.parse(fs.readFileSync("fixtures/input.json", "utf8")).value, 42));');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await runIsolatedWorkspaceTests(identity, capability, addon!, new AbortController().signal);
      assert.equal(result.exitCode, 0, result.output);
      assert.equal(result.complete, true);
      assert.match(result.output, /fixture data/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
