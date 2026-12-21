import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { workspaceBrowserDirectoryPage, workspaceBrowserFile, workspaceBrowserSearch } from '../src/workspace-inspection-contracts.js';

test('workspace browser directory pages reject malformed or oversized entries', () => {
  const entry = { name: 'src', path: 'src', kind: 'directory', size: 0 };
  const page = { path: '', entries: [entry], truncated: false };
  assert.ok(Value.Check(workspaceBrowserDirectoryPage, page));
  for (const invalid of [
    { ...page, path: 'x'.repeat(1001) }, { ...page, entries: Array(257).fill(entry) },
    { ...page, entries: [{ ...entry, name: '' }] }, { ...page, entries: [{ ...entry, kind: 'symlink' }] },
    { ...page, entries: [{ ...entry, size: -1 }] }, { ...page, entries: [{ ...entry, absolutePath: 'private' }] },
    { ...page, truncated: 'false' }, { ...page, root: 'private' }
  ]) assert.equal(Value.Check(workspaceBrowserDirectoryPage, invalid), false);
});

test('workspace browser file responses reject malformed hashes, bytes and private metadata', () => {
  const file = { path: 'src/index.ts', text: 'hello', sha256: 'a'.repeat(64), bytes: 5 };
  assert.ok(Value.Check(workspaceBrowserFile, file));
  for (const invalid of [
    { ...file, path: 'x'.repeat(1001) }, { ...file, text: 'x'.repeat(65_537) }, { ...file, sha256: 'A'.repeat(64) },
    { ...file, sha256: 'a'.repeat(63) }, { ...file, bytes: -1 }, { ...file, bytes: 65_537 },
    { ...file, absolutePath: 'private' }, { path: file.path, text: file.text, bytes: file.bytes }
  ]) assert.equal(Value.Check(workspaceBrowserFile, invalid), false);
});

test('workspace browser search responses enforce match and scan limits', () => {
  const match = { path: 'src/index.ts', line: 1, excerpt: 'hello' };
  const result = { matches: [match], filesScanned: 1, bytesScanned: 5, truncated: false };
  assert.ok(Value.Check(workspaceBrowserSearch, result));
  for (const invalid of [
    { ...result, matches: Array(51).fill(match) }, { ...result, matches: [{ ...match, line: 0 }] },
    { ...result, matches: [{ ...match, excerpt: 'x'.repeat(501) }] }, { ...result, matches: [{ ...match, root: 'private' }] },
    { ...result, filesScanned: 129 }, { ...result, bytesScanned: 8_388_609 }, { ...result, truncated: null }
  ]) assert.equal(Value.Check(workspaceBrowserSearch, invalid), false);
});
